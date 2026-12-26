import copy
import json
import uuid
from datetime import timedelta

import pytest
from django.test import Client, override_settings
from django.utils import timezone

from need2code.compat import iso_milliseconds
from need2code.core.models import (
    Project,
    ResearchMemoryOperation,
    ResearchPlan,
    User,
    ValidationRun,
)
from need2code.research.persistence import ResearchError
from need2code.research.plans import parse_plan, task_key
from need2code.research.request import mutation_identity


def plan_fixture():
    return {
        "objective": "Research a question",
        "targetUsers": "Developers",
        "markets": [{"language": "en", "priority": 1}],
        "hypotheses": [
            {
                "id": "h1",
                "question": "What is painful?",
                "importance": "core",
                "requiresDirectFeedback": True,
            },
            {
                "id": "h2",
                "question": "What works well?",
                "importance": "supporting",
                "requiresDirectFeedback": False,
            },
        ],
        "sourceIds": ["github"],
        "tasks": [
            {
                "id": "t1",
                "kind": "discover",
                "sourceId": "github",
                "query": "Manual  imports",
                "language": "en",
                "hypothesisIds": ["h1"],
                "rationale": "Find accounts",
                "intent": "context",
            }
        ],
        "assumptions": ["Audience provisional"],
    }


@pytest.fixture
def owner():
    with override_settings(ALLOWED_HOSTS=["testserver"]):
        user = User.objects.create(
            email=uuid.uuid4().hex + "@example.com", password="unused"
        )
        project = Project.objects.create(
            userId=user, title="Plan", ideaDescription="Question"
        )
        state = {
            "revision": 4,
            "planVersion": 2,
            "answers": {},
            "messages": [],
            "questions": [{"id": "q1", "question": "Audience?"}],
            "modelRecoveryPolicy": "persistent-model-attempts-v1",
            "unknownHistoricalField": {"keep": "😀"},
        }
        run = ValidationRun.objects.create(
            projectId=project,
            engineVersion=3,
            objective="Question",
            status="awaiting_plan",
            researchState=json.dumps(state),
        )
        ResearchPlan.objects.create(
            runId=run, revision=4, version=2, data=json.dumps(plan_fixture())
        )
        client = Client()
        client.force_login(user)
        yield client, user, project, run


def request_body(run, **extra):
    return {
        "expectedRevision": 4,
        "expectedUpdatedAt": iso_milliseconds(run.updatedAt),
        "idempotencyKey": uuid.uuid4().hex,
        **extra,
    }


def test_materials_only_cannot_be_widened_by_editing_plan(owner):
    client, _, project, run = owner
    state = json.loads(run.researchState)
    state.update(sourceIds=[], projectMaterialsOnly=True)
    run.researchState = json.dumps(state)
    run.save()
    plan = {
        **plan_fixture(),
        "sourceIds": [],
        "tasks": [],
        "projectMaterialsOnly": True,
    }
    ResearchPlan.objects.filter(runId=run).update(data=json.dumps(plan))
    url = f"/api/projects/{project.pk}/agent/runs/{run.pk}/plan"
    denied = client.put(
        url, request_body(run, plan=plan_fixture()), content_type="application/json"
    )
    assert denied.status_code == 422 and b"PLAN_SCOPE_CHANGED" in denied.content
    plan["targetUsers"] = "Store managers"
    changed = client.put(
        url, request_body(run, plan=plan), content_type="application/json"
    )
    assert changed.status_code == 200, changed.content


@pytest.mark.parametrize("clock_offset", [0, -1000])
def test_plan_revision_replay_conflict_and_lease(owner, monkeypatch, clock_offset):
    client, _, project, run = owner
    frozen = run.updatedAt + timedelta(milliseconds=clock_offset)
    monkeypatch.setattr(timezone, "now", lambda: frozen)
    url = f"/api/projects/{project.pk}/agent/runs/{run.pk}/plan"
    body = request_body(run, plan={**plan_fixture(), "objective": "Revised objective"})
    result = client.put(url, body, content_type="application/json")
    assert result.status_code == 200, result.content
    assert result.json()["run"]["research"]["planVersion"] == 3
    assert client.put(url, body, content_type="application/json").status_code == 200
    assert ResearchPlan.objects.filter(runId=run).count() == 2
    body["plan"]["objective"] = "Conflicting request"
    assert (
        client.put(url, body, content_type="application/json").json()["code"]
        == "IDEMPOTENCY_CONFLICT"
    )
    body["idempotencyKey"] = uuid.uuid4().hex
    assert (
        client.put(url, body, content_type="application/json").json()["code"]
        == "STALE_RESEARCH"
    )
    run.refresh_from_db()
    assert json.loads(run.researchState)["unknownHistoricalField"] == {"keep": "😀"}
    run.leaseUntil = timezone.now() + timedelta(minutes=1)
    run.leaseToken = "active-worker"
    run.save(update_fields=["leaseUntil", "leaseToken"])
    body = request_body(run, plan=plan_fixture())
    assert (
        client.put(url, body, content_type="application/json").json()["code"]
        == "RUN_BUSY"
    )
    assert (
        ResearchMemoryOperation.objects.filter(userId=run.projectId.userId_id).count()
        == 1
    )


