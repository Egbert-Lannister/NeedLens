"""Anonymous liveness must survive long steps without changing research claims."""

import shutil
import threading
import time
import uuid
from copy import deepcopy
from datetime import timedelta

import pytest
from django.core.management import call_command
from django.db import OperationalError, connections
from django.utils import timezone

from need2code.agent_runs import health, services, store, worker
from need2code.agent_runs.models import AgentRunJob, WorkerHeartbeat
from need2code.core.models import Project, User, ValidationRun
from need2code.research import agent

pytestmark = pytest.mark.django_db(transaction=True)


@pytest.fixture(scope="module")
def sqlite_template(tmp_path_factory):
    return tmp_path_factory.mktemp("worker-health-schema") / "template.sqlite3"


@pytest.fixture(autouse=True)
def separate_sqlite_connections(tmp_path, sqlite_template):
    """Each heartbeat thread opens the same disposable on-disk database."""
    original = connections["default"]
    original_settings = connections.settings["default"]
    database = deepcopy(original.settings_dict)
    database["NAME"] = str(tmp_path / "worker-health.sqlite3")
    if sqlite_template.exists():
        shutil.copyfile(sqlite_template, database["NAME"])
    connections.settings["default"] = database
    connections["default"] = type(original)(database, alias="default")
    try:
        if not sqlite_template.exists():
            call_command("migrate", verbosity=0)
            connections["default"].close()
            shutil.copyfile(database["NAME"], sqlite_template)
        yield
    finally:
        connections.close_all()
        connections["default"] = original
        connections.settings["default"] = original_settings


def wait_for(predicate):
    deadline = time.monotonic() + 5
    while time.monotonic() < deadline:
        if predicate():
            return
        threading.Event().wait(0.005)
    pytest.fail("Heartbeat did not reach the expected state")


@pytest.fixture
def queued_run():
    owner = User.objects.create(email=f"health-{uuid.uuid4().hex}@example.invalid")
    project = Project.objects.create(userId=owner, title="Synthetic worker health")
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


def test_summary_counts_only_unexpired_anonymous_workers(monkeypatch):
    now = timezone.now()
    monkeypatch.setattr(health.timezone, "now", lambda: now)
    assert health.summary() == {
        "availability": "offline",
        "active_workers": 0,
        "busy_workers": 0,
        "degraded_workers": 0,
    }
    for state, seconds in [("idle", 60), ("busy", 60), ("degraded", 60), ("busy", 0)]:
        WorkerHeartbeat.objects.create(
            state=state, last_seen=now, expires_at=now + timedelta(seconds=seconds)
        )
    assert health.summary() == {
        "availability": "degraded",
        "active_workers": 3,
        "busy_workers": 1,
        "degraded_workers": 1,
    }
    WorkerHeartbeat.objects.filter(state="degraded").delete()
    assert health.summary()["availability"] == "online"
    monkeypatch.setattr(health.timezone, "now", lambda: now + timedelta(seconds=60))
    assert health.summary()["availability"] == "offline"


def test_workers_have_independent_identities_and_retire_only_their_own_row():
    first, second = health.Heartbeat(), health.Heartbeat()
    with first:
        with second:
            assert first.id != second.id
            assert health.summary()["active_workers"] == 2
        assert not second._thread.is_alive()
        assert WorkerHeartbeat.objects.filter(pk=first.id).exists()
        assert not WorkerHeartbeat.objects.filter(pk=second.id).exists()
    assert not first._thread.is_alive()
    assert health.summary()["availability"] == "offline"


