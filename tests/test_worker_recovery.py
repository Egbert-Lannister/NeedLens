"""Retry scheduler I/O against the ORM without ever replaying a research step."""

import sqlite3
import uuid
from contextlib import nullcontext
from datetime import timedelta
from types import SimpleNamespace

import pytest
from django.core.management import call_command
from django.db import InterfaceError, OperationalError, connection
from django.utils import timezone

from need2code.agent_runs import services, store, worker
from need2code.agent_runs.models import AgentRunJob
from need2code.core.models import Project, User, ValidationRun
from need2code.research import agent

pytestmark = pytest.mark.django_db(transaction=True)


@pytest.fixture(autouse=True)
def scheduling_only(monkeypatch):
    # Real heartbeat threads are covered with file-backed SQLite in worker_health.
    monkeypatch.setattr(
        worker.health,
        "monitor",
        lambda: nullcontext(SimpleNamespace(check=lambda: None)),
    )


@pytest.fixture
def queued_run():
    def create():
        owner = User.objects.create(
            email=f"recovery-{uuid.uuid4().hex}@example.invalid"
        )
        project = Project.objects.create(
            userId=owner, title="Synthetic worker recovery"
        )
        run_id = services.create(
            owner.pk,
            project.pk,
            {
                "idempotencyKey": uuid.uuid4().hex,
                "source_ids": ["reddit"],
                "execution_mode": "worker",
            },
        )
        return ValidationRun.objects.get(pk=run_id)

    return create


@pytest.fixture
def sleeps(monkeypatch):
    delays = []
    monkeypatch.setattr(worker.time, "sleep", delays.append)
    return delays


def executor(monkeypatch, status="completed", error=None):
    calls = []

    def advance(owner, project_id, run_id, body, *, job_token):
        store.assert_execution_allowed(run_id)
        calls.append((run_id, job_token))
        ValidationRun.objects.filter(pk=run_id).update(status=status)
        if error is not None:
            raise error

    monkeypatch.setattr(agent, "advance", advance)
    return calls


def sqlite_failure(code):
    cause = sqlite3.OperationalError("synthetic-private-database-path")
    cause.sqlite_errorcode = code
    error = OperationalError("synthetic-private-query")
    error.__cause__ = cause
    return error


@pytest.mark.parametrize(
    "failure",
    [
        sqlite_failure(sqlite3.SQLITE_BUSY),
        sqlite_failure(sqlite3.SQLITE_BUSY_SNAPSHOT),
        sqlite_failure(sqlite3.SQLITE_LOCKED),
        OperationalError("database is locked"),
        InterfaceError("connection already closed"),
    ],
)
def test_claim_retries_transient_orm_failure_once(
    queued_run, monkeypatch, sleeps, caplog, failure
):
    run = queued_run()
    calls = executor(monkeypatch)
    failures = []

    def fail_first_write(execute, sql, params, many, context):
        if sql.startswith("UPDATE") and not failures:
            failures.append(sql)
            raise failure
        return execute(sql, params, many, context)

    with connection.execute_wrapper(fail_first_write):
        assert worker.run_once() is True

    job = AgentRunJob.objects.get(run=run)
    assert len(calls) == 1 and job.status == "completed" and job.steps == 1
    assert sleeps == [0.1]
    assert "operation=claim" in caplog.text and "attempt=1" in caplog.text
    assert "synthetic-private" not in caplog.text
    assert calls[0][1] not in caplog.text
    assert all(record.exc_info is None for record in caplog.records)


def test_once_claim_retry_exhaustion_is_bounded(
    queued_run, monkeypatch, sleeps, caplog
):
    run = queued_run()
    calls = executor(monkeypatch)
    claims = []

    def unavailable():
        claims.append(True)
        raise OperationalError("database is locked")

    monkeypatch.setattr(store, "claim_next", unavailable)
    call_command("run_agent_worker", once=True)
    assert len(claims) == 3 and sleeps == [0.1, 0.2]
    assert calls == [] and AgentRunJob.objects.get(run=run).steps == 0
    assert "operation=claim" in caplog.text and "exhausted" in caplog.text


def test_long_worker_continues_after_claim_retries_exhausted(
    queued_run, monkeypatch, sleeps
):
    run = queued_run()
    calls = executor(monkeypatch)
    original = store.claim_next
    attempts = []

    def temporarily_unavailable():
        attempts.append(True)
        if len(attempts) <= 3:
            raise OperationalError("database is locked")
        return original()

    monkeypatch.setattr(store, "claim_next", temporarily_unavailable)
    worker.run_forever(poll_interval=0.5, stop=lambda: bool(calls))
    assert len(attempts) == 4 and sleeps == [0.1, 0.2, 0.5]
    assert [run_id for run_id, _ in calls] == [run.pk]
    assert AgentRunJob.objects.get(run=run).status == "completed"


@pytest.mark.parametrize(
    "status, expected",
    [
        ("running", "queued"),
        ("completed", "completed"),
        ("cancelled", "cancelled"),
        ("paused", "paused"),
        ("failed", "failed"),
        ("awaiting_plan", "waiting"),
        ("awaiting_approval", "waiting"),
        ("clarifying", "waiting"),
    ],
)
def test_finish_retries_same_claim_and_preserves_committed_status(
    queued_run, monkeypatch, sleeps, status, expected
):
    run = queued_run()
    calls = executor(monkeypatch, status=status)
    original = store.finish_claim
    attempts = []

    def flaky_finish(job_id, token, **kwargs):
        attempts.append((job_id, token, kwargs))
        if len(attempts) < 3:
            raise OperationalError("database table is locked")
        return original(job_id, token, **kwargs)

    monkeypatch.setattr(store, "finish_claim", flaky_finish)
    assert worker.run_once() is True
    job = AgentRunJob.objects.get(run=run)
    assert len(calls) == 1 and job.status == expected and job.steps == 1
    assert len(attempts) == 3 and attempts == [attempts[0]] * 3
    assert attempts[0][0:2] == (job.pk, calls[0][1])
    assert job.claim_token is None and sleeps == [0.1, 0.2]


