import json

import pytest
from test_deep_sources import native_site  # noqa: F401
from test_legacy_revision_execution import command, terminal

from need2code.core import models as m
from need2code.research import foreground
from need2code.research.identity import stringify
from need2code.sources import configuration, deep


@pytest.mark.django_db(transaction=True)
def test_explicit_source_retry_preserves_attempts_and_opens_a_bounded_window(
    native_site,  # noqa: F811
    monkeypatch,
):
    http, calls, _ = native_site
    monkeypatch.setattr(
        configuration, "collector", lambda *a, **kw: deep.NativeCollector(http=http)
    )
    owner = m.User.objects.create(id="reuse-owner", email="retry-source@example.test")
    project, run, _ = terminal(owner)
    state = json.loads(run.researchState)
    state.pop("snapshotId")
    state["sourceIds"] = ["hackernews"]
    run.researchState, run.status, run.currentStage = (
        stringify(state),
        "failed",
        "executing",
    )
    run.save(update_fields=["researchState", "status", "currentStage"])
    plan_row = m.ResearchPlan.objects.get(runId=run, revision=1)
    plan = json.loads(plan_row.data)
    plan["sourceIds"] = ["hackernews"]
    plan_row.data = stringify(plan)
    plan_row.save(update_fields=["data"])
    spec = {
        "id": "old-source",
        "kind": "discover",
        "sourceId": "hackernews",
        "language": "en",
        "query": "research workflow",
        "hypothesisIds": ["h1"],
        "rationale": "Review original accounts",
    }
    task = m.ResearchTask.objects.create(
        runId=run,
        revision=1,
        round=1,
        taskKey="old-source-key",
        spec=stringify(spec),
        status="failed",
        attempts=3,
        result='{"status":"failed","error":"prior unavailable"}',
    )
    body = command(run, retry_failed=True)
    foreground.resume(owner.pk, project.pk, run.pk, body)
    foreground.resume(owner.pk, project.pk, run.pk, body)
    task.refresh_from_db()
    assert task.status == "pending" and task.attempts == 3
    assert task.result == '{"status":"failed","error":"prior unavailable"}'
    run.refresh_from_db()
    assert json.loads(run.researchState)["pythonSourceRetryWindows"] == {task.pk: 6}
    assert (
        m.ResearchMemoryAudit.objects.filter(
            targetId=run.pk, action="research_source_retry_requested"
        ).count()
        == 1
    )
    advance = command(run)
    foreground.advance(owner.pk, project.pk, run.pk, advance)
    foreground.advance(owner.pk, project.pk, run.pk, advance)
    task.refresh_from_db()
    assert task.status == "completed" and task.attempts == 4
    assert len(calls) == 1
    assert m.ResearchUsage.objects.filter(runId=run).count() == 1
