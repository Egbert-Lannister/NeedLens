"""ORM scheduling and claim fences; never performs model or source requests."""

import json
import re
import uuid
from contextlib import contextmanager
from contextvars import ContextVar
from datetime import timedelta

from django.db import transaction
from django.db.models import F
from django.utils import timezone

from need2code.compat import iso_milliseconds
from need2code.core.models import AgentStep, ResearchTask, ValidationRun
from need2code.research.persistence import ResearchError

from .models import AgentRunJob

CLAIM_SECONDS = 900  # Exceeds the existing 660-second research execution lease.
execution_claim: ContextVar[tuple[str, str] | None] = ContextVar(
    "agent_execution_claim", default=None
)


@contextmanager
def claim_context(job_id, token):
    reset = execution_claim.set((str(job_id), token))
    try:
        yield
    finally:
        execution_claim.reset(reset)


def assert_execution_allowed(run_id, claim=None):
    """Called after obtaining the research write lock, before preparing any work."""
    claim = execution_claim.get() if claim is None else claim
    job = AgentRunJob.objects.filter(run_id=run_id).first()
    if job is None:
        if claim is not None:
            raise ResearchError("STALE_AGENT_CLAIM")
        return
    if claim is None:
        raise ResearchError("RUN_SCHEDULED")
    if (
        claim != (str(job.pk), job.claim_token)
        or job.status != "running"
        or job.claim_until is None
        or job.claim_until <= timezone.now()
    ):
        raise ResearchError("STALE_AGENT_CLAIM")


def owned_run(owner, project_id, run_id, *, lock=False):
    query = ValidationRun.objects.filter(
        pk=run_id, projectId_id=project_id, projectId__userId_id=owner
    )
    if lock:
        query.update(status=F("status"))
    run = query.select_related("projectId").first()
    if run is None:
        raise ResearchError("NOT_FOUND", 404)
    return run


def state(run):
    try:
        result = json.loads(run.researchState)
    except (ValueError, TypeError):
        raise ResearchError("INVALID_CHECKPOINT") from None
    if not isinstance(result, dict) or type(result.get("revision")) is not int:
        raise ResearchError("INVALID_CHECKPOINT")
    return result


def step_limit(value):
    if type(value) is not int or not 1 <= value <= 1000:
        raise ResearchError("INVALID_AGENT_STEP_LIMIT", 400)
    return value


def summary(job):
    return {
        "mode": "worker",
        "job_id": str(job.pk),
        "status": job.status,
        "revision": job.revision,
        "steps": job.steps,
        "step_limit": job.step_limit,
        "error": job.error,
        "available_at": iso_milliseconds(job.available_at),
        "updated_at": iso_milliseconds(job.updated_at),
    }


def execution(owner, project_id, run_id):
    run = owned_run(owner, project_id, run_id)
    job = AgentRunJob.objects.filter(run=run).first()
    return summary(job) if job else {"mode": "foreground", "status": run.status}


def status_for(run, job):
    if run.status == "running":
        return (
            ("queued", None)
            if job.steps < job.step_limit
            else ("waiting", "AGENT_STEP_LIMIT_REACHED")
        )
    if run.status in {"paused", "cancelled", "completed", "failed"}:
        return run.status, "RESEARCH_FAILED" if run.status == "failed" else None
    return "waiting", None


def committed_stop_status(run, job):
    """Only explicit domain stops can supersede an execution interruption."""
    if run.status in {
        "completed",
        "cancelled",
        "paused",
        "failed",
        "awaiting_plan",
        "awaiting_approval",
        "clarifying",
    }:
        return status_for(run, job)
    return None


def safe_error(error):
    code = getattr(error, "code", None)
    return (
        code
        if isinstance(code, str) and re.fullmatch(r"[A-Z][A-Z0-9_]{0,127}", code)
        else "AGENT_EXECUTION_INTERRUPTED"
    )


def source_due(run, run_state=None):
    """Delay a claim until a source page is ready, without taking the claim."""
    if run.status != "running" or run.currentStage != "executing":
        return None
    run_state = state(run) if run_state is None else run_state
    if run_state.get("foregroundWork"):
        return None
    if run_state.get("orchestrationProtocol") == "research-agent-v1":
        control = run_state.get("agentControl")
        if not isinstance(control, dict):
            raise ResearchError("INVALID_CHECKPOINT")
        if control.get("pendingAction"):
            return None
        from need2code.research.agent_actions import wait_until

        return wait_until(run, run_state)
    if run_state.get("orchestrationProtocol") not in (None,):
        raise ResearchError("INVALID_CHECKPOINT")
    return _workflow_source_due(run, run_state)


def _workflow_source_due(run, run_state):
    """Match the collection executor: future pages wait; due pages are claimed."""
    revision = run_state.get("revision")
    if type(revision) is not int:
        raise ResearchError("INVALID_CHECKPOINT")
    tasks = ResearchTask.objects.filter(runId=run, revision=revision)
    if tasks.filter(status="running").exists():
        return None
    now = timezone.now()
    if run_state.get("foregroundProtocol"):
        earliest = None
        for due in tasks.filter(status="pending").values_list(
            "nextAttemptAt", flat=True
        ):
            if due is None or due <= now:
                return None
            if earliest is None or due < earliest:
                earliest = due
        return earliest
    # Legacy collection refuses the whole step when its first pending page is early.
    task = tasks.filter(status="pending").order_by("round", "createdAt", "id").first()
    if task is not None and task.nextAttemptAt and task.nextAttemptAt > now:
        return task.nextAttemptAt
    return None


