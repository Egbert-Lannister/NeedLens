"""Versioned status stays small, current and owner-scoped as records grow."""

import json
import uuid
from datetime import timedelta

import pytest
from django.db import connection
from django.test.utils import CaptureQueriesContext
from django.utils import timezone

from need2code.agent_runs import services, status
from need2code.agent_runs.models import (
    AgentRunJob,
    OwnerAccessClock,
    RunReadClock,
    WorkerHeartbeat,
)
from need2code.core import models as m
from need2code.research import insights, reads
from need2code.research.identity import stringify

pytestmark = pytest.mark.django_db


def setup_run(client, *, mode="worker"):
    owner = m.User.objects.create(email=f"status-{uuid.uuid4().hex}@example.invalid")
    project = m.Project.objects.create(
        userId=owner, title="Status project", ideaDescription="Original objective"
    )
    client.force_login(owner)
    run_id = services.create(
        owner.pk,
        project.pk,
        {
            "idempotencyKey": uuid.uuid4().hex,
            "source_ids": ["hackernews"],
            "execution_mode": mode,
        },
    )
    run = m.ValidationRun.objects.get(pk=run_id)
    url = f"/api/projects/{project.pk}/agent/runs/{run_id}/status"
    return owner, project, run, url


@pytest.mark.parametrize("clock_model", [RunReadClock, OwnerAccessClock])
def test_missing_read_clock_revokes_cached_content_without_repairing_on_get(
    client, clock_model
):
    owner, project, run, url = setup_run(client)
    before = client.get(url)
    assert before.status_code == 200
    clock_pk = run.pk if clock_model is RunReadClock else owner.pk
    clock_model.objects.filter(pk=clock_pk).delete()
    with CaptureQueriesContext(connection) as captured:
        response = client.get(url, HTTP_IF_NONE_MATCH=before["ETag"])
    assert response.status_code == 410
    assert "READ_VERSION_UNAVAILABLE" in response.content.decode()
    assert not any(
        item["sql"].lstrip().upper().startswith(("INSERT", "UPDATE", "DELETE"))
        for item in captured
    )
    assert not clock_model.objects.filter(pk=clock_pk).exists()
    content = client.get(
        f"/projects/{project.pk}/research/{run.pk}/content/report",
        HTTP_X_RESEARCH_CONTENT_VERSION=before.json()["content_version"],
    )
    assert content.status_code == 410
    assert "READ_VERSION_UNAVAILABLE" in content.content.decode()


def test_polling_skips_all_bodies_even_with_large_evidence_history_and_ledger(
    client, monkeypatch
):
    _owner, _project, run, url = setup_run(client)
    marker = "sensitive-original-not-in-status-" + "x" * 10000
    m.ResearchEvidence.objects.bulk_create(
        [
            m.ResearchEvidence(
                runId=run,
                revision=1,
                dedupeKey=str(i),
                contentHash="hash",
                independentKey=str(i),
                sourceId="manual",
                kind="manual",
                url="manual:source",
                data=stringify({"text": marker}),
            )
            for i in range(300)
        ]
    )
    m.ResearchUsage.objects.bulk_create(
        [
            m.ResearchUsage(
                runId=run,
                revision=1,
                purpose="analysis",
                model="fixture",
                durationMs=1,
                status="completed",
            )
            for _ in range(500)
        ]
    )
    m.ResearchSnapshot.objects.create(
        runId=run, revision=1, plan="{}", evaluation="{}", evidence="[]", report=marker
    )
    monkeypatch.setattr(
        reads, "run_detail", lambda *a, **kw: pytest.fail("status read loaded evidence")
    )
    monkeypatch.setattr(
        insights, "read", lambda *a, **kw: pytest.fail("status read loaded history")
    )
    with CaptureQueriesContext(connection) as captured:
        response = client.get(url)
    assert response.status_code == 200 and len(response.content) < 2000
    assert b"sensitive-original" not in response.content
    sql = "\n".join(item["sql"] for item in captured)
    assert 'FROM "ResearchEvidence"' not in sql
    assert 'FROM "ResearchUsage"' not in sql
    assert 'FROM "ResearchSnapshot"' not in sql
    assert 'FROM "ResearchMemoryOperation"' not in sql
    assert len(captured) <= 9
    etag = response["ETag"]
    cached = client.get(url, HTTP_IF_NONE_MATCH=etag)
    assert cached.status_code == 304 and not cached.content
    assert "no-store" in cached["Cache-Control"]
    assert client.post(url).status_code == 405
    other = m.User.objects.create(email="status-other@example.invalid")
    client.force_login(other)
    assert client.get(url, HTTP_IF_NONE_MATCH=etag).status_code == 404


