"""Legacy evaluation references and semantic-review audit validation."""

import re

from need2code.compat import js_trim

from ..identity import bound_hash
from ..plans import parse_plan
from ..recovery_contracts import timestamp
from . import failures, fidelity
from .common import array, digest, integer, object_fields, require, string

CODE = "BOUND_EVALUATION_REFERENCE_INVALID"


def same_set(left, right):
    hashes = [bound_hash(item) for item in left]
    return len(hashes) == len(set(hashes)) and set(hashes) == {
        bound_hash(item) for item in right
    }


def role_citations(value):
    seal = value.get("boundEvaluation") or {}
    if not seal.get("citationRolePolicy"):
        return None
    require(
        seal["citationRolePolicy"] == "statement-quote-role-v1",
        "BOUND_CITATION_POLICY_INVALID",
    )
    passed = {r["statementId"] for r in seal["reviews"] if r["status"] == "pass"}
    citations = [
        {
            "hypothesisId": s["hypothesisId"],
            "statementId": s["id"],
            "market": s["market"],
            "role": s["role"],
            "evidenceId": b["evidenceId"],
            "quote": b["quote"],
        }
        for s in seal["statements"]
        if s["id"] in passed
        for b in s["bindings"]
    ]
    for finding in value["hypotheses"]:
        rows = [c for c in citations if c["hypothesisId"] == finding["hypothesisId"]]
        require(
            same_set(
                finding["supportingEvidenceIds"],
                [c["evidenceId"] for c in rows if c["role"] == "support"],
            )
            and same_set(
                finding["opposingEvidenceIds"],
                [c["evidenceId"] for c in rows if c["role"] == "oppose"],
            )
            and same_set(
                finding.get("citations", []),
                [
                    {"evidenceId": c["evidenceId"], "quote": c["quote"]}
                    for c in rows
                    if c["role"] != "context"
                ],
            )
            and same_set(
                finding.get("contextCitations", []),
                [
                    {"evidenceId": c["evidenceId"], "quote": c["quote"]}
                    for c in rows
                    if c["role"] == "context"
                ],
            ),
            "BOUND_CITATION_ROLE_PROJECTION_CHANGED",
        )
    return citations


def nonempty(value):
    return isinstance(value, str) and bool(js_trim(value))


def strings(value):
    return array(value) and all(nonempty(item) for item in value)


def quote(value):
    object_fields(value, ("evidenceId", "quote"), code=CODE)
    require(nonempty(value["evidenceId"]) and nonempty(value["quote"]), CODE)


def audit_schema(value):
    object_fields(
        value,
        (
            "hypothesisId",
            "evidenceId",
            "quote",
            "originalStatement",
            "audienceFit",
            "grounding",
            "role",
            "reason",
            "limitations",
            "model",
            "reviewedAt",
        ),
        ("groundedStatement", "textPolicy", "quoteFidelity", "quoteFidelityFailure"),
        CODE,
    )
    require(
        all(
            nonempty(value[k])
            for k in (
                "hypothesisId",
                "evidenceId",
                "quote",
                "originalStatement",
                "reason",
                "model",
            )
        )
        and strings(value["limitations"])
        and ("groundedStatement" not in value or nonempty(value["groundedStatement"]))
        and value["audienceFit"] in ("match", "mismatch", "uncertain", "not_required")
        and value["grounding"] in ("explicit", "qualified", "unsupported")
        and value["role"] in fidelity.ROLES
        and value.get("textPolicy") in (None, "bounded-narrative-v1")
        and timestamp(value["reviewedAt"]) is not None
        and value["reviewedAt"].endswith("Z"),
        CODE,
    )
    if "quoteFidelity" in value:
        fidelity.schema(value["quoteFidelity"])
    if "quoteFidelityFailure" in value:
        fidelity.failure(value["quoteFidelityFailure"])


def failed_schema(value):
    object_fields(
        value,
        (
            "protocolVersion",
            "policyRevision",
            "status",
            "runId",
            "revision",
            "claimId",
            "citationIndex",
            "evidenceId",
            "hypothesisId",
            "fingerprint",
            "semanticFingerprint",
            "exactQuoteHash",
            "requestPayloadSha256",
            "batchFingerprint",
            "batchUnitFingerprints",
            "unitRef",
            "errorCode",
            "attempts",
            "failedAt",
            "quote",
        ),
        code=CODE,
    )
    require(
        type(value["protocolVersion"]) is int
        and value["protocolVersion"] == 1
        and value["policyRevision"] == "isolated-check-failures-v1"
        and value["status"] == "check_failed"
        and all(
            string(value[k]) for k in ("runId", "claimId", "evidenceId", "hypothesisId")
        )
        and integer(value["revision"], 1)
        and integer(value["citationIndex"])
        and all(
            digest(value[k])
            for k in (
                "fingerprint",
                "semanticFingerprint",
                "exactQuoteHash",
                "requestPayloadSha256",
                "batchFingerprint",
            )
        )
        and array(value["batchUnitFingerprints"], 1, 8)
        and all(digest(x) for x in value["batchUnitFingerprints"])
        and isinstance(value["unitRef"], str)
        and re.fullmatch(r"u[0-7]", value["unitRef"]) is not None
        and timestamp(value["failedAt"]) is not None
        and value["failedAt"].endswith("Z")
        and nonempty(value["quote"])
        and bound_hash(value["quote"]) == value["exactQuoteHash"],
        CODE,
    )
    failures.attempts(value["attempts"], value["errorCode"])


