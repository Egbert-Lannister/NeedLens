"""Saved definite-failure receipts retain attempts and never grant evidence roles."""

import math
import re

from ..identity import bound_hash
from .common import array, digest, integer, object_fields, require, string
from .locators import identity

BASE_PATHS = {
    "reviews",
    "unitRef",
    "audienceFit",
    "grounding",
    "role",
    "groundedStatement",
    "reason",
    "limitations",
    "[key]",
}
BOUND_PATHS = {
    "checks",
    "statementRef",
    "statementId",
    "statementSha256",
    "bindingsSha256",
    "atomic",
    "assertions",
    "fragmentRef",
    "fragment",
    "assessment",
    "quoteRefs",
    "quoteSnippets",
    "selectionRef",
    "text",
    "applicability",
    "hypothesisFit",
    "actor",
    "market",
    "modality",
    "counterevidence",
    "omissionWitnesses",
    "quoteRef",
    "explanation",
    "qualificationChecks",
    "qualificationRef",
    "reason",
}
ISSUE_CODES = {
    "invalid_type",
    "invalid_literal",
    "custom",
    "invalid_union",
    "invalid_union_discriminator",
    "invalid_enum_value",
    "unrecognized_keys",
    "invalid_arguments",
    "invalid_return_type",
    "invalid_date",
    "invalid_string",
    "too_small",
    "too_big",
    "invalid_intersection_types",
    "not_multiple_of",
    "not_finite",
}
TYPES = {"string", "number", "array", "object", "undefined", "null", "boolean", "enum"}


def attempts(value, error_code, extra_paths=(), fidelity=False):
    code = "BOUND_TECHNICAL_FAILURE_INVALID"
    require(
        array(value, 2, 2)
        and error_code in ("INVALID_MODEL_OUTPUT", "MODEL_OUTPUT_TRUNCATED"),
        code,
    )
    for attempt in value:
        object_fields(
            attempt,
            (
                "finishReason",
                "outputTokens",
                "outputCharacters",
                "failureKind",
                "responseSha256",
            ),
            ("jsonFailure", "issues", "issueCount", "issuesTruncated"),
            code,
        )
        require(
            attempt["finishReason"] in ("stop", "length")
            and integer(attempt["outputTokens"])
            and integer(attempt["outputCharacters"])
            and attempt["failureKind"] in ("schema", "json_parse", "truncated")
            and digest(attempt["responseSha256"])
            and (attempt["failureKind"] == "truncated")
            == (attempt["finishReason"] == "length"),
            code,
        )
        if "jsonFailure" in attempt:
            require(attempt["jsonFailure"] in ("duplicate_keys", "nesting_limit"), code)
        if "issueCount" in attempt:
            require(integer(attempt["issueCount"]), code)
        if "issuesTruncated" in attempt:
            require(type(attempt["issuesTruncated"]) is bool, code)
        if "issues" in attempt:
            require(array(attempt["issues"], 0, 24), code)
            for issue in attempt["issues"]:
                object_fields(
                    issue,
                    ("code", "path"),
                    ("constraints", "fidelity") if fidelity else ("constraints",),
                    code,
                )
                require(
                    issue["code"] in ISSUE_CODES
                    and array(issue["path"], 0, 12)
                    and all(
                        integer(part, 0, 100_000)
                        or isinstance(part, str)
                        and part
                        in (
                            set(extra_paths)
                            if fidelity
                            else BASE_PATHS | set(extra_paths)
                        )
                        for part in issue["path"]
                    ),
                    code,
                )
                if "fidelity" in issue:
                    diagnostic = object_fields(
                        issue["fidelity"], ("rule", "unitRef"), ("fieldRef",), code
                    )
                    require(
                        diagnostic["rule"]
                        in (
                            "field_set",
                            "nonliteral_fragment",
                            "missing_support_anchor",
                            "nonliteral_quote_snippet",
                            "field_coverage",
                            "invalid_applicability_anchor",
                        )
                        and isinstance(diagnostic["unitRef"], str)
                        and re.fullmatch(r"u[0-3]", diagnostic["unitRef"]) is not None
                        and (
                            "fieldRef" not in diagnostic
                            or isinstance(diagnostic["fieldRef"], str)
                            and re.fullmatch(
                                r"statement|reason|limitation[0-3]",
                                diagnostic["fieldRef"],
                            )
                            is not None
                        ),
                        code,
                    )
                if "constraints" in issue:
                    constraints = object_fields(
                        issue["constraints"],
                        (),
                        (
                            "maximum",
                            "minimum",
                            "expected",
                            "type",
                            "inclusive",
                            "exact",
                        ),
                        code,
                    )
                    for key, number in constraints.items():
                        require(
                            (type(number) in (int, float) and math.isfinite(number))
                            if key in ("maximum", "minimum")
                            else number in TYPES
                            if key in ("expected", "type")
                            else type(number) is bool,
                            code,
                        )
    require(
        (value[1]["failureKind"] == "truncated")
        == (error_code == "MODEL_OUTPUT_TRUNCATED"),
        code,
    )