def test_child_write_changes_content_token_and_auth_change_invalidates_access_token(
    client,
):
    owner, project, run, url = setup_run(client)
    before = client.get(url).json()
    m.ResearchCorrectionV3.objects.create(
        runId=run.pk,
        revision=1,
        baseSnapshotId="snapshot",
        operationKey="draft",
        data="[]",
    )
    after = client.get(url).json()
    assert before["content_version"] != after["content_version"]
    assert before["access_version"] == after["access_version"]
    doc = m.ResearchDocument.objects.create(
        userId=owner.pk,
        originProjectId=project.pk,
        originKey="status-source",
        sourceUrl="",
        visibility="public",
    )
    m.ResearchDocument.objects.filter(pk=doc.pk).update(deletedAt=timezone.now())
    denied = client.get(url).json()
    assert denied["access_version"] != after["access_version"]
    assert client.get(url, HTTP_IF_NONE_MATCH='"invalid"').status_code == 200


@pytest.mark.parametrize(
    "run_state,job_state,wait,code",
    [
        ("awaiting_plan", "waiting", None, "awaiting_plan"),
        ("awaiting_approval", "waiting", None, "awaiting_approval"),
        ("clarifying", "waiting", None, "clarifying"),
        ("paused", "paused", "budget_exhausted", "budget_exhausted"),
        ("paused", "paused", "user_input", "user_input"),
        ("paused", "paused", "plan_revision", "plan_revision"),
        ("running", "interrupted", None, "interrupted"),
        ("completed", "running", None, "completed"),
        ("cancelled", "running", None, "cancelled"),
    ],
)
def test_state_presentation_prioritizes_saved_gates(
    client, run_state, job_state, wait, code
):
    owner, _project, run, url = setup_run(client)
    state = json.loads(run.researchState)
    if wait:
        state["agentControl"] = {"wait": {"reason": wait}}
    run.status, run.researchState = run_state, stringify(state)
    run.save()
    AgentRunJob.objects.filter(run=run).update(status=job_state)
    value = client.get(url).json()["status"]
    assert value["code"] == code and value["title"] and value["action_label"]
    assert status.list_summaries(owner.pk, [run.pk])[run.pk]["code"] == code


def test_health_does_not_invalidate_body_and_delay_expiry_does(client):
    _owner, _project, run, url = setup_run(client)
    offline = client.get(url).json()
    assert offline["status"]["code"] == "offline"
    heartbeat = WorkerHeartbeat.objects.create(
        state="idle", expires_at=timezone.now() + timedelta(seconds=60)
    )
    online = client.get(url).json()
    assert online["content_version"] == offline["content_version"]
    assert online["status"]["code"] == "queued"
    heartbeat.state = "degraded"
    heartbeat.save()
    assert client.get(url).json()["status"]["code"] == "degraded"
    AgentRunJob.objects.filter(run=run).update(
        available_at=timezone.now() + timedelta(minutes=1)
    )
    waiting = client.get(url).json()
    assert waiting["status"]["code"] == "source_delay" and waiting["refresh_at"]
    AgentRunJob.objects.filter(run=run).update(
        available_at=timezone.now() - timedelta(seconds=1)
    )
    assert client.get(url).json()["content_version"] != waiting["content_version"]


def test_dashboard_batches_attention_states_without_reading_bodies(client, monkeypatch):
    owner, _project, run, _url = setup_run(client)
    run.status = "awaiting_plan"
    run.save()
    for i in range(10):
        item = m.Project.objects.create(userId=owner, title=f"Extra {i}")
        m.ValidationRun.objects.create(
            projectId=item,
            objective="List",
            status="paused",
            researchState='{"revision":1}',
        )
    monkeypatch.setattr(
        reads, "run_detail", lambda *a, **kw: pytest.fail("dashboard read report")
    )
    with CaptureQueriesContext(connection) as queries:
        response = client.get("/dashboard")
    assert response.status_code == 200 and "等待确认计划" in response.content.decode()
    assert b'data-needs-attention="true"' in response.content
    assert len(queries) <= 8
    stranger = m.User.objects.create(email="dashboard-stranger@example.invalid")
    client.force_login(stranger)
    assert b"Status project" not in client.get("/dashboard").content


def test_original_bodies_load_only_on_request_and_recheck_version_and_owner(client):
    _owner, project, run, _url = setup_run(client, mode="foreground")
    text = "original-" + "z" * 20000
    evidence = m.ResearchEvidence.objects.create(
        runId=run,
        revision=1,
        dedupeKey="one",
        contentHash="hash",
        independentKey="one",
        sourceId="manual",
        kind="manual",
        url="manual:one",
        data=stringify(
            {"text": text, "sourceId": "manual", "kind": "manual", "url": "manual:one"}
        ),
    )
    page_url = f"/projects/{project.pk}/research/{run.pk}"
    page = client.get(page_url)
    assert page.status_code == 200 and text not in page.content.decode()
    token = page.context["live_status"]["content_version"]
    lazy = f"{page_url}/content/evidence/{evidence.pk}"
    loaded = client.get(lazy, HTTP_X_RESEARCH_CONTENT_VERSION=token)
    assert loaded.status_code == 200 and text in loaded.content.decode()
    m.ValidationRun.objects.filter(pk=run.pk).update(status="paused")
    assert client.get(lazy, HTTP_X_RESEARCH_CONTENT_VERSION=token).status_code == 409
    stranger = m.User.objects.create(email="lazy-stranger@example.invalid")
    client.force_login(stranger)
    response = client.get(lazy)
    assert response.status_code == 404 and text not in response.content.decode()