def failure_scope(value, finding, failure, summary, citations):
    require(
        finding["status"] == "insufficient"
        and value["sufficiency"] != "sufficient"
        and value["opportunity"] == "uncertain",
        "BOUND_FAILED_REVIEW_SCOPE_MUST_REMAIN_UNRESOLVED",
    )
    for role in ("context", "support", "oppose"):
        if citations is not None:
            rows = [
                c
                for c in citations
                if c["hypothesisId"] == finding["hypothesisId"] and c["role"] == role
            ]
        elif role == "context":
            rows = finding.get("contextCitations", [])
        else:
            ids = finding[
                "supportingEvidenceIds" if role == "support" else "opposingEvidenceIds"
            ]
            rows = [c for c in finding.get("citations", []) if c["evidenceId"] in ids]
        if any(
            c["evidenceId"] == failure["evidenceId"] and c["quote"] == failure["quote"]
            for c in rows
        ):
            require(
                any(
                    a["hypothesisId"] == failure["hypothesisId"]
                    and a["evidenceId"] == failure["evidenceId"]
                    and a["quote"] == failure["quote"]
                    and a.get("quoteFidelity", {}).get("verdict") == "passed"
                    and a["quoteFidelity"]["effectiveRole"] == role
                    for a in summary["audits"]
                ),
                "BOUND_FAILED_REVIEW_CANNOT_GRANT_PERMISSION",
            )


def summary(value, by_id, hypotheses, citations):
    data = value["semanticReviewSummary"]
    object_fields(
        data,
        (
            "reviewer",
            "protocolVersion",
            "totalCitationUnits",
            "reviewedCitationUnits",
            "pendingCitationUnits",
            "limitations",
            "audits",
        ),
        ("quoteFidelity", "semanticReviewFailures"),
        CODE,
    )
    require(
        data["reviewer"] == "ai"
        and type(data["protocolVersion"]) is int
        and data["protocolVersion"] == 1
        and all(
            integer(data[k])
            for k in (
                "totalCitationUnits",
                "reviewedCitationUnits",
                "pendingCitationUnits",
            )
        )
        and strings(data["limitations"])
        and array(data["audits"])
        and data["totalCitationUnits"]
        == data["reviewedCitationUnits"] + data["pendingCitationUnits"]
        and len(data["audits"]) == data["reviewedCitationUnits"],
        CODE,
    )
    counts = data.get("quoteFidelity")
    if counts is not None:
        object_fields(
            counts,
            ("policyRevision", "total", "pending", "passed", "rejected", "uncertain"),
            ("technicalFailed",),
            CODE,
        )
        require(
            nonempty(counts["policyRevision"])
            and all(integer(v) for k, v in counts.items() if k != "policyRevision")
            and counts["total"]
            == data["totalCitationUnits"]
            == sum(
                counts.get(k, 0)
                for k in (
                    "pending",
                    "passed",
                    "rejected",
                    "uncertain",
                    "technicalFailed",
                )
            )
            and counts.get("technicalFailed", 0)
            == sum(bool(a.get("quoteFidelityFailure")) for a in data["audits"])
            and all(
                counts[k]
                == sum(
                    a.get("quoteFidelity", {}).get("verdict") == k
                    for a in data["audits"]
                )
                for k in ("passed", "rejected", "uncertain")
            ),
            CODE,
        )
    for audit in data["audits"]:
        audit_schema(audit)
        record = by_id.get(audit["evidenceId"])
        require(
            audit["hypothesisId"] in hypotheses
            and record is not None
            and audit["hypothesisId"] in record["hypothesisIds"]
            and audit["quote"] in record["text"],
            CODE,
        )
        if "quoteFidelity" in audit:
            check = audit["quoteFidelity"]
            require(
                counts is not None
                and check["policyRevision"] == counts["policyRevision"]
                and check["verdict"]
                == fidelity.verdict(
                    check["fields"], check["candidateRelation"], audit["role"]
                ),
                CODE,
            )
            fidelity.fields(audit, audit["quote"], check["fields"])
        if "quoteFidelityFailure" in audit:
            require(
                counts is not None
                and "quoteFidelity" not in audit
                and audit["quoteFidelityFailure"]["policyRevision"]
                == counts["policyRevision"],
                CODE,
            )
            finding = next(
                h
                for h in value["hypotheses"]
                if h["hypothesisId"] == audit["hypothesisId"]
            )
            failure_scope(value, finding, audit, data, citations)
    failed = data.get("semanticReviewFailures")
    if failed is not None:
        object_fields(
            failed, ("policyRevision", "failedCitationUnits", "audits"), code=CODE
        )
        require(
            failed["policyRevision"] == "isolated-check-failures-v1"
            and integer(failed["failedCitationUnits"])
            and array(failed["audits"])
            and failed["failedCitationUnits"] == len(failed["audits"])
            and failed["failedCitationUnits"] <= data["pendingCitationUnits"]
            and len({a["fingerprint"] for a in failed["audits"]})
            == len(failed["audits"])
            and len({(a["runId"], a["revision"]) for a in failed["audits"]}) <= 1
            and len({(a["claimId"], a["citationIndex"]) for a in failed["audits"]})
            == len(failed["audits"]),
            CODE,
        )
        for failure in failed["audits"]:
            failed_schema(failure)
            record = by_id.get(failure["evidenceId"])
            finding = next(
                (
                    h
                    for h in value["hypotheses"]
                    if h["hypothesisId"] == failure["hypothesisId"]
                ),
                None,
            )
            require(
                record is not None
                and finding is not None
                and failure["hypothesisId"] in record["hypothesisIds"]
                and failure["quote"] in record["text"],
                CODE,
            )
            binding = {
                k: failure[k]
                for k in (
                    "policyRevision",
                    "runId",
                    "revision",
                    "claimId",
                    "citationIndex",
                    "evidenceId",
                    "hypothesisId",
                    "semanticFingerprint",
                    "exactQuoteHash",
                )
            }
            batch = {
                k: failure[k]
                for k in (
                    "policyRevision",
                    "runId",
                    "revision",
                    "requestPayloadSha256",
                    "batchUnitFingerprints",
                )
            }
            index = int(failure["unitRef"][1:])
            require(
                failure["fingerprint"] == bound_hash(binding)
                and index < len(failure["batchUnitFingerprints"])
                and failure["batchUnitFingerprints"][index] == failure["fingerprint"]
                and len(set(failure["batchUnitFingerprints"]))
                == len(failure["batchUnitFingerprints"])
                and failure["batchFingerprint"] == bound_hash(batch),
                CODE,
            )
            failure_scope(value, finding, failure, data, citations)


