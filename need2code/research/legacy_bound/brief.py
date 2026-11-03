"""Validate and render the original decision-brief-v1 saved contract."""

import copy
from typing import Any

from need2code.compat import js_trim

from ..identity import bound_hash
from ..persistence import ResearchError
from ..plans import DecisionFrame
from ..recovery_contracts import timestamp
from .common import array, object_fields, present, require, string
from .evaluation import verify as verify_evaluation

CODE = "DECISION_BRIEF_INVALID_STRUCTURE"
METHODS = ("public_sources", "project_records", "observation", "interview", "trial")
GLOBAL = (
    "decision_consistency",
    "counterevidence_retained",
    "limitations_retained",
    "action_specificity",
    "no_claimed_execution",
)


def text(value, maximum=2400):
    require(string(value, 1, maximum, trim=True), CODE)
    return js_trim(value)


def refs(value, minimum=0):
    require(array(value, minimum, 64), CODE)
    normalized = [text(item, 160) for item in value]
    require(len(set(normalized)) == len(normalized), CODE)
    return normalized


def content_schema(raw):
    value = copy.deepcopy(raw)
    object_fields(
        value,
        (
            "recommendation",
            "findings",
            "alternatives",
            "unknowns",
            "nextStep",
            "limitations",
        ),
        code=CODE,
    )
    recommendation = object_fields(
        value["recommendation"],
        ("optionId", "headline", "rationale", "statementIds"),
        code=CODE,
    )
    recommendation.update(
        optionId=text(recommendation["optionId"], 160),
        headline=text(recommendation["headline"]),
        rationale=text(recommendation["rationale"]),
        statementIds=refs(recommendation["statementIds"]),
    )
    for key, fields, limit in (
        ("findings", ("title", "implication"), 8),
        ("alternatives", ("explanation", "implication"), 8),
        ("unknowns", ("id", "question", "decisionImpact"), 10),
    ):
        require(array(value[key], 0, limit), CODE)
        for row in value[key]:
            object_fields(
                row,
                (*fields, "statementIds", *(("method",) if key == "unknowns" else ())),
                code=CODE,
            )
            for field in fields:
                row[field] = text(row[field], 160 if field == "id" else 2400)
            row["statementIds"] = refs(
                row["statementIds"], 1 if key == "findings" else 0
            )
            if key == "unknowns":
                require(row["method"] in METHODS, CODE)
    next_step = object_fields(
        value["nextStep"],
        (
            "title",
            "method",
            "unknownIds",
            "materials",
            "steps",
            "observations",
            "changeConditions",
        ),
        code=CODE,
    )
    next_step["title"] = text(next_step["title"])
    next_step["unknownIds"] = refs(next_step["unknownIds"])
    require(next_step["method"] in METHODS, CODE)
    for key in ("materials", "steps", "observations"):
        require(array(next_step[key], 1, 8), CODE)
        next_step[key] = [text(item) for item in next_step[key]]
    require(array(next_step["changeConditions"], 1, 6), CODE)
    for condition in next_step["changeConditions"]:
        object_fields(condition, ("condition", "optionId"), code=CODE)
        condition.update(
            condition=text(condition["condition"]),
            optionId=text(condition["optionId"], 160),
        )
    require(array(value["limitations"], 0, 10), CODE)
    value["limitations"] = [text(item) for item in value["limitations"]]
    unknown_ids = {item["id"] for item in value["unknowns"]}
    require(
        len(unknown_ids) == len(value["unknowns"])
        and set(next_step["unknownIds"]) <= unknown_ids,
        CODE,
    )
    # Zod object schemas serialize in declaration order, independent of input
    # object order. Hashes must reflect that parsed form, just like the original.
    ordered: dict[str, Any] = {
        "recommendation": {
            k: recommendation[k]
            for k in ("optionId", "headline", "rationale", "statementIds")
        }
    }
    for key, ordered_fields in (
        ("findings", ("title", "statementIds", "implication")),
        ("alternatives", ("explanation", "statementIds", "implication")),
        ("unknowns", ("id", "question", "decisionImpact", "method", "statementIds")),
    ):
        ordered[key] = [{k: row[k] for k in ordered_fields} for row in value[key]]
    ordered["nextStep"] = {
        k: next_step[k]
        for k in (
            "title",
            "method",
            "unknownIds",
            "materials",
            "steps",
            "observations",
            "changeConditions",
        )
    }
    ordered["nextStep"]["changeConditions"] = [
        {k: row[k] for k in ("condition", "optionId")}
        for row in next_step["changeConditions"]
    ]
    ordered["limitations"] = value["limitations"]
    return ordered


