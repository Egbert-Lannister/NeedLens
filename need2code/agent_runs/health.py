"""Anonymous worker liveness, independent of research leases and execution."""

import logging
import sqlite3
import threading
import uuid
from contextlib import contextmanager
from contextvars import ContextVar
from datetime import timedelta

from django.db import (
    InterfaceError,
    OperationalError,
    close_old_connections,
    connection,
    connections,
)
from django.utils import timezone

from .models import WorkerHeartbeat

logger = logging.getLogger(__name__)
INTERVAL_SECONDS = 15
TTL_SECONDS = 60
_current: ContextVar["Heartbeat | None"] = ContextVar("worker_heartbeat", default=None)


def transient_database_error(error):
    """Allow known contention/closed connections, never arbitrary SQL errors."""
    cause = error.__cause__ or error
    code = getattr(cause, "sqlite_errorcode", None)
    if type(code) is int:
        return {
            sqlite3.SQLITE_BUSY: "SQLITE_BUSY",
            sqlite3.SQLITE_LOCKED: "SQLITE_LOCKED",
        }.get(code & 0xFF)
    message = str(cause).strip().lower()
    if isinstance(error, OperationalError):
        return {
            "database is locked": "SQLITE_BUSY",
            "database is busy": "SQLITE_BUSY",
            "database table is locked": "SQLITE_LOCKED",
            "database schema is locked": "SQLITE_LOCKED",
        }.get(message)
    if isinstance(error, InterfaceError) and message in {
        "connection already closed",
        "connection is closed",
        "the connection is closed",
    }:
        return "CONNECTION_CLOSED"
    return None


def reset_connection(category):
    if category == "CONNECTION_CLOSED":
        connection.close()
    close_old_connections()


def summary():
    states = list(
        WorkerHeartbeat.objects.filter(expires_at__gt=timezone.now()).values_list(
            "state", flat=True
        )
    )
    degraded = states.count("degraded")
    return {
        "availability": "degraded" if degraded else "online" if states else "offline",
        "active_workers": len(states),
        "busy_workers": states.count("busy"),
        "degraded_workers": degraded,
    }


class Heartbeat:
    def __init__(self, *, interval=None, clock=None, wait=None):
        self.id = uuid.uuid4()
        self.interval = INTERVAL_SECONDS if interval is None else interval
        if not 0 < self.interval < TTL_SECONDS:
            raise ValueError("Heartbeat interval must be below its expiry")
        self._clock = timezone.now if clock is None else clock
        self._wait = (lambda event, delay: event.wait(delay)) if wait is None else wait
        self._lock = threading.Lock()
        self._wake = threading.Event()
        self._stop = threading.Event()
        self._state = "idle"
        self._database_degraded = False
        self._failure: BaseException | None = None
        self._thread: threading.Thread | None = None

    def set_state(self, state):
        if state not in {"idle", "busy", "degraded"}:
            raise ValueError("Invalid worker health state")
        with self._lock:
            changed = self._state != state
            self._state = state
        if changed:
            self._wake.set()

    def _publish(self):
        now = self._clock()
        with self._lock:
            state = "degraded" if self._database_degraded else self._state
        WorkerHeartbeat.objects.update_or_create(
            pk=self.id,
            defaults={
                "state": state,
                "last_seen": now,
                "expires_at": now + timedelta(seconds=TTL_SECONDS),
            },
        )
        self._database_degraded = False

    def _database_operation(self, operation, callback):
        try:
            callback()
        except (OperationalError, InterfaceError) as error:
            category = transient_database_error(error)
            if category is None:
                raise
            self._database_degraded = True
            logger.warning(
                "Agent worker heartbeat delayed: operation=%s category=%s",
                operation,
                category,
            )
            reset_connection(category)

    def _remember_failure(self, error):
        with self._lock:
            if self._failure is None:
                self._failure = error
        logger.error("Agent worker heartbeat failed: category=HEARTBEAT_FAILED")

    def _retire(self):
        self._database_operation(
            "retire", lambda: WorkerHeartbeat.objects.filter(pk=self.id).delete()
        )

    def _run(self):
        try:
            while not self._stop.is_set():
                self._wait(self._wake, self.interval)
                self._wake.clear()
                if not self._stop.is_set():
                    close_old_connections()
                    self._database_operation("publish", self._publish)
        except BaseException as error:  # noqa: BLE001 - propagate on the main thread
            # Thread errors cannot raise in the caller. Hand them back at the
            # next safe main-loop boundary, after any in-flight step is finalized.
            self._remember_failure(error)
        finally:
            try:
                self._retire()
            except BaseException as error:  # noqa: BLE001 - propagate on the main thread
                self._remember_failure(error)
            finally:
                try:
                    connections.close_all()
                except BaseException as error:  # noqa: BLE001 - propagate on main thread
                    self._remember_failure(error)

    def check(self):
        with self._lock:
            failure = self._failure
        if failure is not None:
            raise failure

    def __enter__(self):
        self._database_operation("register", self._publish)
        self._thread = threading.Thread(
            target=self._run, name="agent-worker-heartbeat", daemon=True
        )
        try:
            self._thread.start()
        except BaseException:
            self._retire()
            raise
        return self

    def __exit__(self, exc_type, exc_value, traceback):
        self._stop.set()
        self._wake.set()
        # SQLite's configured busy timeout is 15s. A blocked daemon cannot keep
        # shutdown open forever; it retires itself once the pending write ends.
        assert self._thread is not None
        self._thread.join(timeout=20)
        if self._thread.is_alive():
            logger.warning(
                "Agent worker heartbeat shutdown delayed; expiry remains bounded"
            )
        if exc_type is None:
            self.check()


@contextmanager
def monitor():
    with Heartbeat() as heartbeat:
        token = _current.set(heartbeat)
        try:
            yield heartbeat
        finally:
            _current.reset(token)


def set_state(state):
    heartbeat = _current.get()
    if heartbeat is not None:
        heartbeat.set_state(state)