def verify(value, plan, evidence):
    by_id = {e["id"]: e for e in evidence}
    hypotheses = {h["id"] for h in plan["hypotheses"]}
    require(
        len(by_id) == len(evidence)
        and len(value["hypotheses"]) == len(hypotheses)
        and {h["hypothesisId"] for h in value["hypotheses"]} == hypotheses,
        CODE,
    )
    citations = role_citations(value)
    for finding in value["hypotheses"]:
        referenced = set(
            finding["supportingEvidenceIds"] + finding["opposingEvidenceIds"]
        )
        require(
            citations is not None
            or not set(finding["supportingEvidenceIds"])
            & set(finding["opposingEvidenceIds"]),
            CODE,
        )
        for record_id in referenced:
            record = by_id.get(record_id)
            require(
                record is not None
                and finding["hypothesisId"] in record["hypothesisIds"]
                and any(
                    c["evidenceId"] == record_id for c in finding.get("citations", [])
                ),
                CODE,
            )
        for key in ("citations", "contextCitations"):
            require(array(finding.get(key, [])), CODE)
            for citation in finding.get(key, []):
                quote(citation)
                record = by_id.get(citation["evidenceId"])
                require(
                    record is not None
                    and finding["hypothesisId"] in record["hypothesisIds"]
                    and citation["quote"] in record["text"]
                    and (
                        key == "contextCitations"
                        or citation["evidenceId"] in referenced
                    ),
                    CODE,
                )
    if "semanticReviewSummary" in value:
        summary(value, by_id, hypotheses, citations)
    for finding in value["marketFindings"]:
        require(
            any(m["language"] == finding["language"] for m in plan["markets"]), CODE
        )
        for record_id in finding["evidenceIds"]:
            record = by_id.get(record_id)
            require(
                record is not None
                and record["language"] == finding["language"]
                and any(
                    c["evidenceId"] == record_id
                    for h in value["hypotheses"]
                    for c in h.get("citations", []) + h.get("contextCitations", [])
                ),
                CODE,
            )
    # Existing Python legacy plan contract also verifies registered sources,
    # actual URL affiliation, markets and hypothesis scope, without network IO.
    parse_plan({**plan, "tasks": value["suggestedTasks"]})
