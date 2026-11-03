import json
from datetime import timedelta

import pytest
from django.utils import timezone
from test_legacy_revision_execution import command, terminal

from need2code.core import models as m
from need2code.research import foreground, legacy_replanning, model_client
from need2code.research.identity import stringify


@pytest.mark.django_db(transaction=True)
def test_original_replanning_prefers_saved_cursor_and_keeps_retry_deadline(monkeypatch):
    owner = m.User.objects.create(id="reuse-owner", email="continuation@example.test")
    project, run, _ = terminal(owner)
    state = json.loads(run.researchState)
    state.pop("snapshotId")
    run.researchState, run.status, run.currentStage = (
        stringify(state),
        "running",
        "replanning",
    )
    run.save(update_fields=["researchState", "status", "currentStage"])
    not_before = int((timezone.now() + timedelta(minutes=5)).timestamp() * 1000)
    spec = {
        "id": "original-page",
        "kind": "extract",
        "sourceId": "web",
        "language": "en",
        "url": "https://example.test/original",
        "hypothesisIds": ["h1"],
        "rationale": "Collect original accounts",
        "notBefore": not_before,
    }
    cp = m.CollectionCheckpointV3.objects.create(
        runId=run.pk,
        revision=1,
        taskKey="first-window",
        sourceId="web",
        request=stringify(spec),
        state='{"next":"immutable-original-cursor"}',
        pagesRead=3,
    )

    def forbidden(*args, **kwargs):
        pytest.fail("A saved useful checkpoint must not invoke the replanning model")

    monkeypatch.setattr(model_client, "configured_target", forbidden)
    original = legacy_replanning.commit

    def crash(*args):
        original(*args)
        raise RuntimeError("after checkpoint task writes")

    monkeypatch.setattr(legacy_replanning, "commit", crash)
    with pytest.raises(RuntimeError, match="after checkpoint"):
        foreground.advance(owner.pk, project.pk, run.pk, command(run))
    assert not m.ResearchTask.objects.filter(runId=run).exists()
    monkeypatch.setattr(legacy_replanning, "commit", original)
    foreground.resume(owner.pk, project.pk, run.pk, command(run))
    body = command(run)
    foreground.advance(owner.pk, project.pk, run.pk, body)
    foreground.advance(owner.pk, project.pk, run.pk, body)
    task = m.ResearchTask.objects.get(runId=run)
    value = json.loads(task.spec)
    assert value["checkpointId"] == cp.pk and "notBefore" not in value
    assert int(task.nextAttemptAt.timestamp() * 1000) == not_before
    run.refresh_from_db()
    assert (
        run.currentStage == "executing" and json.loads(run.researchState)["round"] == 2
    )
    cp.refresh_from_db()
    assert (
        cp.status == "available"
        and cp.pagesRead == 3
        and cp.state == '{"next":"immutable-original-cursor"}'
    )
