"""Agent choices select real bounded work while preserving domain prerequisites."""

import json
import os
import subprocess
import sys
import uuid
from datetime import timedelta
from types import SimpleNamespace

import pytest
from django.utils import timezone

from need2code.core.models import (
    AgentStep,
    Project,
    ResearchClaimV3,
    ResearchDocument,
    ResearchGapV3,
    ResearchPlan,
    ResearchProcessedEvidenceV3,
    ResearchTask,
    User,
    ValidationRun,
)
from need2code.research import (
    agent_actions,
    analysis,
    approval,
    collection,
    evaluation,
    evidence,
    intake,
    planning,
)
from need2code.research.identity import bound_hash, stringify
from need2code.research.persistence import ResearchError
from need2code.research.plans import parse_plan, task_key

pytestmark = pytest.mark.django_db
TARGET = SimpleNamespace(model="synthetic-model")


def create_run(stage="executing", *, tasks=True):
    owner = User.objects.create(email=f"actions-{uuid.uuid4().hex}@example.invalid")
    project = Project.objects.create(userId=owner, title="Study evidence workflows")
    run_id = intake.create(
        owner.pk,
        project.pk,
        {
            "idempotencyKey": uuid.uuid4().hex,
            "source_ids": ["hackernews"],
            "objective": "Study evidence workflows",
        },
    )
    run = ValidationRun.objects.get(pk=run_id)
    state = json.loads(run.researchState)
    state["planVersion"] = 1
    plan = parse_plan(
        {
            "objective": run.objective,
            "targetUsers": "Researchers",
            "markets": [{"language": "en", "priority": 1}],
            "hypotheses": [
                {
                    "id": name,
                    "question": "Does this workflow need improvement?",
                    "importance": "core",
                    "requiresDirectFeedback": False,
                }
                for name in ("h1", "h2")
            ],
            "sourceIds": ["hackernews"],
            "tasks": [
                {
                    "id": "t" + str(index),
                    "kind": "discover",
                    "sourceId": "hackernews",
                    "query": query,
                    "language": "en",
                    "hypothesisIds": ["h1"],
                    "rationale": "Inspect source accounts",
                }
                for index, query in enumerate(("first query", "second query"))
            ]
            if tasks
            else [],
            "assumptions": [],
        }
    )
    ResearchPlan.objects.create(
        runId=run,
        revision=1,
        version=1,
        approvedAt=timezone.now(),
        data=stringify(plan),
    )
    # Several scenarios select the first or second query by position. On a
    # coarse clock, equal timestamps would let random task IDs decide the order.
    first_created = timezone.now() - timedelta(microseconds=1)
    approval.enqueue(run, state, plan["tasks"])
    if plan["tasks"]:
        ResearchTask.objects.filter(
            runId=run, taskKey=task_key(plan["tasks"][0])
        ).update(createdAt=first_created)
    for gap in approval.gaps(plan):
        ResearchGapV3.objects.create(
            runId=run.pk,
            revision=1,
            gapKey=gap["id"],
            hypothesisId=gap["hypothesisId"],
            language=gap["language"],
            data=stringify(gap),
        )
    run.currentStage, run.researchState = stage, stringify(state)
    run.save()
    return run, state, plan


def add_material(run):
    return evidence.store(
        run,
        1,
        [
            {
                "sourceId": "manual",
                "kind": "manual",
                "url": "manual://test/original",
                "title": "Private source title",
                "text": "Private source prose about lost notes.",
                "language": "en",
                "method": "existing_project_import",
                "completeness": "full",
                "metadata": {},
            }
        ],
        ["h1", "h2"],
    )[0]


def mark_analyzed(run, state, plan):
    for work in analysis.works(run, state, plan, analysis.originals(run, state)):
        ResearchProcessedEvidenceV3.objects.create(
            runId=run.pk, revision=1, evidenceId=work["key"]
        )


