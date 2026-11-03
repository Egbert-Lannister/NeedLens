"""Server-owned legacy qualification text and exact quote-bound identities."""

import json
from pathlib import Path

from ..identity import bound_hash
from .common import array, object_fields, present, require, string

POLICY = "evidence-use-qualifications-v1"
TEMPLATES = json.loads(
    Path(__file__).with_name("qualification_templates.json").read_text(encoding="utf-8")
)
MANDATORY = ("context_not_observation", "supplier_claim_not_verified")


def registry(bindings):
    output = []
    for binding in bindings:
        for code, messages in TEMPLATES.items():
            if code == MANDATORY[0] and binding["role"] != "context":
                continue
            if (
                code == MANDATORY[1]
                and binding["source"]["kind"] != "product_description"
            ):
                continue
            body = {
                "protocol": POLICY,
                "ref": "l-"
                + bound_hash(
                    [
                        binding["ref"],
                        binding["quoteSha256"],
                        code,
                        binding["hypothesisId"],
                        binding["market"],
                        binding["role"],
                        binding["contentHash"],
                    ]
                )[:20],
                "code": code,
                "classification": "interpretive"
                if code in MANDATORY
                else "bounded_absence",
                "selectionRef": binding["ref"],
                "quoteSha256": binding["quoteSha256"],
                "hypothesisId": binding["hypothesisId"],
                "market": binding["market"],
                "role": binding["role"],
                "contentHash": binding["contentHash"],
                "scope": "selected_quote_only",
                "text": messages[binding["market"]["language"]],
            }
            output.append({**body, "recordHash": bound_hash(body)})
    return output


def materialize(bindings, selected):
    records = registry(bindings)
    require(
        array(selected)
        and all(isinstance(ref, str) for ref in selected)
        and len(set(selected)) == len(selected)
        and all(any(q["ref"] == ref for q in records) for ref in selected),
        "BOUND_QUALIFICATION_UNREGISTERED_SELECTION",
    )
    return [q for q in records if q["code"] in MANDATORY or q["ref"] in selected]


def verify(statement, policy):
    if policy is None:
        require(
            "qualifications" not in statement, "BOUND_QUALIFICATION_POLICY_REQUIRED"
        )
        return
    actual = statement.get("qualifications")
    require(policy == POLICY and array(actual), "BOUND_QUALIFICATION_POLICY_INVALID")
    expected = materialize(statement["bindings"], [q["ref"] for q in actual])
    require(
        bound_hash(actual) == bound_hash(expected),
        "BOUND_QUALIFICATION_REGISTRY_CHANGED",
    )


def remap(original, bindings):
    if "qualifications" not in original:
        return None
    require(len(bindings) == len(original["bindings"]), "BOUND_QUALIFICATION_REMAP")
    records = registry(bindings)
    mapped = []
    for qualification in original["qualifications"]:
        indices = [
            i
            for i, b in enumerate(original["bindings"])
            if b["ref"] == qualification["selectionRef"]
        ]
        require(len(indices) == 1, "BOUND_QUALIFICATION_REMAP")
        matches = [
            q
            for q in records
            if q["code"] == qualification["code"]
            and q["selectionRef"] == bindings[indices[0]]["ref"]
        ]
        require(len(matches) == 1, "BOUND_QUALIFICATION_REMAP")
        mapped.append(matches[0]["ref"])
    return materialize(bindings, mapped)


def check_schema(check):
    object_fields(check, ("qualificationRef", "assessment", "quoteRefs", "reason"))
    require(
        string(check["qualificationRef"], 1, 80)
        and check["assessment"] in ("warranted", "unsupported", "uncertain")
        and array(check["quoteRefs"], 0, 64)
        and all(string(ref, 1, 80) for ref in check["quoteRefs"])
        and string(check["reason"], 1, 2048, trim=True),
        "BOUND_QUALIFICATION_REVIEW_SCOPE",
    )


def checks(statement, unit, value, policy):
    verify(statement, policy)
    if policy is None:
        require(value is None, "BOUND_QUALIFICATION_POLICY_REQUIRED")
        return
    records = unit.get("qualifications", [])
    require(
        array(value, 0, 16) and len(value) == len(records),
        "BOUND_QUALIFICATION_REVIEW_COVERAGE",
    )
    for check in value:
        check_schema(check)
    require(
        len({check["qualificationRef"] for check in value}) == len(records),
        "BOUND_QUALIFICATION_REVIEW_COVERAGE",
    )
    for check in value:
        record = next(
            (q for q in records if q["qualificationRef"] == check["qualificationRef"]),
            None,
        )
        record = present(record, "BOUND_QUALIFICATION_REVIEW_SCOPE")
        original = next(
            (
                o
                for o in unit["originals"]
                if o["selectionRef"] == record["selectionRef"]
            ),
            None,
        )
        original = present(original, "BOUND_QUALIFICATION_REVIEW_SCOPE")
        refs = check["quoteRefs"]
        registered = {q["quoteRef"] for q in original["quotes"]}
        require(
            len(refs) == len(set(refs)) and set(refs) <= registered,
            "BOUND_QUALIFICATION_REVIEW_SCOPE",
        )
        if (
            record["classification"] == "bounded_absence"
            and check["assessment"] == "warranted"
        ):
            require(set(refs) == registered, "BOUND_QUALIFICATION_ABSENCE_COVERAGE")
