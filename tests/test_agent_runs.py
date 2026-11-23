"""Scheduling boundaries use a fake domain executor and an isolated Django DB."""

import json
import os
import subprocess
import sys
import uuid
from contextlib import nullcontext
from datetime import timedelta
from types import SimpleNamespace

import pytest
from django.core.management import call_command
from django.db import connection
from django.utils import timezone

from need2code.agent_runs import services, store, worker
from need2code.agent_runs.models import AgentRunJob
from need2code.compat import iso_milliseconds
from need2code.core.models import (
    AgentStep,
    Project,
    ResearchMemoryOperation,
    ResearchPlan,
    User,
    ValidationRun,
)
from need2code.research import agent, approval, insights, ledger, model_client
from need2code.research.identity import bound_hash, stringify
from need2code.research.persistence import ResearchError, next_timestamp

pytestmark = pytest.mark.django_db


@pytest.fixture
def project():
    owner = User.objects.create(email=f"agent-{uuid.uuid4().hex}@example.invalid")
    return Project.objects.create(
        userId=owner, title="Test research", ideaDescription="Test objective"
    )


def create_run(project, **options):
    body = {"idempotencyKey": uuid.uuid4().hex, "source_ids": ["reddit"], **options}
    run_id = services.create(project.userId_id, project.pk, body)
    return ValidationRun.objects.get(pk=run_id), body


def command(run, **options):
    run.refresh_from_db()
    return {
        "expectedRevision": json.loads(run.researchState)["revision"],
        "expectedUpdatedAt": iso_milliseconds(run.updatedAt),
        "idempotencyKey": uuid.uuid4().hex,
        **options,
    }


def job_for(run):
    return AgentRunJob.objects.get(run=run)


def fake_advance(monkeypatch, *, status="running", callback=None):
    calls = []

    def perform(owner, project_id, run_id, body, *, job_token=None):
        store.assert_execution_allowed(run_id)
        assert job_token and store.execution_claim.get()[1] == job_token
        run = store.owned_run(owner, project_id, run_id)
        assert body["expectedUpdatedAt"] == iso_milliseconds(run.updatedAt)
        calls.append(run_id)
        if callback:
            callback(run)
        else:
            run.status, run.updatedAt = status, next_timestamp(run.updatedAt)
            run.save(update_fields=["status", "updatedAt"])

    monkeypatch.setattr(agent, "advance", perform)
    return calls


def test_create_is_opt_in_owned_and_idempotent(project):
    run, _ = create_run(project)
    assert not AgentRunJob.objects.filter(run=run).exists()
    with pytest.raises(ResearchError, match="NOT_FOUND"):
        services.enqueue("another-owner", project.pk, run.pk, command(run))
    run.status = "cancelled"
    run.save(update_fields=["status"])
    queued, request = create_run(project, execution_mode="worker")
    job = job_for(queued)
    assert job.status == "queued" and job.step_limit == 100
    job.status = "interrupted"
    job.save(update_fields=["status"])
    assert services.create(project.userId_id, project.pk, request) == queued.pk
    assert job_for(queued).status == "interrupted"
    with pytest.raises(ResearchError, match="IDEMPOTENCY_CONFLICT"):
        services.create(project.userId_id, project.pk, {**request, "step_limit": 3})


@pytest.mark.parametrize("limit", [0, 1001, True, "10"])
def test_step_limit_validation(project, limit):
    with pytest.raises(ResearchError, match="INVALID_AGENT_STEP_LIMIT"):
        create_run(project, execution_mode="worker", step_limit=limit)
    assert not ValidationRun.objects.filter(projectId=project).exists()


def test_queue_replay_does_not_restart_and_stale_request_is_rejected(project):
    run, _ = create_run(project)
    body = command(run)
    stale = {**body, "expectedRevision": 2}
    with pytest.raises(ResearchError, match="STALE_RESEARCH"):
        services.enqueue(project.userId_id, project.pk, run.pk, stale)
    job = services.enqueue(project.userId_id, project.pk, run.pk, body)
    job.status = "cancelled"
    job.save(update_fields=["status"])
    assert (
        services.enqueue(project.userId_id, project.pk, run.pk, body).status
        == "cancelled"
    )
    with pytest.raises(ResearchError, match="IDEMPOTENCY_CONFLICT"):
        services.enqueue(
            project.userId_id, project.pk, run.pk, {**body, "step_limit": 2}
        )


