import json

import pytest
from django.test import Client, override_settings

from need2code.core.models import (
    Project,
    ResearchEvidence,
    ResearchRevisionV3,
    User,
    ValidationRun,
)
from need2code.research.persistence import ResearchError
from need2code.research.upgrade import create


@pytest.mark.django_db
def test_historical_upgrade_retains_original_and_requires_new_plan():
    owner = User.objects.create(email="upgrade@example.test")
    project = Project.objects.create(userId=owner, title="History")
    saved = (
        '{"revision":2,"markets":[{"language":"en","priority":1}],"sourceIds":["web"]}'
    )
    old = ValidationRun.objects.create(
        projectId=project,
        engineVersion=2,
        status="completed",
        objective="Preserve original notes",
        researchState=saved,
    )
    material = ResearchEvidence.objects.create(
        runId=old,
        revision=2,
        dedupeKey="historical-dedupe",
        contentHash="historical-content-hash",
        independentKey="historical-independent",
        sourceId="web",
        kind="article",
        url="https://example.com/source",
        data='{"sourceId":"web","kind":"article","url":"https://example.com/source","text":"Original research notes","language":"en"}',
    )
    body = {"expectedRevision": 2, "idempotencyKey": "explicit-upgrade-once"}
    new_id = create(owner.pk, project.pk, old.pk, body)
    assert create(owner.pk, project.pk, old.pk, body) == new_id
    copied = ResearchEvidence.objects.get(runId_id=new_id)
    assert (copied.data, copied.contentHash, copied.dedupeKey) == (
        material.data,
        material.contentHash,
        material.dedupeKey,
    )
    old.refresh_from_db()
    assert old.researchState == saved and old.engineVersion == 2
    new = ValidationRun.objects.get(pk=new_id)
    assert new.engineVersion == 3 and new.currentStage == "planning"
    assert (
        json.loads(ResearchRevisionV3.objects.get(runId=new_id).data)["originRunId"]
        == old.pk
    )
    other = User.objects.create(email="other-upgrade@example.test")
    with pytest.raises(ResearchError, match="NOT_FOUND"):
        create(other.pk, project.pk, old.pk, body)
    client = Client()
    client.force_login(owner)
    with override_settings(ALLOWED_HOSTS=["testserver"]):
        assert (
            client.post(
                f"/api/projects/{project.pk}/agent/runs/{old.pk}/upgrade",
                body,
                content_type="application/json",
            ).status_code
            == 201
        )
        assert client.post(
            f"/api/projects/{project.pk}/agent/runs/{old.pk}/advance",
            {},
            content_type="application/json",
        ).status_code in (400, 409)
