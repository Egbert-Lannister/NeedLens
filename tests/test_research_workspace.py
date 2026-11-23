"""Research UI consumes bounded saved projections, never transcripts or guessed results."""

import json
import uuid

import pytest

from need2code.agent_runs import services
from need2code.core import models as m
from need2code.core.research_views import structured_plan
from need2code.research import workspace_view
from need2code.research.canvas import build_canvas_snapshot

pytestmark = pytest.mark.django_db


def setup_run(client):
    user = m.User.objects.create(email=f"workspace-{uuid.uuid4().hex}@example.invalid")
    project = m.Project.objects.create(
        userId=user, title="Research", ideaDescription="Question"
    )
    client.force_login(user)
    run_id = services.create(
        user.pk,
        project.pk,
        {
            "source_ids": ["hackernews"],
            "execution_mode": "worker",
            "idempotencyKey": uuid.uuid4().hex,
        },
    )
    return user, project, m.ValidationRun.objects.get(pk=run_id)


def add_step(
    run, seq, *, revision=1, tool="research_analysis", secret="private prompt"
):
    return m.AgentStep.objects.create(
        runId=run,
        sequence=seq,
        stage="analyzing",
        tool=tool,
        status="completed",
        input=json.dumps(
            {
                "runId": run.pk,
                "revision": revision,
                "request": {"prompt": secret},
                "context": {
                    "phase": "semantic",
                    "materials": [{"id": "e1", "text": secret}],
                    "claim": {"evidenceIds": ["e1", "e2"]},
                },
            }
        ),
        output=secret,
    )


def test_sql_metadata_filters_revision_and_never_hydrates_body(client):
    _, _, run = setup_run(client)
    add_step(run, 1, revision=2)
    add_step(run, 2, secret="SECRET" * 250000)
    add_step(run, 3, tool="research_context_projection")
    rows, cursor = workspace_view.step_page(run.pk, 1)
    assert [row.sequence for row in rows] == [2]
    assert cursor is None
    assert len(rows[0].input) < 1500
    assert "SECRET" not in rows[0].input
    assert set(json.loads(rows[0].input)["context"]["evidenceIds"]) == {"e1", "e2"}


def test_step_timeline_is_persistent_bounded_and_paginated(client):
    _, project, run = setup_run(client)
    # Existing intake step may occupy sequence 1; use a distinct window.
    for seq in range(10, 46):
        add_step(run, seq)
    first, cursor = workspace_view.step_page(run.pk, 1, limit=30)
    second, next_cursor = workspace_view.step_page(run.pk, 1, before=cursor, limit=30)
    assert len(first) == 30
    assert not {r.pk for r in first}.intersection(r.pk for r in second)
    assert next_cursor is None
    url = f"/projects/{project.pk}/research/{run.pk}/content/events"
    page = client.get(url)
    assert page.status_code == 200
    assert "private prompt" not in page.content.decode()
    assert "更早的步骤" in page.content.decode()
    assert client.get(url).content == page.content
    assert client.get(url + "?before=bad").status_code == 400


def test_workspace_preserves_different_market_findings():
    detail = {
        "research": {
            "revision": 1,
            "plan": {
                "hypotheses": [
                    {"id": "h", "question": "Who needs this?", "importance": "core"}
                ]
            },
        }
    }
    model = workspace_view.build(
        detail,
        {
            "conclusions": [
                {
                    "hypothesisId": "h",
                    "language": "en",
                    "region": "US",
                    "status": "sufficient",
                },
                {
                    "hypothesisId": "h",
                    "language": "zh",
                    "region": "CN",
                    "status": "insufficient",
                },
            ]
        },
    )
    assert [s["status"] for s in model["questions"][0]["scopes"]] == [
        "sufficient",
        "insufficient",
    ]
    detail["research"]["contentBlock"] = "revoked"
    assert workspace_view.build(detail)["questions"] == []


