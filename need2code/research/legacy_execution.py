"""A foreground legacy model sequence, retaining original ordinals and attempts."""

import json
import uuid
from datetime import timedelta

from django.db import transaction
from django.db.models import Max
from django.utils import timezone

from need2code.core.models import AgentStep, ResearchMemoryOperation, ValidationRun

from . import graph, ledger, model_client
from .foreground import _locked_run
from .identity import bound_hash, stringify, text_hash
from .legacy_experiment_execution import InvalidResponse, validate
from .persistence import ResearchError, fence, next_timestamp, update_timestamp


def frozen(run, state, handler):
    reference = state.get(handler.MARKER)
    if not isinstance(reference, dict) or set(reference) != {"stepId", "workHash"}:
        raise ResearchError("FROZEN_WORK_MISSING")
    step = AgentStep.objects.filter(pk=reference["stepId"], runId=run).first()
    try:
        work = json.loads(step.input) if step else None
    except ValueError:
        raise ResearchError("FROZEN_WORK_CORRUPT") from None
    if (
        not step
        or not isinstance(work, dict)
        or bound_hash(work) != reference["workHash"]
        or any(
            work.get(key) != value
            for key, value in {
                "protocol": handler.PROTOCOL,
                "runId": run.pk,
                "ownerId": run.projectId.userId_id,
                "revision": state["revision"],
            }.items()
        )
    ):
        raise ResearchError("FROZEN_WORK_CHANGED")
    target = handler.authorize(run, state, work)
    return step, work, target


def reconcile(run, state, work, handler):
    prefix = f"research-model:v1:{run.pk}:{state['revision']}:{work['logicalTaskKey']}:"
    unknown = ledger.pending_unknown_ids(
        run.projectId.userId_id, run.pk, state["revision"], unresolved_only=True
    )
    sequence = handler.sequence(work)
    descriptor = next(sequence, None)
    verified = set()
    for ordinal in range(handler.MAX_ORDINALS):
        if descriptor is None:
            break
        request_sha, target_sha = (
            text_hash(stringify(descriptor["request"])),
            bound_hash(work["target"]),
        )
        response = None
        for index, row in enumerate(
            ResearchMemoryOperation.objects.filter(
                userId=run.projectId.userId_id, scope=prefix + str(ordinal)
            ).order_by("key"),
            1,
        ):
            attempt = ledger.contracts.attempt(row.result)
            expected = {
                "runId": run.pk,
                "revision": state["revision"],
                "logicalTaskKey": work["logicalTaskKey"],
                "ordinal": ordinal,
                "purpose": descriptor["purpose"],
                "requestSha256": request_sha,
                "targetSha256": target_sha,
                "physicalAttempt": index,
            }
            if (
                row.key != str(index)
                or any(attempt.get(key) != value for key, value in expected.items())
                or row.requestHash
                != bound_hash(
                    {
                        "requestSha256": request_sha,
                        "targetSha256": target_sha,
                        "purpose": descriptor["purpose"],
                    }
                )
            ):
                raise ResearchError("MODEL_RECOVERY_REQUEST_CHANGED")
            if attempt["status"] == "response_discarded":
                raise ResearchError("MODEL_RECOVERY_TERMINAL_FAILURE")
            verified.add(row.pk)
            if attempt["status"] == "response":
                if response is not None:
                    raise ResearchError("MODEL_RECOVERY_CORRUPT_RESPONSE")
                response = attempt["response"]
        if response is None:
            break
        try:
            outcome = validate_response(handler, response, work, descriptor)
        except InvalidResponse as error:
            outcome = error
        try:
            descriptor = sequence.send(outcome)
        except StopIteration:
            break
    if (
        ResearchMemoryOperation.objects.filter(
            userId=run.projectId.userId_id, scope__startswith=prefix
        )
        .exclude(pk__in=verified)
        .exists()
    ):
        raise ResearchError("LEGACY_MODEL_ORDINAL_CHANGED")
    if set(unknown) - verified:
        raise ResearchError("UNKNOWN_CALL_OUTSIDE_FROZEN_WORK")
    state["allowedUnknownAttemptIds"] = unknown


