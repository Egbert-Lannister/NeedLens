"""Named execution policies; reading a checkpoint never upgrades its contract."""

from .persistence import ResearchError

EXECUTION_POLICIES = {
    "executionPolicyBundle": "research-execution-v4",
    "evaluationProtocol": "bound-statements-v1",
    "boundReviewProtocol": "locator-v2",
    "audiencePolicy": "proposition-audience-v2",
    "scopeReusePolicy": "confirmed-scope-reuse-v1",
    "sufficiencyPolicy": "resolved-original-coverage-v2",
    "textPolicy": "bounded-narrative-v1",
    "reviewFailurePolicy": "isolated-check-failures-v1",
    "citationRolePolicy": "statement-quote-role-v1",
    "counterevidencePolicy": "visible-omission-witness-v1",
    "statementSemanticPolicy": "evidence-use-qualifications-v1",
    "reviewContractPolicy": "registered-review-coverage-v1",
    "qualificationDraftPolicy": "bound-qualification-choice-v1",
    "reportPresentationPolicy": "separate-audit-v1",
    "scopeBatchPolicy": "scope-multiplex-v1",
    "modelRecoveryPolicy": "persistent-model-attempts-v1",
}
FOREGROUND_PROTOCOL = "python-foreground-v1"
PLANNING_PROTOCOL = "python-planning-v1"
HUMAN_WAIT_STAGES = {
    "clarifying": "planning",
    "awaiting_plan": "planning",
    "awaiting_approval": "reporting",
}
PYTHON_POLICIES = {
    **EXECUTION_POLICIES,
    "executionPolicyBundle": "python-research-v1",
    "evaluationProtocol": "python-bound-evaluation-v1",
    "boundReviewProtocol": "python-locator-review-v1",
    "scopeReusePolicy": "python-fresh-revision-v1",
    "scopeBatchPolicy": "python-original-unit-v1",
    "reviewFailurePolicy": "python-isolated-review-failures-v1",
    "sufficiencyPolicy": "python-reviewed-gap-coverage-v1",
    "counterevidencePolicy": "python-registered-observation-coverage-v1",
    "qualificationDraftPolicy": "python-observation-selection-v1",
    "reportPresentationPolicy": "python-verified-observation-report-v1",
}


def assert_policies(state):
    marker = state.get("executionPolicyBundle")
    if marker is None:
        return
    expected = dict(EXECUTION_POLICIES)
    if marker == "python-research-v1":
        expected = dict(PYTHON_POLICIES)
    if marker == "research-execution-v3":
        expected.pop("qualificationDraftPolicy")
        expected["executionPolicyBundle"] = marker
        if "qualificationDraftPolicy" in state:
            raise ResearchError("RESEARCH_EXECUTION_POLICY_BUNDLE_MISMATCH")
    if any(state.get(key) != value for key, value in expected.items()):
        raise ResearchError("RESEARCH_EXECUTION_POLICY_BUNDLE_MISMATCH")


def assert_foreground(state):
    assert_policies(state)
    if state.get("foregroundProtocol") != FOREGROUND_PROTOCOL:
        raise ResearchError("LEGACY_CHECKPOINT_EXECUTOR_NOT_VERIFIED")
    if state.get("purged"):
        raise ResearchError("SOURCE_PURGED", 410)
    if state.get("inflightWork"):
        raise ResearchError("INFLIGHT_WORK_REQUIRES_LEGACY_VERIFIER")
