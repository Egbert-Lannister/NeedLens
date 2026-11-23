"""Corrections and experiment results start fresh progress, not fresh quotas."""

import json

import pytest
from django.utils import timezone
from test_agent_policy import begin, call_for, finish
from test_insight_contracts import body
from test_investigation_evaluation import commit, enabled_fixture, seal

from need2code.core import models as m
from need2code.research import agent_policy, evaluation, insights
from need2code.research.identity import stringify

pytestmark = pytest.mark.django_db


def completed_investigation():
    run, state, plan, original_id = enabled_fixture()
    finish(begin(call_for(run, key="a", purpose="research_analysis")))
    finish(begin(call_for(run, key="b", purpose="source_page")))
    row = commit(run, state, seal(run, state, answered={"audience"}))
    compiled = json.loads(row.data)
    snapshot = m.ResearchSnapshot.objects.create(
        runId=run,
        revision=state["revision"],
        plan=stringify(plan),
        evaluation=row.data,
        evidence=stringify(compiled["inputSnapshot"]["evidence"]),
        report="Previous research report remains an immutable historical record",
        approvedAt=timezone.now(),
    )
    state["agentControl"].update(actionsUsed=7, decisionSequence=3)
    run.status, run.approvalStatus = "completed", "approved"
    run.leaseToken = run.leaseUntil = None
    run.researchState = stringify(state)
    run.save()
    return run, state, original_id, row, snapshot


def command(run, action, **extra):
    request = body(run, action, **extra)
    return request, insights.mutate(
        run.projectId.userId_id, run.projectId_id, run.pk, request
    )


def card():
    return {
        "template": "interview",
        "title": "Observe a research workflow",
        "hypothesisIds": ["h1"],
        "audience": "Researchers",
        "recruitment": "Confirm consent before an observation",
        "steps": ["Observe one research task"],
        "questions": [],
        "metrics": [
            {
                "name": "Lost note count",
                "definition": "Notes unavailable when the participant needs them",
                "decisionRule": "Review the observed cases",
                "proposed": True,
            }
        ],
        "risks": [],
        "materials": [],
        "features": [
            {
                "name": "Record observations",
                "hypothesisId": "h1",
                "kind": "experiment",
                "measurement": "Retain the original observation record",
            }
        ],
        "limitations": ["The proposed trial has not established demand"],
    }