def fragments(content):
    result = []

    def add(ref, value, statements, kind="interpretation"):
        result.append(
            {"id": ref, "text": value, "statementIds": statements, "kind": kind}
        )

    for key in ("headline", "rationale"):
        add(
            "recommendation." + key,
            content["recommendation"][key],
            content["recommendation"]["statementIds"],
        )
    for key, fields in (
        ("findings", ("title", "implication")),
        ("alternatives", ("explanation", "implication")),
        ("unknowns", ("question", "decisionImpact")),
    ):
        for index, row in enumerate(content[key]):
            for field in fields:
                add(f"{key}.{index}.{field}", row[field], row["statementIds"])
    basis = list(dict.fromkeys(ref for f in result for ref in f["statementIds"]))
    add("nextStep.title", content["nextStep"]["title"], basis, "proposal")
    for key in ("materials", "steps", "observations"):
        for index, value in enumerate(content["nextStep"][key]):
            add(f"nextStep.{key}.{index}", value, basis, "proposal")
    for index, condition in enumerate(content["nextStep"]["changeConditions"]):
        add(
            f"nextStep.changeConditions.{index}",
            condition["condition"],
            basis,
            "proposal",
        )
    for index, value in enumerate(content["limitations"]):
        add(f"limitations.{index}", value, basis)
    return result


def basis(plan, evaluation, evidence):
    frame = DecisionFrame.model_validate(plan["decisionFrame"]).model_dump(
        exclude_none=True
    )
    verify_evaluation(evaluation, plan, evidence)
    seal = evaluation["boundEvaluation"]
    passed = {r["statementId"] for r in seal["reviews"] if r["status"] == "pass"}
    statements = [s for s in seal["statements"] if s["id"] in passed and s["bindings"]]
    limits = list(dict.fromkeys(evaluation["conflicts"] + evaluation["unknowns"]))
    hashed = {
        "protocol": "decision-brief-v1",
        "frame": frame,
        "planHash": seal["planHash"],
        "compileHash": seal["compileHash"],
        "evidenceHash": seal["evidenceHash"],
        "statements": statements,
        "sourceLimitations": limits,
    }
    return {
        "frame": frame,
        "statements": statements,
        "sourceLimitations": limits,
        "inputHash": bound_hash(hashed),
        "evaluationHash": seal["compileHash"],
    }


def verify(raw, plan, evaluation, evidence):
    try:
        return _verify(raw, plan, evaluation, evidence)
    except (
        KeyError,
        TypeError,
        ValueError,
        AttributeError,
        IndexError,
        RecursionError,
    ):
        raise ResearchError(CODE) from None


