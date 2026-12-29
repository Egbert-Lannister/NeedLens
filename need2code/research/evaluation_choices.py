"""A scope-local wire format for v4 drafts and independent reviews.

Durable evaluations use the same IDs and quote witnesses as earlier versions.
The model assigns displayed observations and decides verdicts. The server owns
IDs, source positions and the mapping from a gap to its exact draft citations.
"""

import json
from functools import lru_cache
from types import GenericAlias
from typing import Literal

from pydantic import Field, create_model

from need2code.compat import utf16_length

from . import decision_basis, evidence_needs, material_routes
from .analysis import Strict, Text
from .delivery_policy import (
    COMPACT_VERSIONS,
    DISCUSSION_VERSIONS,
    EVALUATION_DRAFT_KEYS,
    SCENE_PRIORITY_VERSIONS,
    supports,
)
from .identity import stringify
from .persistence import ResearchError

Gap = Literal[
    "audience",
    "pain_intensity",
    "counterevidence",
    "alternatives",
    "switching_cost",
    "market_difference",
    "payment_behavior",
]


class Gaps[T](Strict):
    audience: T
    pain_intensity: T
    counterevidence: T
    alternatives: T
    switching_cost: T
    market_difference: T
    payment_behavior: T


class Assignment(Strict):
    gaps: list[Gap] = Field(max_length=7)
    reason: Text


class Draft(Strict):
    gapStatus: Gaps[Literal["open", "answered", "user_required"]]
    evidenceUse: dict[str, Assignment]
    opportunity: Literal["promising", "mixed", "unpromising", "unknown"]
    optionId: str
    needsPublicEvidence: bool
    needsUserEvidence: bool


class Verdict(Strict):
    verdict: Literal["accept_all_listed", "reject", "uncertain"]
    reason: Text


class Review(Strict):
    gapDecisions: Gaps[Verdict]
    omissionsAccepted: bool
    decisionAccepted: bool
    reason: Text


def profile(context):
    """Use only the hypothesis from the frozen input, including during audit."""
    plan = context.get("inputs", {}).get("plan", {})
    if not context.get("gaps"):
        return None
    hid = context["gaps"][0].get("hypothesisId")
    for h in plan.get("hypotheses", []):
        if h["id"] == hid and "evidenceProfile" in h:
            return h["evidenceProfile"]
    return None


class CheckedReview(Review):
    challengeBasis: Literal["opposition", "direct_test", "unresolved"]


@lru_cache(maxsize=len(evidence_needs.PROFILES))
def _contracts(name):
    """One strict model pair per registered profile, never per task or text."""
    kinds = evidence_needs.PROFILES[name]
    labels = Literal.__getitem__(kinds)  # type: ignore[attr-defined]
    use: dict = {
        "gaps": (GenericAlias(list, labels), Field(max_length=len(kinds))),
        "reason": (Text, ...),
    }
    assignment = create_model("Use", __base__=Strict, **use)
    status = Literal["open", "answered", "user_required"]

    def fields(value) -> dict:
        return {kind: (value, ...) for kind in kinds}

    statuses = create_model("Statuses", __base__=Strict, **fields(status))
    decisions = create_model("Decisions", __base__=Strict, **fields(Verdict))
    draft: dict = {
        "gapStatus": (statuses, ...),
        "evidenceUse": (GenericAlias(dict, (str, assignment)), ...),
    }
    return (
        create_model("ScopeDraft", __base__=Draft, **draft),
        create_model(
            "ScopeReview", __base__=CheckedReview, gapDecisions=(decisions, ...)
        ),
    )