def test_collection_choice_changes_the_actual_source_request():
    run, state, _ = create_run()
    choices = agent_actions.candidates(run, state)
    assert len(choices) == 2 and choices == agent_actions.candidates(run, state)
    prepared = [agent_actions.prepare(run, state, TARGET, choice) for choice in choices]
    assert {item["request"]["task"]["query"] for item in prepared} == {
        "first query",
        "second query",
    }
    assert prepared[0]["context"]["taskId"] != prepared[1]["context"]["taskId"]
    assert all(
        set(choice) == agent_actions.FIELDS
        and choice["budget"] == "source"
        and choice["gap_ids"]
        for choice in choices
    )
    # The workflow route keeps its first pending task and its original context.
    workflow = collection.prepare(run, state, TARGET)
    assert workflow["request"] == prepared[0]["request"]
    assert "taskNotBefore" not in workflow["context"]


def test_selection_cannot_cross_runs_or_approved_source_scope():
    run, state, _ = create_run()
    choice = agent_actions.candidates(run, state)[0]
    other, other_state, _ = create_run()
    with pytest.raises(ResearchError, match="AGENT_ACTION_STALE"):
        agent_actions.prepare(other, other_state, TARGET, choice)
    with pytest.raises(ResearchError, match="AGENT_ACTION_UNAVAILABLE"):
        collection.prepare(
            other,
            other_state,
            TARGET,
            selection={"kind": "collect_page", "ref": choice["ref"]},
        )
    task = ResearchTask.objects.get(pk=choice["ref"])
    task.spec = stringify({**json.loads(task.spec), "sourceId": "reddit"})
    task.save(update_fields=["spec"])
    with pytest.raises(ResearchError, match="INVALID_PLAN"):
        agent_actions.candidates(run, state)
    with pytest.raises(ResearchError, match="INVALID_PLAN"):
        collection.prepare(
            run, state, TARGET, selection={"kind": "collect_page", "ref": task.pk}
        )


def test_cooldown_has_no_candidate_until_due_and_invalidates_existing_choice():
    run, state, _ = create_run()
    choice = agent_actions.candidates(run, state)[0]
    future = timezone.now() + timedelta(minutes=2)
    ResearchTask.objects.filter(runId=run).update(nextAttemptAt=future)
    assert agent_actions.candidates(run, state) == []
    assert agent_actions.wait_until(run, state) == future
    with pytest.raises(ResearchError, match="AGENT_ACTION_STALE"):
        agent_actions.prepare(run, state, TARGET, choice)
    with pytest.raises(ResearchError, match="AGENT_ACTION_UNAVAILABLE"):
        collection.prepare(
            run, state, TARGET, selection={"kind": "transition", "ref": None}
        )
    ResearchTask.objects.filter(pk=choice["ref"]).update(nextAttemptAt=None)
    assert len(agent_actions.candidates(run, state)) == 1
    assert agent_actions.wait_until(run, state) is None
    ResearchTask.objects.filter(runId=run).update(status="completed")
    (transition,) = agent_actions.candidates(run, state)
    assert transition["kind"] == "transition" and transition["budget"] == "local"


def test_analysis_choice_changes_registered_hypothesis_in_the_model_request():
    run, state, _ = create_run("analyzing", tasks=False)
    add_material(run)
    choices = agent_actions.candidates(run, state)
    assert len(choices) == 2 and {choice["kind"] for choice in choices} == {"analyze"}
    prepared = [agent_actions.prepare(run, state, TARGET, choice) for choice in choices]
    payloads = [
        json.loads(item["request"]["messages"][1]["content"]) for item in prepared
    ]
    assert {payload["hypothesis"]["id"] for payload in payloads} == {"h1", "h2"}
    assert (
        prepared[0]["context"]["work"]["key"] != prepared[1]["context"]["work"]["key"]
    )
    assert "Private source" not in stringify(choices)
    assert analysis.prepare(run, state, TARGET) == prepared[0]
    ResearchProcessedEvidenceV3.objects.create(
        runId=run.pk, revision=1, evidenceId=choices[0]["ref"]
    )
    with pytest.raises(ResearchError, match="AGENT_ACTION_STALE"):
        agent_actions.prepare(run, state, TARGET, choices[0])


