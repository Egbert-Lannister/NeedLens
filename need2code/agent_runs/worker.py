"""An explicitly started worker, advancing one claimed research step at a time."""

import math
import time

from django.db import close_old_connections

from need2code.compat import iso_milliseconds
from need2code.research import agent

from . import store


def run_once():
    job = store.claim_next()
    if job is None:
        return False
    token = job.claim_token
    run = job.run
    body = {
        "expectedRevision": job.revision,
        "expectedUpdatedAt": iso_milliseconds(run.updatedAt),
        "idempotencyKey": f"agent-worker:{job.pk}:{token}",
    }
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
        store.finish_claim(job.pk, token, error=error)
    else:
        store.finish_claim(job.pk, token)
    return True


def run_forever(poll_interval=1.0, stop=None):
    if not math.isfinite(poll_interval) or not 0.05 <= poll_interval <= 60:
        raise ValueError("poll_interval must be between 0.05 and 60 seconds")
    while stop is None or not stop():
        close_old_connections()
        if not run_once():
            time.sleep(poll_interval)
