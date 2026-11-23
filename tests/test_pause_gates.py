"""Pausing a human decision must preserve the pending decision on resume."""

import json
import uuid

import pytest

from need2code.agent_runs import services, store, worker
from need2code.compat import iso_milliseconds
from need2code.core.models import (
    Project,
    ResearchPlan,
    ResearchSnapshot,
    User,
    ValidationRun,
)
from need2code.research.identity import stringify
from need2code.research.persistence import ResearchError

pytestmark = pytest.mark.django_db


def command(run, **extra):
    run.refresh_from_db()
    return {
        "expectedRevision": json.loads(run.researchState)["revision"],
        "expectedUpdatedAt": iso_milliseconds(run.updatedAt),
        "idempotencyKey": uuid.uuid4().hex,
        **extra,
    }


def waiting_run(status, mode):
    owner = User.objects.create(email=f"gate-{uuid.uuid4().hex}@example.invalid")
    project = Project.objects.create(userId=owner, title="Pause a decision")
    run_id = services.create(
        owner.pk,
        project.pk,
        {
            "idempotencyKey": uuid.uuid4().hex,
            "execution_mode": mode,
            "source_ids": ["reddit"],
        },
    )
    run = ValidationRun.objects.get(pk=run_id)
    state = store.state(run)
    state["questions"] = [{"id": "audience", "question": "Who uses this?"}]
    if status != "clarifying":
        state["planVersion"] = 1
        ResearchPlan.objects.create(
            runId=run,
            revision=1,
            version=1,
            data=stringify({"objective": run.objective}),
        )
    if status == "awaiting_approval":
        ResearchSnapshot.objects.create(
            runId=run,
            revision=1,
            plan="{}",
            evidence="[]",
            evaluation="{}",
            report="Saved report awaiting the user's approval",
        )
        run.approvalStatus = "pending"
    run.status = status
    run.currentStage = "reporting" if status == "awaiting_approval" else "planning"
    run.researchState = stringify(state)
    run.save()
    store.sync_job(run)
    return run


@pytest.mark.parametrize("mode", ["foreground", "worker"])
@pytest.mark.parametrize("status", ["clarifying", "awaiting_plan", "awaiting_approval"])
def test_pause_resume_returns_to_the_pending_human_decision(mode, status):
    run = waiting_run(status, mode)
    before = run.researchState
    snapshots = list(ResearchSnapshot.objects.filter(runId=run).values())
    plans = list(ResearchPlan.objects.filter(runId=run).values())
    pause = command(run)
    services.stop(run.projectId.userId_id, run.projectId_id, run.pk, "pause", pause)
    # Both replay and a second explicit pause preserve the original gate.
    services.stop(run.projectId.userId_id, run.projectId_id, run.pk, "pause", pause)
    services.stop(
        run.projectId.userId_id, run.projectId_id, run.pk, "pause", command(run)
    )
    resume = command(run)
    services.resume(run.projectId.userId_id, run.projectId_id, run.pk, resume)
    services.resume(run.projectId.userId_id, run.projectId_id, run.pk, resume)
    run.refresh_from_db()
    assert run.status == status
    assert run.researchState == before
    assert list(ResearchSnapshot.objects.filter(runId=run).values()) == snapshots
    assert list(ResearchPlan.objects.filter(runId=run).values()) == plans
    if mode == "worker":
        assert run.agent_job.status == "waiting"
        assert not worker.run_once()
        assert run.agent_job.steps == 0
    else:
        with pytest.raises(ResearchError, match="INVALID_STATE"):
            services.advance(
                run.projectId.userId_id, run.projectId_id, run.pk, command(run)
            )


def test_declining_report_then_resuming_requires_report_approval_again():
    run = waiting_run("awaiting_approval", "worker")
    services.approve_conclusion(
        run.projectId.userId_id,
        run.projectId_id,
        run.pk,
        command(run, approved=False),
    )
    services.resume(run.projectId.userId_id, run.projectId_id, run.pk, command(run))
    run.refresh_from_db()
    assert run.status == "awaiting_approval" and run.approvalStatus == "pending"
    assert not worker.run_once()


def test_explicit_replanning_discards_the_old_paused_decision():
    run = waiting_run("awaiting_plan", "worker")
    services.stop(
        run.projectId.userId_id, run.projectId_id, run.pk, "pause", command(run)
    )
    services.resume(
        run.projectId.userId_id,
        run.projectId_id,
        run.pk,
        command(run, research_again=True, supplement="A new research question"),
    )
    run.refresh_from_db()
    assert run.status == "running" and store.state(run)["revision"] == 2
    assert "pausedFromStatus" not in store.state(run)
    services.stop(
        run.projectId.userId_id, run.projectId_id, run.pk, "pause", command(run)
    )
    services.resume(run.projectId.userId_id, run.projectId_id, run.pk, command(run))
    run.refresh_from_db()
    assert run.status == "running" and run.agent_job.status == "queued"


def test_cancelling_a_paused_decision_removes_the_resume_marker():
    run = waiting_run("awaiting_plan", "worker")
    services.stop(
        run.projectId.userId_id, run.projectId_id, run.pk, "pause", command(run)
    )
    services.stop(
        run.projectId.userId_id, run.projectId_id, run.pk, "cancel", command(run)
    )
    run.refresh_from_db()
    assert run.status == "cancelled" and run.agent_job.status == "cancelled"
    assert "pausedFromStatus" not in store.state(run)
    with pytest.raises(ResearchError, match="INVALID_STATE"):
        services.resume(run.projectId.userId_id, run.projectId_id, run.pk, command(run))


@pytest.mark.parametrize("invalid_status", ["completed", "awaiting_approval", []])
def test_resume_rejects_a_pause_marker_that_does_not_match_the_stage(invalid_status):
    run = waiting_run("awaiting_plan", "worker")
    services.stop(
        run.projectId.userId_id, run.projectId_id, run.pk, "pause", command(run)
    )
    run.refresh_from_db()
    state = store.state(run)
    state["pausedFromStatus"] = invalid_status
    run.researchState = stringify(state)
    run.save(update_fields=["researchState"])
    with pytest.raises(ResearchError, match="INVALID_CHECKPOINT"):
        services.resume(run.projectId.userId_id, run.projectId_id, run.pk, command(run))
    run.refresh_from_db()
    assert run.status == "paused" and run.agent_job.status == "paused"
