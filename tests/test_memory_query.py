"""Freeze only original materials, preserving earlier request identities."""

import json
from copy import deepcopy
from types import SimpleNamespace

import pytest

from need2code.compat import iso_milliseconds
from need2code.core import models
from need2code.research import approval, intake, memory, memory_query
from need2code.research.identity import stringify, text_hash
from need2code.research.persistence import ResearchError

pytestmark = pytest.mark.django_db
TARGET = SimpleNamespace(model="fixture")


@pytest.fixture
def study():
    owner = models.User.objects.create(email="memory-study@example.invalid")
    project = models.Project.objects.create(userId=owner, title="Study")
    key = intake.create(
        owner.pk,
        project.pk,
        {
            "idempotencyKey": "new-study-test",
            "objective": "Retrieval",
            "source_ids": ["web"],
        },
    )
    run = models.ValidationRun.objects.get(pk=key)
    run.researchState = stringify({**json.loads(run.researchState), "planVersion": 1})
    run.status = "awaiting_plan"
    run.save()
    plan = {
        "objective": run.objective,
        "targetUsers": "Researchers",
        "markets": [{"language": "en", "priority": 1}],
        "hypotheses": [
            {
                "id": "h",
                "question": "Is retrieval useful?",
                "importance": "core",
                "requiresDirectFeedback": True,
            }
        ],
        "sourceIds": ["web"],
        "tasks": [
            {
                "id": "d",
                "kind": "discover",
                "sourceId": "web",
                "query": "retrieval",
                "language": "en",
                "hypothesisIds": ["h"],
                "rationale": "Find accounts",
            }
        ],
        "assumptions": [],
    }
    models.ResearchPlan.objects.create(
        runId=run, revision=1, version=1, data=stringify(plan)
    )
    return run


def save(run, name, **extra):
    item = {
        "sourceId": "web",
        "kind": "article",
        "language": "en",
        "url": f"https://example.invalid/{name}",
        "text": "Retrieval of requested records.",
        "retrievedAt": "2026-10-29T00:00:00.000Z",
        "completeness": "full",
        **extra,
    }
    return memory.save_version(run.projectId.userId_id, run.projectId_id, item, None)[
        "versionId"
    ]


def approve(run):
    body = {
        "expectedRevision": 1,
        "expectedUpdatedAt": iso_milliseconds(run.updatedAt),
        "idempotencyKey": "memory-approval",
        "version": 1,
    }
    for _ in range(2):
        approval.approve_plan(run.projectId.userId_id, run.projectId_id, run.pk, body)
    run.refresh_from_db()
    return json.loads(run.researchState)


def test_discovery_only_does_not_start_a_memory_call(study):
    save(study, "snippet", kind="search_snippet")
    save(study, "excluded", metadata={"excluded": True})
    save(
        study,
        "issue",
        sourceId="github",
        kind="issue",
        url="https://github.com/example/tools/issues/21",
        title="Retrieval daily digest",
        text="# Retrieval daily digest\nGenerated at: 2026-11-01\nProjects covered: 3\nIssues: 6 PRs: 2",
    )
    assert "memoryQuery" not in approve(study)
    assert study.currentStage == "executing"


@pytest.mark.parametrize("count", [1, 30, 31])
def test_only_eligible_originals_fill_the_page_in_rank_order(study, count):
    for index in range(31):
        save(study, f"snippet-{index}", kind="search_snippet", text="Retrieval")
    weakest = save(
        study,
        "late",
        text="Retrieval examples from an independent study of verified records.",
    )
    ranked = [save(study, index) for index in range(count - 1)]
    state = approve(study)
    assert study.currentStage == "memory"
    reference = state["memoryQuery"]
    assert reference["protocol"] == memory_query.PROTOCOL
    ids = (ranked + [weakest])[:30]
    assert [x["versionId"] for x in reference["candidates"]] == ids
    work = memory_query.prepare(study, state, TARGET)
    system, user = work["request"]["messages"]
    assert work["request"]["response_format"] == {"type": "json_object"}
    assert "JSON object" in system["content"]
    assert [x["versionId"] for x in json.loads(user["content"])["candidates"]] == ids
    assert (
        memory_query.prepare(study, state, None, context_only=True)["context"]
        == work["context"]
    )
    memory_query.authorize(study, state, work)
    with pytest.raises(ResearchError, match="MEMORY_ASSESSMENT_COVERAGE"):
        memory_query.validate('{"results":[]}', work["context"])


def test_legacy_replay_retains_the_exact_approved_candidates_and_instructions(study):
    key = save(study, "snippet", kind="search_snippet")
    save(study, "original")
    state = approve(study)
    frozen = memory_query.prepare(study, state, TARGET)
    old = deepcopy(state)
    ref = old["memoryQuery"]
    del ref["protocol"]
    version = models.ResearchDocumentVersion.objects.get(pk=key)
    ref["candidates"].insert(
        0,
        {
            "versionId": key,
            "dataHash": text_hash(version.data),
            "contentHash": version.contentHash,
        },
    )
    work = memory_query.prepare(study, old, TARGET)
    system, user = work["request"]["messages"]
    assert "Return a single JSON object" not in system["content"]
    assert json.loads(user["content"])["candidates"][0]["versionId"] == key
    expected = memory_query.prepare_model_work(
        purpose="memory_applicability",
        context=work["context"],
        target=TARGET,
        skill_name="research-memory",
        payload=json.loads(user["content"]),
        contract=memory_query.Assessments,
    )
    assert stringify(work) == stringify(expected)
    # No fresh rank calculation after approval, even if a closer match arrives.
    save(study, "newer", text="Retrieval")
    assert memory_query.prepare(study, json.loads(stringify(old)), TARGET) == work
    assert memory_query.prepare(study, state, TARGET) == frozen
    memory_query.authorize(study, old, work)
    tampered = deepcopy(state)
    del tampered["memoryQuery"]["protocol"]
    with pytest.raises(ResearchError, match="MEMORY_QUERY_CHANGED"):
        memory_query.authorize(study, tampered, frozen)
    tampered["memoryQuery"]["protocol"] = "unsupported"
    with pytest.raises(ResearchError, match="MEMORY_QUERY_CHANGED"):
        memory_query.prepare(study, tampered, TARGET)
