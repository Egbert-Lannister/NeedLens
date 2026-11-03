"""Legacy assertBoundEvaluation: verify existing seals, never generate new ones."""

from ..identity import bound_hash, text_hash
from ..persistence import ResearchError
from . import coverage, references, reviews
from .common import market, require

NORMATIVE = (
    "hypotheses",
    "sufficiency",
    "opportunity",
    "summary",
    "marketFindings",
    "conflicts",
    "unknowns",
    "nextActions",
    "needsUserEvidence",
    "needsPublicEvidence",
    "suggestedTasks",
    "semanticReviewSummary",
    "modelSelectionProtocol",
    "evaluationInputPolicy",
)
POLICIES = {
    "audiencePolicy": "proposition-audience-v2",
    "sufficiencyPolicy": "resolved-original-coverage-v2",
    "reviewFailurePolicy": "isolated-check-failures-v1",
    "citationRolePolicy": "statement-quote-role-v1",
    "counterevidencePolicy": "visible-omission-witness-v1",
    "reportPresentationPolicy": "separate-audit-v1",
    "statementSemanticPolicy": "evidence-use-qualifications-v1",
    "reviewContractPolicy": "registered-review-coverage-v1",
    "qualificationDraftPolicy": "bound-qualification-choice-v1",
}


def verify(value, plan, evidence):
    try:
        _verify(value, plan, evidence)
    except (
        KeyError,
        TypeError,
        ValueError,
        AttributeError,
        StopIteration,
        IndexError,
        OverflowError,
        RecursionError,
    ):
        raise ResearchError("BOUND_EVALUATION_INVALID_STRUCTURE") from None
    return value


def _verify(value, plan, evidence):
    seal = value.get("boundEvaluation")
    require(
        isinstance(seal, dict)
        and seal.get("protocol") == "bound-statements-v1"
        and seal.get("planHash") == bound_hash(plan)
        and seal.get("evidenceHash") == bound_hash(evidence),
        "BOUND_EVALUATION_SEAL_SCOPE",
    )
    require(
        (
            "reviewProtocol" not in seal
            or seal["reviewProtocol"] in ("legacy-v1", "locator-v2")
        )
        and all(
            key not in seal or seal[key] == expected
            for key, expected in POLICIES.items()
        )
        and (seal.get("sufficiencyPolicy") or "sufficiencyAudit" not in seal)
        and (
            seal.get("reviewFailurePolicy")
            or "semanticReviewFailures" not in value.get("semanticReviewSummary", {})
        )
        and all(
            not seal.get(key) or seal.get("reviewProtocol") == "locator-v2"
            for key in (
                "counterevidencePolicy",
                "statementSemanticPolicy",
                "reviewContractPolicy",
                "qualificationDraftPolicy",
            )
        )
        and (
            not seal.get("qualificationDraftPolicy")
            or seal.get("statementSemanticPolicy") == "evidence-use-qualifications-v1"
        ),
        "BOUND_EVALUATION_SEAL_POLICY",
    )
    proof = {k: v for k, v in seal.items() if k != "compileHash"}
    require(
        seal.get("compileHash")
        == bound_hash(
            {
                "evaluation": {k: value[k] for k in NORMATIVE if k in value},
                "proof": proof,
            }
        ),
        "BOUND_EVALUATION_COMPILE_CHANGED",
    )
    coverage.receipts(seal, plan)
    registry = {s["ref"]: s for s in seal["selections"]}
    require(
        len(registry) == len(seal["selections"])
        and len({s["id"] for s in seal["statements"]}) == len(seal["statements"]),
        "BOUND_EVALUATION_DUPLICATE_IDENTITY",
    )
    by_review = {r["statementId"]: r for r in seal["reviews"]}
    if seal.get("reviewProtocol") == "locator-v2":
        require(
            len(seal["reviews"]) == len(seal["statements"]) == len(by_review)
            and set(by_review) == {s["id"] for s in seal["statements"]},
            "BOUND_EVALUATION_REVIEW_COVERAGE",
        )
    by_id = {e["id"]: e for e in evidence}
    for statement in seal["statements"]:
        require(
            statement["selectionRefs"]
            and len(statement["bindings"]) == len(statement["selectionRefs"])
            and all(
                b["ref"] == statement["selectionRefs"][i]
                and b["ref"] in registry
                and bound_hash(b) == bound_hash(registry[b["ref"]])
                for i, b in enumerate(statement["bindings"])
            ),
            "BOUND_EVALUATION_BINDING_CHANGED",
        )
        hypothesis = next(
            (h for h in plan["hypotheses"] if h["id"] == statement["hypothesisId"]),
            None,
        )
        require(
            hypothesis is not None
            and any(market(m) == market(statement["market"]) for m in plan["markets"]),
            "BOUND_CITATION_REVIEW_SCOPE",
        )
        for binding in statement["bindings"]:
            record = by_id.get(binding["evidenceId"])
            require(
                record is not None
                and record.get("metadata", {}).get("excluded") is not True
                and statement["hypothesisId"] in record["hypothesisIds"]
                and binding["hypothesisId"] == statement["hypothesisId"]
                and binding["role"] == statement["role"]
                and market(binding["market"]) == market(statement["market"])
                and record["language"] == statement["market"]["language"]
                and (
                    not statement["market"].get("region")
                    or record.get("metadata", {}).get("marketVerified") is True
                    and market(
                        {
                            "language": statement["market"]["language"],
                            "region": record.get("market"),
                        }
                    )
                    == market(statement["market"])
                )
                and binding["quote"] in record["text"]
                and record["contentHash"] == binding["contentHash"]
                and text_hash(record["text"]) == binding["textSha256"]
                and text_hash(binding["quote"]) == binding["quoteSha256"],
                "BOUND_EVALUATION_ORIGINAL_CHANGED",
            )
        matches = [r for r in seal["reviews"] if r["statementId"] == statement["id"]]
        require(len(matches) == 1, "BOUND_EVALUATION_UNREVIEWED_STATEMENT")
        reviews.verify(
            statement,
            matches[0],
            {
                **seal,
                "hypothesis": hypothesis,
                "reviewProtocol": seal.get("reviewProtocol", "legacy-v1"),
            },
        )
    if seal.get("sufficiencyPolicy"):
        actual = [
            coverage.scope_coverage(plan, seal, scope, validated=True)["audit"]
            for scope in seal["scopes"]
        ]
        require(
            bound_hash(actual) == bound_hash(seal["sufficiencyAudit"]),
            "BOUND_EVALUATION_SUFFICIENCY_AUDIT_CHANGED",
        )
    require(
        all(
            ref in by_review and by_review[ref]["status"] == "pass"
            for ref in seal["selectedStatementIds"]
        ),
        "BOUND_EVALUATION_UNREVIEWED_SUMMARY",
    )
    references.verify(
        value,
        plan,
        [e for e in evidence if e.get("metadata", {}).get("excluded") is not True],
    )
