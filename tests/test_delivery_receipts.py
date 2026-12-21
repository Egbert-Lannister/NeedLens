# ruff: noqa: F811
import json

import pytest
from test_recovery import owned_run  # noqa: F401 - shared isolated database fixture

from need2code.core.models import ResearchMemoryOperation, ResearchSnapshot
from need2code.research import delivery, delivery_policy
from need2code.research.persistence import ResearchError


def test_blocked_receipt_is_idempotent_and_never_creates_report(owned_run):
    owner, run = owned_run
    run.status, run.currentStage, run.error = (
        "paused",
        "executing",
        "AGENT_BUDGET_EXHAUSTED",
    )
    run.researchState = json.dumps(
        {"revision": 1, "deliveryPolicy": delivery_policy.initial()}
    )
    run.save()
    first = delivery.finalize(owner.pk, run.projectId_id, run.pk)
    assert first["delivery_state"] == "blocked"
    assert first["full_report_available"] is False
    assert first["research_assessment"]["sufficiency"] is None
    assert "not a completed research report" in first["stage_summary"]
    assert first["stage_summary_counts_as_full_report"] is False
    assert delivery.finalize(owner.pk, run.projectId_id, run.pk) == first
    assert (
        ResearchMemoryOperation.objects.filter(
            scope=f"research-delivery:v1:{run.pk}:1"
        ).count()
        == 1
    )
    assert not ResearchSnapshot.objects.filter(runId=run).exists()
    run.refresh_from_db()
    assert (run.status, run.error) == ("paused", "AGENT_BUDGET_EXHAUSTED")
    state = json.loads(run.researchState)
    state["purged"] = True
    run.researchState = json.dumps(state)
    run.save()
    with pytest.raises(ResearchError, match="SOURCE_PURGED"):
        delivery.current(owner.pk, run.projectId_id, run.pk)


def test_receipts_reject_changed_policy_and_leave_legacy_runs_unchanged(owned_run):
    owner, run = owned_run
    run.status = "failed"
    run.save()
    assert delivery.finalize(owner.pk, run.projectId_id, run.pk) is None
    policy = delivery_policy.initial()
    policy["config"]["maxAnalysisUnits"] = 999
    run.researchState = json.dumps({"revision": 1, "deliveryPolicy": policy})
    run.save()
    with pytest.raises(ResearchError, match="DELIVERY_POLICY_CHANGED"):
        delivery.finalize(owner.pk, run.projectId_id, run.pk)
    assert not ResearchMemoryOperation.objects.filter(
        scope=f"research-delivery:v1:{run.pk}:1"
    ).exists()


def test_driver_excludes_status_note_even_if_backend_calls_it_a_report(tmp_path):
    from test_live_research_experiment import TASK, FakeBackend, live

    class Blocked(FakeBackend):
        def export(self, view):
            result = super().export(view)
            result["delivery"] = {
                "delivery_state": "blocked",
                "full_report_available": False,
                "stage_summary": "Stage completed; research incomplete.",
            }
            result["reports"] = [{"report": result["delivery"]["stage_summary"]}]
            return result

    target = tmp_path / "bounded"
    result = live.run_case(
        TASK, target, backend_factory=Blocked, delivery_policy="research-delivery-v1"
    )
    assert not result["report_available"] and not result["research_completed"]
    assert not (target / "final_report.md").exists()
    assert (target / "stage_summary.md").is_file()
    assert json.loads((target / "reports.json").read_text()) == []


def test_new_revision_resets_admission_without_erasing_old_receipt():
    from test_delivery_scheduling import delivery_run

    from need2code.compat import iso_milliseconds
    from need2code.research import analysis_budget, revisions
    from need2code.research.identity import stringify

    run, state, _ = delivery_run(tasks=False)
    state["deliveryPolicy"]["closure"] = {"reason": "test_budget"}
    analysis_budget.freeze(run, state)
    run.status, run.researchState = "paused", stringify(state)
    run.save()
    owner = run.projectId.userId_id
    previous = delivery.finalize(owner, run.projectId_id, run.pk)
    revisions.replan(
        owner,
        run.projectId_id,
        run.pk,
        {
            "expectedRevision": 1,
            "expectedUpdatedAt": iso_milliseconds(run.updatedAt),
            "idempotencyKey": "new-bounded-revision",
            "research_again": True,
        },
    )
    run.refresh_from_db()
    current = json.loads(run.researchState)
    assert current["revision"] == 2 and "analysisAdmission" not in current
    assert current["deliveryPolicy"] == delivery_policy.initial()
    saved = ResearchMemoryOperation.objects.get(
        scope=f"research-delivery:v1:{run.pk}:1"
    )
    assert json.loads(saved.result) == previous
