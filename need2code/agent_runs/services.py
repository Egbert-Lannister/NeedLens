"""Owner-scoped user commands and atomic synchronization with research state."""

from django.db import transaction
from django.utils import timezone

from need2code.compat import iso_milliseconds
from need2code.core.models import AgentStep, ResearchMemoryOperation
from need2code.research import (
    approval,
    controls,
    foreground,
    intake,
    ledger,
    plan_commands,
)
from need2code.research.identity import bound_hash, stringify
from need2code.research.persistence import ResearchError
from need2code.research.policies import assert_foreground
from need2code.research.request import mutation_identity

from . import store
from .models import AgentRunJob


def create(owner, project_id, body):
    mode = body.get("execution_mode", "foreground")
    if mode not in ("foreground", "worker"):
        raise ResearchError("INVALID_EXECUTION_MODE", 400)
    limit = store.step_limit(body.get("step_limit", 100))
    with transaction.atomic():
        # The entire request, including scheduling options, remains hash-bound.
        run_id = intake.create(owner, project_id, body)
        if mode == "worker":
            run = store.owned_run(owner, project_id, run_id, lock=True)
            job, created = AgentRunJob.objects.get_or_create(
                run=run,
                defaults={
                    "revision": store.state(run)["revision"],
                    "step_limit": limit,
                },
            )
            if created:
                job.status, job.error = store.status_for(run, job)
                job.save(update_fields=["status", "error"])
        return run_id


def enqueue(owner, project_id, run_id, body):
    """Explicitly enroll a compatible run or continue it with a cumulative limit."""
    revision, timestamp, key = mutation_identity(body)
    digest, scope = bound_hash(body), f"agent-job:{run_id}:queue"
    limit = store.step_limit(body["step_limit"]) if "step_limit" in body else None
    with transaction.atomic():
        run = store.owned_run(owner, project_id, run_id, lock=True)
        job = AgentRunJob.objects.filter(run=run).first()
        prior = ResearchMemoryOperation.objects.filter(
            userId=owner, scope=scope, key=key
        ).first()
        if prior:
            if prior.requestHash != digest:
                raise ResearchError("IDEMPOTENCY_CONFLICT")
            if job is None:
                raise ResearchError("AGENT_JOB_NO_LONGER_AVAILABLE", 410)
            return job
        if run.engineVersion != 3:
            raise ResearchError("LEGACY_READ_ONLY")
        state = store.state(run)
        assert_foreground(state)
        if revision != state["revision"] or iso_milliseconds(
            run.updatedAt
        ) != iso_milliseconds(timestamp):
            raise ResearchError("STALE_RESEARCH")
        if run.status != "running":
            raise ResearchError("INVALID_STATE")
        now = timezone.now()
        if (run.leaseUntil and run.leaseUntil > now) or (
            job
            and job.status == "running"
            and job.claim_until
            and job.claim_until > now
        ):
            raise ResearchError("RUN_BUSY")
        allowed_unknown = []
        work = state.get("foregroundWork")
        if work:
            if (
                not isinstance(work, dict)
                or not AgentStep.objects.filter(
                    pk=work.get("stepId"), runId=run, status="pending"
                ).exists()
            ):
                raise ResearchError("MODEL_RECOVERY_RESUME_REQUIRED")
            # Explicit resume has already verified and authorized this pending
            # checkpoint. Requeueing after a claim loss or limit increase must
            # preserve that authorization, never grant another unknown retry.
            foreground._work(run, state)
            allowed_unknown = state.get("allowedUnknownAttemptIds", [])
        unknown = ledger.pending_unknown_ids(
            owner, run_id, revision, unresolved_only=True
        )
        if AgentStep.objects.filter(runId=run, status="running").exists() or any(
            key not in allowed_unknown for key in unknown
        ):
            raise ResearchError("MODEL_RECOVERY_RESUME_REQUIRED")
        if job is None:
            job = AgentRunJob(run=run, revision=revision)
        if limit is not None:
            job.step_limit = limit
        if job.steps >= job.step_limit:
            raise ResearchError("AGENT_STEP_LIMIT_REACHED")
        job.status, job.revision, job.error = "queued", revision, None
        job.claim_token = job.claim_until = None
        job.available_at = job.updated_at = now
        job.save()
        ResearchMemoryOperation.objects.create(
            userId=owner,
            scope=scope,
            key=key,
            requestHash=digest,
            result=stringify({"jobId": str(job.pk), "runId": run_id}),
        )
        return job


def advance(owner, project_id, run_id, body):
    from need2code.research import agent

    # The authoritative fence is inside foreground's preparation transaction.
    # Do not hold a database transaction open during model/source requests.
    return agent.advance(owner, project_id, run_id, body)


