"""Keep one tested proposition separate from the investment decision.

The two existing evaluation calls also decide whether one scoped statement
survives. These votes can neither satisfy a gap nor authorize an action.
Approved plans, independent evidence roles and the signed scope are authoritative.
"""

from typing import Annotated, Literal

from pydantic import Field, StringConstraints, ValidationError, model_validator

from .analysis import Strict
from .identity import bound_hash
from .persistence import ResearchError

VERSION = "prediction-assessment-v1"
ROUTED = "prediction-assessment-v2"
SHARED = "prediction-assessment-v3"
BOUNDED = "prediction-assessment-v4"
RELATIVE = "prediction-assessment-v5"
SUCCINCT = "prediction-assessment-v6"
SHARED_VERSIONS = (SHARED, BOUNDED, RELATIVE, SUCCINCT)
ROUTING = (ROUTED, *SHARED_VERSIONS)
VERSIONS = (VERSION, *ROUTING)
FIELD = "proposition"
Line = Annotated[
    str, StringConstraints(strip_whitespace=True, min_length=1, max_length=320)
]
DRAFT = (
    " Separately answer the hypothesis in proposition. Cite evidence keys for a "
    "specific observed fact and the strongest contrary results. Distinguish the "
    "rival predictions. State the source and boundary. Use unresolved for background "
    "or missing conditions, preserving any verifiable narrower fact. Do not infer "
    "causality, prevalence or payment from documentation. Keep evidenceUse for "
    "the registered gaps only. [] may explain why only the proposition uses a key."
)
REVIEW = (
    " Separately check proposal against all evidence, attribution, contrary cases, "
    "dates and limits. Set proposition.accept only for a grounded answer with full "
    "applicable directional evidence and no overreach or avoidable abstention. "
    "Conflict requires incompatible observations under comparable conditions. "
    "Review omissions for gap coverage separately. A proposition can use evidence "
    "irrelevant to all gaps. No change to the investment criteria."
)
BOUNDED_DRAFT = (
    " In proposition.answer lead with the strongest entailed fact and who observed "
    "or specifies it. Which prediction does it favor? Cite all direct keys including "
    "contrary cases in refs. In limit state what remains untested. Distinguish a "
    "stated rule from measured effects. If a necessary condition lacks evidence "
    "use unresolved but still answer the narrower question. Never infer demand."
)
BOUNDED_REVIEW = (
    " Independently check proposition against every direct key and alternative. "
    "Give a short reason (under 220 characters). Require attribution and limits. "
    "Keep a grounded narrower answer despite a missing stronger test. Reject evasion, "
    "extrapolation or lost contrary evidence. Conflict needs comparable incompatible facts."
)
SUCCINCT_DRAFT = (
    " In proposition.answer give the strongest attributed observation and its "
    "bearing on the rival. In limit name the missing decisive test. Aim for "
    "one sentence each, 200 characters each. Cite all direct and contrary "
    "keys in refs. Different conditions can coexist. Use unresolved if the "
    "stronger claim is open. Never infer impact or payment from a rule."
)
SUCCINCT_REVIEW = (
    " Separately check proposition against all direct and contrary evidence, "
    "attribution and limits. Accept a justified narrower answer. Reject "
    "overreach, omissions or evasions. Conflict needs incompatible observations "
    "under comparable conditions. Give a short reason (aim for 160 characters)."
)


class Statement(Strict):
    direction: Literal["support", "oppose", "conflict", "unresolved"]
    answer: Line
    limit: Line
    refs: list[str] = Field(min_length=1, max_length=24)


SharedLine = Annotated[
    str, StringConstraints(strip_whitespace=True, min_length=1, max_length=639)
]


class SharedStatement(Statement):
    """Spend the same 320 + 320 characters without clipping either part."""

    answer: SharedLine
    limit: SharedLine

    @model_validator(mode="after")
    def bounded(self):
        if len(self.answer) + len(self.limit) > 640:
            raise ValueError("The scoped answer and limit exceed the shared allowance")
        return self


def _statement(context):
    return (
        SharedStatement
        if context["inputs"]["propositionReview"] in SHARED_VERSIONS
        else Statement
    )


class Check(Strict):
    accept: bool
    reason: Line


def active(context):
    source = context.get("inputs", {})
    if "propositionReview" not in source:
        return False
    if source["propositionReview"] not in VERSIONS:
        raise ResearchError("EVALUATION_INPUT_CHANGED")
    if not context.get("available") or not context.get("gaps"):
        return False
    key = context["gaps"][0]["hypothesisId"]
    return any(
        h["id"] == key and h.get("evidenceTest") for h in source["plan"]["hypotheses"]
    )