@pytest.mark.parametrize("legacy", [True, False])
def test_queue_rejects_legacy_or_frozen_unknown_work(project, legacy):
    run, _ = create_run(project)
    if legacy:
        run.engineVersion = 2
    else:
        state = store.state(run)
        state["foregroundWork"] = {"stepId": "unknown", "workHash": "hash"}
        run.researchState = stringify(state)
    run.save()
    expected = "LEGACY_READ_ONLY" if legacy else "MODEL_RECOVERY_RESUME_REQUIRED"
    with pytest.raises(ResearchError, match=expected):
        services.enqueue(project.userId_id, project.pk, run.pk, command(run))


def test_claim_is_exclusive_and_foreground_cannot_advance(project):
    run, _ = create_run(project, execution_mode="worker")
    with pytest.raises(ResearchError, match="RUN_SCHEDULED"):
        services.advance(project.userId_id, project.pk, run.pk, command(run))
    claim = store.claim_next()
    assert claim and claim.steps == 1
    assert store.claim_next() is None
    with store.claim_context(claim.pk, claim.claim_token):
        store.assert_execution_allowed(run.pk)
    with (
        store.claim_context(claim.pk, "wrong-token"),
        pytest.raises(ResearchError, match="STALE_AGENT_CLAIM"),
    ):
        store.assert_execution_allowed(run.pk)
    with pytest.raises(ResearchError, match="RUN_SCHEDULED"):
        store.assert_execution_allowed(run.pk)


@pytest.mark.parametrize(
    "status", ["awaiting_plan", "awaiting_approval", "clarifying", "completed"]
)
def test_worker_stops_at_human_approval_and_terminal_states(
    project, monkeypatch, status
):
    run, _ = create_run(project, execution_mode="worker")
    calls = fake_advance(monkeypatch, status=status)
    assert worker.run_once() is True
    assert worker.run_once() is False
    assert calls == [run.pk]
    assert job_for(run).status == ("completed" if status == "completed" else "waiting")


def test_plan_approval_explicitly_requeues_and_replay_never_restarts(
    project, monkeypatch
):
    run, _ = create_run(project, execution_mode="worker")
    fake_advance(monkeypatch, status="awaiting_plan")
    worker.run_once()
    run.refresh_from_db()
    state = store.state(run)
    state["planVersion"] = 1
    run.researchState = stringify(state)
    run.save(update_fields=["researchState"])
    ResearchPlan.objects.create(
        runId=run,
        revision=1,
        version=1,
        data=stringify(
            {
                "objective": "Decide whether to research",
                "targetUsers": "Test users",
                "markets": [{"language": "en", "priority": 1}],
                "hypotheses": [
                    {
                        "id": "h1",
                        "question": "Is the problem frequent?",
                        "importance": "core",
                        "requiresDirectFeedback": True,
                    }
                ],
                "sourceIds": ["reddit"],
                "tasks": [],
                "assumptions": [],
            }
        ),
    )
    body = command(run, version=1)
    services.approve_plan(project.userId_id, project.pk, run.pk, body)
    assert job_for(run).status == "queued"
    job = job_for(run)
    job.status = "interrupted"
    job.save(update_fields=["status"])
    services.approve_plan(project.userId_id, project.pk, run.pk, body)
    assert job_for(run).status == "interrupted"


def test_cancel_in_flight_revokes_claim_and_completion_cannot_requeue(
    project, monkeypatch
):
    run, _ = create_run(project, execution_mode="worker")

    def cancel(current):
        services.stop(
            project.userId_id, project.pk, current.pk, "cancel", command(current)
        )

    fake_advance(monkeypatch, callback=cancel)
    assert worker.run_once()
    job = job_for(run)
    assert job.status == "cancelled" and job.claim_token is None
    assert worker.run_once() is False