def _mutate(owner, project_id, run_id, body, action, perform):
    from need2code.research import legacy_recovery

    _, _, key = mutation_identity(body)
    limit = store.step_limit(body["step_limit"]) if "step_limit" in body else None
    # Legacy approval may execute a recorded model request. Preserve its short
    # transactions; these historical runs cannot join the new worker queue.
    if legacy_recovery.applies(owner, project_id, run_id):
        return perform()
    scope = (
        f"research-run:{run_id}:/api/projects/{project_id}/agent/runs/{run_id}/{action}"
    )
    with transaction.atomic():
        run = store.owned_run(owner, project_id, run_id, lock=True)
        replay = ResearchMemoryOperation.objects.filter(
            userId=owner, scope=scope, key=key
        ).exists()
        result = perform()
        # The domain validates replay hashes. A replay must never restart a job.
        if not replay:
            run.refresh_from_db()
            store.sync_job(run, limit=limit)
        return result


def resume(owner, project_id, run_id, body):
    return _mutate(
        owner,
        project_id,
        run_id,
        body,
        "resume",
        lambda: foreground.resume(owner, project_id, run_id, body),
    )


def stop(owner, project_id, run_id, action, body):
    return _mutate(
        owner,
        project_id,
        run_id,
        body,
        action,
        lambda: controls.stop(owner, project_id, run_id, action, body),
    )


def approve_plan(owner, project_id, run_id, body):
    return _mutate(
        owner,
        project_id,
        run_id,
        body,
        "approve-plan",
        lambda: approval.approve_plan(owner, project_id, run_id, body),
    )


def approve_conclusion(owner, project_id, run_id, body):
    action = "pause" if body.get("approved") is False else "approve"
    return _mutate(
        owner,
        project_id,
        run_id,
        body,
        action,
        lambda: approval.approve_conclusion(owner, project_id, run_id, body),
    )


def input(owner, project_id, run_id, action, body):
    return _mutate(
        owner,
        project_id,
        run_id,
        body,
        action,
        lambda: plan_commands.mutate(owner, project_id, run_id, action, body),
    )


def execution(owner, project_id, run_id):
    return store.execution(owner, project_id, run_id)


def extend_budget(owner, project_id, run_id, body):
    """Increase absolute quotas without granting unknown-call retry permission."""
    from need2code.research import agent_policy
    from need2code.research.persistence import next_timestamp

    if set(body) - {
        "expectedRevision",
        "expectedUpdatedAt",
        "idempotencyKey",
        "agent_budgets",
        "step_limit",
    }:
        raise ResearchError("INVALID_INPUT", 400)
    limits = agent_policy.validate_limits(body.get("agent_budgets"))

    def perform():
        run, state, operation, replayed = foreground._locked_run(
            owner, project_id, run_id, body, "budget"
        )
        if replayed:
            return
        current = agent_policy.control(state)
        if current is None or run.status in {"completed", "cancelled"}:
            raise ResearchError("INVALID_STATE")
        job = AgentRunJob.objects.filter(run=run).first()
        if (
            job
            and job.status == "running"
            and job.claim_until
            and job.claim_until > timezone.now()
        ):
            raise ResearchError("RUN_BUSY")
        previous = current["limits"]
        if any(limits[key] < previous[key] for key in limits) or limits == previous:
            raise ResearchError("AGENT_BUDGET_NOT_INCREASED", 400)
        current["limits"] = limits
        wait = current.get("wait") or {}
        if run.status == "paused" and wait.get("reason") == "budget_exhausted":
            run.status = "running"
            if state.get("foregroundWork"):
                step, _ = foreground._work(run, state)
                if step.status != "pending":
                    raise ResearchError("MODEL_RECOVERY_RESUME_REQUIRED")
            elif AgentStep.objects.filter(runId=run, status="running").exists():
                raise ResearchError("MODEL_RECOVERY_RESUME_REQUIRED")
            allowed = state.get("allowedUnknownAttemptIds", [])
            if any(
                key not in allowed
                for key in ledger.pending_unknown_ids(
                    owner, run_id, state["revision"], unresolved_only=True
                )
            ):
                raise ResearchError("MODEL_RECOVERY_RESUME_REQUIRED")
            current["wait"] = None
            state.pop("pausedFromStatus", None)
            run.error = None
        run.researchState = stringify(state)
        run.updatedAt = next_timestamp(run.updatedAt)
        run.save(update_fields=["researchState", "updatedAt", "status", "error"])
        operation.result = stringify(
            {"runId": run_id, "status": "completed", "limits": limits}
        )
        operation.save(update_fields=["result"])

    return _mutate(owner, project_id, run_id, body, "budget", perform)


def insight(owner, project_id, run_id, body):
    from need2code.research import insights

    run = store.owned_run(owner, project_id, run_id)
    if not AgentRunJob.objects.filter(run=run).exists():
        return insights.mutate(owner, project_id, run_id, body)
    with transaction.atomic():
        run = store.owned_run(owner, project_id, run_id, lock=True)
        replay = ResearchMemoryOperation.objects.filter(
            userId=owner,
            scope=f"research-insights:{run_id}",
            key=body.get("idempotencyKey"),
        ).exists()
        result = insights.mutate(owner, project_id, run_id, body, defer_execution=True)
        if not replay:
            run.refresh_from_db()
            store.sync_job(run)
        return result
