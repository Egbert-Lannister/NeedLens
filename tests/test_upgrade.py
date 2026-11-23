import json
import os
import subprocess
import sys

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


def test_upgrade_serializes_concurrent_requests_before_reading(tmp_path):
    env = dict(
        os.environ,
        NEED2CODE_SECRET_KEY="synthetic-upgrade-concurrency",
        NEED2CODE_DATABASE=str(tmp_path / "upgrade-concurrency.db"),
        DJANGO_SETTINGS_MODULE="need2code.settings",
    )
    script = r"""
import django
django.setup()
import json, threading
from concurrent.futures import ThreadPoolExecutor, TimeoutError
from django.core.management import call_command
from django.db import connection, connections, transaction
from django.db.models import F
from need2code.core.models import User, Project, ValidationRun
from need2code.research import upgrade
from need2code.research.persistence import ResearchError

call_command("migrate", verbosity=0)
owner = User.objects.create(email="upgrade-race@example.invalid")
other = User.objects.create(email="other-upgrade-race@example.invalid")
project = Project.objects.create(userId=owner, title="Concurrent historical upgrade")
old = ValidationRun.objects.create(
    projectId=project, engineVersion=2, status="completed",
    objective="Retain original material",
    researchState=json.dumps({"revision": 1, "sourceIds": ["github"]}),
)
body = {"expectedRevision": 1, "idempotencyKey": "concurrent-upgrade-request"}

def isolated(operation):
    try:
        return operation()
    finally:
        connections.close_all()

# The first write must wait for a competing writer, without first taking a
# read snapshot that SQLite cannot upgrade while that writer is active.
attempting = threading.Event()
def upgrade_while_locked():
    def observe(execute, sql, params, many, context):
        if sql.lstrip().upper().startswith("UPDATE"):
            attempting.set()
        return execute(sql, params, many, context)
    with connection.execute_wrapper(observe):
        return upgrade.create(owner.pk, project.pk, old.pk, body)

with ThreadPoolExecutor(max_workers=1) as pool:
    with transaction.atomic():
        Project.objects.filter(pk=project.pk).update(title=F("title"))
        future = pool.submit(isolated, upgrade_while_locked)
        assert attempting.wait(timeout=10)
        try:
            future.result(timeout=0.2)
        except TimeoutError:
            pass
        else:
            raise AssertionError("Upgrade must wait for the competing writer")
    first_id = future.result(timeout=10)

# Replayed requests from separate connections must return the same saved run.
barrier = threading.Barrier(2)
def replay(_):
    barrier.wait(timeout=10)
    return isolated(lambda: upgrade.create(owner.pk, project.pk, old.pk, body))
with ThreadPoolExecutor(max_workers=2) as pool:
    assert list(pool.map(replay, range(2))) == [first_id, first_id]

# Race genuinely new requests as well, without an existing receipt.
ValidationRun.objects.filter(pk=first_id).update(status="cancelled")
body = {"expectedRevision": 1, "idempotencyKey": "second-concurrent-upgrade"}
barrier = threading.Barrier(2)
with ThreadPoolExecutor(max_workers=2) as pool:
    created = list(pool.map(replay, range(2)))
assert created[0] == created[1] and created[0] != first_id
assert ValidationRun.objects.filter(projectId=project, engineVersion=3).count() == 2

try:
    upgrade.create(owner.pk, project.pk, old.pk, {
        **body, "idempotencyKey": "different-upgrade-request",
    })
except ResearchError as error:
    assert error.code == "ACTIVE_RUN"
else:
    raise AssertionError("A different request cannot bypass the active-run limit")
try:
    upgrade.create(other.pk, project.pk, old.pk, body)
except ResearchError as error:
    assert error.code == "NOT_FOUND"
else:
    raise AssertionError("A receipt does not authorize a different owner")
old.refresh_from_db()
assert old.engineVersion == 2 and old.status == "completed"
assert json.loads(old.researchState) == {"revision": 1, "sourceIds": ["github"]}
print("upgrade-concurrency-ok")
"""
    result = subprocess.run(
        [sys.executable, "-c", script],
        check=False,
        env=env,
        capture_output=True,
        text=True,
        timeout=60,
        creationflags=subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0,
    )
    assert result.returncode == 0, result.stdout + result.stderr
    assert "upgrade-concurrency-ok" in result.stdout
