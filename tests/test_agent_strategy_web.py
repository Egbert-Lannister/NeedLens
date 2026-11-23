"""Strategy selection, public agent state, human gates and budget HTTP commands."""

import json
import uuid
from datetime import timedelta

import pytest
from django.test import Client
from django.utils import timezone

from need2code.agent_runs import services
from need2code.agent_runs.models import AgentRunJob
from need2code.compat import iso_milliseconds
from need2code.core.models import Project, User, ValidationRun
from need2code.research import agent_policy

pytestmark = pytest.mark.django_db


@pytest.fixture
def project(client):
    owner = User.objects.create(email=f"strategy-{uuid.uuid4().hex}@example.invalid")
    client.force_login(owner)
    return Project.objects.create(
        userId=owner, title="Strategy selection", ideaDescription="Research evidence"
    )


def create(project, *, mode="foreground", strategy="agent"):
    run_id = services.create(
        project.userId_id,
        project.pk,
        {
            "idempotencyKey": uuid.uuid4().hex,
            "source_ids": ["github"],
            "execution_mode": mode,
            "orchestration_mode": strategy,
        },
    )
    return ValidationRun.objects.get(pk=run_id)


def envelope(run, **extra):
    return {
        "expectedRevision": 1,
        "expectedUpdatedAt": iso_milliseconds(run.updatedAt),
        "idempotencyKey": uuid.uuid4().hex,
        **extra,
    }


@pytest.mark.parametrize("strategy", ["workflow", "agent"])
@pytest.mark.parametrize("mode", ["foreground", "worker"])
def test_strategy_and_execution_mode_are_independent(project, client, strategy, mode):
    response = client.post(
        f"/api/projects/{project.pk}/agent/runs",
        {
            "idempotencyKey": uuid.uuid4().hex,
            "source_ids": ["github"],
            "execution_mode": mode,
            "orchestration_mode": strategy,
        },
        content_type="application/json",
    )
    assert response.status_code == 201, response.content
    data = response.json()
    assert data["execution"]["mode"] == mode
    run = ValidationRun.objects.get(pk=data["run"]["id"])
    state = json.loads(run.researchState)
    if strategy == "agent":
        assert state["orchestrationProtocol"] == "research-agent-v1"
        agent = data["run"]["research"]["agent"]
        assert agent["mode"] == "agent"
        assert agent["limits"] == {
            "actions": 100,
            "model_calls": 100,
            "source_pages": 100,
        }
        assert agent["used"] == {"actions": 0, "model_calls": 0, "source_pages": 0}
    else:
        assert "orchestrationProtocol" not in state
        assert data["run"]["research"]["agent"] is None


def test_default_api_creation_preserves_workflow_behavior(project, client):
    response = client.post(
        f"/api/projects/{project.pk}/agent/runs",
        {"idempotencyKey": uuid.uuid4().hex, "source_ids": ["github"]},
        content_type="application/json",
    )
    assert response.status_code == 201
    assert response.json()["run"]["research"]["agent"] is None


@pytest.mark.parametrize("bad", ["unknown", None, [], 2])
def test_invalid_strategy_does_not_create_run(project, client, bad):
    response = client.post(
        f"/api/projects/{project.pk}/agent/runs",
        {
            "idempotencyKey": uuid.uuid4().hex,
            "source_ids": ["github"],
            "orchestration_mode": bad,
        },
        content_type="application/json",
    )
    assert response.status_code == 400
    assert not ValidationRun.objects.filter(projectId=project).exists()


def test_creation_page_retains_strategy_and_budget_then_creates_exact_limits(
    project, client
):
    url = f"/projects/{project.pk}/research/new"
    body = {
        "objective": "My objective",
        "input_kind": "question",
        "execution_mode": "worker",
        "orchestration_mode": "agent",
        "agent_budget_actions": "12",
        "agent_budget_model_calls": "34",
        "agent_budget_source_pages": "56",
        "operation_key": uuid.uuid4().hex,
    }
    response = client.post(url, body)
    assert response.status_code == 400
    assert 'value="agent" selected' in response.content.decode()
    assert response.context["strategy_values"] == {
        "orchestration_mode": "agent",
        "actions": "12",
        "model_calls": "34",
        "source_pages": "56",
    }
    assert response.context["operation_key"] == body["operation_key"]
    corrected = {**body, "source_ids": ["github"]}
    assert client.post(url, corrected).status_code == 302
    assert client.post(url, corrected).status_code == 302
    run = ValidationRun.objects.get(projectId=project)
    assert json.loads(run.researchState)["agentControl"]["limits"] == {
        "actions": 12,
        "model_calls": 34,
        "source_pages": 56,
    }
    assert AgentRunJob.objects.get(run=run).status == "queued"


def test_creation_page_rejects_noninteger_budget_without_losing_input(project, client):
    response = client.post(
        f"/projects/{project.pk}/research/new",
        {
            "objective": "Keep this objective",
            "source_ids": ["github"],
            "orchestration_mode": "agent",
            "agent_budget_actions": "1.5",
            "operation_key": uuid.uuid4().hex,
        },
    )
    assert response.status_code == 400
    assert response.context["strategy_values"]["actions"] == "1.5"
    assert "Keep this objective" in response.content.decode()
    assert not ValidationRun.objects.filter(projectId=project).exists()