def test_clarification_preserves_checkpoint_and_legacy_read_only(owner):
    client, _, project, run = owner
    run.status = "clarifying"
    run.save(update_fields=["status"])
    url = f"/api/projects/{project.pk}/agent/runs/{run.pk}/clarify"
    body = request_body(run, answers={"q1": "不知道"})
    result = client.post(url, body, content_type="application/json")
    assert result.status_code == 200, result.content
    run.refresh_from_db()
    state = json.loads(run.researchState)
    assert state["revision"] == 4 and state["planVersion"] == 2
    assert state["answers"] == {"q1": "不知道"} and state["questions"] == []
    assert state["messages"][-1]["content"] == '{"q1":"不知道"}'
    assert run.status == "running" and run.currentStage == "planning"
    assert not run.serverAdvance
    assert client.post(url, body, content_type="application/json").status_code == 200
    run.engineVersion = 2
    run.save(update_fields=["engineVersion"])
    assert (
        client.post(
            url, request_body(run, message="Retry"), content_type="application/json"
        ).json()["code"]
        == "LEGACY_READ_ONLY"
    )


@pytest.mark.parametrize("clock_offset", [0, -1000])
def test_lease_cas_remains_monotonic_with_a_stalled_or_backward_clock(
    owner, monkeypatch, clock_offset
):
    from need2code.research.persistence import acquire_lease, release_lease

    _, user, _, run = owner
    run.status = "running"
    run.save(update_fields=["status"])
    original = run.updatedAt
    frozen = original + timedelta(milliseconds=clock_offset)
    monkeypatch.setattr(timezone, "now", lambda: frozen)
    token = acquire_lease(run.pk, user.pk, original)
    assert token
    run.refresh_from_db()
    assert iso_milliseconds(run.updatedAt) > iso_milliseconds(original)
    assert release_lease(run.pk, token) == 1
    assert acquire_lease(run.pk, user.pk, original) is None


def test_plan_scope_identity_and_utf16_contract():
    raw = plan_fixture()
    raw["markets"][0]["priority"] = 1.0
    raw["tasks"][0]["query"] = "\ufeffManual  imports\ufeff"
    raw["tasks"].append(
        {
            **raw["tasks"][0],
            "id": "t2",
            "query": "manual imports",
            "hypothesisIds": ["h2"],
        }
    )
    plan = parse_plan(raw)
    assert len(plan["tasks"]) == 1
    assert plan["tasks"][0]["hypothesisIds"] == ["h1", "h2"]
    assert (
        task_key(plan["tasks"][0]) == '["discover","github","en","","manual imports"]'
    )
    # Manual plans retain the original no-hard-cap narrative contract.
    raw["targetUsers"] = "中" * 5000
    assert len(parse_plan(raw)["targetUsers"]) == 5000
    for changes in (
        {"sourceId": "reddit"},
        {"language": "zh"},
        {"hypothesisIds": ["unknown"]},
        {"url": "http://127.0.0.1/private", "kind": "extract"},
        {"url": "https://example.com", "kind": "extract"},
        {"query": None},
        {"unexpected": "field"},
    ):
        invalid = copy.deepcopy(raw)
        invalid["tasks"][0].update(changes)
        with pytest.raises(ResearchError, match="INVALID_PLAN"):
            parse_plan(invalid)
    raw["tasks"] = [{**raw["tasks"][0], "id": str(i)} for i in range(49)]
    with pytest.raises(ResearchError, match="INVALID_PLAN"):
        parse_plan(raw)


def test_mutation_envelope_js_numbers_unicode_and_bad_dates():
    body = {
        "expectedRevision": 1.0,
        "expectedUpdatedAt": "2026-10-29T00:00:00.123Z",
        "idempotencyKey": "😀" * 4,
    }
    assert mutation_identity(body)[0] == 1
    for change in (
        {"expectedRevision": True},
        {"expectedRevision": 1.1},
        {"expectedUpdatedAt": "2026-99-99T00:00:00Z"},
        {"idempotencyKey": "😀" * 81},
    ):
        with pytest.raises(ResearchError, match="INVALID_INPUT"):
            mutation_identity({**body, **change})