def test_expired_claim_is_interrupted_without_automatic_retry(project, monkeypatch):
    run, _ = create_run(project, execution_mode="worker")
    claim = store.claim_next()
    AgentRunJob.objects.filter(pk=claim.pk).update(
        claim_until=timezone.now() - timedelta(seconds=1)
    )
    calls = fake_advance(monkeypatch)
    assert worker.run_once() is False
    job = job_for(run)
    assert job.status == "interrupted" and job.error == "AGENT_WORKER_INTERRUPTED"
    assert calls == [] and job.steps == 1
    assert store.finish_claim(claim.pk, claim.claim_token) is False


@pytest.mark.parametrize(
    "checkpoint", ["{corrupt", "[]", '{"revision": true}', '{"revision": "1"}']
)
def test_worker_isolates_invalid_checkpoint_and_continues_other_jobs(
    project, monkeypatch, checkpoint
):
    monkeypatch.setattr(
        worker.health,
        "monitor",
        lambda: nullcontext(SimpleNamespace(check=lambda: None)),
    )
    broken, _ = create_run(project, execution_mode="worker")
    other_project = Project.objects.create(
        userId=project.userId, title="Healthy research", ideaDescription="Test"
    )
    healthy, _ = create_run(other_project, execution_mode="worker")
    ValidationRun.objects.filter(pk=broken.pk).update(researchState=checkpoint)
    AgentRunJob.objects.filter(run=broken).update(
        available_at=timezone.now() - timedelta(seconds=1)
    )
    calls = fake_advance(monkeypatch, status="awaiting_plan")
    monkeypatch.setattr(
        worker.time, "sleep", lambda _: pytest.fail("Healthy job must remain runnable")
    )
    worker.run_forever(stop=lambda: bool(calls))
    assert calls == [healthy.pk]
    job = job_for(broken)
    assert (job.status, job.error, job.steps) == (
        "interrupted",
        "INVALID_CHECKPOINT",
        0,
    )
    assert job.claim_token is None and job.claim_until is None
    assert job_for(healthy).status == "waiting"
    assert worker.run_once() is False


@pytest.mark.parametrize(
    "run_status, job_status, error",
    [
        ("completed", "completed", None),
        ("cancelled", "cancelled", None),
        ("paused", "paused", None),
        ("failed", "failed", "RESEARCH_FAILED"),
        ("awaiting_plan", "waiting", None),
        ("awaiting_approval", "waiting", None),
        ("clarifying", "waiting", None),
        ("running", "interrupted", "AGENT_WORKER_INTERRUPTED"),
        ("pending", "interrupted", "AGENT_WORKER_INTERRUPTED"),
    ],
)
def test_expired_claim_preserves_committed_domain_status(
    project, monkeypatch, run_status, job_status, error
):
    run, _ = create_run(project, execution_mode="worker")
    claim = store.claim_next()
    # Simulate a committed domain transition followed by process exit before
    # finish_claim can save the scheduling receipt.
    ValidationRun.objects.filter(pk=run.pk).update(status=run_status)
    AgentRunJob.objects.filter(pk=claim.pk).update(
        claim_until=timezone.now() - timedelta(seconds=1)
    )
    calls = fake_advance(monkeypatch)
    assert worker.run_once() is False
    run.refresh_from_db()
    job = job_for(run)
    assert run.status == run_status
    assert (job.status, job.error, job.steps) == (job_status, error, 1)
    assert job.claim_token is None and job.claim_until is None
    assert store.finish_claim(claim.pk, claim.claim_token) is False
    assert calls == []


