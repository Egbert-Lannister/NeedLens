"""Permanent deletion also removes originals frozen before reuse is committed."""

import json
import uuid
from types import SimpleNamespace

import pytest
from django.db import transaction
from django.utils import timezone

from need2code.compat import iso_milliseconds
from need2code.core import models as m
from need2code.research import (
    evidence,
    foreground,
    intake,
    ledger,
    memory,
    memory_deletion,
    memory_query,
    model_client,
)
from need2code.research.identity import stringify, text_hash

pytestmark = pytest.mark.django_db
ORIGINAL = "Synthetic original research workflow contains a confidential observation."


def guard(revision=0, **values):
    return {"expectedRevision": revision, "idempotencyKey": uuid.uuid4().hex, **values}


@pytest.fixture
def shared_original():
    owner = m.User.objects.create(email=f"purge-{uuid.uuid4().hex}@example.invalid")
    origin = m.Project.objects.create(userId=owner, title="Original project")
    target = m.Project.objects.create(userId=owner, title="Target project")
    group = memory.group_name(owner.pk, guard(name="Shared originals"))["id"]
    for project in (origin, target):
        memory.move(owner.pk, guard(projectId=project.pk, groupId=group))
    source = m.ValidationRun.objects.create(
        projectId=origin,
        engineVersion=3,
        objective="Original research",
        researchState='{"revision":1}',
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
                    "text": ORIGINAL,
                    "language": "en",
                    "retrievedAt": "2026-11-06T00:00:00.000Z",
                    "completeness": "full",
                }
            ],
            [],
        )
    doc = m.ResearchDocument.objects.get(originProjectId=origin.pk)
    return owner, origin, target, source, doc


@pytest.mark.parametrize("outcome", ["unknown", "rejected"])
def test_purge_removes_frozen_applicability_without_committed_evidence(
    shared_original, monkeypatch, outcome
):
    owner, _origin, target, source, doc = shared_original
    run_id = intake.create(
        owner.pk,
        target.pk,
        {"idempotencyKey": uuid.uuid4().hex, "objective": "Original research workflow"},
    )
    run = m.ValidationRun.objects.get(pk=run_id)
    state = json.loads(run.researchState)
    state.update(
        planVersion=1,
        memoryQuery={
            "asOf": iso_milliseconds(timezone.now()),
            "candidates": memory_query.candidates(run),
        },
    )
    assert len(state["memoryQuery"]["candidates"]) == 1
    run.researchState, run.currentStage = stringify(state), "memory"
    run.save()
    m.ResearchPlan.objects.create(
        runId=run,
        revision=1,
        version=1,
        approvedAt=timezone.now(),
        data=stringify({"markets": [{"language": "en"}], "targetUsers": "Researchers"}),
    )
    target_model = SimpleNamespace(
        endpoint="https://fixture.invalid/v1", model="fixture", label="Fixture"
    )
    monkeypatch.setattr(model_client, "configured_target", lambda _: target_model)

    def execute(call, request, *, target, authorize, validate, cancelled):
        ticket = ledger.begin(
            call,
            text_hash(stringify(request)),
            {"endpoint": target.endpoint, "model": target.model},
            authorize,
        )
        if outcome == "unknown":
            raise RuntimeError("Synthetic crash before the response")
        raw = stringify(
            {
                "results": [
                    {
                        "versionId": doc.currentVersionId,
                        "relevant": False,
                        "rationale": ORIGINAL,
                        "marketMatches": False,
                        "targetMatches": False,
                        "staleRisk": False,
                        "limitations": [],
                    }
                ]
            }
        )
        ledger.finish(
            ticket,
            {"response": {"content": raw, "finishReason": "stop", "usage": None}},
            {
                "purpose": call.purpose,
                "model": "fixture",
                "status": "success",
                "totalTokens": 17,
                "durationMs": 1,
            },
            authorize,
        )
        return {
            "value": validate(raw),
            "attemptId": ticket["row"].pk,
            "replayed": False,
        }

    monkeypatch.setattr(model_client, "execute", execute)
    body = {
        **guard(1),
        "expectedUpdatedAt": iso_milliseconds(run.updatedAt),
    }
    if outcome == "unknown":
        with pytest.raises(RuntimeError, match="Synthetic crash"):
            foreground.advance(owner.pk, target.pk, run.pk, body)
    else:
        foreground.advance(owner.pk, target.pk, run.pk, body)
    step = m.AgentStep.objects.get(runId=run)
    assert ORIGINAL in step.input
    assert not m.ResearchEvidence.objects.filter(runId=run).exists()
    usage = list(m.ResearchUsage.objects.filter(runId=run).values())
    preview = memory_deletion.preview_purge(owner.pk, doc.pk)
    assert set(preview["affectedRunIds"]) == {source.pk, run.pk}
    assert target.pk in preview["affectedProjectIds"]

    result = memory_deletion.purge(
        owner.pk, guard(doc.revision, documentId=doc.pk, confirmed=True)
    )
    assert set(result["affectedRunIds"]) == set(preview["affectedRunIds"])
    run.refresh_from_db()
    step.refresh_from_db()
    assert run.status == "cancelled" and json.loads(run.researchState)["purged"]
    assert step.input == "{}" and ORIGINAL not in (step.output or "")
    assert not m.ResearchMemoryOperation.objects.filter(
        userId=owner.pk, scope__startswith=f"research-model:v1:{run.pk}:"
    ).exists()
    assert list(m.ResearchUsage.objects.filter(runId=run).values()) == usage


@pytest.mark.parametrize("location", ["step", "state"])
def test_purge_matches_legacy_candidate_references_but_not_foreign_or_plain_text(
    shared_original, location
):
    owner, _origin, target, source, doc = shared_original
    stranger = m.User.objects.create(email=f"other-{uuid.uuid4().hex}@example.invalid")
    foreign_project = m.Project.objects.create(userId=stranger, title="Other owner")
    runs = []
    for project, structured in (
        (target, True),
        (target, False),
        (foreign_project, True),
    ):
        run = m.ValidationRun.objects.create(
            projectId=project,
            engineVersion=3,
            status="running",
            researchState='{"revision":1}',
        )
        work = (
            {"candidates": [{"id": doc.currentVersionId, "data": ORIGINAL}]}
            if structured
            else {"text": doc.currentVersionId}
        )
        if location == "state":
            run.researchState = stringify({"revision": 1, "inflightWork": work})
            run.save(update_fields=["researchState"])
        step = m.AgentStep.objects.create(
            runId=run,
            sequence=1,
            stage="planning",
            tool="memory",
            input=stringify(work) if location == "step" else "{}",
        )
        runs.append((run, step, step.input, run.researchState))
    legacy, unrelated, foreign = runs
    result = memory_deletion.purge(
        owner.pk, guard(doc.revision, documentId=doc.pk, confirmed=True)
    )
    assert set(result["affectedRunIds"]) == {source.pk, legacy[0].pk}
    for run, step, original_input, original_state in (unrelated, foreign):
        run.refresh_from_db()
        step.refresh_from_db()
        assert run.status == "running" and step.input == original_input
        assert run.researchState == original_state
    legacy[1].refresh_from_db()
    assert legacy[1].input == "{}"