@pytest.mark.parametrize("entry", ["correction", "experiment_result"])
def test_insight_revision_clears_old_progress_and_preserves_history_and_usage(entry):
    run, old_state, original_id, old_evaluation, snapshot = completed_investigation()
    old_public = agent_policy.public_state(run, old_state)
    assert old_public["verified_progress"]["new_core_milestones"] > 0
    assert old_public["used"] == {"actions": 7, "model_calls": 1, "source_pages": 1}
    old_snapshot = m.ResearchSnapshot.objects.filter(pk=snapshot.pk).values().get()
    old_result = (
        m.ResearchEvaluation.objects.filter(pk=old_evaluation.pk).values().get()
    )
    old_original = m.ResearchEvidence.objects.get(pk=original_id).data
    attempt_query = m.ResearchMemoryOperation.objects.filter(
        userId=run.projectId.userId_id,
        scope__startswith=f"research-model:v1:{run.pk}:",
    ).order_by("id")
    attempts = list(attempt_query.values())
    usage_query = m.ResearchUsage.objects.filter(runId=run).order_by("id")
    usage = list(usage_query.values())
    assert len(attempts) == len(usage) == 2
    if entry == "correction":
        _, draft = command(
            run,
            "draftCorrections",
            items=[
                {
                    "kind": "interpretation",
                    "hypothesisId": "h1",
                    "evidenceId": original_id,
                    "reason": "Reconsider whether the observation applies to this audience",
                }
            ],
        )
        request, result = command(run, "applyCorrections", draftId=draft["draftId"])
    else:
        _, design = command(
            run, "saveExperiment", card=card(), thresholdsConfirmed=True
        )
        request, result = command(
            run,
            "submitExperimentResult",
            experimentId=design["experimentId"],
            experimentVersion=design["version"],
            language="en",
            directObservationConfirmed=True,
            result={
                "kind": "observed",
                "observations": "One participant lost a note during the observed task",
                "metrics": [],
                "sources": [],
                "limitations": ["A single observed task"],
                "attested": True,
            },
        )
    assert result["revision"] == 2
    # Replaying the accepted mutation must not create another revision or bill calls.
    assert (
        insights.mutate(run.projectId.userId_id, run.projectId_id, run.pk, request)
        == result
    )
    run.refresh_from_db()
    state = json.loads(run.researchState)
    assert state["revision"] == 2 and state["round"] == 1
    assert "investigationProgress" not in state
    assert state["lastEvidenceCount"] == state["noProgressRounds"] == 0
    assert state["agentControl"]["strategy"] == agent_policy.INVESTIGATION_PROTOCOL
    assert state["agentControl"]["limits"] == old_state["agentControl"]["limits"]
    assert state["agentControl"]["decisionSequence"] == 3
    assert run.currentStage == "analyzing" and run.approvalStatus == "pending"
    public = agent_policy.public_state(run, state)
    assert public["verified_progress"] is None
    assert public["used"] == old_public["used"]
    assert public["limits"] == old_public["limits"]
    assert list(attempt_query.values()) == attempts
    assert list(usage_query.values()) == usage
    assert (
        m.ResearchSnapshot.objects.filter(pk=snapshot.pk).values().get() == old_snapshot
    )
    assert (
        m.ResearchEvaluation.objects.filter(pk=old_evaluation.pk).values().get()
        == old_result
    )
    assert m.ResearchEvidence.objects.get(pk=original_id).data == old_original
    compiled = json.loads(old_evaluation.data)
    assert (
        evaluation.verify(
            compiled, json.loads(snapshot.plan), json.loads(snapshot.evidence)
        )
        == compiled
    )
    assert not m.ResearchEvaluation.objects.filter(runId=run, revision=2).exists()
    assert not m.ResearchClaimV3.objects.filter(runId=run.pk, revision=2).exists()
    revision = m.ResearchRevisionV3.objects.get(runId=run.pk, revision=2)
    assert revision.parentRevision == 1 and revision.baseSnapshotId == snapshot.pk
    assert revision.kind == entry
    if entry == "experiment_result":
        submitted = m.ResearchExperimentResultV3.objects.get(pk=result["resultId"])
        assert submitted.appliedRevision == 2
        assert submitted.experimentVersion == design["version"]
    else:
        assert state["corrections"][0]["evidenceId"] != original_id
        assert m.ResearchEvidence.objects.filter(
            pk=state["corrections"][0]["evidenceId"], runId=run, revision=2
        ).exists()


def test_new_revision_with_no_prior_progress_remains_compatible():
    run, state, _, _, _ = completed_investigation()
    state.pop("investigationProgress")
    state["agentControl"].pop("strategy")
    state["agentControl"].pop("cycle", None)
    run.researchState = stringify(state)
    run.save(update_fields=["researchState"])
    _, draft = command(
        run,
        "draftCorrections",
        items=[
            {
                "kind": "interpretation",
                "hypothesisId": "h1",
                "reason": "An explicit correction to an older agent research run",
            }
        ],
    )
    _, result = command(run, "applyCorrections", draftId=draft["draftId"])
    assert result["revision"] == 2
    run.refresh_from_db()
    current = json.loads(run.researchState)
    assert "investigationProgress" not in current
    assert "strategy" not in current["agentControl"]
    public = agent_policy.public_state(run, current)
    assert public["verified_progress"] is None
    assert public["used"] == {"actions": 7, "model_calls": 1, "source_pages": 1}
