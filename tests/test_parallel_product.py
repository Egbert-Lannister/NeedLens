"""Parallel research configuration and graphs stay within product read boundaries."""

import copy
import json
import os
import uuid
from pathlib import Path
from types import SimpleNamespace

import pytest
from django.template.loader import render_to_string
from playwright.sync_api import expect, sync_playwright

from need2code.core import research_views
from need2code.core.models import Project, User, ValidationRun
from need2code.research.canvas import build_canvas_snapshot, saved_step_metadata


@pytest.fixture
def project(client, db):
    owner = User.objects.create(
        email=f"parallel-product-{uuid.uuid4().hex}@example.invalid"
    )
    client.force_login(owner)
    return Project.objects.create(
        userId=owner, title="Parallel research", ideaDescription="Research workflows"
    )


def create_form(**changes):
    return {
        "objective": "Keep the approved research purpose",
        "input_kind": "question",
        "source_ids": ["github"],
        "execution_mode": "worker",
        "orchestration_mode": "agent",
        "agent_budget_actions": "100",
        "agent_budget_model_calls": "100",
        "agent_budget_source_pages": "100",
        "operation_key": uuid.uuid4().hex,
        **changes,
    }


@pytest.mark.parametrize("parallelism", ["1", "2", "3", "4"])
@pytest.mark.parametrize("mode", ["foreground", "worker"])
def test_form_sends_parallelism_without_changing_strategy_or_execution(
    project, client, monkeypatch, parallelism, mode
):
    submitted = []

    def create(owner, project_id, body):
        assert owner == project.userId_id and project_id == project.pk
        submitted.append(body)
        return "created-run"

    monkeypatch.setattr(research_views.services, "create", create)
    response = client.post(
        f"/projects/{project.pk}/research/new",
        create_form(agent_parallelism=parallelism, execution_mode=mode),
    )
    assert response.status_code == 302
    assert submitted[0]["agent_parallelism"] == int(parallelism)
    assert submitted[0]["orchestration_mode"] == "agent"
    assert submitted[0]["execution_mode"] == mode
    assert submitted[0]["agent_budgets"] == {
        "actions": 100,
        "model_calls": 100,
        "source_pages": 100,
    }


@pytest.mark.parametrize("invalid", ["", "0", "5", "-1", "1.0", "1e0", "garbage"])
def test_invalid_parallelism_keeps_form_and_does_not_create_run(
    project, client, invalid
):
    response = client.post(
        f"/projects/{project.pk}/research/new", create_form(agent_parallelism=invalid)
    )
    assert response.status_code == 400
    assert response.context["error"] == "INVALID_AGENT_PARALLELISM"
    assert response.context["parallelism_value"] == invalid
    assert "请选择 1–4 个同时工作的研究助手" in response.content.decode()
    assert (
        response.context["form_values"]["objective"]
        == "Keep the approved research purpose"
    )
    assert not ValidationRun.objects.filter(projectId=project).exists()


def test_workflow_ignores_inactive_parallelism_and_old_forms_keep_request_shape(
    project, client, monkeypatch
):
    submitted = []
    monkeypatch.setattr(
        research_views.services,
        "create",
        lambda _owner, _project, body: submitted.append(body) or "created",
    )
    url = f"/projects/{project.pk}/research/new"
    assert (
        client.post(
            url,
            create_form(orchestration_mode="workflow", agent_parallelism="bad draft"),
        ).status_code
        == 302
    )
    assert "agent_parallelism" not in submitted[-1]
    assert "agent_budgets" not in submitted[-1]
    assert client.post(url, create_form()).status_code == 302
    assert "agent_parallelism" not in submitted[-1]


@pytest.mark.parametrize("strategy", ["workflow", "agent"])
def test_source_error_keeps_parallelism_draft(project, client, strategy):
    response = client.post(
        f"/projects/{project.pk}/research/new",
        create_form(source_ids=[], agent_parallelism="4", orchestration_mode=strategy),
    )
    assert response.status_code == 400
    assert response.context["error"] == "SOURCE_SELECTION_REQUIRED"
    assert response.context["parallelism_value"] == "4"
    assert '<option value="4" selected>' in response.content.decode()