def test_analysis_dependencies_and_current_material_authorization():
    run, state, plan = create_run("analyzing", tasks=False)
    evidence_id = add_material(run)
    chosen = agent_actions.candidates(run, state)[0]
    with pytest.raises(ResearchError, match="AGENT_ACTION_UNAVAILABLE"):
        analysis.prepare(
            run, state, TARGET, selection={"kind": "transition", "ref": None}
        )
    mark_analyzed(run, state, plan)
    claim = ResearchClaimV3.objects.create(
        runId=run.pk,
        revision=1,
        hypothesisId="h1",
        language="en",
        semanticKey="test",
        statement="A candidate claim",
        data=stringify(
            {
                "protocol": analysis.PROTOCOL,
                "evidenceIds": [evidence_id],
                "hypothesisId": "h1",
                "language": "en",
                "citations": [],
            }
        ),
    )
    (semantic,) = agent_actions.candidates(run, state)
    assert semantic["kind"] == "semantic"
    with pytest.raises(ResearchError, match="AGENT_ACTION_UNAVAILABLE"):
        analysis.prepare(
            run, state, TARGET, selection={"kind": "fidelity", "ref": claim.pk}
        )
    claim.data = stringify(
        {**json.loads(claim.data), "semanticReview": {"citations": []}}
    )
    claim.save(update_fields=["data"])
    (fidelity,) = agent_actions.candidates(run, state)
    assert fidelity["kind"] == "fidelity"
    with pytest.raises(ResearchError, match="AGENT_ACTION_STALE"):
        agent_actions.prepare(run, state, TARGET, semantic)
    ResearchDocument.objects.filter(originProjectId=run.projectId_id).update(
        deletedAt=timezone.now()
    )
    with pytest.raises(ResearchError, match="MEMORY_ACCESS_REVOKED"):
        agent_actions.prepare(run, state, TARGET, chosen)


def test_evaluation_selects_independent_scopes_and_enforces_review_then_compile():
    run, state, _ = create_run("evaluating", tasks=False)
    choices = agent_actions.candidates(run, state)
    assert len(choices) == 2 and all(
        choice["kind"] == "evaluate_draft" for choice in choices
    )
    prepared = [agent_actions.prepare(run, state, TARGET, choice) for choice in choices]
    assert {item["context"]["scope"]["hypothesis"]["id"] for item in prepared} == {
        "h1",
        "h2",
    }
    with pytest.raises(ResearchError, match="AGENT_ACTION_UNAVAILABLE"):
        evaluation.prepare(
            run,
            state,
            TARGET,
            selection={"kind": "evaluate_review", "ref": choices[0]["ref"]},
        )
    with pytest.raises(ResearchError, match="AGENT_ACTION_UNAVAILABLE"):
        evaluation.prepare(
            run, state, TARGET, selection={"kind": "transition", "ref": None}
        )
    step = AgentStep.objects.create(
        runId=run,
        sequence=1,
        stage="evaluating",
        tool="test",
        input=stringify(prepared[1]),
    )
    state["foregroundWork"] = {"stepId": step.pk}
    evaluation.commit(run, state, {"saved": "draft"})
    choices_after = agent_actions.candidates(run, state)
    review = next(
        choice for choice in choices_after if choice["kind"] == "evaluate_review"
    )
    assert review["ref"] == choices[1]["ref"]
    review_work = agent_actions.prepare(run, state, TARGET, review)
    assert review_work["context"]["draft"] == {"saved": "draft"}
    state["pythonEvaluationScopes"] = {
        "inputHash": bound_hash(evaluation.inputs(run, state)),
        "scopes": [
            {
                "key": item["context"]["key"],
                "scope": item["context"]["scope"],
                "draft": {},
                "review": {},
            }
            for item in prepared
        ],
    }
    (compile_choice,) = agent_actions.candidates(run, state)
    assert (
        compile_choice["kind"] == "transition" and compile_choice["budget"] == "local"
    )
    assert agent_actions.prepare(run, state, TARGET, compile_choice)["request"] == {
        "internal": "compile"
    }


def test_planning_step_is_public_metadata_and_waiting_runs_have_no_actions():
    run, state, _ = create_run("planning", tasks=False)
    (choice,) = agent_actions.candidates(run, state)
    assert choice["kind"] == "stage_step" and choice["budget"] == "model"
    prepared = agent_actions.prepare(run, state, TARGET, choice)
    assert prepared["request"]["model"] == TARGET.model
    assert agent_actions.handler(choice, "planning").__name__.endswith("planning")
    with pytest.raises(ResearchError, match="AGENT_ACTION_UNAVAILABLE"):
        agent_actions.handler(choice, "executing")
    run.status = "awaiting_plan"
    assert agent_actions.candidates(run, state) == []