@lru_cache(maxsize=len(evidence_needs.PROFILES) + 1)
def _routing_draft(name):
    """Only omissions carry a narrative into canonical_draft.

    Keep all gap labels, key checks and review verdicts. Supplying a reason
    for a positive mapping is harmless, but the reviewer never receives it.
    """
    base = _contracts(name)[0] if name else Draft
    kinds = evidence_needs.PROFILES[name] if name else None
    labels = Literal.__getitem__(kinds) if name else Gap  # type: ignore[attr-defined]
    fields: dict = {
        "gaps": (
            GenericAlias(list, labels),
            Field(max_length=len(kinds) if kinds else 7),
        ),
        "reason": (Text | None, None),
    }
    entry = create_model("MappingEntry", __base__=Strict, **fields)
    use: dict = {"evidenceUse": (GenericAlias(dict, (str, entry)), ...)}
    return create_model("RoutingDraft", __base__=base, **use)


def _concise(context):
    return (
        context.get("analysisAdmission", {}).get("profile") in SCENE_PRIORITY_VERSIONS
    )


def contract(context):
    name = profile(context)
    if _concise(context) and context["phase"] == "draft":
        return _routing_draft(name)
    pair = _contracts(name) if name else (Draft, Review)
    return pair[int(context["phase"] == "review")]


def adjudicates(context):
    return supports(
        context.get("analysisAdmission", {}).get("deliveryContract"),
        "unsupportedDraftDecision",
    )


def assess_proposal(kind, proposed, roles):
    if proposed == "answered":
        if not roles.intersection({"support", "oppose"}):
            return "open", "missing_directional_evidence"
        if kind == "counterevidence" and "oppose" not in roles:
            return "open", "missing_opposing_evidence"
    return proposed, "retained"


def _aliases(context):
    return {f"e{index}": item for index, item in enumerate(context["available"], 1)}


def compact(context):
    # Read the verified admission version, not a model-supplied option.
    return context.get("analysisAdmission", {}).get("profile") in COMPACT_VERSIONS


def separates_opposition(context):
    return context.get("analysisAdmission", {}).get("profile") in DISCUSSION_VERSIONS


def _direct(item):
    # Match the directional qualifications of the independent fidelity check.
    return (
        item["role"] in ("oppose", "support")
        and item.get("hypothesisFit") == "direct"
        and item.get("audienceFit") in ("match", "not_required")
    )


def eligible_for(kind, item):
    if kind == "counterevidence":
        return _direct(item) and item["role"] == "oppose"
    if kind == "challenge_test":
        # A documented test can support the hypothesis. Its adequacy is still
        # decided by the independent reviewer, including challengeBasis.
        return _direct(item)
    return True


def admitted_opportunity(context, proposed, selected):
    if not separates_opposition(context):
        return proposed
    return decision_basis.opportunity(
        context.get("scope", {}).get("hypothesis", {}),
        proposed,
        (item for item in selected if _direct(item)),
        reading=context["analysisAdmission"],
    )


_STATUS_NOTE = (
    " Each sourceStatuses row inherits all fields of its state. "
    "Access failures and partial reads cannot establish absence."
)
_SOURCE_NOTE = (
    " Resolve each evidence source and independentKeys by materialKey in materialIndex. "
    "Multiple quotations from one material are not independent."
)
_GROUP_NOTE = " Task groups supply kind, language and region for each listed target."


def instructions(context, view):
    text = material_routes.INSTRUCTIONS if "materialRoutes" in context else ""
    if context.get("scope", {}).get("hypothesis", {}).get("evidenceTest"):
        from .query_planning import REVIEW

        text += REVIEW
    if compact(context):
        statuses = view["sourceStatuses"]
        if isinstance(statuses, dict) and "states" in statuses:
            text += _STATUS_NOTE
            if "taskGroups" in statuses:
                text += _GROUP_NOTE
        if "materialIndex" in view:
            text += _SOURCE_NOTE
    if separates_opposition(context):
        if profile(context):
            text += (
                " Only direct opposition or an actual test of a rival explanation"
                " belongs in challenge_test. A test need not refute the hypothesis."
            )
        else:
            eligible = [
                key
                for key, item in _aliases(context).items()
                if eligible_for("counterevidence", item)
            ]
            text += (
                " Only direct contrary findings belong in counterevidence, even when"
                f" open. Eligible keys: {', '.join(eligible) or 'none; leave empty'}."
            )
        text += (
            " Keep relevant procedures, limitations and alternatives under their own"
            " open questions. Missing data do not refute a claim. Use unknown without"
            " direction; mixed requires both support and opposition."
        )
        if _concise(context):
            text += (
                " For each key output gaps only. Include reason only for an empty"
                " gaps array, explaining the omission."
                if context["phase"] == "draft"
                else " Give one decisive fact or limitation per reason. Avoid"
                " repeating quotations or gap reasons in your final rationale."
            )
        else:
            text += " Give one brief, specific reason per decision without repeating quotes."
    return text


