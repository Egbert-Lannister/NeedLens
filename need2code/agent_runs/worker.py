"""An explicitly started worker, advancing one claimed research step at a time."""

import logging
import math
import time

from django.db import (
    InterfaceError,
    OperationalError,
    close_old_connections,
)

from need2code.compat import iso_milliseconds
from need2code.research import agent

from . import health, store

logger = logging.getLogger(__name__)
SCHEDULER_ATTEMPTS = 3
SCHEDULER_BACKOFF_SECONDS = 0.1


def _schedule(operation, callback, *, job_id=None):
    """Bound retries to scheduler I/O; this boundary must never wrap advance()."""
    # Mark busy only after an actual claim. Empty queue polls must not wake the
    # heartbeat writer twice per iteration and compete with research writes.
    for attempt in range(1, SCHEDULER_ATTEMPTS + 1):
        try:
            result = callback()
        except (OperationalError, InterfaceError) as error:
            category = health.transient_database_error(error)
            if category is None:
                raise
            health.set_state("degraded")
            exhausted = attempt == SCHEDULER_ATTEMPTS
            delay = 0 if exhausted else SCHEDULER_BACKOFF_SECONDS * 2 ** (attempt - 1)
            # Never include driver messages, SQL, tokens, or tracebacks.
            logger.log(
                logging.ERROR if exhausted else logging.WARNING,
                "Agent worker scheduling %s: operation=%s category=%s "
                "attempt=%s delay=%s job_id=%s",
                "exhausted" if exhausted else "retry",
                operation,
                category,
                attempt,
                delay,
                job_id,
            )
            health.reset_connection(category)
            if exhausted:
                # No execution retry: a retained claim is reconciled on expiry.
                return None
            time.sleep(delay)
        else:
            health.set_state("busy" if operation == "claim" and result else "idle")
            return result
    return None


def run_once():
    job = _schedule("claim", store.claim_next)
    if job is None:
        return False
    token = job.claim_token
    run = job.run
    body = {
        "expectedRevision": job.revision,
        "expectedUpdatedAt": iso_milliseconds(run.updatedAt),
        "idempotencyKey": f"agent-worker:{job.pk}:{token}",
    }
    execution_error = None
    try:
        with store.claim_context(job.pk, token):
            agent.advance(
                run.projectId.userId_id,
                run.projectId_id,
                run.pk,
                body,
                job_token=token,
            )
    except Exception as error:  # noqa: BLE001 - lost execution needs explicit recovery
        # A lost response is not evidence that a physical request was unbilled.
        execution_error = error
    _schedule(
        "finish",
        lambda: store.finish_claim(job.pk, token, error=execution_error),
        job_id=job.pk,
    )
    return True


def run_forever(poll_interval=1.0, stop=None):
    if not math.isfinite(poll_interval) or not 0.05 <= poll_interval <= 60:
        raise ValueError("poll_interval must be between 0.05 and 60 seconds")
    with health.monitor() as heartbeat:
        while stop is None or not stop():
            heartbeat.check()
            close_old_connections()
            if not run_once():
                time.sleep(poll_interval)
            heartbeat.check()