@pytest.mark.parametrize(
    "run_status, job_status, error",
    [
        ("completed", "completed", None),
        ("cancelled", "cancelled", None),
        ("paused", "paused", None),
        ("failed", "failed", "RESEARCH_FAILED"),
        ("awaiting_plan", "waiting", None),
        ("awaiting_approval", "waiting", None),
        ("clarifying", "waiting", None),
        ("running", "interrupted", "MODEL_CONNECTION_FAILED"),
        ("pending", "interrupted", "MODEL_CONNECTION_FAILED"),
    ],
)
def test_worker_error_after_committed_stop_preserves_domain_status(
    project, monkeypatch, run_status, job_status, error
):
    run, _ = create_run(project, execution_mode="worker")

    def commit_then_fail(current):
        ValidationRun.objects.filter(pk=current.pk).update(status=run_status)
        raise ResearchError("MODEL_CONNECTION_FAILED")

    calls = fake_advance(monkeypatch, callback=commit_then_fail)
    assert worker.run_once() is True
    run.refresh_from_db()
    job = job_for(run)
    assert run.status == run_status
    assert (job.status, job.error, job.steps) == (job_status, error, 1)
    assert job.claim_token is None and job.claim_until is None
    assert worker.run_once() is False
    assert calls == [run.pk]


@pytest.mark.parametrize(
    "error",
    [
        ResearchError("MODEL_RECOVERY_RESUME_REQUIRED"),
        RuntimeError("secret-key-must-not-leak"),
    ],
)
def test_unknown_or_failed_call_requires_user_intervention(project, monkeypatch, error):
    run, _ = create_run(project, execution_mode="worker")

    def fail(current):
        raise error

    calls = fake_advance(monkeypatch, callback=fail)
    assert worker.run_once() is True
    assert worker.run_once() is False
    job = job_for(run)
    assert calls == [run.pk] and job.status == "interrupted"
    assert "secret" not in json.dumps(store.summary(job))


def test_budget_is_cumulative_and_requires_explicit_extension(project, monkeypatch):
    run, _ = create_run(project, execution_mode="worker", step_limit=1)
    calls = fake_advance(monkeypatch)
    assert worker.run_once()
    job = job_for(run)
    assert (job.status, job.steps, job.error) == (
        "waiting",
        1,
        "AGENT_STEP_LIMIT_REACHED",
    )
    assert worker.run_once() is False
    with pytest.raises(ResearchError, match="AGENT_STEP_LIMIT_REACHED"):
        services.enqueue(project.userId_id, project.pk, run.pk, command(run))
    services.enqueue(project.userId_id, project.pk, run.pk, command(run, step_limit=2))
    assert worker.run_once()
    assert job_for(run).steps == 2
    assert calls == [run.pk, run.pk]


def test_pause_resume_preserves_steps_and_requeues_only_explicitly(
    project, monkeypatch
):
    run, _ = create_run(project, execution_mode="worker")
    fake_advance(monkeypatch)
    worker.run_once()
    services.stop(project.userId_id, project.pk, run.pk, "pause", command(run))
    assert job_for(run).status == "paused"
    assert worker.run_once() is False
    body = command(run)
    services.resume(project.userId_id, project.pk, run.pk, body)
    assert job_for(run).status == "queued" and job_for(run).steps == 1
    job = job_for(run)
    job.status = "interrupted"
    job.save(update_fields=["status"])
    services.resume(project.userId_id, project.pk, run.pk, body)
    assert job_for(run).status == "interrupted"


def test_pending_frozen_work_can_run_only_after_explicit_resume(project):
    run, _ = create_run(project, execution_mode="worker")
    step = AgentStep.objects.create(
        runId=run, sequence=1, stage="planning", tool="model", status="interrupted"
    )
    state = store.state(run)
    state["foregroundWork"] = {"stepId": step.pk, "workHash": "not-used-by-claim"}
    run.researchState = stringify(state)
    run.save(update_fields=["researchState"])
    assert store.claim_next() is None
    assert job_for(run).status == "interrupted"
    # Domain resume validates frozen hashes/receipts before changing this status.
    step.status = "pending"
    step.save(update_fields=["status"])
    AgentRunJob.objects.filter(run=run).update(status="queued")
    assert store.claim_next() is not None