def test_structured_plan_retains_unedited_scope_and_nested_controls():
    plan = {
        "objective": "old",
        "targetUsers": "teams",
        "sourceIds": ["hackernews"],
        "tasks": [{"sourceId": "hackernews", "query": "approved query"}],
        "hypotheses": [
            {
                "id": "h",
                "question": "old?",
                "importance": "core",
                "requiresDirectFeedback": True,
            }
        ],
        "autonomy": {
            "protocol": "research-autonomy-v1",
            "maxDerivedQueries": 12,
            "maxMissionSegments": 8,
            "maxEmbeddingCalls": 100,
        },
    }
    changed = structured_plan(
        {
            "plan_objective": "new",
            "plan_question_0": "new?",
            "plan_maxMissionSegments": "4",
        },
        plan,
    )
    assert changed["tasks"] == plan["tasks"]
    assert changed["sourceIds"] == plan["sourceIds"]
    assert changed["hypotheses"][0]["requiresDirectFeedback"] is True
    assert changed["autonomy"]["maxMissionSegments"] == 4
    assert plan["objective"] == "old"


def test_large_canvas_is_bounded_and_explicit_about_folded_materials():
    detail = {
        "id": "run",
        "research": {
            "revision": 1,
            "evidence": [
                {
                    "id": f"e{i}",
                    "kind": "original",
                    "text": "material",
                    "hypothesisIds": ["h"],
                }
                for i in range(1000)
            ],
        },
        "status": "completed",
    }
    graph = build_canvas_snapshot(detail)
    assert len([n for n in graph["nodes"] if n["kind"] == "evidence"]) == 80
    assert graph["window"]["omitted_evidence"] == 920
    assert len(json.dumps(graph)) < 100000


def test_panels_enforce_owner_and_version_without_model_calls(client):
    _, project, run = setup_run(client)
    url = f"/projects/{project.pk}/research/{run.pk}/content/events"
    stale = client.get(url, HTTP_X_RESEARCH_CONTENT_VERSION="old")
    assert stale.status_code == 409
    other = m.User.objects.create(email=f"other-{uuid.uuid4().hex}@example.invalid")
    client.force_login(other)
    assert client.get(url).status_code == 404


def test_question_view_precedes_canvas_and_legacy_empty_records_are_honest(client):
    _, project, run = setup_run(client)
    page = client.get(f"/projects/{project.pk}/research/{run.pk}")
    text = page.content.decode()
    assert page.status_code == 200
    assert text.index('id="research-question-view"') < text.index(
        'id="idea-live-engine"'
    )
    assert "画布动态" in text
    assert "持久调查记录" in text
    quality = client.get(f"/projects/{project.pk}/research/{run.pk}/content/quality")
    assert quality.status_code == 200
    assert "尚无单步收益收据" in quality.content.decode()


def test_embedding_settings_form_accepts_keyless_local_service_and_preserves_secret(
    client, monkeypatch
):
    from need2code.core.embedding_models import EmbeddingSettings
    from need2code.credentials import decrypt_secret

    monkeypatch.setenv("CREDENTIALS_ENCRYPTION_KEY", "synthetic-settings-test-key")
    owner, _, _ = setup_run(client)
    data = {
        "embedding_base_url": "http://localhost:8123/v1",
        "embedding_model": "local",
        "embedding_version": "revision-2",
        "embedding_query_prefix": "query: ",
        "embedding_document_prefix": "passage: ",
        "embedding_batch_size": "8",
    }
    assert (
        client.post("/settings", {**data, "embedding_api_key": ""}).status_code == 200
    )
    setting = EmbeddingSettings.objects.get(user=owner)
    assert setting.base_url == data["embedding_base_url"]
    assert (
        setting.version,
        setting.query_prefix,
        setting.document_prefix,
        setting.batch_size,
    ) == ("revision-2", "query: ", "passage: ", 8)
    assert not setting.api_key

    invalid = client.post("/settings", {**data, "embedding_batch_size": "bad"})
    assert "每批文本数须为" in invalid.content.decode()
    setting.refresh_from_db()
    assert setting.batch_size == 8
    client.post("/settings", {**data, "embedding_api_key": "private-test-key"})
    response = client.post("/settings", {**data, "embedding_api_key": ""})
    setting.refresh_from_db()
    assert decrypt_secret(setting.api_key) == "private-test-key"
    assert "private-test-key" not in response.content.decode()
    client.post("/settings", {**data, "clear_embedding_api_key": "on"})
    setting.refresh_from_db()
    assert not setting.api_key


def test_working_memory_endpoint_binds_current_snapshot_and_retains_read_permissions(
    client,
):
    _, project, run = setup_run(client)
    url = f"/projects/{project.pk}/research/{run.pk}/content/memory"
    assert client.get(url).status_code == 200
    stale = client.get(url + "?memory_hash=expired")
    assert stale.status_code == 409
    assert "本轮材料或授权范围已变化" in stale.content.decode()