def test_unapproved_plan_never_produces_collection_candidates():
    run, state, _ = create_run()
    ResearchPlan.objects.filter(runId=run).update(approvedAt=None)
    with pytest.raises(ResearchError, match="APPROVED_PLAN_REQUIRED"):
        agent_actions.candidates(run, state)


@pytest.mark.parametrize(
    "status",
    [
        "unsupported",
        "needs_configuration",
        "needs_login",
        "access_denied",
        "permission_denied",
    ],
)
def test_source_readiness_blocks_candidates_and_does_not_schedule_denied_work(
    monkeypatch, status
):
    run, state, _ = create_run()
    choice = agent_actions.candidates(run, state)[0]

    def readiness(ids, owner):
        assert owner == run.projectId.userId_id
        return [
            {
                "sourceId": "hackernews",
                "status": "unverified",
                "discovery": status,
                "detail": "unverified",
            }
        ]

    monkeypatch.setattr(planning, "readiness", readiness)
    assert agent_actions.candidates(run, state) == []
    with pytest.raises(ResearchError, match="AGENT_ACTION_STALE"):
        agent_actions.prepare(run, state, TARGET, choice)
    # The pre-existing workflow preparation has no new readiness policy.
    assert collection.prepare(run, state, TARGET)["request"]["task"]
    ResearchTask.objects.filter(runId=run).update(
        nextAttemptAt=timezone.now() + timedelta(hours=2)
    )
    assert agent_actions.wait_until(run, state) is None


def test_ready_source_and_task_capability_are_independently_selectable(monkeypatch):
    run, state, plan = create_run()
    tasks = list(ResearchTask.objects.filter(runId=run).order_by("createdAt", "id"))
    first = json.loads(tasks[0].spec)
    first.update(kind="extract", url="https://news.ycombinator.com/item?id=123")
    tasks[0].spec = stringify(first)
    tasks[0].save(update_fields=["spec"])
    second = {**json.loads(tasks[1].spec), "sourceId": "reddit"}
    tasks[1].spec = stringify(second)
    tasks[1].save(update_fields=["spec"])
    plan["sourceIds"].append("reddit")
    ResearchPlan.objects.filter(runId=run).update(data=stringify(plan))
    monkeypatch.setattr(
        planning,
        "readiness",
        lambda *args: [
            {
                "sourceId": "hackernews",
                "status": "unverified",
                "discovery": "needs_login",
                "detail": "unverified",
            },
            {
                "sourceId": "reddit",
                "status": "access_denied",
                "discovery": "access_denied",
                "detail": "access_denied",
            },
        ],
    )
    (chosen,) = agent_actions.candidates(run, state)
    assert chosen["ref"] == tasks[0].pk
    due = timezone.now() + timedelta(minutes=2)
    ResearchTask.objects.filter(pk=tasks[0].pk).update(nextAttemptAt=due)
    ResearchTask.objects.filter(pk=tasks[1].pk).update(
        nextAttemptAt=timezone.now() + timedelta(days=1)
    )
    assert agent_actions.wait_until(run, state) == due


@pytest.mark.parametrize("source", ["rss", "discourse"])
def test_registered_discovery_urls_only_satisfy_missing_configuration(
    monkeypatch, source
):
    run, state, plan = create_run()
    ResearchTask.objects.filter(runId=run).delete()
    spec = {
        **plan["tasks"][0],
        "sourceId": source,
        "urls": ["https://forum.example.org/feed.xml"],
    }
    plan["sourceIds"] = [source]
    plan["tasks"] = [spec]
    plan = parse_plan(plan)
    ResearchPlan.objects.filter(runId=run).update(data=stringify(plan))
    approval.enqueue(run, state, plan["tasks"])
    readiness = {
        "sourceId": source,
        "status": "needs_configuration",
        "discovery": "needs_configuration",
        "detail": "unverified",
    }
    monkeypatch.setattr(planning, "readiness", lambda *args: [readiness])
    (choice,) = agent_actions.candidates(run, state)
    assert agent_actions.prepare(run, state, TARGET, choice)["request"]["task"]["urls"]
    readiness.update(status="access_denied", discovery="access_denied")
    assert agent_actions.candidates(run, state) == []
    assert agent_actions.wait_until(run, state) is None