def interrupted_model_step(project, monkeypatch, *, step_limit):
    """Freeze real planning work and journal an unknown call without networking."""
    target = model_client.ModelTarget(
        "https://fixture.invalid/v1", "fixture-model", "fixture", "synthetic-secret"
    )
    monkeypatch.setattr(model_client, "configured_target", lambda _: target)
    execute_work = agent.execute_work

    def lose_response(**kwargs):
        ledger.begin(
            kwargs["call"],
            kwargs["work"]["requestSha256"],
            {"endpoint": target.endpoint, "model": target.model},
            kwargs["authorize"],
        )
        raise RuntimeError("Synthetic lost response")

    monkeypatch.setattr(agent, "execute_work", lose_response)
    run, _ = create_run(project, execution_mode="worker", step_limit=step_limit)
    assert worker.run_once()
    run.refresh_from_db()
    assert job_for(run).status == "interrupted"
    assert ledger.pending_unknown_ids(project.userId_id, run.pk, 1)
    monkeypatch.setattr(agent, "execute_work", execute_work)
    return run


@pytest.mark.parametrize("interruption", ["step_limit", "expired_claim"])
@pytest.mark.django_db(transaction=True)
def test_resumed_pending_work_can_be_explicitly_requeued(
    project, monkeypatch, interruption
):
    run = interrupted_model_step(
        project, monkeypatch, step_limit=1 if interruption == "step_limit" else 3
    )
    # Queueing alone cannot authorize retrying the unknown physical request.
    with pytest.raises(ResearchError, match="MODEL_RECOVERY_RESUME_REQUIRED"):
        services.enqueue(project.userId_id, project.pk, run.pk, command(run))
    services.resume(project.userId_id, project.pk, run.pk, command(run))
    step = AgentStep.objects.get(runId=run)
    assert step.status == "pending" and step.retryCount == 1
    run.refresh_from_db()
    authorized = store.state(run)["allowedUnknownAttemptIds"]
    assert len(authorized) == 1
    if interruption == "expired_claim":
        claim = store.claim_next()
        assert claim is not None
        AgentRunJob.objects.filter(pk=claim.pk).update(
            claim_until=timezone.now() - timedelta(seconds=1)
        )
        store.interrupt_expired()
        assert job_for(run).status == "interrupted"
    else:
        assert job_for(run).error == "AGENT_STEP_LIMIT_REACHED"
    assert worker.run_once() is False

    services.enqueue(project.userId_id, project.pk, run.pk, command(run, step_limit=3))
    run.refresh_from_db()
    assert store.state(run)["allowedUnknownAttemptIds"] == authorized
    calls = []

    async def respond(target, body, timeout, cancelled):
        calls.append(body)
        return (
            200,
            {},
            stringify(
                {
                    "choices": [
                        {
                            "message": {
                                "content": stringify(
                                    {
                                        "questions": [
                                            {
                                                "id": "audience",
                                                "question": "Who uses it?",
                                            }
                                        ],
                                        "plan": None,
                                    }
                                )
                            },
                            "finish_reason": "stop",
                        }
                    ],
                    "usage": {"prompt_tokens": 2, "completion_tokens": 3},
                }
            ).encode(),
        )

    monkeypatch.setattr(model_client, "_request", respond)
    assert worker.run_once()
    run.refresh_from_db()
    step.refresh_from_db()
    assert run.status == "clarifying", (run.error, job_for(run).error)
    assert job_for(run).status == "waiting"
    assert step.status == "completed" and len(calls) == 1
    assert not ledger.pending_unknown_ids(
        project.userId_id, run.pk, 1, unresolved_only=True
    )


@pytest.mark.parametrize("corruption", ["work_hash", "unknown_authorization"])
def test_requeue_pending_work_preserves_recovery_validation(
    project, monkeypatch, corruption
):
    run = interrupted_model_step(project, monkeypatch, step_limit=1)
    services.resume(project.userId_id, project.pk, run.pk, command(run))
    run.refresh_from_db()
    state = store.state(run)
    if corruption == "work_hash":
        state["foregroundWork"]["workHash"] = "invalid"
        expected = "FROZEN_WORK_CHANGED"
    else:
        state["allowedUnknownAttemptIds"] = []
        expected = "MODEL_RECOVERY_RESUME_REQUIRED"
    run.researchState = stringify(state)
    run.save(update_fields=["researchState"])
    with pytest.raises(ResearchError, match=expected):
        services.enqueue(
            project.userId_id, project.pk, run.pk, command(run, step_limit=3)
        )
    assert job_for(run).status == "waiting"


