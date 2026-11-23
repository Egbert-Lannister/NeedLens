"""Malformed insight commands fail at the HTTP input boundary, without writes."""

import json
import uuid

import pytest

from need2code.agent_runs import services
from need2code.core.models import Project, ResearchMemoryOperation, User, ValidationRun

pytestmark = pytest.mark.django_db


@pytest.fixture
def run(client):
    owner = User.objects.create(
        email=f"insight-input-{uuid.uuid4().hex}@example.invalid"
    )
    project = Project.objects.create(userId=owner, title="Insight inputs")
    run_id = services.create(
        owner.pk,
        project.pk,
        {"idempotencyKey": uuid.uuid4().hex, "source_ids": ["github"]},
    )
    client.force_login(owner)
    return ValidationRun.objects.get(pk=run_id)


@pytest.mark.parametrize(
    "payload",
    [
        '{"action":[],"expectedRevision":1}',
        '{"action":{},"expectedRevision":1}',
        '{"action":12,"expectedRevision":1}',
        '{"action":null,"expectedRevision":1}',
        '{"action":"draftExperiments","expectedRevision":1e999}',
        '{"action":"draftExperiments","expectedRevision":-1e999}',
    ],
)
def test_malformed_insight_command_returns_400_without_mutation(run, client, payload):
    before = (run.researchState, run.status, run.updatedAt)
    # Preserve exponent notation so this exercises valid JSON numeric overflow,
    # rather than the JSON decoder's existing rejection of Infinity constants.
    body = payload[:-1] + ',"idempotencyKey":"malformed-insight-command"}'
    response = client.post(
        f"/api/projects/{run.projectId_id}/agent/runs/{run.pk}/insights",
        body,
        content_type="application/json",
    )
    assert response.status_code == 400
    assert response.json()["code"] == "INVALID_INPUT"
    run.refresh_from_db()
    assert (run.researchState, run.status, run.updatedAt) == before
    assert not ResearchMemoryOperation.objects.filter(
        scope=f"research-insights:{run.pk}"
    ).exists()


def test_integral_float_long_key_and_optional_timestamp_remain_compatible(run, client):
    response = client.post(
        f"/api/projects/{run.projectId_id}/agent/runs/{run.pk}/insights",
        json.dumps(
            {
                "action": "draftExperiments",
                "expectedRevision": 1.0,
                "idempotencyKey": "k" * 200,
            }
        ),
        content_type="application/json",
    )
    # These inputs pass validation and reach the existing domain-state check.
    assert response.status_code == 409
    assert response.json()["code"] == "STATE_CONFLICT"


def test_malformed_input_does_not_bypass_owner_check(run, client):
    other = User.objects.create(email="other-insight-input@example.invalid")
    client.force_login(other)
    response = client.post(
        f"/api/projects/{run.projectId_id}/agent/runs/{run.pk}/insights",
        {"action": [], "expectedRevision": 1, "idempotencyKey": "foreign-command"},
        content_type="application/json",
    )
    assert response.status_code == 404
    assert response.json()["code"] == "NOT_FOUND"
