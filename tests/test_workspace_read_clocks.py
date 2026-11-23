"""Bulk writes to research records refresh content, without revoking access."""

import uuid

import pytest
from django.db import transaction

from need2code.agent_runs.read_versions import versions
from need2code.core import models as m
from need2code.core.embedding_models import (
    EmbeddingSettings,
    ResearchEmbeddingBatch,
    ResearchEmbeddingChunk,
)
from need2code.core.inquiry_models import (
    ResearchDerivedTask,
    ResearchInquiry,
    ResearchMission,
)

pytestmark = pytest.mark.django_db


def scope():
    owner = m.User.objects.create(
        email=f"workspace-clock-{uuid.uuid4().hex}@example.invalid"
    )
    project = m.Project.objects.create(userId=owner, title="Clock")
    run = m.ValidationRun.objects.create(projectId=project, objective="Clock")
    inquiry = ResearchInquiry.objects.create(
        runId=run, revision=1, scopeKey="h", authorityHash="approved", data="{}"
    )
    return owner, project, run, inquiry


def content_changed(owner, run, before):
    after = versions(owner.pk, run.pk)
    assert after[0] > before[0]
    assert after[1] == before[1]


@pytest.mark.parametrize(
    "kind", ["inquiry", "mission", "derived", "batch", "chunk", "receipt"]
)
def test_new_research_records_bump_content_on_insert_update_delete(kind):
    owner, _, run, inquiry = scope()
    before = versions(owner.pk, run.pk)
    if kind == "inquiry":
        row = ResearchInquiry.objects.create(
            runId=run, revision=1, scopeKey="new", authorityHash="a", data="{}"
        )
        change = {"data": '{"updated":true}'}
    elif kind == "mission":
        row = ResearchMission.objects.create(inquiry=inquiry, role="counterevidence")
        change = {"status": "completed"}
    elif kind == "derived":
        task = m.ResearchTask.objects.create(
            runId=run, revision=1, taskKey="query", spec="{}"
        )
        before = versions(owner.pk, run.pk)
        row = ResearchDerivedTask.objects.create(
            task=task, inquiry=inquiry, authorityHash="a", specHash="s", data="{}"
        )
        change = {"data": '{"updated":true}'}
    elif kind == "batch":
        row = ResearchEmbeddingBatch.objects.create(
            owner=owner,
            run=run,
            revision=1,
            work_hash="w",
            logical_task_key="l",
            ordinal=1,
            purpose="query",
            request="{}",
            target="{}",
            bindings="{}",
            record_hash="r",
        )
        change = {"record_hash": "updated"}
    elif kind == "chunk":
        row = ResearchEmbeddingChunk.objects.create(
            id="chunk",
            owner=owner,
            run=run,
            revision=1,
            namespace="n",
            evidence_id="e",
            material_hash="m",
            start=0,
            end=2,
            text="hi",
            text_hash="h",
        )
        change = {"dimensions": 2}
    else:
        row = m.ResearchMemoryOperation.objects.create(
            userId=owner.pk,
            scope=f"research-retrieval:v1:{run.pk}:1",
            key="k",
            requestHash="h",
            result="{}",
        )
        change = {"result": '{"updated":true}'}
    content_changed(owner, run, before)
    before = versions(owner.pk, run.pk)
    type(row).objects.filter(pk=row.pk).update(**change)
    content_changed(owner, run, before)
    before = versions(owner.pk, run.pk)
    type(row).objects.filter(pk=row.pk).delete()
    content_changed(owner, run, before)


def test_moved_mission_refreshes_both_runs_and_rollback_reverts_clocks():
    owner, project, run, inquiry = scope()
    other = m.ValidationRun.objects.create(projectId=project, objective="Other")
    other_inquiry = ResearchInquiry.objects.create(
        runId=other, revision=1, scopeKey="other", authorityHash="a", data="{}"
    )
    mission = ResearchMission.objects.create(inquiry=inquiry, role="investigate")
    before, other_before = versions(owner.pk, run.pk), versions(owner.pk, other.pk)
    with transaction.atomic():
        ResearchMission.objects.filter(pk=mission.pk).update(inquiry=other_inquiry)
        content_changed(owner, run, before)
        content_changed(owner, other, other_before)
        transaction.set_rollback(True)
    assert versions(owner.pk, run.pk) == before
    assert versions(owner.pk, other.pk) == other_before


def test_retrieval_owner_boundary_and_settings_do_not_revoke_access():
    owner, _, run, _ = scope()
    foreign = m.User.objects.create(email=f"foreign-{uuid.uuid4().hex}@example.invalid")
    before = versions(owner.pk, run.pk)
    m.ResearchMemoryOperation.objects.create(
        userId=foreign.pk,
        scope=f"research-retrieval:v1:{run.pk}:1",
        key="forged",
        requestHash="h",
        result="{}",
    )
    assert versions(owner.pk, run.pk) == before
    EmbeddingSettings.objects.create(
        user=owner, base_url="http://localhost/v1", model="local"
    )
    assert versions(owner.pk, run.pk)[1] == before[1]