def test_queue_api_owner_scoping_and_no_claim_token_exposure(project, client):
    run, _ = create_run(project)
    client.force_login(project.userId)
    prefix = f"/api/projects/{project.pk}/agent/runs/{run.pk}"
    response = client.post(
        prefix + "/queue", data=command(run), content_type="application/json"
    )
    assert response.status_code == 202
    assert response.json()["execution"]["status"] == "queued"
    store.claim_next()
    response = client.get(prefix + "/execution")
    assert response.status_code == 200
    assert "claim_token" not in response.content.decode()
    other = User.objects.create(email="other-agent@example.invalid")
    client.force_login(other)
    assert client.get(prefix + "/execution").status_code == 404


def test_worker_command_runs_exactly_once(monkeypatch):
    calls = []
    monkeypatch.setattr(worker, "run_once", lambda: calls.append(True))
    call_command("run_agent_worker", once=True)
    assert calls == [True]


def test_legacy_approval_preserves_its_existing_transaction_boundary(
    project, monkeypatch
):
    run, _ = create_run(project)
    state = store.state(run)
    state.pop("foregroundProtocol")
    state["executionPolicyBundle"] = "research-execution-v4"
    run.researchState = stringify(state)
    run.save(update_fields=["researchState"])
    depth = len(connection.atomic_blocks)
    called = []

    def approve(*args):
        assert len(connection.atomic_blocks) == depth
        called.append(True)

    monkeypatch.setattr(approval, "approve_plan", approve)
    services.approve_plan(
        project.userId_id, project.pk, run.pk, command(run, version=1)
    )
    assert called == [True]


def test_interrupted_before_prepare_can_be_explicitly_requeued(project, monkeypatch):
    run, _ = create_run(project, execution_mode="worker")
    claim = store.claim_next()
    AgentRunJob.objects.filter(pk=claim.pk).update(
        claim_until=timezone.now() - timedelta(seconds=1)
    )
    store.interrupt_expired()
    assert job_for(run).status == "interrupted"
    services.enqueue(project.userId_id, project.pk, run.pk, command(run))
    calls = fake_advance(monkeypatch)
    assert worker.run_once()
    assert calls == [run.pk] and job_for(run).steps == 2


def test_worker_insights_defer_execution_sync_revision_and_do_not_restart_replay(
    project, monkeypatch
):
    run, _ = create_run(project, execution_mode="worker")
    run.status = "completed"
    run.save(update_fields=["status"])
    store.sync_job(run)
    body = command(run, action="draftExperiments")

    def mutate(owner, project_id, run_id, body, *, defer_execution=False):
        assert defer_execution is True
        operation, created = ResearchMemoryOperation.objects.get_or_create(
            userId=owner,
            scope=f"research-insights:{run_id}",
            key=body["idempotencyKey"],
            defaults={
                "requestHash": bound_hash(body),
                "result": stringify({"revision": 2}),
            },
        )
        if created:
            state = store.state(run)
            state["revision"] = 2
            ValidationRun.objects.filter(pk=run_id).update(
                status="running", researchState=stringify(state)
            )
        return json.loads(operation.result)

    monkeypatch.setattr(insights, "mutate", mutate)
    assert services.insight(project.userId_id, project.pk, run.pk, body) == {
        "revision": 2
    }
    job = job_for(run)
    assert job.status == "queued" and job.revision == 2
    job.status = "interrupted"
    job.save(update_fields=["status"])
    services.insight(project.userId_id, project.pk, run.pk, body)
    assert job_for(run).status == "interrupted"


def test_foreground_insights_keep_domain_execution_outside_new_transaction(
    project, monkeypatch
):
    run, _ = create_run(project)
    depth = len(connection.atomic_blocks)
    called = []

    def mutate(*args, **kwargs):
        assert len(connection.atomic_blocks) == depth and not kwargs.get(
            "defer_execution"
        )
        called.append(True)

    monkeypatch.setattr(insights, "mutate", mutate)
    services.insight(
        project.userId_id, project.pk, run.pk, command(run, action="draftExperiments")
    )
    assert called == [True]