def _offered(context):
    return active(context) and (
        context["phase"] == "draft" or bool(context["draft"].get(FIELD))
    )


class Schema:
    """Extend only the outgoing schema. Malformed extra votes fail closed."""

    def __init__(self, base, contract):
        self.base, self.contract = base, contract

    def model_json_schema(self):
        schema = self.base.model_json_schema()
        schema["properties"][FIELD] = self.contract.model_json_schema()
        schema["required"].append(FIELD)
        return schema


def extend(context, payload, base, instructions):
    if context.get("inputs", {}).get("propositionReview") in ROUTING:
        instructions += (
            " Route statuses describe gap use. A +proposition_ suffix records "
            "separate use in the scoped answer. A gap omission never removes "
            "an evidence key from this scope. Check both uses independently."
        )
    if not _offered(context):
        return base, instructions
    policy = context["inputs"]["propositionReview"]
    guidance = (DRAFT, REVIEW)
    if policy in (BOUNDED, RELATIVE):
        guidance = (BOUNDED_DRAFT, BOUNDED_REVIEW)
    elif policy == SUCCINCT:
        guidance = (SUCCINCT_DRAFT, SUCCINCT_REVIEW)
    if context["phase"] == "draft":
        if context["inputs"]["propositionReview"] in ROUTING:
            instructions += " Use evidence keys in refs only, never in answer or limit."
        if _statement(context) is SharedStatement:
            instructions += (
                " Keep answer and limit under 640 characters combined. Preserve both."
            )
        return Schema(base, _statement(context)), instructions + guidance[0]
    draft = context["draft"][FIELD]
    aliases = {item["ref"]: f"e{i}" for i, item in enumerate(context["available"], 1)}
    payload["proposal"] = dict(draft, refs=[aliases[ref] for ref in draft["refs"]])
    return Schema(base, Check), instructions + guidance[1]


def checked(value, context, *, wire):
    """Resolve a single scope. Never guess a lost ref or rewrite the proposed vote."""
    from .evaluation_choices import _direct

    if not _offered(context) or not isinstance(value, dict):
        return None
    try:
        if context["phase"] == "review":
            review = Check.model_validate(value).model_dump()
            return dict(review, draftHash=bound_hash(context["draft"][FIELD]))
        statement = _statement(context).model_validate(value).model_dump()
    except ValidationError:
        return None
    records = context["available"]
    if wire:
        aliases = {f"e{i}": item["ref"] for i, item in enumerate(records, 1)}
        if not all(k in aliases for k in statement["refs"]):
            return None
        statement["refs"] = [aliases[k] for k in statement["refs"]]
    refs = set(statement["refs"])
    if len(refs) != len(statement["refs"]) or not refs <= {r["ref"] for r in records}:
        return None
    direct = {r["ref"]: r["role"] for r in records if _direct(r)}
    # A long tail cannot be hidden behind an affirmative answer. Even a
    # partial answer must retain all citation-sized opposing observations.
    opposed = {r for r, v in direct.items() if v == "oppose"}
    if len(refs & opposed) < min(24, len(opposed)):
        return None
    direction = statement["direction"]
    if direction != "unresolved":
        roles = {"support", "oppose"} if direction == "conflict" else {direction}
        if set(direct.values()) != roles or not direct.keys() <= refs:
            return None
    return statement


def detach(value, context, *, wire):
    """Raw optional fields may fail. A changed persisted decision must fail audit."""
    if not active(context) or not isinstance(value, dict):
        return value, {}
    remaining = dict(value)
    if not wire and FIELD not in remaining:
        raise ResearchError("EVALUATION_INPUT_CHANGED")
    original = remaining.pop(FIELD, None)
    candidate = original
    if not wire and context["phase"] == "review" and isinstance(original, dict):
        candidate = {k: v for k, v in original.items() if k != "draftHash"}
    admitted = checked(candidate, context, wire=wire)
    if not wire and original != admitted:
        raise ResearchError("EVALUATION_ADJUDICATION_CHANGED")
    return remaining, {FIELD: admitted}


def result(draft, review):
    """Only the scoped, independently accepted finding is deliverable."""
    claim, check = draft.get(FIELD), review.get(FIELD)
    if not claim or not check or not check["accept"]:
        return {}
    if check["draftHash"] != bound_hash(claim):
        raise ResearchError("EVALUATION_ADJUDICATION_CHANGED")
    return {FIELD: claim}
