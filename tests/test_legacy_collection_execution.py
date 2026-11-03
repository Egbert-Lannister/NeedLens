import json
import uuid

import pytest
from django.utils import timezone
from test_deep_sources import native_site  # noqa: F401 - shared real HTTP fixture

from need2code.compat import iso_milliseconds
from need2code.core import models as m
from need2code.research import foreground, legacy_collection, legacy_materials
from need2code.research.identity import stringify
from need2code.research.policies import EXECUTION_POLICIES
from need2code.sources import configuration, deep


@pytest.mark.django_db(transaction=True)
def test_old_collection_preserves_one_task_and_continuation_after_commit_crash(
    native_site,  # noqa: F811 - imported pytest fixture
    monkeypatch,
):
    http, calls, _ = native_site
    monkeypatch.setattr(
        configuration,
        "collector",
        lambda *args, **kwargs: deep.NativeCollector(http=http),
    )
    owner = m.User.objects.create(email="old-source@example.test")
    project = m.Project.objects.create(userId=owner, title="Original sources")
    state = {
        **EXECUTION_POLICIES,
        "revision": 1,
        "round": 1,
        "planVersion": 1,
        "answers": {},
        "messages": [],
        "sourceIds": ["hackernews"],
        "markets": [{"language": "en", "priority": 1}],
        "sourceStatuses": [],
    }
    plan = {
        "objective": "Understand original research",
        "targetUsers": "Researchers",
        "markets": state["markets"],
        "sourceIds": ["hackernews"],
        "assumptions": [],
        "hypotheses": [
            {
                "id": "h",
                "question": "Which workflow fails?",
                "importance": "core",
                "requiresDirectFeedback": True,
            }
        ],
        "tasks": [
            {
                "id": "discover",
                "kind": "discover",
                "sourceId": "hackernews",
                "query": "original research",
                "language": "en",
                "hypothesisIds": ["h"],
                "rationale": "Read original accounts",
            }
        ],
    }
    run = m.ValidationRun.objects.create(
        projectId=project,
        engineVersion=3,
        objective=plan["objective"],
        status="running",
        currentStage="executing",
        researchState=stringify(state),
    )
    m.ResearchPlan.objects.create(
        runId=run,
        revision=1,
        version=1,
        data=stringify(plan),
        approvedAt=timezone.now(),
    )
    legacy_materials.enqueue(run, state, plan, plan["tasks"])

    def body():
        run.refresh_from_db()
        return {
            "expectedRevision": 1,
            "expectedUpdatedAt": iso_milliseconds(run.updatedAt),
            "idempotencyKey": uuid.uuid4().hex,
        }

    original_commit = legacy_collection.commit

    def crash(*args):
        original_commit(*args)
        raise RuntimeError("lost after source business commit")

    monkeypatch.setattr(legacy_collection, "commit", crash)
    with pytest.raises(RuntimeError):
        foreground.advance(owner.pk, project.pk, run.pk, body())
    assert len(calls) == 1
    assert not m.ResearchEvidence.objects.filter(runId=run).exists()
    assert m.ResearchTask.objects.get(runId=run).attempts == 1
    monkeypatch.setattr(legacy_collection, "commit", original_commit)
    foreground.resume(owner.pk, project.pk, run.pk, body())
    request = body()
    foreground.advance(owner.pk, project.pk, run.pk, request)
    foreground.advance(owner.pk, project.pk, run.pk, request)
    assert len(calls) == 1
    assert m.ResearchTask.objects.filter(runId=run, status="completed").count() == 1
    assert m.ResearchTask.objects.filter(runId=run, status="pending").count() == 1
    search_cp = m.CollectionCheckpointV3.objects.get(runId=run.pk)
    assert search_cp.status == "available" and json.loads(search_cp.state)["page"] == 2
    foreground.advance(owner.pk, project.pk, run.pk, body())
    assert len(calls) == 2
    root = m.ResearchTask.objects.get(runId=run, taskKey__contains='"extract"')
    root_cp = m.CollectionCheckpointV3.objects.get(runId=run.pk, taskKey=root.taskKey)
    assert root.status == "completed" and root.attempts == 1
    assert json.loads(root_cp.state)["ids"] == ["11", "12"]
    # Original v3 does not silently drain remaining pages. A deliberate task
    # references the durable cursor, preserving the original request binding.
    continuation = {
        **json.loads(root.spec),
        "id": "continue-root",
        "checkpointId": root_cp.pk,
    }
    legacy_materials.enqueue(run, state, plan, [continuation])
    foreground.advance(owner.pk, project.pk, run.pk, body())
    root_cp.refresh_from_db()
    assert root_cp.status == "consumed" and len(calls) == 4
    material = m.ResearchEvidence.objects.get(runId=run, kind="discussion")
    assert json.loads(material.data)["externalId"] == "11"
    assert json.loads(material.data)["parentId"] == "10"
    request = body()
    foreground.advance(owner.pk, project.pk, run.pk, request)
    foreground.advance(owner.pk, project.pk, run.pk, request)
    run.refresh_from_db()
    assert run.currentStage == "analyzing" and len(calls) == 4
    assert m.ResearchUsage.objects.filter(runId=run).count() == 3
    assert all(
        json.loads(run.researchState)[key] == value
        for key, value in EXECUTION_POLICIES.items()
    )
