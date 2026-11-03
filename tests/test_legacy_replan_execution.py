import json

import pytest
from test_legacy_revision_execution import command, terminal

from need2code.core import models as m
from need2code.research import approval, foreground, legacy_planning, legacy_revisions
from need2code.research.identity import stringify
from need2code.research.persistence import ResearchError


@pytest.mark.django_db(transaction=True)
@pytest.mark.parametrize("mode", ["again", "supplement", "firsthand", "retry"])
def test_original_replan_preserves_history_and_requires_new_scope_approval(mode):
    owner = m.User.objects.create(id="reuse-owner", email="replan@example.test")
    project, run, snapshot = terminal(owner)
    original = json.loads(run.researchState)
    original_hash = legacy_revisions.snapshot_hash(snapshot)
    saved_materials = list(m.ResearchEvidence.objects.filter(runId=run, revision=1))
    plan = m.ResearchPlan.objects.get(runId=run, revision=1)
    if mode == "retry":
        m.ResearchTask.objects.create(
            runId=run,
            revision=1,
            round=1,
            taskKey="failed-original",
            status="failed",
            spec=stringify(
                {
                    "id": "prior",
                    "kind": "search",
                    "sourceId": "web",
                    "query": "manual export",
                    "language": "en",
                    "hypothesisIds": ["h1"],
                    "rationale": "Original failed collection",
                }
            ),
        )
    fields = (
        {"research_again": True}
        if mode == "again"
        else (
            {"retry_failed": True}
            if mode == "retry"
            else {
                "supplement": "\ufeff I observed the participant export the original report.  ",
                "direct_feedback_confirmed": mode == "firsthand",
            }
        )
    )
    body = command(run, **fields)
    foreground.resume(owner.pk, project.pk, run.pk, body)
    foreground.resume(owner.pk, project.pk, run.pk, body)
    run.refresh_from_db()
    state = json.loads(run.researchState)
    assert (run.status, run.currentStage, run.approvalStatus) == (
        "running",
        "planning",
        "not_requested",
    )
    assert state["revision"] == 2 and state["planVersion"] == 0
    assert state["executionPolicyBundle"] == original["executionPolicyBundle"]
    assert "foregroundProtocol" not in state and "snapshotId" not in state
    assert state["informationProgress"]["facts"]["credits"] == []
    audit = json.loads(m.ResearchRevisionV3.objects.get(runId=run.pk, revision=2).data)
    assert (
        audit["informationProgressReset"]["informationProgress"]
        == original["informationProgress"]
    )
    assert not m.ResearchPlan.objects.filter(runId=run, revision=2).exists()
    for old in saved_materials:
        copied = m.ResearchEvidence.objects.get(pk=audit["evidenceIdMap"][old.pk])
        assert copied.data == old.data and copied.contentHash == old.contentHash
        assert copied.hypothesisIds == "[]"
    if mode in ("supplement", "firsthand"):
        supplement = next(
            json.loads(r.data)
            for r in m.ResearchEvidence.objects.filter(runId=run, revision=2)
            if json.loads(r.data).get("method") == "user_supplement"
        )
        assert (
            supplement["text"]
            == "I observed the participant export the original report."
        )
        assert supplement["metadata"]["directFeedbackVerified"] is (mode == "firsthand")
    snapshot.refresh_from_db()
    assert legacy_revisions.snapshot_hash(snapshot) == original_hash
    # Simulate a verified planning result; confirming the new plan is a separate
    # owner action and re-associates material only with its approved hypotheses.
    next_plan = m.ResearchPlan.objects.create(
        runId=run, revision=2, version=1, data=plan.data
    )
    state["planVersion"] = 1
    run.status, run.researchState = "awaiting_plan", stringify(state)
    run.save(update_fields=["status", "researchState"])
    legacy_planning.contract(run, state)
    approval.approve_plan(owner.pk, project.pk, run.pk, command(run, version=1))
    next_plan.refresh_from_db()
    assert next_plan.approvedAt is not None
    assert not m.ResearchEvidence.objects.filter(
        runId=run, revision=2, hypothesisIds="[]"
    ).exists()


@pytest.mark.django_db(transaction=True)
def test_original_replan_does_not_discard_unfinished_work():
    owner = m.User.objects.create(id="reuse-owner", email="unfinished@example.test")
    project, run, _snapshot = terminal(owner)
    state = json.loads(run.researchState)
    state["pythonLegacyReportingWork"] = {"stepId": "held", "workHash": "preserved"}
    run.researchState = stringify(state)
    run.save(update_fields=["researchState"])
    with pytest.raises(ResearchError, match="REVISION_REQUIRES_RESOLVED_INFLIGHT_WORK"):
        foreground.resume(
            owner.pk, project.pk, run.pk, command(run, research_again=True)
        )
    assert not m.ResearchRevisionV3.objects.filter(runId=run.pk).exists()
    assert not m.ResearchEvidence.objects.filter(runId=run, revision=2).exists()
