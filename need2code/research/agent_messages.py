"""Owner-scoped follow-up messages enter an inbox without changing execution."""

import json

from django.db import transaction

from need2code.agent_runs import store
from need2code.compat import iso_milliseconds, utf16_length
from need2code.core.models import AgentStep, ResearchMemoryOperation

from . import foreground, parallel
from .identity import bound_hash, stringify
from .persistence import ResearchError
from .policies import assert_foreground
from .request import mutation_identity


def _active_work(run, state, step_id):
    parent, work = foreground._work(run, state)
    if parent.pk == step_id:
        selected = work
    else:
        if not parallel.is_work(work):
            raise ResearchError("SUBAGENT_NOT_ACTIVE")
        selected = next(
            (
                item["work"]
                for item in parallel.children(work)
                if item["stepId"] == step_id
            ),
            None,
        )
        if selected is None:
            raise ResearchError("SUBAGENT_NOT_ACTIVE")
        child = AgentStep.objects.filter(pk=step_id, runId=run).first()
        if child is None or child.status not in {
            "pending",
            "running",
            "interrupted",
            "failed",
        }:
            raise ResearchError("SUBAGENT_NOT_ACTIVE")
        try:
            saved = json.loads(child.input)
        except (TypeError, ValueError):
            raise ResearchError("FROZEN_WORK_CORRUPT") from None
        if saved != selected:
            raise ResearchError("FROZEN_WORK_CHANGED")
    if not isinstance(selected.get("agentRuntime"), dict) or selected[
        "agentRuntime"
    ].get("protocol") not in {"research-tool-loop-v1", "research-tool-loop-v2"}:
        raise ResearchError("SUBAGENT_MESSAGES_UNAVAILABLE")
    return selected


def enqueue(owner, project_id, run_id, step_id, body):
    """CAS-check and append only; never resume, requeue, or revoke a worker claim."""
    from . import session_store

    if set(body) - {
        "expectedRevision",
        "expectedUpdatedAt",
        "expectedSubagentVersion",
        "idempotencyKey",
        "message",
    }:
        raise ResearchError("INVALID_INPUT", 400)
    revision, timestamp, key = mutation_identity(body)
    version, message = body.get("expectedSubagentVersion"), body.get("message")
    if (
        not isinstance(step_id, str)
        or not 1 <= len(step_id) <= 200
        or type(version) is not int
        or version < 0
        or not isinstance(message, str)
        or not message.strip()
        or utf16_length(message) > 10000
    ):
        raise ResearchError("INVALID_INPUT", 400)
    digest = bound_hash({"subagentId": step_id, **body})
    scope = f"research-subagent-message:{run_id}:{step_id}"
    with transaction.atomic():
        run = store.owned_run(owner, project_id, run_id, lock=True)
        previous = ResearchMemoryOperation.objects.filter(
            userId=owner, scope=scope, key=key
        ).first()
        if previous:
            if previous.requestHash != digest:
                raise ResearchError("IDEMPOTENCY_CONFLICT")
            return json.loads(previous.result)
        if run.engineVersion != 3:
            raise ResearchError("LEGACY_READ_ONLY")
        state = store.state(run)
        assert_foreground(state)
        if revision != state["revision"] or iso_milliseconds(
            run.updatedAt
        ) != iso_milliseconds(timestamp):
            raise ResearchError("STALE_RESEARCH")
        if run.status not in {"running", "paused"}:
            raise ResearchError("INVALID_STATE")
        work = _active_work(run, state, step_id)
        result = session_store.enqueue_message(
            run,
            state,
            work,
            message,
            f"user:{owner}",
            idempotency_key=key,
            expected_version=version,
        )
        ResearchMemoryOperation.objects.create(
            userId=owner,
            scope=scope,
            key=key,
            requestHash=digest,
            result=stringify(result),
        )
        return result
