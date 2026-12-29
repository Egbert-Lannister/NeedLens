"""One bounded proposal. A model response can never authorize a source."""

import re
from difflib import SequenceMatcher
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, StringConstraints, ValidationError

from .identity import stringify
from .model_client import strict_json
from .persistence import ResearchError

Text = Annotated[
    str, StringConstraints(strip_whitespace=True, min_length=1, max_length=240)
]


class Proposal(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    rival: Text
    expected: Text
    contrary: Text
    measurement: Text
    falsifier: Text
    query: Text
    sourceId: Text
    intent: Literal["challenge", "support", "context"]


class Decision(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    decision: Literal["search", "prefer", "stop", "continue"]
    trigger: Text
    reason: Text
    proposal: Proposal | None = None
    task: Text | None = None
    releaseTask: Text | None = None


def _normalized(value):
    return " ".join(value.casefold().split())


def order_pending(pending, findings):
    """B arm. Reorder within scope only. No added options or direction from prose."""
    roles = {f["role"] for f in findings}
    if not roles or {"support", "oppose"} <= roles:
        return list(pending)
    target = "support" if "oppose" in roles else "challenge"
    return sorted(pending, key=lambda t: t.get("intent") != target)


def witness_cues(statement, spans, approved):
    """Local prompts only. Nothing here grants public search vocabulary.

    Use exact overlap with an independently accepted witness. Never append
    witness-only text or cross a quotation boundary to complete a phrase.
    """
    from .search_terms import _UNSAFE

    if not spans or len(statement) > 1024 or _UNSAFE.search(statement.casefold()):
        return []
    matches = set()
    for span in spans:
        for block in SequenceMatcher(
            None, statement, span["text"], autojunk=False
        ).get_matching_blocks():
            if block.size < 4:
                continue
            text = statement[block.a : block.a + block.size]
            for term in re.findall(
                r"[\u3400-\u9fff]+|[a-zA-Z]+(?:[ -][a-zA-Z]+)*", text
            ):
                if 4 <= len(term) <= 36 and term.casefold() not in approved:
                    matches.add(term)
    return sorted(matches, key=lambda t: (-len(t), statement.index(t), t))[:3]


def annotate_cues(feedback, claims, plan):
    """Do not import a candidate heading or a label from a later decision."""
    fresh = set(feedback["freshRefs"])
    approved = stringify(plan).casefold()
    for finding in feedback["findings"]:
        if finding["ref"] not in fresh:
            continue
        claim_id, index = finding["ref"].rsplit(":", 1)
        claim = next(item["data"] for item in claims if item["id"] == claim_id)
        reviewed = claim["quoteFidelity"]["citations"][int(index)]
        cues = witness_cues(
            finding["statement"], reviewed.get("quoteSpans", []), approved
        )
        if cues:
            finding["localCues"] = cues


def feedback(observations, fresh_claims):
    """Project a single scope. A prior claim alone cannot trigger another turn."""
    fresh = [f for f in observations if f["claimId"] in fresh_claims]
    if not fresh:
        return None

    def key(row):
        return [row["hypothesisId"], row["language"], row.get("region") or ""]

    scope = key(fresh[0])
    if any(key(f) != scope for f in fresh):
        raise ResearchError("RESEARCH_REVIEW_CHANGED", 409)
    fields = (
        "ref",
        "role",
        "statement",
        "limitations",
        "independentKeys",
        "reviewHash",
        "audienceFit",
        "hypothesisFit",
    )
    findings = [{k: f[k] for k in fields} for f in observations if key(f) == scope]
    directions = {f["role"] for f in findings} - {"context"}
    # This is a question to investigate, never a label for the answer.
    target = (
        "seek_disconfirmation"
        if directions == {"support"}
        else "test_objection"
        if directions == {"oppose"}
        else "check_comparability"
        if directions
        else "seek_discriminating_observation"
    )
    return {
        "freshRefs": [f["ref"] for f in fresh],
        "scope": scope,
        "findings": findings,
        "target": target,
    }


def _contract(data):
    from . import delivery_policy

    if data.get("version") == delivery_policy.TEST_LOOP:
        from .prediction_review import Review

        return Review, "research-test-probe"
    if data.get("version") == delivery_policy.BODY_LOOP:
        from .decision_value import Comparison

        return Comparison, "research-body-probe"
    return Decision, "research-reviewed-probe"


def validate(raw, context, *, resolve=False):
    """Reject the optional change locally. A bad proposal never buys a retry."""
    data = context["reviewDecision"]
    from . import delivery_policy

    contract, _ = _contract(data)
    try:
        raw_value = original = strict_json(raw)
        extra = {}
        if data.get("schedule") == delivery_policy.REVISIT_REVIEW:
            from . import revisit_choice

            raw_value, extra = revisit_choice.decode(raw_value, data)
        value = contract.model_validate(raw_value)
        proposal = value.proposal
        # A read-only test can carry a redundant pending id. Never infer
        # a requested dispatch, reordering, retirement or a different trigger.
        if (
            data.get("version") == delivery_policy.TEST_LOOP
            and data.get("schedule") in delivery_policy.GUIDED_SCHEDULES
            and value.decision == "continue"
            and value.task in {t["id"] for t in data["pending"]}
            and value.test
            and not (proposal or value.reading or value.pageValues or value.releaseTask)
        ):
            value.task = None
        if (
            value.trigger not in data["freshRefs"]
            or data.get("searchUnavailable")
            and proposal
            or (value.decision == "search") != bool(proposal)
            or (value.decision == "prefer") != bool(value.task)
            or value.task
            and value.task not in {t["id"] for t in data["pending"]}
            or value.releaseTask
            and (
                not proposal
                or not any(
                    item["task"] == value.releaseTask
                    and item["trigger"] == value.trigger
                    for item in data.get("releasable", [])
                )
            )
        ):
            raise ValueError
        if data.get("version") == delivery_policy.TEST_LOOP:
            from .prediction_review import check

            check(value, data)
        if proposal:
            seen = [data["predictions"], *data["priorProposals"]]
            if (
                _normalized(proposal.expected) == _normalized(proposal.contrary)
                or any(
                    _normalized(proposal.rival) == _normalized(p["rival"]) for p in seen
                )
                or any(
                    _normalized(proposal.query) == _normalized(p["query"])
                    for p in seen
                    if "query" in p
                )
            ):
                raise ValueError
        normalized = {**value.model_dump(exclude_none=True), **extra}
        if (
            proposal
            and data.get("schedule") == delivery_policy.REVISIT_REVIEW
            and not resolve
        ):
            # Persist the indices through pause/resume. Only resolve after
            # reauthorizing the exact same menu inside commit.
            normalized["proposal"]["query"] = original["proposal"]["query"]
        return normalized
    except (ResearchError, ValueError, ValidationError):
        return {"decision": "invalid"}


def prepare(run, state, target, data):
    from .controller import DECISION
    from .definition import prepare_model_work

    context = {"protocol": DECISION, "reviewDecision": data}
    contract, skill = _contract(data)
    payload = data
    from . import delivery_policy

    if (
        data.get("version") == delivery_policy.TEST_LOOP
        and data.get("schedule") in delivery_policy.GUIDED_SCHEDULES
    ):
        from .prediction_review import BoundReview

        contract, skill = BoundReview(data), "research-guided-probe"
        payload = {
            k: v
            for k, v in data.items()
            if k not in {"binding", "sequence", "revision", "schedule", "version"}
        }
        if data["schedule"] == delivery_policy.REVISIT_REVIEW:
            from . import revisit_choice

            skill = "research-revisit-probe"
            payload = revisit_choice.visible(data)
    work = prepare_model_work(
        purpose="agent_decision",
        context=context,
        target=target,
        skill_name=skill,
        payload=payload,
        contract=contract,
        compact=True,
    )
    if (
        len(stringify(work["request"]).encode())
        > state["agentControl"]["contextBudgetBytes"]
    ):
        raise ResearchError("AGENT_OBSERVATION_LIMIT", 413)
    return work
