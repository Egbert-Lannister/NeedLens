"""A scope-local wire format for v4 drafts and independent reviews.

Durable evaluations use the same IDs and quote witnesses as earlier versions.
The model assigns displayed observations and decides verdicts. The server owns
IDs, source positions and the mapping from a gap to its exact draft citations.
"""

from typing import Literal

from pydantic import Field

from need2code.compat import utf16_length

from . import material_routes
from .analysis import Strict, Text
from .delivery_policy import COMPACT_VERSIONS, EVALUATION_DRAFT_KEYS, supports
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


_STATUS_NOTE = (
    " Each sourceStatuses row inherits all fields of its state. "
    "Access failures and partial reads cannot establish absence."
)
_SOURCE_NOTE = (
    " Resolve each evidence source and independentKeys by materialKey in materialIndex. "
    "Multiple quotations from one material are not independent."
)


def instructions(context, view):
    text = material_routes.INSTRUCTIONS if "materialRoutes" in context else ""
    if compact(context):
        statuses = view["sourceStatuses"]
        if isinstance(statuses, dict) and "states" in statuses:
            text += _STATUS_NOTE
        if "materialIndex" in view:
            text += _SOURCE_NOTE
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
            _share_sources(view)
    if adjudicates(context):
        view["allowedOptionIds"] = [
            option["id"]
            for option in (source["plan"].get("decisionFrame") or {}).get("options", [])
        ] or [""]
    if context["phase"] == "draft":
        view["questions"] = {
            gap["kind"]: gap["expectedInformation"] for gap in context["gaps"]
        }
        if context.get("evaluationDraftProtocol") == EVALUATION_DRAFT_KEYS:
            keys = list(evidence)
            view["evidenceUseFormat"] = {
                "protocol": EVALUATION_DRAFT_KEYS,
                "requiredKeys": keys,
                "rule": "Write one member per listed evidence key, exactly once. Put all questions informed by that evidence in its single gaps array. Use an empty gaps array and explain an omission. With no evidence, return an empty evidenceUse object.",
            }
            if keys:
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
            "question": gap["expectedInformation"],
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
        for kind in assignment.gaps:
            refs[kind].append(item["ref"])
        if not assignment.gaps:
            omitted.append({"ref": item["ref"], "reason": assignment.reason})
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
    return {
        **choice.model_dump(exclude={"gapStatus", "evidenceUse"}),
        "judgments": judgments,
        "consideredRefs": [item["ref"] for item in aliases.values()],
        "omitted": omitted,
        "suggestedTasks": [],
    }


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
        witnesses = []
        if verdict == "passed":
            for ref in draft["observationRefs"]:
                quote = by_ref[ref]["citation"]["quote"]
                witnesses.append(
                    {"ref": ref, "text": quote, "start": 0, "end": utf16_length(quote)}
                )
        judgments.append(
            {
                "gapId": gap["id"],
                "verdict": verdict,
                "reason": checked.reason,
                "witnesses": witnesses,
            }
        )
    return {**choice.model_dump(exclude={"gapDecisions"}), "judgments": judgments}
