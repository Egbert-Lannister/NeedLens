"""Owner-scoped stop controls revoke active execution without touching history."""

import json

from django.db import transaction
from django.db.models import F
from django.utils import timezone

from need2code.core.models import AgentStep, ResearchMemoryOperation, ValidationRun

from .identity import bound_hash, stringify
from .persistence import ResearchError, update_timestamp
from .policies import FOREGROUND_PROTOCOL, HUMAN_WAIT_STAGES
from .reads import owned_run
from .request import mutation_identity


def stop(owner_id, project_id, run_id, action, body):
    from .graph import command

    return command(
        run_id, action, lambda: _stop(owner_id, project_id, run_id, action, body)
    )


def _stop(owner_id, project_id, run_id, action, body):
    if action not in ("pause", "cancel"):
        raise ResearchError("INVALID_ACTION", 400)
    revision, _parsed, key = mutation_identity(body)
    scope = (
        f"research-run:{run_id}:/api/projects/{project_id}/agent/runs/{run_id}/{action}"
    )
    digest = bound_hash(body)
    with transaction.atomic():
        # First obtain the SQLite write lock; no stale read is promoted to a write.
        ValidationRun.objects.filter(
            pk=run_id, projectId_id=project_id, projectId__userId_id=owner_id
        ).update(status=F("status"))
        run = owned_run(owner_id, project_id, run_id)
        if run.engineVersion != 3:
            raise ResearchError("LEGACY_READ_ONLY")
        prior = ResearchMemoryOperation.objects.filter(
            userId=owner_id, scope=scope, key=key
        ).first()
        if prior:
            if prior.requestHash != digest:
                raise ResearchError("IDEMPOTENCY_CONFLICT")
            return
        state = json.loads(run.researchState)
        if state.get("revision") != revision:
            raise ResearchError("STALE_RESEARCH")
        # Stop controls intentionally tolerate a heartbeat's updatedAt change.
        if run.status not in ("completed", "cancelled"):
            now = timezone.now()
            research_state = run.researchState
            if state.get("foregroundProtocol") == FOREGROUND_PROTOCOL:
                if action == "pause" and run.status in HUMAN_WAIT_STAGES:
                    state["pausedFromStatus"] = run.status
                elif action == "cancel" or run.status != "paused":
                    state.pop("pausedFromStatus", None)
                research_state = stringify(state)
            ValidationRun.objects.filter(pk=run.pk).update(
                status="paused" if action == "pause" else "cancelled",
                leaseToken=None,
                leaseUntil=None,
                serverAdvance=False,
                researchState=research_state,
                updatedAt=update_timestamp(now),
            )
            AgentStep.objects.filter(runId=run, status="running").update(
                status="interrupted",
                completedAt=now,
                updatedAt=now,
                error="Paused by user" if action == "pause" else "Cancelled by user",
            )
        ResearchMemoryOperation.objects.create(
            userId=owner_id,
            scope=scope,
            key=key,
            requestHash=digest,
            result=stringify({"runId": run.pk, "status": "completed"}),
        )