def test_thread_keeps_long_model_call_online_and_busy(queued_run, monkeypatch):
    clock = [timezone.now()]
    heartbeat = health.Heartbeat(interval=0.01, clock=lambda: clock[0])
    monkeypatch.setattr(health, "Heartbeat", lambda: heartbeat)
    monkeypatch.setattr(health.timezone, "now", lambda: clock[0])
    calls = []

    def advance(owner, project_id, run_id, body, *, job_token):
        store.assert_execution_allowed(run_id)
        calls.append(run_id)
        wait_for(
            lambda: WorkerHeartbeat.objects.filter(
                pk=heartbeat.id, state="busy"
            ).exists()
        )
        initial_expiry = WorkerHeartbeat.objects.get(pk=heartbeat.id).expires_at
        # Advance a simulated wall clock past the original TTL while the model
        # call is still blocked. The background thread must renew independently.
        clock[0] += timedelta(seconds=health.TTL_SECONDS + 1)
        wait_for(
            lambda: WorkerHeartbeat.objects.filter(
                pk=heartbeat.id, last_seen=clock[0], expires_at__gt=clock[0]
            ).exists()
        )
        assert initial_expiry < clock[0]
        assert health.summary() == {
            "availability": "online",
            "active_workers": 1,
            "busy_workers": 1,
            "degraded_workers": 0,
        }
        ValidationRun.objects.filter(pk=run_id).update(status="completed")

    monkeypatch.setattr(agent, "advance", advance)
    worker.run_forever(stop=lambda: bool(calls))
    assert calls == [queued_run.pk]
    job = AgentRunJob.objects.get(run=queued_run)
    assert job.status == "completed" and job.steps == 1
    assert not heartbeat._thread.is_alive()
    assert health.summary()["availability"] == "offline"


def test_idle_worker_is_visible_and_graceful_stop_unregisters(monkeypatch):
    polls = []

    def idle_poll(interval):
        wait_for(lambda: health.summary()["busy_workers"] == 0)
        assert health.summary()["availability"] == "online"
        polls.append(interval)

    monkeypatch.setattr(worker.time, "sleep", idle_poll)
    worker.run_forever(stop=lambda: bool(polls))
    assert polls == [1.0] and not WorkerHeartbeat.objects.exists()


def test_empty_fast_polls_do_not_publish_extra_heartbeats(monkeypatch):
    heartbeat = health.Heartbeat()
    original = heartbeat._publish
    publications, polls, waits = [], [], []

    def publish():
        publications.append(True)
        return original()

    def wait(event, delay):
        waits.append(delay)
        return event.wait(delay)

    def poll_pause(interval):
        polls.append(interval)
        # Give the actual independent SQLite heartbeat thread time to process
        # any wake-up, while remaining well below the 15-second periodic beat.
        threading.Event().wait(0.05)

    monkeypatch.setattr(heartbeat, "_publish", publish)
    monkeypatch.setattr(heartbeat, "_wait", wait)
    monkeypatch.setattr(health, "Heartbeat", lambda: heartbeat)
    monkeypatch.setattr(worker.time, "sleep", poll_pause)
    worker.run_forever(poll_interval=0.1, stop=lambda: len(polls) == 10)
    assert publications == [True]  # Registration only; an empty poll stays idle.
    assert waits and set(waits) == {15}
    assert not WorkerHeartbeat.objects.exists()


def test_scheduler_retry_exhaustion_is_visible_as_degraded(monkeypatch):
    heartbeat = health.Heartbeat(interval=0.01)
    monkeypatch.setattr(health, "Heartbeat", lambda: heartbeat)
    claims, polls = [], []

    def fail_claim():
        claims.append(True)
        raise OperationalError("database is locked")

    def observe_pause(interval):
        if interval == 1.0:
            wait_for(lambda: health.summary()["availability"] == "degraded")
            polls.append(interval)

    monkeypatch.setattr(store, "claim_next", fail_claim)
    monkeypatch.setattr(worker.time, "sleep", observe_pause)
    worker.run_forever(stop=lambda: bool(polls))
    assert len(claims) == 3 and polls == [1.0]
    assert not WorkerHeartbeat.objects.exists()