def projection(*, wait=None):
    return {
        "protocol": "research-agent-v1",
        "mode": "agent",
        "limits": {"actions": 100, "model_calls": 100, "source_pages": 100},
        "used": {"actions": 7, "model_calls": 9, "source_pages": 3},
        "current_action": {
            "label": "Inspect approved evidence",
            "summary": "Check the unresolved audience gap",
            "gap_ids": ["gap-audience"],
        },
        "last_receipt": {
            "label": "Read original evidence",
            "summary": "One original source was recorded",
            "status": "completed",
            "gap_ids": ["gap-audience"],
        },
        "wait": wait,
    }


@pytest.mark.parametrize("reason", ["user_input", "plan_revision"])
def test_human_gate_requires_explicit_new_revision(
    project, client, monkeypatch, reason
):
    run = create(project)
    run.status = "paused"
    run.save(update_fields=["status"])
    monkeypatch.setattr(
        agent_policy,
        "public_state",
        lambda *_: projection(
            wait={"reason": reason, "message": "Need original notes", "gap_ids": ["g1"]}
        ),
    )
    response = client.get(f"/projects/{project.pk}/research/{run.pk}")
    assert response.status_code == 200
    html = response.content.decode()
    assert "data-agent-input" in html
    assert 'name="research_again" value="true"' in html
    assert "Need original notes" in html
    assert "data-advance-form" not in html
    assert "核对检查点并恢复" not in html
    assert "7/100" in html and "9/100" in html and "3/100" in html
    assert (
        'rows="5" required' in html
        if reason == "user_input"
        else 'rows="5" required' not in html
    )


@pytest.mark.parametrize("mode", ["foreground", "worker"])
def test_source_delay_uses_get_refresh_until_ready(project, client, monkeypatch, mode):
    run = create(project, mode=mode)
    wake = timezone.now() + timedelta(seconds=30)
    view = projection(
        wait={"reason": "source_delay", "wake_at": iso_milliseconds(wake)}
    )
    monkeypatch.setattr(agent_policy, "public_state", lambda *_: view)
    url = f"/projects/{project.pk}/research/{run.pk}"
    response = client.get(url)
    html = response.content.decode()
    assert "data-advance-form" not in html
    if mode == "foreground":
        assert 'data-research-wake-at="' in html
    else:
        assert 'data-worker-active="true"' in html
        assert 'data-research-wake-at="' not in html
    view["wait"]["wake_at"] = iso_milliseconds(timezone.now() - timedelta(seconds=1))
    ready = client.get(url, HTTP_HX_REQUEST="true").content.decode()
    assert ("data-advance-form" in ready) is (mode == "foreground")
    assert 'data-research-wake-at="' not in ready


def test_error_page_never_starts_delayed_refresh(project, client, monkeypatch):
    run = create(project)
    monkeypatch.setattr(
        agent_policy,
        "public_state",
        lambda *_: projection(
            wait={
                "reason": "source_delay",
                "wake_at": iso_milliseconds(timezone.now() + timedelta(seconds=30)),
            }
        ),
    )
    response = client.post(
        f"/projects/{project.pk}/research/{run.pk}",
        {"action": "pause", "revision": "invalid", "operation_key": uuid.uuid4().hex},
    )
    assert response.status_code == 400
    html = response.content.decode()
    assert "data-advance-form" not in html
    assert 'data-research-wake-at="' not in html


def test_budget_api_and_page_preserve_cas_idempotency_and_owner_boundary(
    project, client
):
    run = create(project)
    state = json.loads(run.researchState)
    state["agentControl"]["wait"] = {"reason": "budget_exhausted"}
    run.researchState = json.dumps(state)
    run.status = "paused"
    run.save()
    url = f"/api/projects/{project.pk}/agent/runs/{run.pk}/budget"
    assert client.get(url).status_code == 405
    body = envelope(
        run, agent_budgets={"actions": 200, "model_calls": 100, "source_pages": 100}
    )
    response = client.post(url, body, content_type="application/json")
    assert response.status_code == 200, response.content
    assert response.json()["run"]["research"]["agent"]["limits"]["actions"] == 200
    assert client.post(url, body, content_type="application/json").status_code == 200
    stale = {**body, "idempotencyKey": uuid.uuid4().hex}
    assert client.post(url, stale, content_type="application/json").status_code == 409
    run.refresh_from_db()
    page_body = {
        "action": "agent-budget",
        "revision": 1,
        "updated_at": iso_milliseconds(run.updatedAt),
        "operation_key": uuid.uuid4().hex,
        "agent_budget_actions": "200",
        "agent_budget_model_calls": "150",
        "agent_budget_source_pages": "100",
    }
    assert (
        client.post(f"/projects/{project.pk}/research/{run.pk}", page_body).status_code
        == 302
    )
    run.refresh_from_db()
    assert json.loads(run.researchState)["agentControl"]["limits"]["model_calls"] == 150
    foreign = User.objects.create(email="foreign-strategy@example.invalid")
    client.force_login(foreign)
    assert client.post(url, body, content_type="application/json").status_code == 404


def test_budget_endpoint_requires_csrf(project):
    run = create(project)
    client = Client(enforce_csrf_checks=True)
    client.force_login(project.userId)
    response = client.post(
        f"/api/projects/{project.pk}/agent/runs/{run.pk}/budget",
        envelope(
            run, agent_budgets={"actions": 200, "model_calls": 100, "source_pages": 100}
        ),
        content_type="application/json",
    )
    assert response.status_code == 403