def test_sqlite_workers_claim_finish_and_cancel_across_real_connections(tmp_path):
    env = dict(
        os.environ,
        NEED2CODE_DATABASE=str(tmp_path / "agent-concurrency.db"),
        NEED2CODE_SECRET_KEY="synthetic-agent-concurrency",
        DJANGO_SETTINGS_MODULE="need2code.settings",
    )
    script = r"""
import django
django.setup()
import json, threading, uuid
from concurrent.futures import ThreadPoolExecutor, TimeoutError
from django.core.management import call_command
from django.db import connection, connections, transaction
from django.db.models import F
from need2code.agent_runs import services, store
from need2code.agent_runs.models import AgentRunJob
from need2code.compat import iso_milliseconds
from need2code.core.models import User, Project, ValidationRun

call_command("migrate", verbosity=0)
owner = User.objects.create(email="concurrent-agent@example.invalid")
project = Project.objects.create(userId=owner, title="Concurrent research", ideaDescription="Test")
run_id = services.create(owner.pk, project.pk, {
    "idempotencyKey": uuid.uuid4().hex, "execution_mode": "worker", "source_ids": ["reddit"],
})

def isolated(operation):
    try:
        return operation()
    finally:
        connections.close_all()

def simultaneous(operations):
    barrier = threading.Barrier(len(operations))
    def perform(operation):
        barrier.wait(timeout=10)
        return isolated(operation)
    with ThreadPoolExecutor(max_workers=len(operations)) as pool:
        return list(pool.map(perform, operations))

# Separate SQLite connections race to claim exactly one job.
claims = simultaneous([store.claim_next] * 8)
assert sum(claim is not None for claim in claims) == 1
claim = next(claim for claim in claims if claim is not None)
assert AgentRunJob.objects.get(run_id=run_id).steps == 1

# A held writer must make completion wait for busy_timeout; a transaction that
# SELECTs first would fail immediately while upgrading its SQLite read lock.
attempting = threading.Event()
def complete_while_locked():
    def observe(execute, sql, params, many, context):
        if sql.lstrip().upper().startswith("UPDATE"):
            attempting.set()
        return execute(sql, params, many, context)
    with connection.execute_wrapper(observe):
        return store.finish_claim(claim.pk, claim.claim_token)

with ThreadPoolExecutor(max_workers=1) as pool:
    with transaction.atomic():
        ValidationRun.objects.filter(pk=run_id).update(status=F("status"))
        future = pool.submit(isolated, complete_while_locked)
        assert attempting.wait(timeout=10)
        try:
            future.result(timeout=0.2)
        except TimeoutError:
            pass
        else:
            raise AssertionError("Completion must wait for the held write lock")
    assert future.result(timeout=10) is True

# Repeated completion with one claim token commits exactly once.
claim = store.claim_next()
finished = simultaneous([lambda: store.finish_claim(claim.pk, claim.claim_token)] * 8)
assert finished.count(True) == 1 and finished.count(False) == 7

# Cancellation and completion serialize on the run; either ordering ends stopped.
claim = store.claim_next()
run = ValidationRun.objects.get(pk=run_id)
body = {
    "expectedRevision": json.loads(run.researchState)["revision"],
    "expectedUpdatedAt": iso_milliseconds(run.updatedAt),
    "idempotencyKey": uuid.uuid4().hex,
}
simultaneous([
    lambda: store.finish_claim(claim.pk, claim.claim_token),
    lambda: services.stop(owner.pk, project.pk, run_id, "cancel", body),
])
job = AgentRunJob.objects.get(run_id=run_id)
assert job.status == "cancelled" and job.claim_token is None and job.steps == 3
assert ValidationRun.objects.get(pk=run_id).status == "cancelled"
assert store.claim_next() is None
print("agent-concurrency-ok")
"""
    result = subprocess.run(
        [sys.executable, "-c", script],
        check=False,
        env=env,
        capture_output=True,
        text=True,
        timeout=60,
    )
    assert result.returncode == 0, result.stdout + result.stderr
    assert "agent-concurrency-ok" in result.stdout