def _status_table(statuses):
    """Factor shared access/coverage fields, keeping order and every task key."""
    if not isinstance(statuses, list) or len(statuses) < 2:
        return statuses
    states: dict[str, dict] = {}
    rows: list[list] = []
    indexes: dict[str, str] = {}
    for status in statuses:
        if not isinstance(status, dict) or "sourceId" not in status:
            return statuses
        detail = {k: v for k, v in status.items() if k not in ("sourceId", "taskKey")}
        signature = stringify(detail)
        if signature not in indexes:
            code = f"s{len(states) + 1}"
            states[code] = detail
            indexes[signature] = code
        row = [indexes[signature], status["sourceId"]]
        if "taskKey" in status:
            row.append(status["taskKey"])
        rows.append(row)
    table = {
        "columns": ["state", "sourceId", "taskKey?"],
        "states": states,
        "rows": rows,
    }
    return (
        table
        if len(stringify(table)) + len(_STATUS_NOTE) < len(stringify(statuses))
        else statuses
    )


def _group_tasks(table):
    """Factor the common components of canonical task keys without losing rows.

    Preserve each access state and target in original order. Leave opaque
    keys, custom URL sets and noncanonical encodings in their original form.
    """
    if not isinstance(table, dict) or table.get("columns") != [
        "state",
        "sourceId",
        "taskKey?",
    ]:
        return table
    rows = []
    groups: dict[tuple[str, str, str], str] = {}
    for row in table["rows"]:
        if len(row) == 2:
            rows.append(row)
            continue
        state, source, raw = row
        if not isinstance(raw, str):
            return table
        try:
            key = json.loads(raw)
        except (ValueError, RecursionError):
            return table
        if (
            not isinstance(key, list)
            or len(key) != 5
            or not all(isinstance(x, str) for x in key)
            or key[0] not in {"discover", "extract"}
            or key[1] != source
            or stringify(key) != raw
        ):
            return table
        kind, _, language, region, target = key
        group = groups.setdefault((kind, language, region), f"t{len(groups) + 1}")
        rows.append([state, source, group, target])
    compacted = {
        "columns": ["state", "sourceId", "taskGroup?", "target?"],
        "states": table["states"],
        "taskGroups": {
            code: {"kind": kind, "language": language, "region": region}
            for (kind, language, region), code in groups.items()
        },
        "rows": rows,
    }
    if len(stringify(compacted)) + len(_GROUP_NOTE) >= len(stringify(table)):
        return table
    return compacted


def _share_sources(view):
    """Share only identical attribution within one original and one scope.

    Keep each evidence alias, quotation, grounded statement, qualification and
    limitation intact. The model still assigns or omits every observation.
    """
    index: dict[str, dict] = {}
    for item in view["evidence"].values():
        label = item["materialKey"]
        attribution = {k: item[k] for k in ("source", "independentKeys")}
        if index.setdefault(label, attribution) != attribution:
            return
    # Removing the repeated object must pay for the lookup table itself.
    if len(index) == len(view["evidence"]):
        return
    shared = {"materialIndex": index}
    inline = sum(
        len(stringify(index[item["materialKey"]])) - 1
        for item in view["evidence"].values()
    )
    if inline <= len(stringify(shared)) + len(_SOURCE_NOTE):
        return
    view.update(shared)
    for item in view["evidence"].values():
        del item["source"], item["independentKeys"]


