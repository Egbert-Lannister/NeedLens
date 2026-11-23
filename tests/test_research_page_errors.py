"""Research forms retain recoverable input without restarting rejected work."""

import json
import uuid

import pytest
from django.utils.html import escape
from test_plan_commands import plan_fixture

from need2code.agent_runs import services
from need2code.agent_runs.models import AgentRunJob
from need2code.compat import iso_milliseconds
from need2code.core.models import Project, ResearchPlan, User, ValidationRun
from need2code.research import insights
from need2code.research.persistence import ResearchError, next_timestamp
from need2code.sources.catalog import source_catalog

pytestmark = pytest.mark.django_db


@pytest.fixture
def project(client):
    owner = User.objects.create(email=f"page-{uuid.uuid4().hex}@example.invalid")
    client.force_login(owner)
    return Project.objects.create(
        userId=owner, title="Page errors", ideaDescription="Original objective"
    )


def create_run(project, mode="foreground"):
    run_id = services.create(
        project.userId_id,
        project.pk,
        {
            "idempotencyKey": uuid.uuid4().hex,
            "source_ids": ["github"],
            "execution_mode": mode,
        },
    )
    return ValidationRun.objects.get(pk=run_id)


def command(run, **extra):
    return {
        "revision": 1,
        "updated_at": iso_milliseconds(run.updatedAt),
        "operation_key": uuid.uuid4().hex,
        **extra,
    }


def awaiting_plan(project):
    run = create_run(project)
    state = json.loads(run.researchState)
    state["planVersion"] = 1
    run.researchState = json.dumps(state)
    run.status = "awaiting_plan"
    run.save()
    ResearchPlan.objects.create(
        runId=run, revision=1, version=1, data=json.dumps(plan_fixture())
    )
    return run


def test_empty_page_sources_are_rejected_and_selection_can_be_corrected(
    project, client
):
    url = f"/projects/{project.pk}/research/new"
    body = {
        "objective": "Custom <objective>",
        "input_kind": "question",
        "execution_mode": "worker",
        "operation_key": uuid.uuid4().hex,
    }
    response = client.post(url, body)
    assert response.status_code == 400
    assert response.context["error"] == "SOURCE_SELECTION_REQUIRED"
    assert response.context["form_values"]["source_ids"] == []
    assert not ValidationRun.objects.filter(projectId=project).exists()
    assert not AgentRunJob.objects.exists()
    html = response.content.decode()
    assert str(escape(body["objective"])) in html
    assert 'value="question" selected' in html
    assert 'value="worker" selected' in html
    assert "checked" not in html
    assert response.context["operation_key"] == body["operation_key"]

    corrected = {**body, "source_ids": ["github"]}
    assert client.post(url, corrected).status_code == 302
    assert client.post(url, corrected).status_code == 302
    run = ValidationRun.objects.get(projectId=project)
    assert run.objective == body["objective"]
    assert json.loads(run.researchState)["sourceIds"] == ["github"]
    assert AgentRunJob.objects.get(run=run).status == "queued"


def test_active_run_error_retains_all_creation_fields(project, client):
    create_run(project)
    body = {
        "objective": "Another objective",
        "input_kind": "question",
        "execution_mode": "worker",
        "source_ids": ["github", "reddit"],
        "operation_key": uuid.uuid4().hex,
    }
    response = client.post(f"/projects/{project.pk}/research/new", body)
    assert response.status_code == 409
    assert response.context["error"] == "ACTIVE_RUN"
    assert response.context["form_values"] == {
        key: value for key, value in body.items() if key != "operation_key"
    }
    html = response.content.decode()
    assert 'value="github" checked' in html
    assert 'value="reddit" checked' in html
    assert 'value="hackernews" checked' not in html
    assert response.context["operation_key"] == body["operation_key"]


def test_api_empty_sources_keep_existing_default(project, client):
    response = client.post(
        f"/api/projects/{project.pk}/agent/runs",
        {"idempotencyKey": uuid.uuid4().hex, "source_ids": []},
        content_type="application/json",
    )
    assert response.status_code == 201
    run = ValidationRun.objects.get(projectId=project)
    assert json.loads(run.researchState)["sourceIds"] == [
        source["id"] for source in source_catalog()
    ]


