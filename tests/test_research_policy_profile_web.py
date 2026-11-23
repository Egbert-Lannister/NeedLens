"""Explicit profile selection changes new-run policy, never its authority."""

import json
import uuid

import pytest
from django.core.files.uploadedfile import SimpleUploadedFile

from need2code.core.models import AgentStep, Project, User, ValidationRun
from need2code.research.investigation_calibration import normalize_profile

pytestmark = pytest.mark.django_db


@pytest.fixture
def project(client):
    owner = User.objects.create(email="policy-profile@example.invalid")
    client.force_login(owner)
    return Project.objects.create(userId=owner, title="Policy profile selection")


def body(profile, *, strategy="agent"):
    return {
        "operation_key": uuid.uuid4().hex,
        "objective": "Check the approved research evidence",
        "source_ids": ["github"],
        "orchestration_mode": strategy,
        "agent_policy_profile": SimpleUploadedFile(
            "profile.json", profile, content_type="application/json"
        ),
    }


def test_selected_profile_creates_only_a_new_research_configuration(client, project):
    profile = {
        "profile_id": "counterevidence-test",
        "weights": {"counterevidence_bonus": 16},
        "stopping": {"max_rounds": 2, "no_progress_rounds": 1},
    }
    response = client.post(
        f"/projects/{project.pk}/research/new", body(json.dumps(profile).encode())
    )
    assert response.status_code == 302, response.content
    run = ValidationRun.objects.get(projectId=project)
    state = json.loads(run.researchState)
    assert state["agentControl"]["policyProfile"] == normalize_profile(profile)
    assert state["agentControl"]["limits"] == {
        "actions": 100,
        "model_calls": 100,
        "source_pages": 100,
    }
    assert state["sourceIds"] == ["github"]
    assert state["planVersion"] == 0
    assert run.currentStage == "planning"
    assert not AgentStep.objects.filter(runId=run).exists()


@pytest.mark.parametrize(
    ("value", "strategy"),
    [
        (b'{"profile_id":"test","source_ids":["anything"]}', "agent"),
        (b'{"profile_id":"test","stopping":{"max_rounds":4}}', "agent"),
        (b'{"profile_id":"test"}', "workflow"),
        (b"[]", "agent"),
        (b"not-json", "agent"),
        (b'{"profile_id":"one","profile_id":"two"}', "agent"),
        (b'{"nested":' * 1200 + b"0" + b"}" * 1200, "agent"),
        (b" " * (32 * 1024 + 1), "agent"),
    ],
)
def test_invalid_profile_does_not_start_research(client, project, value, strategy):
    response = client.post(
        f"/projects/{project.pk}/research/new", body(value, strategy=strategy)
    )
    assert response.status_code == 400
    assert response.context["error"] == "INVALID_AGENT_POLICY_PROFILE"
    assert not ValidationRun.objects.filter(projectId=project).exists()


def test_creation_form_accepts_an_optional_local_profile_file(client, project):
    response = client.get(f"/projects/{project.pk}/research/new")
    assert response.status_code == 200
    content = response.content.decode()
    assert 'enctype="multipart/form-data"' in content
    assert 'type="file" name="agent_policy_profile"' in content


def test_profile_is_validated_before_creation_request_hash(project):
    from need2code.research.intake import create
    from need2code.research.persistence import ResearchError

    nested = {}
    for _ in range(1200):
        nested = {"unknown": nested}
    with pytest.raises(ResearchError, match="INVALID_AGENT_POLICY_PROFILE"):
        create(
            project.userId_id,
            project.pk,
            {
                "idempotencyKey": uuid.uuid4().hex,
                "source_ids": ["github"],
                "orchestration_mode": "agent",
                "agent_policy_profile": nested,
            },
        )
    assert not ValidationRun.objects.filter(projectId=project).exists()
