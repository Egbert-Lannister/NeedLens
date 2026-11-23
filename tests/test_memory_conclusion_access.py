"""Sharing a derived report never grants access to its revoked source material."""

import json
import uuid

import pytest
from django.db import connection, transaction
from django.test.utils import CaptureQueriesContext
from django.utils import timezone

from need2code.core import models as m
from need2code.research import evidence, memory, memory_deletion
from need2code.research.access import authorize_evidence
from need2code.research.identity import stringify
from need2code.research.persistence import ResearchError

pytestmark = pytest.mark.django_db


def guard(revision=0, **values):
    return {"expectedRevision": revision, "idempotencyKey": uuid.uuid4().hex, **values}


@pytest.fixture
def conclusion_context():
    owner = m.User.objects.create(
        email=f"conclusion-{uuid.uuid4().hex}@example.invalid"
    )
    origin = m.Project.objects.create(userId=owner, title="Origin")
    target = m.Project.objects.create(userId=owner, title="Target")
    group = memory.group_name(owner.pk, guard(name="Shared reports"))["id"]
    for project in (origin, target):
        memory.move(owner.pk, guard(projectId=project.pk, groupId=group))
    source = m.ValidationRun.objects.create(
        projectId=origin, engineVersion=3, researchState='{"revision":1}'
    )
    with transaction.atomic():
        evidence.store(
            source,
            1,
            [
                {
                    "sourceId": "web",
                    "kind": "article",
                    "url": "https://example.invalid/original",
                    "text": "Synthetic original quoted in a report",
                    "language": "en",
                }
            ],
            [],
        )
    original = m.ResearchEvidence.objects.get(runId=source)
    document = m.ResearchDocument.objects.get(originProjectId=origin.pk)

    def conclusion():
        run = m.ValidationRun.objects.create(
            projectId=origin, engineVersion=3, researchState='{"revision":1}'
        )
        snapshot = m.ResearchSnapshot.objects.create(
            runId=run,
            revision=1,
            plan="{}",
            evidence=stringify([{**json.loads(original.data), "id": original.pk}]),
            evaluation="{}",
            report="Synthetic original quoted in a report",
            approvedAt=timezone.now(),
        )
        with transaction.atomic():
            saved = memory.save_conclusion(owner.pk, origin.pk, snapshot)
        return m.ResearchDocumentVersion.objects.get(pk=saved["versionId"])

    return owner, origin, target, group, original, document, conclusion


def test_source_revocation_also_blocks_shared_conclusion_reads(conclusion_context):
    owner, origin, target, group, _original, document, conclusion = conclusion_context
    version = conclusion()
    assert memory.read_version(owner.pk, target.pk, version.pk)["kind"] == "conclusion"
    memory.share_or_revoke(
        owner.pk,
        guard(
            document.revision, action="revoke", documentId=document.pk, groupId=group
        ),
    )
    with pytest.raises(ResearchError, match="MEMORY_ACCESS_REVOKED"):
        memory.read_version(owner.pk, target.pk, version.pk)
    # The originating project still owns the source; a group revocation does not
    # erase the owner's local report or require another model request.
    assert memory.read_version(owner.pk, origin.pk, version.pk)["kind"] == "conclusion"


@pytest.mark.parametrize("corruption", ["missing", "foreign_owner", "cycle"])
def test_conclusion_dependencies_fail_closed(conclusion_context, corruption):
    owner, _origin, target, _group, original, _document, conclusion = conclusion_context
    version = conclusion()
    data = json.loads(version.data)
    if corruption == "missing":
        data["evidenceIds"] = [uuid.uuid4().hex]
    elif corruption == "foreign_owner":
        stranger = m.User.objects.create(
            email=f"stranger-{uuid.uuid4().hex}@example.invalid"
        )
        project = m.Project.objects.create(userId=stranger, title="Foreign source")
        run = m.ValidationRun.objects.create(projectId=project)
        foreign = m.ResearchEvidence.objects.create(
            runId=run,
            revision=1,
            dedupeKey="foreign",
            contentHash="foreign",
            independentKey="foreign",
            sourceId="web",
            kind="article",
            url="https://example.invalid/foreign",
            data='{"text":"Other owner material"}',
        )
        data["evidenceIds"] = [foreign.pk]
    else:
        m.ResearchEvidenceLink.objects.filter(evidenceId=original.pk).update(
            versionId=version
        )
    version.data = stringify(data)
    version.save(update_fields=["data"])
    with pytest.raises(ResearchError, match="MEMORY_ACCESS_REVOKED"):
        memory.read_version(owner.pk, target.pk, version.pk)


def test_shared_conclusion_dependencies_are_authorized_in_batches(conclusion_context):
    owner, _origin, target, _group, _original, _document, conclusion = (
        conclusion_context
    )
    versions = [conclusion() for _ in range(20)]
    with CaptureQueriesContext(connection) as queries:
        authorize_evidence(
            owner.pk,
            target.pk,
            [
                {"metadata": {"memory": {"versionId": version.pk}}}
                for version in versions
            ],
        )
    assert len(queries) <= 8


def test_retained_public_report_keeps_source_authorization_after_project_deletion(
    conclusion_context,
):
    owner, origin, target, group, _original, document, conclusion = conclusion_context
    version = conclusion()
    preview = memory_deletion.project_impact(owner.pk, origin.pk)
    memory_deletion.delete_project(
        owner.pk,
        guard(
            preview["expectedRevision"],
            projectId=origin.pk,
            confirmed=True,
            mode="retain_shared_public",
            impactToken=preview["impactToken"],
        ),
    )
    assert memory.read_version(owner.pk, target.pk, version.pk)["kind"] == "conclusion"
    document.refresh_from_db()
    memory.share_or_revoke(
        owner.pk,
        guard(
            document.revision, action="revoke", documentId=document.pk, groupId=group
        ),
    )
    with pytest.raises(ResearchError, match="MEMORY_ACCESS_REVOKED"):
        memory.read_version(owner.pk, target.pk, version.pk)
