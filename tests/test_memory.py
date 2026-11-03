import json
import uuid

import pytest
from django.db import connection, transaction
from django.test import Client, override_settings
from django.test.utils import CaptureQueriesContext

from need2code.core import models as m
from need2code.research import memory, memory_deletion
from need2code.research.access import authorize_version
from need2code.research.identity import stringify
from need2code.research.persistence import ResearchError


@pytest.fixture
def context():
    with override_settings(ALLOWED_HOSTS=["testserver"]):
        owner = m.User.objects.create(email=uuid.uuid4().hex + "@example.com")
        projects = [
            m.Project.objects.create(userId=owner, title=name, ideaDescription=name)
            for name in ("origin", "target")
        ]
        client = Client()
        client.force_login(owner)
        yield owner.pk, *projects, client


def guard(revision=0, **values):
    return {"expectedRevision": revision, "idempotencyKey": uuid.uuid4().hex, **values}


def source(owner, project, private=False, url="https://example.com/source"):
    run = m.ValidationRun.objects.create(
        projectId=project,
        objective="test",
        engineVersion=3,
        status="running",
        researchState='{"revision":1}',
    )
    data = {
        "sourceId": "manual" if private else "web",
        "kind": "manual" if private else "article",
        "url": url,
        "text": "中文研究 memory original body",
        "title": "Original",
        "retrievedAt": "2026-10-29T00:00:00.000Z",
        "language": "zh",
        "completeness": "full",
    }
    row = m.ResearchEvidence.objects.create(
        runId=run,
        revision=1,
        dedupeKey=uuid.uuid4().hex,
        contentHash=memory.content_hash(data),
        independentKey="test",
        sourceId=data["sourceId"],
        kind=data["kind"],
        url=url,
        data=stringify(data),
    )
    with transaction.atomic():
        result = memory.save_version(owner, project.pk, data, row.pk)
    return (
        run,
        row,
        m.ResearchDocument.objects.get(pk=result["documentId"]),
        result["versionId"],
    )


def test_group_permissions_rejoin_and_idempotency(context):
    owner, origin, target, client = context
    request = guard(name="研究组")
    first = client.post(
        "/api/research/groups", request, content_type="application/json"
    )
    assert first.status_code == 201
    group = first.json()["group"]["id"]
    assert (
        client.post(
            "/api/research/groups", request, content_type="application/json"
        ).json()
        == first.json()
    )
    assert (
        client.post(
            "/api/research/groups",
            {**request, "name": "changed"},
            content_type="application/json",
        ).status_code
        == 409
    )
    for project in (origin, target):
        memory.move(owner, guard(projectId=project.pk, groupId=group))
    _run, _row, doc, version_id = source(owner, origin)
    assert authorize_version(owner, target.pk, version_id).pk == version_id
    revoke = guard(doc.revision, action="revoke", documentId=doc.pk, groupId=group)
    memory.share_or_revoke(owner, revoke)
    memory.share_or_revoke(owner, revoke)
    with pytest.raises(ResearchError, match="MEMORY_ACCESS_REVOKED"):
        authorize_version(owner, target.pk, version_id)
    memory.move(owner, guard(1, projectId=origin.pk, groupId=None))
    memory.move(owner, guard(2, projectId=origin.pk, groupId=group))
    with pytest.raises(ResearchError, match="MEMORY_ACCESS_REVOKED"):
        authorize_version(owner, target.pk, version_id)
    assert (
        memory.preview_move(owner, origin.pk, group)["previouslyRevokedNotRestored"]
        == 1
    )
    doc.refresh_from_db()
    memory.share_or_revoke(
        owner,
        guard(
            doc.revision,
            action="share",
            documentId=doc.pk,
            groupId=group,
            allowPrivate=False,
        ),
    )
    assert authorize_version(owner, target.pk, version_id).pk == version_id
    assert client.get(f"/projects/{target.pk}/memory").status_code == 200


