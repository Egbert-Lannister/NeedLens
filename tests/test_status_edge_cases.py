"""Cross-check cheap projections against foreground execution prerequisites."""

from datetime import timedelta

import pytest
from django.db import connection
from django.test.utils import CaptureQueriesContext
from django.utils import timezone
from test_agent_actions import create_run

from need2code.agent_runs import status
from need2code.core.models import AgentStep, Project, ResearchPlan, ResearchTask
from need2code.research import agent_actions, planning
from need2code.research.identity import stringify

pytestmark = pytest.mark.django_db


def test_project_summary_marks_expired_foreground_work_as_interrupted():
    run, state, _ = create_run(stage="planning", tasks=False)
    step = AgentStep.objects.create(
        runId=run, sequence=1, stage="planning", tool="planning", status="running"
    )
    state["foregroundWork"] = {"stepId": step.pk, "workHash": "saved-work"}
    run.researchState = stringify(state)
    run.leaseUntil = timezone.now() - timedelta(seconds=1)
    run.save()
    owner = run.projectId.userId_id
    detail = status.read(owner, run.projectId_id, run.pk)
    assert detail["status"]["code"] == "interrupted"
    card = status.list_summaries(owner, [run.pk])[run.pk]
    assert card["code"] == "interrupted" and card["attention"] is True


def test_project_summary_matches_foreground_source_wait():
    run, state, _ = create_run()
    state["orchestrationProtocol"] = "research-agent-v1"
    run.researchState = stringify(state)
    run.save()
    due = timezone.now() + timedelta(minutes=10)
    ResearchTask.objects.filter(runId=run).update(nextAttemptAt=due)
    assert agent_actions.wait_until(run, state) == due
    owner = run.projectId.userId_id
    detail = status.read(owner, run.projectId_id, run.pk)
    assert detail["status"]["code"] == "source_delay"
    assert status.list_summaries(owner, [run.pk])[run.pk]["code"] == "source_delay"


def test_denied_foreground_sources_do_not_advertise_a_retry_time(monkeypatch):
    run, state, _ = create_run()
    state["orchestrationProtocol"] = "research-agent-v1"
    run.researchState = stringify(state)
    run.save()
    ResearchTask.objects.filter(runId=run).update(
        nextAttemptAt=timezone.now() + timedelta(hours=2)
    )
    monkeypatch.setattr(
        planning,
        "readiness",
        lambda *args: [
            {
                "sourceId": "hackernews",
                "status": "access_denied",
                "discovery": "access_denied",
                "detail": "access_denied",
            }
        ],
    )
    assert agent_actions.wait_until(run, state) is None
    assert agent_actions.candidates(run, state) == []
    value = status.read(run.projectId.userId_id, run.projectId_id, run.pk)
    assert value["refresh_at"] is None
    assert value["status"]["code"] != "source_delay"


@pytest.mark.parametrize("version", [1, 2])
@pytest.mark.parametrize(
    "run_status", ["running", "awaiting_plan", "completed", "cancelled"]
)
def test_legacy_run_never_promises_automatic_progress(version, run_status):
    run, _state, _ = create_run(tasks=False)
    run.engineVersion, run.status = version, run_status
    run.save()
    owner = run.projectId.userId_id
    expected = (
        run_status if run_status in {"completed", "cancelled"} else "legacy_read_only"
    )
    detail = status.read(owner, run.projectId_id, run.pk)
    card = status.list_summaries(owner, [run.pk])[run.pk]
    assert detail["status"]["code"] == card["code"] == expected
    assert card["attention"] is False


def test_many_foreground_waits_stay_batched_and_do_not_load_bodies(client, monkeypatch):
    runs = []
    due = timezone.now() + timedelta(minutes=10)
    for _ in range(11):
        run, state, _plan = create_run()
        if runs:
            Project.objects.filter(pk=run.projectId_id).update(
                userId=runs[0].projectId.userId
            )
        state["orchestrationProtocol"] = "research-agent-v1"
        run.researchState = stringify(state)
        run.save()
        ResearchTask.objects.filter(runId=run).update(nextAttemptAt=due)
        runs.append(run)
    calls = []
    original = planning.readiness

    def readiness(ids, owner):
        calls.append((set(ids), owner))
        return original(ids, owner)

    monkeypatch.setattr(planning, "readiness", readiness)
    client.force_login(runs[0].projectId.userId)
    with CaptureQueriesContext(connection) as captured:
        response = client.get("/dashboard")
    assert response.status_code == 200
    assert response.content.decode().count("等待来源重试时间") == 11
    assert calls == [({"hackernews"}, runs[0].projectId.userId_id)]
    assert len(captured) <= 8
    sql = "\n".join(item["sql"] for item in captured)
    for body in [
        '"ResearchTask"."spec"',
        '"ResearchPlan"."data"',
        '"AgentStep"."input"',
        '"AgentStep"."output"',
    ]:
        assert body not in sql
    for table in [
        "ResearchEvidence",
        "ResearchUsage",
        "ResearchSnapshot",
        "ResearchMemoryOperation",
    ]:
        assert f'FROM "{table}"' not in sql


@pytest.mark.parametrize("field", ["task_kind", "plan_sources"])
def test_bad_scheduling_metadata_does_not_break_other_project_cards(field):
    run, state, plan = create_run()
    state["orchestrationProtocol"] = "research-agent-v1"
    run.researchState = stringify(state)
    run.save()
    if field == "plan_sources":
        plan["sourceIds"] = "invalid"
        ResearchPlan.objects.filter(runId=run).update(data=stringify(plan))
    else:
        ResearchTask.objects.filter(runId=run).update(
            spec='{"sourceId":"hackernews","kind":[]}'
        )
    assert status.list_summaries(run.projectId.userId_id, [run.pk])[run.pk]
