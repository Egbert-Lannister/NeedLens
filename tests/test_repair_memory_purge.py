"""Deleting run content includes correction copies, with owner/run isolation."""

import uuid

import pytest

from need2code.core import models as m
from need2code.research.memory_deletion import purge_responses

pytestmark = pytest.mark.django_db


@pytest.mark.parametrize(
    "protocol",
    [
        "research-planning-repair:v1",
        "research-tool-empty-repair:v1",
        "research-tool-response-repair:v2",
        "research-tool-response-repair:v3",
        "research-tool-response-repair:v4",
        "research-optional-failure:v1",
        "research-domain-repair:v1",
        "research-delivery:v1",
        "research-model:v1",
        "research-retrieval:v1",
    ],
)
def test_purge_correction_copies_only_for_requested_owned_run(protocol):
    owner = m.User.objects.create(email=f"purge-{uuid.uuid4().hex}@example.test")
    other = m.User.objects.create(email=f"other-{uuid.uuid4().hex}@example.test")
    project = m.Project.objects.create(userId=owner, title="Owned")
    foreign_project = m.Project.objects.create(userId=other, title="Other")
    run = m.ValidationRun.objects.create(projectId=project)
    similar = m.ValidationRun.objects.create(id=run.pk + "suffix", projectId=project)
    foreign = m.ValidationRun.objects.create(projectId=foreign_project)

    def operation(user, target):
        return m.ResearchMemoryOperation.objects.create(
            userId=user.pk,
            scope=f"{protocol}:{target.pk}:1:task",
            key="1",
            requestHash="synthetic",
            result='{"private_content":"delete only the authorized copy"}',
        )

    removed = operation(owner, run)
    retained = [
        operation(owner, similar),
        operation(other, run),
        operation(other, foreign),
        operation(owner, foreign),
    ]
    usage = m.ResearchUsage.objects.create(
        runId=run,
        revision=1,
        purpose="research_agent_turn",
        model="fixture",
        status="failed",
        inputTokens=10,
        outputTokens=5,
        totalTokens=15,
        durationMs=1,
    )
    purge_responses(owner.pk, [run.pk, foreign.pk])
    assert not m.ResearchMemoryOperation.objects.filter(pk=removed.pk).exists()
    assert (
        m.ResearchMemoryOperation.objects.filter(
            pk__in=[row.pk for row in retained]
        ).count()
        == 4
    )
    assert m.ResearchUsage.objects.filter(pk=usage.pk).exists()