def test_new_research_form_enables_real_problem_runtime_and_read_panels(client):
    owner, _, _ = setup_run(client)
    project = m.Project.objects.create(
        userId=owner, title="New inquiry", ideaDescription="Question"
    )
    response = client.post(
        f"/projects/{project.pk}/research/new",
        {
            "objective": "Investigate a saved question",
            "input_kind": "question",
            "source_ids": ["hackernews"],
            "execution_mode": "worker",
            "orchestration_mode": "agent",
            "agent_runtime": "tools",
            "agent_research": "true",
            "agent_parallelism": "2",
            "agent_budget_actions": "100",
            "agent_budget_model_calls": "100",
            "agent_budget_source_pages": "100",
            "operation_key": uuid.uuid4().hex,
        },
    )
    assert response.status_code == 302
    run = m.ValidationRun.objects.get(pk=response["Location"].rsplit("/", 1)[-1])
    assert json.loads(run.researchState)["inquiryProtocol"] == "research-inquiries-v1"
    page = client.get(response["Location"])
    assert page.status_code == 200
    for section in ("retrieval", "context"):
        panel = client.get(response["Location"] + "/content/" + section)
        assert panel.status_code == 200
        assert "private prompt" not in panel.content.decode()


def test_memory_panel_renders_findings_without_inventing_status_fields():
    from django.template.loader import render_to_string

    html = render_to_string(
        "research/content.html",
        {
            "section": "memory",
            "project_id": "p",
            "run_id": "r",
            "panel": {
                "complete": True,
                "memory_hash": "hash",
                "entries": [
                    {
                        "id": "finding:1",
                        "kind": "finding",
                        "hypothesis_id": "h",
                        "statement": "A reviewed observation.",
                        "original": {
                            "evidence_id": "e",
                            "content_sha256": "original-hash",
                        },
                    },
                    {
                        "id": "conflict:1",
                        "kind": "conflict",
                        "hypothesis_id": "h",
                        "status": "support_and_oppose_unresolved",
                        "support_count": 1,
                        "oppose_count": 2,
                    },
                ],
            },
        },
    )
    assert "A reviewed observation." in html
    assert "1 / 2" in html
    assert "/content/evidence/e" in html


def test_embedding_probe_route_is_explicit_and_uses_owner_and_request_key(
    client, monkeypatch
):
    from need2code.research import embedding_probe

    owner, _, _ = setup_run(client)
    calls = []

    def execute(owner_id, operation_key):
        calls.append((owner_id, operation_key))
        return {
            "status": "response",
            "dimensions": 16,
            "usage": {"total_tokens": 4},
            "estimated_cost_usd": None,
        }

    monkeypatch.setattr(embedding_probe, "execute", execute)
    page = client.get("/settings")
    assert "data-embedding-probe" in page.content.decode()
    assert calls == []
    assert client.get("/api/settings/embedding-probe").status_code == 405
    response = client.post(
        "/api/settings/embedding-probe",
        data=json.dumps({"idempotencyKey": "synthetic-probe-key"}),
        content_type="application/json",
    )
    assert response.status_code == 200
    assert response.json()["probe"]["dimensions"] == 16
    assert calls == [(owner.pk, "synthetic-probe-key")]


@pytest.mark.parametrize(
    "state,label",
    [
        ("pending", "等待建立"),
        ("building", "正在建立"),
        ("ready", "已就绪"),
        ("degraded", "已降级"),
    ],
)
def test_retrieval_panel_displays_current_index_progress_separately_from_queries(
    state, label
):
    from django.template.loader import render_to_string

    html = render_to_string(
        "research/content.html",
        {
            "section": "retrieval",
            "panel": {
                "index": {
                    "status": state,
                    "required_chunks": 8,
                    "indexed_chunks": 3,
                    "reason": "recorded_limit",
                },
                "entries": [],
            },
        },
    )
    assert label in html
    assert "3 / 8" in html
    assert "recorded_limit" in html
    assert "此版本尚无有效检索收据" in html


def test_retrieval_panel_does_not_infer_index_readiness_for_old_runs():
    from django.template.loader import render_to_string

    html = render_to_string(
        "research/content.html",
        {"section": "retrieval", "panel": {"index": None, "entries": []}},
    )
    assert "不推断索引已就绪" in html
    assert "data-index-chunks" not in html