def test_private_consent_versions_and_owner_isolation(context):
    owner, origin, target, client = context
    group = memory.group_name(owner, guard(name="Private group"))["id"]
    memory.move(owner, guard(projectId=target.pk, groupId=group))
    _run, row, doc, version_id = source(owner, origin, private=True)
    share = guard(
        doc.revision,
        action="share",
        documentId=doc.pk,
        groupId=group,
        allowPrivate=False,
    )
    with pytest.raises(ResearchError, match="PRIVATE_CONSENT_REQUIRED"):
        memory.share_or_revoke(owner, share)
    memory.share_or_revoke(owner, {**share, "allowPrivate": True})
    before = memory.read_version(owner, target.pk, version_id)
    with CaptureQueriesContext(connection) as queries:
        listed = memory.list_memory(owner, target.pk)
    assert listed["documents"][0]["versions"][0]["id"] == version_id
    assert not any(
        '"ResearchDocumentVersion"."data"' in item["sql"] for item in queries
    )
    data = json.loads(row.data)
    data["text"] = "changed content"
    with transaction.atomic(), pytest.raises(ResearchError, match="VERSION_CONFLICT"):
        memory.save_version(owner, origin.pk, data, row.pk)
    assert memory.read_version(owner, target.pk, version_id) == before
    stranger = m.User.objects.create(email=uuid.uuid4().hex + "@example.com")
    client.force_login(stranger)
    assert (
        client.get(
            "/api/research/memory", {"projectId": target.pk, "versionId": version_id}
        ).status_code
        == 404
    )
    assert (
        client.post(
            "/api/research/memory",
            guard(doc.revision, action="revoke", documentId=doc.pk),
            content_type="application/json",
        ).status_code
        == 404
    )


def test_private_reclassification_and_immutable_backfill(context):
    owner, origin, target, _client = context
    group = memory.group_name(owner, guard(name="G"))["id"]
    for project in (origin, target):
        memory.move(owner, guard(projectId=project.pk, groupId=group))
    _run, row, doc, version_id = source(owner, origin)
    data = json.loads(row.data)
    data["metadata"] = {"private": True}
    with transaction.atomic():
        memory.save_version(owner, origin.pk, data, row.pk)
    doc.refresh_from_db()
    assert doc.visibility == "private"
    with pytest.raises(ResearchError, match="MEMORY_ACCESS_REVOKED"):
        authorize_version(owner, target.pk, version_id)
    job = guard(action="backfill", projectId=origin.pk)
    assert memory.backfill(owner, job) == {"added": 0}
    assert memory.backfill(owner, job) == {"added": 0}


def test_purge_copies_frozen_work_journals_and_derivatives(context):
    owner, origin, target, _client = context
    run, row, doc, version_id = source(owner, origin)
    other, row2, _doc2, version2 = source(owner, target)
    for current, evidence in ((run, row), (other, row2)):
        current.researchState = stringify(
            {
                "revision": 7,
                "executionPolicyBundle": "research-execution-v4",
                "inflightWork": {"context": "original body"},
                "unknownFutureWork": {"text": "original body"},
            }
        )
        current.save(update_fields=["researchState"])
        m.ResearchSnapshot.objects.create(
            runId=current,
            revision=7,
            plan="{}",
            evidence=stringify([{**json.loads(evidence.data), "id": evidence.pk}]),
            evaluation="{}",
            report="original body",
            artifacts='{"report":"original body"}',
        )
        m.ResearchMemoryOperation.objects.create(
            userId=owner,
            scope=f"research-model:v1:{current.pk}:7:key:0",
            key="1",
            requestHash="hash",
            result='{"response":"original body"}',
        )
        m.ResearchRevisionV3.objects.create(
            runId=current.pk,
            revision=7,
            kind="initial",
            data='{"input":"original body"}',
        )
    preview = memory_deletion.preview_purge(owner, doc.pk)
    assert set(preview["affectedRunIds"]) == {run.pk, other.pk}
    body = guard(doc.revision, action="purge", documentId=doc.pk, confirmed=True)
    result = memory_deletion.purge(owner, body)
    assert memory_deletion.purge(owner, body) == result
    assert not m.ResearchMemoryOperation.objects.filter(
        scope__startswith="research-model:", userId=owner
    ).exists()
    for current in (run, other):
        current.refresh_from_db()
        assert current.status == "cancelled" and current.leaseToken is None
        assert json.loads(current.researchState)["revision"] == 7
        assert "original body" not in current.researchState
        assert m.ResearchSnapshot.objects.get(runId=current).artifacts is None
        assert (
            "original body"
            not in m.ResearchRevisionV3.objects.get(runId=current.pk).data
        )
    for key in (version_id, version2):
        assert json.loads(m.ResearchDocumentVersion.objects.get(pk=key).data)["purged"]
        with connection.cursor() as cursor:
            cursor.execute(
                'SELECT count(*) FROM "ResearchMemoryFts" WHERE versionId=%s', [key]
            )
            assert cursor.fetchone()[0] == 0
    with transaction.atomic(), pytest.raises(ResearchError, match="MATERIAL_PURGED"):
        memory.save_version(
            owner,
            target.pk,
            {
                "sourceId": "web",
                "kind": "article",
                "url": "https://example.com/source",
                "text": "new",
            },
            row2.pk,
        )