def sync_job(run, *, limit=None):
    """Synchronize after an explicit user mutation, inside its transaction."""
    job = AgentRunJob.objects.filter(run=run).first()
    if job is None:
        return None
    if limit is not None:
        job.step_limit = step_limit(limit)
    job.revision = state(run)["revision"]
    job.status, job.error = status_for(run, job)
    job.claim_token = job.claim_until = None
    job.available_at = job.updated_at = timezone.now()
    if job.status == "queued":
        job.available_at = source_due(run) or job.available_at
    job.save()
    return job


def interrupt_expired():
    """Reconcile committed stops; unknown work still requires human resume."""
    now = timezone.now()
    candidates = list(
        AgentRunJob.objects.filter(status="running", claim_until__lte=now).values_list(
            "pk", "run_id"
        )[:100]
    )
    for job_id, run_id in candidates:
        with transaction.atomic():
            ValidationRun.objects.filter(pk=run_id).update(status=F("status"))
            job = (
                AgentRunJob.objects.select_related("run")
                .filter(pk=job_id, status="running", claim_until__lte=now)
                .first()
            )
            if job is None:
                continue
            # A process can exit after the research transaction commits but
            # before finish_claim saves its receipt. Those persisted stops do
            # not represent unknown work and must remain stopped.
            status, error = committed_stop_status(job.run, job) or (
                "interrupted",
                "AGENT_WORKER_INTERRUPTED",
            )
            AgentRunJob.objects.filter(
                pk=job_id, status="running", claim_until__lte=now
            ).update(
                status=status,
                claim_token=None,
                claim_until=None,
                error=error,
                updated_at=now,
            )


def claim_next():
    interrupt_expired()
    candidates = list(
        AgentRunJob.objects.filter(status="queued", available_at__lte=timezone.now())
        .order_by("available_at", "created_at", "pk")
        .values_list("pk", "run_id")[:100]
    )
    for job_id, run_id in candidates:
        with transaction.atomic():
            ValidationRun.objects.filter(pk=run_id).update(status=F("status"))
            job = (
                AgentRunJob.objects.select_related("run__projectId")
                .filter(pk=job_id, status="queued", available_at__lte=timezone.now())
                .first()
            )
            if job is None:
                continue
            run = job.run
            status, error = status_for(run, job)
            if status != "queued":
                job.status, job.error, job.updated_at = status, error, timezone.now()
                job.save(update_fields=["status", "error", "updated_at"])
                continue
            try:
                run_state = state(run)
            except ResearchError as error:
                # One damaged checkpoint must not take down every worker and
                # repeatedly block unrelated runs at the head of the queue.
                job.status, job.error, job.updated_at = (
                    "interrupted",
                    error.code,
                    timezone.now(),
                )
                job.claim_token = job.claim_until = None
                job.save(
                    update_fields=[
                        "status",
                        "error",
                        "updated_at",
                        "claim_token",
                        "claim_until",
                    ]
                )
                continue
            work = run_state.get("foregroundWork")
            pending = not work or (
                isinstance(work, dict)
                and AgentStep.objects.filter(
                    pk=work.get("stepId"), runId=run, status="pending"
                ).exists()
            )
            if run_state["revision"] != job.revision or not pending:
                job.status, job.error, job.updated_at = (
                    "interrupted",
                    "MODEL_RECOVERY_RESUME_REQUIRED",
                    timezone.now(),
                )
                job.save(update_fields=["status", "error", "updated_at"])
                continue
            now = timezone.now()
            if run.leaseUntil and run.leaseUntil > now:
                continue
            try:
                due = source_due(run, run_state)
            except ResearchError as error:
                job.status, job.error, job.updated_at = (
                    "interrupted",
                    safe_error(error),
                    now,
                )
                job.save(update_fields=["status", "error", "updated_at"])
                continue
            if due and due > now:
                job.available_at, job.updated_at = due, now
                job.save(update_fields=["available_at", "updated_at"])
                continue
            token = uuid.uuid4().hex
            if AgentRunJob.objects.filter(
                pk=job.pk, status="queued", steps__lt=F("step_limit")
            ).update(
                status="running",
                claim_token=token,
                claim_until=now + timedelta(seconds=CLAIM_SECONDS),
                steps=F("steps") + 1,
                error=None,
                updated_at=now,
            ):
                job.refresh_from_db()
                return job
    return None


def finish_claim(job_id, token, *, error=None):
    # Resolve identity outside the transaction so SQLite can wait for its first
    # write lock instead of trying to upgrade a stale read transaction.
    run_id = (
        AgentRunJob.objects.filter(pk=job_id).values_list("run_id", flat=True).first()
    )
    if run_id is None:
        return False
    with transaction.atomic():
        ValidationRun.objects.filter(pk=run_id).update(status=F("status"))
        job = (
            AgentRunJob.objects.select_related("run")
            .filter(
                pk=job_id,
                status="running",
                claim_token=token,
                claim_until__gt=timezone.now(),
            )
            .first()
        )
        if job is None:
            return False
        status, code = (
            committed_stop_status(job.run, job) or ("interrupted", safe_error(error))
            if error is not None
            else status_for(job.run, job)
        )
        now = timezone.now()
        available_at = now
        if status == "queued":
            try:
                available_at = source_due(job.run) or now
            except ResearchError as failure:
                status, code = "interrupted", safe_error(failure)
        return (
            AgentRunJob.objects.filter(
                pk=job_id,
                status="running",
                claim_token=token,
                claim_until__gt=timezone.now(),
            ).update(
                status=status,
                error=code,
                claim_token=None,
                claim_until=None,
                available_at=available_at,
                updated_at=now,
            )
            == 1
        )