@pytest.mark.parametrize("invalid_plan", ['{"objective":"Edited", BROKEN', "{}"])
def test_rejected_plan_retains_snapshot_draft_and_retry_identity(
    project, client, invalid_plan
):
    run = awaiting_plan(project)
    url = f"/projects/{project.pk}/research/{run.pk}"
    body = command(run, action="plan", plan=invalid_plan)
    response = client.post(url, body)
    assert response.status_code == 400
    assert response.context["run"]["id"] == run.pk
    assert response.context["plan_json"] == invalid_plan
    assert response.context["operation_key"] == body["operation_key"]
    html = response.content.decode()
    assert "research-plan-json" in html
    assert "data-research-refresh" in html
    assert str(escape(invalid_plan)) in html
    assert "data-advance-form" not in html
    assert ResearchPlan.objects.filter(runId=run).count() == 1

    corrected = {
        **body,
        "plan": json.dumps({**plan_fixture(), "objective": "Corrected objective"}),
    }
    assert client.post(url, corrected).status_code == 302
    assert client.post(url, corrected).status_code == 302
    assert ResearchPlan.objects.filter(runId=run).count() == 2
    run.refresh_from_db()
    assert run.objective == "Corrected objective"


def test_stale_plan_keeps_original_concurrency_token(project, client):
    run = awaiting_plan(project)
    body = command(run, action="plan", plan=json.dumps(plan_fixture()))
    run.updatedAt = next_timestamp(run.updatedAt)
    run.save(update_fields=["updatedAt"])
    response = client.post(f"/projects/{project.pk}/research/{run.pk}", body)
    assert response.status_code == 409
    assert response.context["error"] == "STALE_RESEARCH"
    assert response.context["run"]["updated_at"] == iso_milliseconds(run.updatedAt)
    assert response.context["plan_json"] == body["plan"]
    html = response.content.decode()
    plan_form = html.rsplit('name="action" value="plan"', 1)[1]
    assert f'name="updated_at" value="{body["updated_at"]}"' in plan_form
    assert (
        client.post(f"/projects/{project.pk}/research/{run.pk}", body).status_code
        == 409
    )
    assert ResearchPlan.objects.filter(runId=run).count() == 1


def test_plan_draft_remains_readable_when_current_state_no_longer_allows_edits(
    project, client
):
    run = awaiting_plan(project)
    body = command(run, action="plan", plan='{"objective":"My unsaved change"}')
    run.status = "running"
    run.save(update_fields=["status"])
    response = client.post(f"/projects/{project.pk}/research/{run.pk}", body)
    assert response.status_code == 409
    assert response.context["error"] == "INVALID_STATE"
    html = response.content.decode()
    assert str(escape(body["plan"])) in html
    assert "research-plan-json" not in html
    assert "data-advance-form" not in html
    assert ResearchPlan.objects.filter(runId=run).count() == 1


@pytest.mark.parametrize("mode", ["foreground", "worker"])
def test_rejected_command_keeps_controls_without_automatic_progress(
    project, client, mode
):
    run = create_run(project, mode)
    response = client.post(
        f"/projects/{project.pk}/research/{run.pk}",
        command(run, action="pause", revision="invalid"),
    )
    assert response.status_code == 400
    html = response.content.decode()
    assert 'name="action" value="pause"' in html
    assert "data-research-refresh" in html
    assert "data-advance-form" not in html
    assert 'data-worker-active="true"' not in html
    run.refresh_from_db()
    assert run.status == "running"


def test_failed_read_never_renders_partially_loaded_research(
    project, client, monkeypatch
):
    run = create_run(project)

    def denied(*args):
        raise ResearchError("SOURCE_PURGED", 410)

    monkeypatch.setattr(insights, "read", denied)
    response = client.get(f"/projects/{project.pk}/research/{run.pk}")
    assert response.status_code == 410
    assert response.context["run"] is None
    assert run.objective not in response.content.decode()


def test_foreign_run_error_does_not_expose_snapshot_or_posted_draft(project, client):
    run = awaiting_plan(project)
    other = User.objects.create(email="other-page@example.invalid")
    client.force_login(other)
    response = client.post(
        f"/projects/{project.pk}/research/{run.pk}",
        command(run, action="plan", plan="private draft"),
    )
    assert response.status_code == 404
    assert response.context["run"] is None
    assert response.context["submitted"] is None
    html = response.content.decode()
    assert run.objective not in html
    assert "private draft" not in html
    assert "research-plan-json" not in html


def test_rejected_clarification_keeps_answers(project, client):
    run = create_run(project)
    state = json.loads(run.researchState)
    state["questions"] = [{"id": "audience", "question": "Who is this for?"}]
    run.researchState = json.dumps(state)
    run.status = "clarifying"
    run.save()
    body = command(
        run,
        action="clarify",
        revision="invalid",
        answer_audience="Researchers <and> developers",
        message="Preserve my notes",
    )
    response = client.post(f"/projects/{project.pk}/research/{run.pk}", body)
    assert response.status_code == 400
    html = response.content.decode()
    assert str(escape(body["answer_audience"])) in html
    assert body["message"] in html
    run.refresh_from_db()
    assert json.loads(run.researchState)["answers"] == {}