def ordered_attempts(values):
    """Zod schema ordering of already validated historical diagnostics."""
    from .experiment_model import project

    result = []
    for value in values:
        item = project(
            value,
            "finishReason outputTokens outputCharacters failureKind jsonFailure issues issueCount issuesTruncated responseSha256",
        )
        if "issues" in value:
            item["issues"] = []
            for issue in value["issues"]:
                row = project(issue, "code path constraints fidelity")
                if "constraints" in issue:
                    row["constraints"] = project(
                        issue["constraints"],
                        "maximum minimum expected type inclusive exact",
                    )
                if "fidelity" in issue:
                    row["fidelity"] = project(
                        issue["fidelity"], "rule unitRef fieldRef"
                    )
                item["issues"].append(row)
        result.append(item)
    return result


def verify_bound_failure(statement, review, context):
    code = "BOUND_TECHNICAL_FAILURE_INVALID"
    proof = object_fields(
        review.get("technicalFailure"),
        (
            "protocol",
            "policyRevision",
            "execution",
            "ownerHash",
            "scopeHash",
            "policyHash",
            "requestPayloadSha256",
            "statementIdentities",
            "errorCode",
            "attempts",
            "receiptHash",
        ),
        code=code,
    )
    execution = object_fields(
        proof["execution"],
        ("runId", "revision", "inputFingerprint", "taskId"),
        code=code,
    )
    require(
        proof["protocol"] == "bound-review-check-failure-v1"
        and proof["policyRevision"] == "isolated-check-failures-v1"
        and string(execution["runId"])
        and string(execution["taskId"])
        and integer(execution["revision"], 1)
        and digest(execution["inputFingerprint"])
        and all(
            digest(proof[k])
            for k in (
                "ownerHash",
                "scopeHash",
                "policyHash",
                "requestPayloadSha256",
                "receiptHash",
            )
        )
        and array(proof["statementIdentities"], 1, 6),
        code,
    )
    for item in proof["statementIdentities"]:
        object_fields(
            item, ("statementId", "statementSha256", "bindingsSha256"), code=code
        )
        require(
            string(item["statementId"])
            and digest(item["statementSha256"])
            and digest(item["bindingsSha256"]),
            code,
        )
    attempts(proof["attempts"], proof["errorCode"], BOUND_PATHS)
    policy = {"reviewProtocol": context.get("reviewProtocol", "legacy-v1")}
    for key in (
        "audiencePolicy",
        "textPolicy",
        "reviewFailurePolicy",
        "counterevidencePolicy",
        "statementSemanticPolicy",
        "reviewContractPolicy",
    ):
        if key in context:
            policy[key] = context[key]
    policy["hypothesis"] = context["hypothesis"]
    matching = [
        item
        for item in proof["statementIdentities"]
        if item["statementId"] == statement["id"]
    ]
    fingerprint = context.get("failureScope", {}).get(
        "inputFingerprint", context.get("inputFingerprint")
    )
    require(
        context.get("reviewFailurePolicy") == "isolated-check-failures-v1"
        and review["status"] == "failed"
        and fingerprint == execution["inputFingerprint"]
        and proof["policyHash"] == bound_hash(policy)
        and proof["receiptHash"]
        == bound_hash({k: v for k, v in proof.items() if k != "receiptHash"})
        and len(matching) == 1
        and bound_hash(matching[0]) == bound_hash(identity(statement))
        and len({item["statementId"] for item in proof["statementIdentities"]})
        == len(proof["statementIdentities"]),
        "BOUND_TECHNICAL_FAILURE_SCOPE_CHANGED",
    )
    if context.get("failureScope"):
        require(
            bound_hash(context["failureScope"]) == bound_hash(execution),
            "BOUND_TECHNICAL_FAILURE_EXECUTION_CHANGED",
        )