def test_source_cooldown_scheduler_waits_without_claims_or_step_cost(tmp_path):
    env = dict(
        os.environ,
        NEED2CODE_DATABASE=str(tmp_path / "agent-source-delay.db"),
        NEED2CODE_SECRET_KEY="synthetic-agent-source-delay",
        DJANGO_SETTINGS_MODULE="need2code.settings",
    )
    script = r"""
import django
django.setup()
import sys
from datetime import timedelta
from django.core.management import call_command
from django.db import connections
from django.utils import timezone
from need2code.agent_runs import store
from need2code.agent_runs.models import AgentRunJob
from need2code.core.models import ResearchTask, ValidationRun
from need2code.research.identity import stringify
sys.path.insert(0, 'tests')
from test_agent_actions import create_run

call_command('migrate', verbosity=0)
run, state, _ = create_run()
state.update(orchestrationProtocol='research-agent-v1', agentControl={'pendingAction': None})
run.researchState = stringify(state)
run.save(update_fields=['researchState'])
before = run.updatedAt
job = AgentRunJob.objects.create(run=run, revision=1)
due = timezone.now() + timedelta(minutes=3)
ResearchTask.objects.filter(runId=run).update(nextAttemptAt=due)
healthy, _, _ = create_run('planning', tasks=False)
other = AgentRunJob.objects.create(run=healthy, revision=1)
claim = store.claim_next()
assert claim.pk == other.pk
job.refresh_from_db()
assert job.steps == 0 and job.claim_token is None and job.available_at == due
assert job.status == 'queued'
assert store.claim_next() is None
assert ValidationRun.objects.get(pk=run.pk).updatedAt == before
connections.close_all()
assert AgentRunJob.objects.get(pk=job.pk).available_at == due

# Explicit mutations also preserve the delay rather than burning a fresh claim.
store.sync_job(run)
job.refresh_from_db()
assert job.steps == 0 and job.available_at == due

# A page that establishes a new source backoff schedules its next decision.
ResearchTask.objects.filter(runId=run).update(nextAttemptAt=None)
AgentRunJob.objects.filter(pk=job.pk).update(available_at=timezone.now())
claim = store.claim_next()
assert claim.pk == job.pk
ResearchTask.objects.filter(runId=run).update(nextAttemptAt=due)
assert store.finish_claim(claim.pk, claim.claim_token)
job.refresh_from_db()
assert job.steps == 1 and job.status == 'queued' and job.available_at == due
assert store.claim_next() is None

# Frozen or already selected work stays claimable so recovery is unchanged.
for change in ({'foregroundWork': {'stepId': 'frozen'}},
               {'agentControl': {'pendingAction': {'id': 'selected'}}}):
    assert store.source_due(run, {**state, **change}) is None
# Workflow has no coordinator. Future pages wait; a due page is still claimed.
workflow_state = {**state, 'orchestrationProtocol': None}
assert store.source_due(run, workflow_state) == due
ready = ResearchTask.objects.filter(runId=run).order_by('createdAt', 'id').first()
ready.nextAttemptAt = None
ready.save(update_fields=['nextAttemptAt'])
assert store.source_due(run, workflow_state) is None
ready.nextAttemptAt = due
ready.save(update_fields=['nextAttemptAt'])
legacy_state = {key: value for key, value in workflow_state.items() if key != 'foregroundProtocol'}
assert store.source_due(run, legacy_state) == due
workflow, wf_state, _ = create_run()
wf_job = AgentRunJob.objects.create(run=workflow, revision=wf_state['revision'])
ResearchTask.objects.filter(runId=workflow).update(nextAttemptAt=due)
assert store.claim_next() is None
wf_job.refresh_from_db()
assert wf_job.status == 'queued' and wf_job.error is None and wf_job.steps == 0
assert wf_job.available_at == due
print('agent-source-delay-ok')
"""
    result = subprocess.run(
        [sys.executable, "-c", script],
        env=env,
        capture_output=True,
        text=True,
        timeout=60,
        check=False,
    )
    assert result.returncode == 0, result.stdout + result.stderr
    assert "agent-source-delay-ok" in result.stdout