def payload(context):
    source, scope = context["inputs"], context["scope"]
    aliases = _aliases(context)
    materials = {item["id"]: item for item in source["evidence"]}
    evidence = {}
    for key, item in aliases.items():
        material = materials[item["citation"]["evidenceId"]]
        evidence[key] = {
            "quote": item["citation"]["quote"],
            "groundedStatement": item["statement"],
            "role": item["role"],
            "audienceFit": item["audienceFit"],
            "hypothesisFit": item["hypothesisFit"],
            "limitations": item["limitations"],
            "independentKeys": item["independentKeys"],
            "source": {
                k: material.get(k) for k in ("sourceId", "kind", "title", "url")
            },
        }
    admission = source["analysisAdmission"]
    view = {
        "objective": source["plan"]["objective"],
        "targetUsers": source["plan"]["targetUsers"],
        "decisionFrame": source["plan"].get("decisionFrame"),
        "scope": scope,
        "evidence": evidence,
        "sourceStatuses": source["sourceStatuses"],
        "corrections": source["corrections"],
        "coverage": [
            item
            for item in admission["scopes"]
            if item["hypothesisId"] == scope["hypothesis"]["id"]
            and item["market"] == scope["market"]
        ],
        "coverageLimitations": admission["limitations"],
        "technicalReviewFailures": [
            item
            for item in source["technicalReviewFailures"]
            if item["hypothesisId"] == scope["hypothesis"]["id"]
        ],
        "optionalFailureReport": source.get("optionalFailureReport"),
    }
    if "materialRoutes" in context:
        view["materialRoutes"] = context["materialRoutes"]
        labels = {
            row["id"]: f"m{i}"
            for i, row in enumerate(material_routes.originals(source), 1)
        }
        for alias, item in aliases.items():
            evidence[alias]["materialKey"] = labels[item["citation"]["evidenceId"]]
        if compact(context):
            view["sourceStatuses"] = _status_table(view["sourceStatuses"])
            if _concise(context):
                view["sourceStatuses"] = _group_tasks(view["sourceStatuses"])
            _share_sources(view)
    if adjudicates(context):
        view["allowedOptionIds"] = [
            option["id"]
            for option in (source["plan"].get("decisionFrame") or {}).get("options", [])
        ] or [""]
    # Default business gaps repeat the identical scoped hypothesis verbatim.
    # Keep any custom or profiled requirement in full.
    question = scope["hypothesis"].get("question")
    shared_question = (
        separates_opposition(context)
        and question
        and all(
            g["expectedInformation"] == f"{g['kind']}: {question}"
            for g in context["gaps"]
        )
    )
    if context["phase"] == "draft":
        view["questions"] = {
            gap["kind"]: gap["expectedInformation"] for gap in context["gaps"]
        }
        if shared_question:
            view["questions"] = list(view["questions"])
        if context.get("evaluationDraftProtocol") == EVALUATION_DRAFT_KEYS:
            keys = list(evidence)
            view["evidenceUseFormat"] = {
                "protocol": EVALUATION_DRAFT_KEYS,
                "requiredKeys": keys,
                "rule": "Write one member per listed evidence key, exactly once. Put all questions informed by that evidence in its single gaps array. Use an empty gaps array and explain an omission. With no evidence, return an empty evidenceUse object.",
            }
            if separates_opposition(context):
                view["evidenceUseFormat"]["rule"] = (
                    "One entry per required key. Put all relevant questions together"
                    " in gaps; [] requires an omission reason."
                )
            elif keys:
                view["evidenceUseFormat"]["multiQuestionShapeExample"] = {
                    "<one supplied evidence key>": {
                        "gaps": [
                            "<first relevant question key>",
                            "<another relevant question key>",
                        ],
                        "reason": "<explain how the evidence informs these questions>",
                    }
                }
        return view
    draft = context["draft"]
    by_ref = {item["ref"]: key for key, item in aliases.items()}
    view["draftDecision"] = {
        key: draft[key]
        for key in (
            "opportunity",
            "optionId",
            "needsPublicEvidence",
            "needsUserEvidence",
        )
    }
    view["questions"] = {
        gap["kind"]: {
            **({} if shared_question else {"question": gap["expectedInformation"]}),
            "draftStatus": proposed["status"],
            "listedEvidence": [by_ref[ref] for ref in proposed["observationRefs"]],
            **(
                {
                    "proposedStatus": proposed["proposalStatus"],
                    "admissionReason": proposed["admissionReason"],
                }
                if adjudicates(context)
                else {}
            ),
        }
        for gap, proposed in zip(context["gaps"], draft["judgments"], strict=True)
    }
    view["draftOmissions"] = [
        {"evidence": by_ref[item["ref"]], "reason": item["reason"]}
        for item in draft["omitted"]
    ]
    return view