def test_creation_defaults_to_one_and_explains_existing_approvals(project, client):
    response = client.get(f"/projects/{project.pk}/research/new")
    assert response.status_code == 200
    assert response.context["parallelism_value"] == "1"
    assert '<option value="1" selected>' in response.content.decode()
    assert "计划与报告仍需你确认" in response.content.decode()


@pytest.mark.browser
@pytest.mark.parametrize("submit_strategy", ["agent", "workflow"])
def test_browser_parallelism_is_active_only_for_agent_and_survives_strategy_switches(
    project, client, submit_strategy
):
    from test_research_create_form import mount, submit

    url = f"/projects/{project.pk}/research/new"
    html = client.get(url).content.decode()
    with sync_playwright() as playwright:
        channel = (
            "msedge"
            if os.name == "nt"
            and Path(
                r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe"
            ).exists()
            else None
        )
        browser = playwright.chromium.launch(headless=True, channel=channel)
        try:
            page = browser.new_page()
            posts = mount(page, html, url)
            form = page.locator("[data-research-create]")
            strategy = form.locator('[name="orchestration_mode"]')
            parallelism = form.locator('select[name="agent_parallelism"]')
            expect(parallelism).to_be_disabled()
            assert form.evaluate(
                "form => new FormData(form).getAll('agent_parallelism')"
            ) == ["1"]
            strategy.select_option("agent")
            expect(parallelism).to_be_enabled()
            expect(parallelism).to_have_value("1")
            parallelism.select_option("4")
            strategy.select_option("workflow")
            expect(parallelism).to_be_disabled()
            assert form.evaluate(
                "form => new FormData(form).getAll('agent_parallelism')"
            ) == ["4"]
            strategy.select_option(submit_strategy)
            expect(parallelism).to_have_value("4")
            if submit_strategy == "workflow":
                for source in form.locator('[name="source_ids"]').all():
                    source.uncheck()
            posted = submit(page, posts)
            assert posted["agent_parallelism"] == ["4"]
            assert posted["orchestration_mode"] == [submit_strategy]
        finally:
            browser.close()
    if submit_strategy == "workflow":
        response = client.post(url, posted)
        assert response.status_code == 400
        assert response.context["error"] == "SOURCE_SELECTION_REQUIRED"
        assert response.context["parallelism_value"] == "4"
        assert '<option value="4" selected>' in response.content.decode()


@pytest.mark.parametrize(
    "run_status,expected",
    [
        ("running", "结果已保存，等待汇总"),
        ("paused", "已暂停"),
        ("cancelled", "已取消"),
    ],
)
def test_subagent_status_distinguishes_saved_response_from_committed_result(
    run_status, expected
):
    html = render_to_string(
        "research/agent_status.html",
        {
            "run": {"status": run_status},
            "agent": {
                "parallelism": 3,
                "limits": {"actions": 100, "model_calls": 100, "source_pages": 100},
                "used": {"actions": 2, "model_calls": 0, "source_pages": 2},
                "subagents": [
                    {
                        "id": "one",
                        "label": "<script>source</script>",
                        "status": "response_saved",
                    },
                    {"id": "two", "label": "Second source", "status": "completed"},
                ],
            },
        },
    )
    assert expected in html
    assert "已提交" in html
    assert "&lt;script&gt;source&lt;/script&gt;" in html
    assert "<script>source</script>" not in html


def row(step_id, sequence, work, *, run_id="run", status="completed"):
    return SimpleNamespace(
        pk=step_id,
        sequence=sequence,
        input=json.dumps(work),
        runId_id=run_id,
        stage="executing",
        status=status,
        retryCount=0,
    )