def prepare(run, state, handler):
    if state.get(handler.MARKER):
        return frozen(run, state, handler)
    work, target = handler.prepare(run, state)
    handler.authorize(run, state, work)
    step = AgentStep.objects.create(
        runId=run,
        sequence=(
            AgentStep.objects.filter(runId=run).aggregate(n=Max("sequence"))["n"] or 0
        )
        + 1,
        stage=run.currentStage,
        tool="research_" + run.currentStage,
        input=stringify(work),
    )
    state[handler.MARKER] = {"stepId": step.pk, "workHash": bound_hash(work)}
    return step, work, target


def resume(owner, project, run_id, body, handler):
    def perform():
        with transaction.atomic():
            run, state, operation, replayed = _locked_run(
                owner, project, run_id, body, "resume", legacy_contract=handler.contract
            )
            if replayed:
                return
            if run.status not in getattr(
                handler, "RESUME_STATUSES", ("paused", "failed", "running")
            ) or any(
                body.get(key)
                for key in (
                    "research_again",
                    "supplement",
                    "retry_failed",
                    "upgrade_execution_policy",
                    "direct_feedback_confirmed",
                )
            ):
                raise ResearchError("INVALID_STATE")
            step, work, _ = prepare(run, state, handler)
            reconcile(run, state, work, handler)
            step.status, step.retryCount = "pending", step.retryCount + 1
            step.save(update_fields=["status", "retryCount"])
            run.status, run.error, run.serverAdvance = "running", None, False
            run.researchState, run.updatedAt = (
                stringify(state),
                next_timestamp(run.updatedAt),
            )
            run.leaseUntil = run.leaseToken = None
            run.save(
                update_fields=[
                    "status",
                    "error",
                    "serverAdvance",
                    "researchState",
                    "updatedAt",
                    "leaseToken",
                    "leaseUntil",
                ]
            )
            operation.result = stringify({"runId": run_id, "status": "completed"})
            operation.save(update_fields=["result"])

    return graph.command(run_id, "resume", perform)