def canonical_draft(choice, context):
    aliases = _aliases(context)
    usage = choice.evidenceUse
    if set(aliases) != set(usage):
        raise ResearchError("INVALID_EVALUATION_OUTPUT", 422)
    refs: dict[str, list[str]] = {gap["kind"]: [] for gap in context["gaps"]}
    omitted = []
    for key, item in aliases.items():
        assignment = usage[key]
        if len(assignment.gaps) != len(set(assignment.gaps)):
            raise ResearchError("INVALID_EVALUATION_OUTPUT", 422)
        kinds = assignment.gaps
        reason = assignment.reason
        if not kinds and not reason:
            raise ResearchError("INVALID_EVALUATION_OUTPUT", 422)
        if separates_opposition(context) and kinds:
            kinds = [kind for kind in kinds if eligible_for(kind, item)]
            if not kinds:
                # All original quotes remain visible for an independent omission
                # check. Never guess a replacement question or promote the role.
                reason = f"No verified direct basis for {assignment.gaps[0]}."
        for kind in kinds:
            refs[kind].append(item["ref"])
        if not kinds:
            omitted.append({"ref": item["ref"], "reason": reason})
    judgments = []
    roles = {item["ref"]: item["role"] for item in aliases.values()}
    for gap in context["gaps"]:
        kind = gap["kind"]
        proposed = getattr(choice.gapStatus, kind)
        item = {"gapId": gap["id"], "status": proposed, "observationRefs": refs[kind]}
        if adjudicates(context):
            status, reason = assess_proposal(
                kind, proposed, {roles[ref] for ref in refs[kind]}
            )
            item.update(status=status, proposalStatus=proposed, admissionReason=reason)
        judgments.append(item)
    selected = {ref for group in refs.values() for ref in group}
    return {
        **choice.model_dump(exclude={"gapStatus", "evidenceUse"}),
        "opportunity": admitted_opportunity(
            context,
            choice.opportunity,
            (item for item in aliases.values() if item["ref"] in selected),
        ),
        "judgments": judgments,
        "consideredRefs": [item["ref"] for item in aliases.values()],
        "omitted": omitted,
        "suggestedTasks": [],
    }


def review_witnesses(verdict, refs, by_ref):
    """A registered verdict binds the complete quotation for each listed ref."""
    if verdict != "passed":
        return []
    witnesses = []
    for ref in refs:
        quote = by_ref[ref]["citation"]["quote"]
        witnesses.append(
            {"ref": ref, "text": quote, "start": 0, "end": utf16_length(quote)}
        )
    return witnesses


def canonical_review(choice, context):
    by_ref = {item["ref"]: item for item in context["available"]}
    judgments = []
    for gap, draft in zip(context["gaps"], context["draft"]["judgments"], strict=True):
        if gap["id"] != draft["gapId"]:
            raise ResearchError("EVALUATION_SCOPE_COVERAGE", 422)
        checked = getattr(choice.gapDecisions, gap["kind"])
        verdict = {
            "accept_all_listed": "passed",
            "reject": "rejected",
            "uncertain": "uncertain",
        }[checked.verdict]
        judgments.append(
            {
                "gapId": gap["id"],
                "verdict": verdict,
                "reason": checked.reason,
                "witnesses": review_witnesses(
                    verdict, draft["observationRefs"], by_ref
                ),
            }
        )
    return {**choice.model_dump(exclude={"gapDecisions"}), "judgments": judgments}