@pytest.mark.parametrize("phase", ["register", "publish"])
def test_transient_heartbeat_write_is_logged_safely_then_recovers(
    monkeypatch, caplog, phase
):
    heartbeat = health.Heartbeat(interval=0.01)
    original = heartbeat._publish
    attempts = []

    def flaky_publish():
        attempts.append(True)
        if len(attempts) == (1 if phase == "register" else 2):
            raise OperationalError("database is locked")
        return original()

    monkeypatch.setattr(heartbeat, "_publish", flaky_publish)
    with heartbeat:
        wait_for(
            lambda: len(attempts) >= 4 and health.summary()["availability"] == "online"
        )
        heartbeat.check()
    assert f"operation={phase} category=SQLITE_BUSY" in caplog.text
    assert str(heartbeat.id) not in caplog.text
    assert all(record.exc_info is None for record in caplog.records)
    assert not WorkerHeartbeat.objects.exists()


@pytest.mark.parametrize(
    "failure",
    [
        OperationalError("no such table: synthetic-private-table"),
        RuntimeError("synthetic-secret"),
    ],
)
def test_background_failure_stops_after_current_receipt_without_replay(
    queued_run, monkeypatch, caplog, failure
):
    heartbeat = health.Heartbeat(interval=0.01)
    original = heartbeat._publish
    main_thread = threading.current_thread()
    calls = []

    def failed_background_publish():
        if threading.current_thread() is not main_thread:
            raise failure
        return original()

    def advance(owner, project_id, run_id, body, *, job_token):
        calls.append(run_id)
        wait_for(lambda: heartbeat._failure is failure)
        ValidationRun.objects.filter(pk=run_id).update(status="completed")

    monkeypatch.setattr(heartbeat, "_publish", failed_background_publish)
    monkeypatch.setattr(health, "Heartbeat", lambda: heartbeat)
    monkeypatch.setattr(agent, "advance", advance)
    with pytest.raises(type(failure)) as caught:
        worker.run_forever(stop=lambda: bool(calls))
    assert caught.value is failure and calls == [queued_run.pk]
    assert AgentRunJob.objects.get(run=queued_run).status == "completed"
    assert not WorkerHeartbeat.objects.exists()
    assert "HEARTBEAT_FAILED" in caplog.text and "synthetic-" not in caplog.text


@pytest.mark.parametrize("signal", [KeyboardInterrupt, SystemExit])
def test_process_signal_unregisters_worker_without_retry(
    queued_run, monkeypatch, signal
):
    calls = []

    def interrupt(*args, **kwargs):
        calls.append(True)
        raise signal

    monkeypatch.setattr(agent, "advance", interrupt)
    with pytest.raises(signal):
        worker.run_forever()
    assert calls == [True] and not WorkerHeartbeat.objects.exists()
    assert AgentRunJob.objects.get(run=queued_run).status == "running"


def test_once_does_not_advertise_a_persistent_worker(queued_run, monkeypatch):
    calls = []

    def advance(owner, project_id, run_id, body, *, job_token):
        calls.append(run_id)
        assert not WorkerHeartbeat.objects.exists()
        ValidationRun.objects.filter(pk=run_id).update(status="completed")

    monkeypatch.setattr(agent, "advance", advance)
    assert worker.run_once() is True
    assert calls == [queued_run.pk] and not WorkerHeartbeat.objects.exists()


def test_failed_retirement_relies_on_ttl_without_reviving_worker(monkeypatch, caplog):
    heartbeat = health.Heartbeat()
    now = timezone.now()
    monkeypatch.setattr(health.timezone, "now", lambda: now)

    def unavailable():
        raise OperationalError("database is locked")

    def locked_retirement():
        heartbeat._database_operation("retire", unavailable)

    monkeypatch.setattr(heartbeat, "_retire", locked_retirement)
    with heartbeat:
        assert health.summary()["availability"] == "online"
    assert not heartbeat._thread.is_alive()
    monkeypatch.setattr(health.timezone, "now", lambda: now + timedelta(seconds=61))
    assert health.summary()["availability"] == "offline"
    assert "operation=retire category=SQLITE_BUSY" in caplog.text