def test_delete_project_impact_and_shared_public_retention(context):
    owner, origin, target, client = context
    group = memory.group_name(owner, guard(name="shared"))["id"]
    for project in (origin, target):
        memory.move(owner, guard(projectId=project.pk, groupId=group))
    run, _row, doc, version_id = source(owner, origin)
    _private_run, _private_row, _private_doc, _private_version = source(
        owner, origin, private=True, url="private:import"
    )
    m.ResearchRevisionV3.objects.create(runId=run.pk, revision=1, kind="initial")
    preview = memory_deletion.project_impact(owner, origin.pk)
    doc.revision += 1
    doc.save(update_fields=["revision"])
    body = guard(
        preview["expectedRevision"],
        impactToken=preview["impactToken"],
        confirmed=True,
        mode="retain_shared_public",
    )
    url = f"/api/projects/{origin.pk}"
    assert (
        client.delete(url, body, content_type="application/json").json()["code"]
        == "IMPACT_CHANGED"
    )
    assert m.Project.objects.filter(pk=origin.pk).exists()
    preview = memory_deletion.project_impact(owner, origin.pk)
    body = {**body, "impactToken": preview["impactToken"]}
    response = client.delete(url, body, content_type="application/json")
    assert response.status_code == 200, response.content
    assert (
        client.delete(url, body, content_type="application/json").json()
        == response.json()
    )
    assert not m.Project.objects.filter(pk=origin.pk).exists()
    assert not m.ResearchRevisionV3.objects.filter(runId=run.pk).exists()
    doc.refresh_from_db()
    assert doc.originProjectId is None
    assert authorize_version(owner, target.pk, version_id).pk == version_id


def test_confirmed_preferences_and_revision_conflicts(context):
    owner, origin, _target, client = context
    group = memory.group_name(owner, guard(name="preferences"))["id"]
    memory.move(owner, guard(projectId=origin.pk, groupId=group))
    body = guard(
        action="preference",
        groupId=group,
        kind="exclusion",
        text="No paid source collection",
        confirmed=False,
    )
    assert (
        client.post(
            "/api/research/memory", body, content_type="application/json"
        ).status_code
        == 403
    )
    body["confirmed"] = True
    response = client.post(
        "/api/research/memory", body, content_type="application/json"
    )
    assert response.status_code == 200
    preference = response.json()
    update = guard(
        0,
        action="preference",
        id=preference["id"],
        groupId=group,
        kind="exclusion",
        text=body["text"],
        confirmed=True,
        revoke=True,
    )
    assert (
        client.post(
            "/api/research/memory", update, content_type="application/json"
        ).status_code
        == 409
    )
    update["expectedRevision"] = 1
    assert client.post(
        "/api/research/memory", update, content_type="application/json"
    ).json()["revokedAt"]