def advance(owner, project, run_id, body, handler, *, action="advance"):
    def perform():
        with transaction.atomic():
            run, state, operation, replayed = _locked_run(
                owner,
                project,
                run_id,
                body,
                action,
                legacy_contract=handler.contract,
            )
            if replayed:
                return
            if run.status != (
                "awaiting_plan" if action == "approve-plan" else "running"
            ):
                raise ResearchError("INVALID_STATE")
            if action == "approve-plan":
                handler.check_request(run, state, body)
            existed = bool(state.get(handler.MARKER))
            step, work, target = prepare(run, state, handler)
            if (
                existed
                and step.status != "pending"
                or not existed
                and work.get("sourceStepId")
            ):
                raise ResearchError("MODEL_RECOVERY_RESUME_REQUIRED")
            pending = ledger.pending_unknown_ids(
                owner, run_id, state["revision"], unresolved_only=True
            )
            if set(pending) - set(state.get("allowedUnknownAttemptIds", [])):
                raise ResearchError("MODEL_RECOVERY_UNKNOWN_REQUIRES_RESUME")
            token, now = uuid.uuid4().hex, timezone.now()
            run.leaseToken, run.leaseUntil = token, now + timedelta(seconds=2460)
            run.researchState, run.updatedAt, run.startedAt = (
                stringify(state),
                next_timestamp(run.updatedAt, now),
                run.startedAt or now,
            )
            run.serverAdvance, run.error = False, None
            run.status = "running"
            if hasattr(handler, "started"):
                handler.started(run, state, work)
            run.save(
                update_fields=[
                    "leaseToken",
                    "leaseUntil",
                    "researchState",
                    "updatedAt",
                    "startedAt",
                    "serverAdvance",
                    "error",
                    "status",
                ]
            )
            step.status, step.startedAt, step.error = "running", now, None
            step.save(update_fields=["status", "startedAt", "error"])

        def authorize():
            current = fence(run_id, owner, token, state["revision"])
            frozen(current, json.loads(current.researchState), handler)

        def cancelled():
            return not ValidationRun.objects.filter(
                pk=run_id,
                leaseToken=token,
                status="running",
                leaseUntil__gt=timezone.now(),
            ).exists()

        try:
            value, receipts = execute_sequence(
                owner, run_id, state, token, work, target, handler, authorize, cancelled
            )
            with transaction.atomic():
                current = fence(run_id, owner, token, state["revision"])
                fresh_state = json.loads(current.researchState)
                frozen(current, fresh_state, handler)
                handler.commit(current, fresh_state, work, value)
                fresh_state.pop(handler.MARKER, None)
                fresh_state["allowedUnknownAttemptIds"] = []
                current.researchState, current.updatedAt = (
                    stringify(fresh_state),
                    next_timestamp(current.updatedAt),
                )
                current.leaseToken = current.leaseUntil = None
                current.save(
                    update_fields=[
                        "researchState",
                        "updatedAt",
                        "status",
                        "currentStage",
                        "approvalStatus",
                        "result",
                        "error",
                        "leaseToken",
                        "leaseUntil",
                    ]
                )
                step.status, step.output, step.completedAt = (
                    "completed",
                    stringify(
                        {
                            "protocol": handler.PROTOCOL,
                            "revision": state["revision"],
                            "attemptIds": receipts,
                        }
                    ),
                    timezone.now(),
                )
                step.save(update_fields=["status", "output", "completedAt"])
                operation.result = stringify({"runId": run_id, "status": "completed"})
                operation.save(update_fields=["result"])
        except Exception as error:
            with transaction.atomic():
                if ValidationRun.objects.filter(
                    pk=run_id, leaseToken=token, status="running"
                ).update(
                    status="failed",
                    error=getattr(error, "code", "LEGACY_STEP_FAILED"),
                    leaseToken=None,
                    leaseUntil=None,
                    updatedAt=update_timestamp(),
                ):
                    AgentStep.objects.filter(pk=step.pk).update(
                        status="failed",
                        error=getattr(error, "code", "LEGACY_STEP_FAILED"),
                        completedAt=timezone.now(),
                    )
            raise

    return graph.command(run_id, getattr(handler, "NODE", "planning"), perform)


def execute_sequence(
    owner, run_id, state, token, work, target, handler, authorize, cancelled
):
    sequence, outcome = handler.sequence(work), None
    receipts: list[str] = []
    for ordinal in range(handler.MAX_ORDINALS + 1):
        try:
            descriptor = sequence.send(outcome)
        except StopIteration as finished:
            return finished.value, receipts
        if ordinal == handler.MAX_ORDINALS:
            raise ResearchError("LEGACY_MODEL_ORDINAL_CHANGED")
        call = ledger.Call(
            owner,
            run_id,
            state["revision"],
            token,
            work["logicalTaskKey"],
            ordinal,
            descriptor["purpose"],
            tuple(state.get("allowedUnknownAttemptIds", [])),
        )
        try:
            execute = getattr(handler, "execute", model_client.execute)
            result = execute(
                call,
                descriptor["request"],
                target=target,
                authorize=authorize,
                cancelled=cancelled,
                response_validate=lambda response, descriptor=descriptor: (
                    validate_response(handler, response, work, descriptor)
                ),
            )
            outcome = result["value"]
            receipts.append(result["attemptId"])
        except InvalidResponse as error:
            outcome = error
    raise ResearchError("LEGACY_MODEL_ORDINAL_CHANGED")


def validate_response(handler, response, work, descriptor):
    if hasattr(handler, "validate"):
        return handler.validate(response, work, descriptor)
    return validate(response, work["policy"], descriptor)