def batch_rows():
    batch = uuid.uuid4().hex
    parent = {
        "runId": "run",
        "revision": 2,
        "context": {
            "protocol": "research-parallel-v1",
            "parentStepId": "parent",
            "batchId": batch,
        },
    }
    rows = [row("parent", 1, parent)]
    for index in range(2):
        child = {
            "runId": "run",
            "revision": 2,
            "context": {"taskId": f"task-{index}"},
            "delegation": {
                "protocol": "research-subagent-v1",
                "parentStepId": "parent",
                "batchId": batch,
                "index": index,
            },
            "request": {"messages": ["private prompt"]},
        }
        rows.append(row(f"child-{index}", index + 2, child))
    rows.append(row("after", 4, {"runId": "run", "revision": 2, "context": {}}))
    return rows


def test_canvas_projects_parallel_children_then_joins_before_next_step():
    rows = batch_rows()
    steps = saved_step_metadata(rows, 2, set(), {"task-0", "task-1"})
    assert [step.get("parentStepId") for step in steps] == [
        None,
        "parent",
        "parent",
        None,
    ]
    assert "private prompt" not in json.dumps(steps)
    graph = build_canvas_snapshot(
        {
            "id": "run",
            "status": "running",
            "current_stage": "executing",
            "research": {"revision": 2, "canvasSteps": steps},
        }
    )
    edges = {(edge["from"], edge["to"], edge["relation"]) for edge in graph["edges"]}
    assert ("step:parent", "step:child-0", "delegation") in edges
    assert ("step:parent", "step:child-1", "delegation") in edges
    assert ("step:child-0", "step:child-1", "sequence") not in edges
    assert ("step:child-1", "step:child-0", "sequence") not in edges
    assert ("step:child-0", "step:after", "sequence") in edges
    assert ("step:child-1", "step:after", "sequence") in edges
    assert (
        next(node for node in graph["nodes"] if node["id"] == "step:parent")["label"]
        == "并行研究任务"
    )


@pytest.mark.parametrize(
    "change",
    [
        {"runId": "other-run"},
        {"revision": 1},
        {"delegation": {"protocol": "unknown"}},
        {"delegation": {"parentStepId": "missing-parent"}},
        {"delegation": {"batchId": uuid.uuid4().hex}},
        {"delegation": {"index": True}},
        {"delegation": {"index": 4}},
    ],
)
def test_canvas_rejects_invalid_child_relationships(change):
    rows = batch_rows()
    work = json.loads(rows[1].input)
    if "delegation" in change:
        work["delegation"].update(change["delegation"])
    else:
        work.update(change)
    rows[1].input = json.dumps(work)
    steps = saved_step_metadata(rows, 2, set(), set())
    child = next((step for step in steps if step["id"] == "child-0"), {})
    assert "parentStepId" not in child


def test_canvas_requires_same_persisted_run_and_unique_child_indices():
    rows = batch_rows()
    rows[1].runId_id = "different-stored-run"
    steps = saved_step_metadata(rows, 2, set(), set())
    assert "parentStepId" not in steps[1]
    rows = batch_rows()
    work = json.loads(rows[2].input)
    work["delegation"]["index"] = 0
    rows[2].input = json.dumps(work)
    steps = saved_step_metadata(rows, 2, set(), set())
    assert "parentStepId" not in steps[1] and "parentStepId" not in steps[2]


def test_final_artifact_joins_all_children_and_paused_responses_are_not_running():
    rows = batch_rows()[:-1]
    rows[1].status = rows[2].status = "response_saved"
    steps = saved_step_metadata(rows, 2, set(), set())
    snapshot = {
        "id": "run",
        "status": "paused",
        "current_stage": "executing",
        "research": {
            "revision": 2,
            "canvasSteps": steps,
            "artifacts": {"report": "saved report"},
        },
    }
    original = copy.deepcopy(snapshot)
    graph = build_canvas_snapshot(snapshot)
    assert snapshot == original
    nodes = {node["id"]: node for node in graph["nodes"]}
    assert nodes["step:child-0"]["status"] == "paused"
    assert nodes["step:child-1"]["status"] == "paused"
    edges = {(edge["from"], edge["to"], edge["relation"]) for edge in graph["edges"]}
    assert ("step:child-0", "result", "sequence") in edges
    assert ("step:child-1", "result", "sequence") in edges