def test_finish_lost_ack_retries_receipt_without_repeating_execution(
    queued_run, monkeypatch, sleeps
):
    run = queued_run()
    calls = executor(monkeypatch)
    original = store.finish_claim
    attempts, receipts = [], []

    def lost_ack(job_id, token, **kwargs):
        attempts.append((job_id, token))
        receipts.append(original(job_id, token, **kwargs))
        if len(receipts) == 1:
            raise InterfaceError("connection already closed")
        return receipts[-1]

    monkeypatch.setattr(store, "finish_claim", lost_ack)
    assert worker.run_once() is True
    assert worker.run_once() is False
    job = AgentRunJob.objects.get(run=run)
    assert receipts == [True, False] and attempts[0] == attempts[1]
    assert len(calls) == 1 and job.steps == 1 and job.status == "completed"
    assert sleeps == [0.1]


@pytest.mark.parametrize(
    "status, expected",
    [
        ("running", "interrupted"),
        ("completed", "completed"),
        ("cancelled", "cancelled"),
        ("paused", "paused"),
        ("failed", "failed"),
        ("awaiting_plan", "waiting"),
        ("awaiting_approval", "waiting"),
        ("clarifying", "waiting"),
    ],
)
def test_finish_exhaustion_leaves_claim_for_expiry_without_replay(
    queued_run, monkeypatch, sleeps, caplog, status, expected
):
    run = queued_run()
    calls = executor(monkeypatch, status=status)
    attempts = []

    def unavailable(job_id, token, **kwargs):
        attempts.append((job_id, token))
        raise OperationalError("database is locked")

    monkeypatch.setattr(store, "finish_claim", unavailable)
    assert worker.run_once() is True
    job = AgentRunJob.objects.get(run=run)
    assert job.status == "running" and job.claim_token == calls[0][1]
    assert len(attempts) == 3 and sleeps == [0.1, 0.2]
    assert "operation=finish" in caplog.text and "exhausted" in caplog.text
    assert str(job.pk) in caplog.text and job.claim_token not in caplog.text

    AgentRunJob.objects.filter(pk=job.pk).update(
        claim_until=timezone.now() - timedelta(seconds=1)
    )
    assert worker.run_once() is False
    job.refresh_from_db()
    assert job.status == expected and job.claim_token is None
    assert len(calls) == 1 and job.steps == 1


def test_execution_failure_and_failed_finish_do_not_block_other_jobs(
    queued_run, monkeypatch, sleeps
):
    first, second = queued_run(), queued_run()
    failure = TimeoutError("unknown physical request outcome")
    calls, attempts = [], []
    original = store.finish_claim
    first_job = AgentRunJob.objects.get(run=first)
    # The failing job must be claimed first, even if both were queued at once.
    AgentRunJob.objects.filter(pk=first_job.pk).update(
        available_at=first_job.available_at - timedelta(seconds=1)
    )

    def advance(owner, project_id, run_id, body, *, job_token):
        store.assert_execution_allowed(run_id)
        calls.append(run_id)
        if run_id == first.pk:
            raise failure
        ValidationRun.objects.filter(pk=run_id).update(status="completed")

    def flaky_finish(job_id, token, **kwargs):
        if job_id == first_job.pk:
            attempts.append((token, kwargs["error"]))
            raise OperationalError("database is locked")
        return original(job_id, token, **kwargs)

    monkeypatch.setattr(agent, "advance", advance)
    monkeypatch.setattr(store, "finish_claim", flaky_finish)
    worker.run_forever(stop=lambda: len(calls) == 2)
    assert calls == [first.pk, second.pk]
    assert len(attempts) == 3 and attempts == [attempts[0]] * 3
    assert attempts[0][1] is failure
    assert AgentRunJob.objects.get(run=second).status == "completed"
    first_job.refresh_from_db()
    assert first_job.status == "running" and first_job.steps == 1


@pytest.mark.parametrize("operation", ["claim_next", "finish_claim"])
@pytest.mark.parametrize(
    "failure",
    [
        OperationalError("no such table: AgentRunJob"),
        sqlite_failure(sqlite3.SQLITE_CORRUPT),
        InterfaceError("Error binding parameter 1 - probably unsupported type"),
        RuntimeError("scheduler programming error"),
        KeyboardInterrupt(),
        SystemExit(),
    ],
)
def test_nontransient_scheduler_errors_and_process_signals_propagate(
    queued_run, monkeypatch, sleeps, operation, failure
):
    queued_run()
    calls = executor(monkeypatch)

    def fail(*args, **kwargs):
        raise failure

    monkeypatch.setattr(store, operation, fail)
    with pytest.raises(type(failure)) as caught:
        worker.run_once()
    assert caught.value is failure and sleeps == []
    assert len(calls) == (1 if operation == "finish_claim" else 0)


@pytest.mark.parametrize(
    "failure", [OperationalError("database is locked"), TimeoutError("lost response")]
)
def test_execution_error_is_interrupted_even_when_it_looks_transient(
    queued_run, monkeypatch, sleeps, failure
):
    run = queued_run()
    calls = executor(monkeypatch, status="running", error=failure)
    assert worker.run_once() is True
    assert worker.run_once() is False
    job = AgentRunJob.objects.get(run=run)
    assert job.status == "interrupted" and job.error == "AGENT_EXECUTION_INTERRUPTED"
    assert len(calls) == 1 and job.steps == 1 and sleeps == []