def _verify(raw, plan, evaluation, evidence):
    object_fields(
        raw,
        (
            "protocol",
            "inputHash",
            "evaluationHash",
            "frame",
            "content",
            "basisStatementIds",
            "counterEvidenceStatementIds",
            "sourceLimitations",
            "review",
            "generatedAt",
        ),
        code=CODE,
    )
    require(
        raw["protocol"] == "decision-brief-v1"
        and timestamp(raw["generatedAt"]) is not None
        and raw["generatedAt"].endswith("Z"),
        CODE,
    )
    current = basis(plan, evaluation, evidence)
    frame = DecisionFrame.model_validate(raw["frame"]).model_dump(exclude_none=True)
    content = content_schema(raw["content"])
    review = object_fields(
        raw["review"],
        (
            "status",
            "reviewer",
            "humanReview",
            "model",
            "inputHash",
            "contentHash",
            "checks",
        ),
        code=CODE,
    )
    require(
        review["status"] == "pass"
        and review["reviewer"] == "model"
        and review["humanReview"] is False
        and array(review["checks"], 1, 300)
        and string(review["model"], 1, 160, trim=True)
        and array(raw["sourceLimitations"], 0, 2000)
        and all(isinstance(s, str) for s in raw["sourceLimitations"]),
        CODE,
    )
    require(
        bound_hash(frame) == bound_hash(current["frame"])
        and text(raw["inputHash"], 160) == current["inputHash"]
        and text(review["inputHash"], 160) == current["inputHash"]
        and text(raw["evaluationHash"], 160) == current["evaluationHash"],
        "DECISION_BRIEF_STALE_INPUT",
    )
    registered = {s["id"]: s for s in current["statements"]}
    options = {option["id"]: option for option in frame["options"]}
    selected = options.get(content["recommendation"]["optionId"])
    require(
        selected is not None
        and all(
            c["optionId"] in options for c in content["nextStep"]["changeConditions"]
        ),
        "DECISION_BRIEF_UNKNOWN_OPTION",
    )
    units = fragments(content)
    selected = present(selected, "DECISION_BRIEF_UNKNOWN_OPTION")
    used = list(dict.fromkeys(ref for f in units for ref in f["statementIds"]))
    require(set(used) <= registered.keys(), "DECISION_BRIEF_UNREVIEWED_REFERENCE")
    if selected["action"] == "build":
        require(
            evaluation["sufficiency"] == "sufficient"
            and evaluation["opportunity"] == "promising"
            and any(
                registered[ref]["role"] == "support"
                for ref in content["recommendation"]["statementIds"]
            ),
            "DECISION_BRIEF_BUILD_NOT_AUTHORIZED",
        )
    require(
        not current["statements"] or content["recommendation"]["statementIds"],
        "DECISION_BRIEF_RECOMMENDATION_WITHOUT_BASIS",
    )
    require(
        current["statements"] or selected["action"] not in ("prototype", "build"),
        "DECISION_BRIEF_NO_PRODUCT_BASIS",
    )
    opposition = [s["id"] for s in current["statements"] if s["role"] == "oppose"]
    discussed = set(
        content["recommendation"]["statementIds"]
        + [
            ref
            for item in content["findings"] + content["alternatives"]
            for ref in item["statementIds"]
        ]
    )
    require(set(opposition) <= discussed, "DECISION_BRIEF_COUNTEREVIDENCE_OMITTED")
    require(
        not current["sourceLimitations"]
        or content["unknowns"]
        or content["limitations"],
        "DECISION_BRIEF_LIMITATIONS_OMITTED",
    )
    require(
        bound_hash(refs(raw["basisStatementIds"])) == bound_hash(used)
        and bound_hash(refs(raw["counterEvidenceStatementIds"]))
        == bound_hash(opposition)
        and bound_hash(raw["sourceLimitations"])
        == bound_hash(current["sourceLimitations"]),
        "DECISION_BRIEF_CHANGED_BASIS",
    )
    require(
        text(review["contentHash"], 160) == bound_hash(content),
        "DECISION_BRIEF_CHANGED_CONTENT",
    )
    ids = [f["id"] for f in units] + list(GLOBAL)
    check_ids = []
    for check in review["checks"]:
        object_fields(check, ("id", "verdict"), ("reason",), CODE)
        check_ids.append(text(check["id"], 160))
        if "reason" in check:
            text(check["reason"], 600)
        require(check["verdict"] == "bounded", "DECISION_BRIEF_UNREVIEWED_CONTENT")
    require(
        len(check_ids) == len(ids)
        and len(set(check_ids)) == len(ids)
        and set(check_ids) == set(ids),
        "DECISION_BRIEF_REVIEW_COVERAGE",
    )
    return raw
