"""One user-requested step, durable frozen work, and an atomic business commit.

No task runner or process-local checkpoint owns state. Prepared work survives a
lost response or process crash and can only be reused by an explicit resume.
"""

import json
import uuid
from datetime import timedelta

from django.db import transaction
from django.db.models import F, Max
from django.utils import timezone

from need2code.compat import iso_milliseconds
from need2code.core.models import (
    AgentStep,
    ResearchMemoryAudit,
    ResearchMemoryOperation,
    ValidationRun,
)

from . import graph, ledger, model_client
from .identity import bound_hash, stringify, text_hash
from .persistence import (
    ResearchError,
    fence,
    next_timestamp,
    release_lease,
    update_timestamp,
)
from .policies import FOREGROUND_PROTOCOL, assert_foreground
from .reads import owned_run
from .request import mutation_identity


def handler_for(stage):
    if stage == "planning":
        from . import planning

        return planning
    if stage == "executing":
        from . import collection

        return collection
    if stage == "analyzing":
        from . import analysis

        return analysis
    if stage == "evaluating":
        from . import evaluation

        return evaluation
    if stage in ("reporting", "artifacts"):
        from . import reporting

        return reporting
    if stage == "experiment_design":
        from . import experiments

        return experiments
    if stage == "memory":
        from . import memory_query

        return memory_query
    raise ResearchError("RESEARCH_STAGE_EXECUTOR_NOT_VERIFIED")


def _locked_run(
    owner, project_id, run_id, body, action, legacy_terminal=False, legacy_contract=None
):
    revision, timestamp, key = mutation_identity(body)
    ValidationRun.objects.filter(
        pk=run_id, projectId_id=project_id, projectId__userId_id=owner
    ).update(status=F("status"))
    run = owned_run(owner, project_id, run_id)
    if run.engineVersion != 3:
        raise ResearchError("LEGACY_READ_ONLY")
    state = json.loads(run.researchState)
    scope = (
        f"research-run:{run_id}:/api/projects/{project_id}/agent/runs/{run_id}/{action}"
    )
    prior = ResearchMemoryOperation.objects.filter(
        userId=owner, scope=scope, key=key
    ).first()
    if prior:
        if prior.requestHash != bound_hash(body):
            raise ResearchError("IDEMPOTENCY_CONFLICT")
        return run, state, prior, True
    if legacy_contract:
        legacy_contract(run, state)
    elif legacy_terminal:
        from .legacy_recovery import terminal_contract

        terminal_contract(run, state)
    else:
        assert_foreground(state)
    if state.get("revision") != revision or iso_milliseconds(
        run.updatedAt
    ) != iso_milliseconds(timestamp):
        raise ResearchError("STALE_RESEARCH")
    if run.leaseUntil and run.leaseUntil > timezone.now():
        raise ResearchError("RUN_BUSY")
    operation = ResearchMemoryOperation.objects.create(
        userId=owner,
        scope=scope,
        key=key,
        requestHash=bound_hash(body),
        result=stringify({"runId": run_id, "revision": revision, "status": "accepted"}),
    )
    return run, state, operation, False


def _work(run, state):
    reference = state.get("foregroundWork")
    if not isinstance(reference, dict) or set(reference) != {"stepId", "workHash"}:
        raise ResearchError("FROZEN_WORK_MISSING")
    step = AgentStep.objects.filter(pk=reference["stepId"], runId=run).first()
    if step is None or step.status not in (
        "running",
        "failed",
        "interrupted",
        "pending",
    ):
        raise ResearchError("FROZEN_WORK_STEP_CHANGED")
    try:
        work = json.loads(step.input)
    except ValueError:
        raise ResearchError("FROZEN_WORK_CORRUPT") from None
    if (
        bound_hash(work) != reference["workHash"]
        or work.get("protocol") != FOREGROUND_PROTOCOL
        or work.get("runId") != run.pk
        or work.get("ownerId") != run.projectId.userId_id
        or work.get("revision") != state.get("revision")
        or work.get("stage") != run.currentStage
        or work.get("requestSha256") != text_hash(stringify(work.get("request")))
        or work.get("logicalTaskKey") != bound_hash(work.get("identity"))
        or work.get("identity")
        != {
            "protocol": FOREGROUND_PROTOCOL,
            "runId": run.pk,
            "revision": state.get("revision"),
            "stage": run.currentStage,
            "round": state.get("round"),
            "planVersion": state.get("planVersion"),
            "input": work.get("context"),
        }
    ):
        raise ResearchError("FROZEN_WORK_CHANGED")
    handler_for(run.currentStage).authorize(run, state, work)
    return step, work


def advance(owner, project_id, run_id, body):
    from . import legacy_recovery

    if legacy_recovery.applies(owner, project_id, run_id):
        return legacy_recovery.command(owner, project_id, run_id, body, "advance")
    # Preparation/config reads do not perform network operations. Every source
    # input and the exact model request are sealed before the transaction ends.
    with transaction.atomic():
        run, state, operation, replayed = _locked_run(
            owner, project_id, run_id, body, "advance"
        )
        if replayed:
            return
        if run.status != "running":
            raise ResearchError("INVALID_STATE")
        handler = handler_for(run.currentStage)
        target = getattr(handler, "target", model_client.configured_target)(owner)
        if state.get("foregroundWork"):
            step, work = _work(run, state)
            if step.status != "pending":
                raise ResearchError("MODEL_RECOVERY_RESUME_REQUIRED")
            if work["target"] != {"endpoint": target.endpoint, "model": target.model}:
                raise ResearchError("MODEL_RECOVERY_REQUEST_CHANGED")
            if work["targetLabel"] != target.label:
                raise ResearchError("MODEL_RECOVERY_REQUEST_CHANGED")
        else:
            if AgentStep.objects.filter(runId=run, status="running").exists():
                raise ResearchError("MODEL_RECOVERY_RESUME_REQUIRED")
            prepared = handler.prepare(run, state, target)
            identity = {
                "protocol": FOREGROUND_PROTOCOL,
                "runId": run.pk,
                "revision": state["revision"],
                "stage": run.currentStage,
                "round": state["round"],
                "planVersion": state["planVersion"],
                "input": prepared["context"],
            }
            work = {
                "protocol": FOREGROUND_PROTOCOL,
                "ownerId": owner,
                "runId": run.pk,
                "revision": state["revision"],
                "stage": run.currentStage,
                "purpose": prepared["purpose"],
                "context": prepared["context"],
                "request": prepared["request"],
                "requestSha256": text_hash(stringify(prepared["request"])),
                "target": {"endpoint": target.endpoint, "model": target.model},
                "targetLabel": target.label,
                "identity": identity,
                "logicalTaskKey": bound_hash(identity),
            }
            sequence = (
                AgentStep.objects.filter(runId=run).aggregate(n=Max("sequence"))["n"]
                or 0
            ) + 1
            step = AgentStep.objects.create(
                runId=run,
                sequence=sequence,
                stage=run.currentStage,
                tool=f"research_{run.currentStage}",
                input=stringify(work),
            )
            state["foregroundWork"] = {"stepId": step.pk, "workHash": bound_hash(work)}
            handler.authorize(run, state, work)
        token = uuid.uuid4().hex
        now = timezone.now()
        run.leaseToken, run.leaseUntil = token, now + timedelta(seconds=660)
        run.researchState, run.updatedAt = (
            stringify(state),
            next_timestamp(run.updatedAt, now),
        )
        run.startedAt = run.startedAt or now
        run.serverAdvance = False
        run.error = None
        run.save(
            update_fields=[
                "leaseToken",
                "leaseUntil",
                "researchState",
                "updatedAt",
                "startedAt",
                "serverAdvance",
                "error",
            ]
        )
        step.status, step.startedAt, step.completedAt, step.error = (
            "running",
            now,
            None,
            None,
        )
        step.save(update_fields=["status", "startedAt", "completedAt", "error"])

    revision = state["revision"]

    def authorize():
        current = owned_run(owner, project_id, run_id)
        current_state = json.loads(current.researchState)
        assert_foreground(current_state)
        if current_state.get("foregroundWork") != state["foregroundWork"]:
            raise ResearchError("FROZEN_WORK_CHANGED")
        handler.authorize(current, current_state, work)

    def cancelled():
        return not ValidationRun.objects.filter(
            pk=run_id,
            leaseToken=token,
            leaseUntil__gt=timezone.now(),
            status="running",
            projectId__userId_id=owner,
        ).exists()

    def execute():
        result = getattr(handler, "execute", model_client.execute)(
            ledger.Call(
                owner,
                run_id,
                revision,
                token,
                work["logicalTaskKey"],
                0,
                work["purpose"],
                tuple(state.get("allowedUnknownAttemptIds", [])),
            ),
            work["request"],
            target=target,
            authorize=authorize,
            validate=lambda raw: handler.validate(raw, work["context"]),
            cancelled=cancelled,
        )
        with transaction.atomic():
            current = fence(run_id, owner, token, revision)
            current_state = json.loads(current.researchState)
            authorize()
            active, frozen = _work(current, current_state)
            if active.pk != step.pk or frozen != work:
                raise ResearchError("FROZEN_WORK_CHANGED")
            handler.commit(current, current_state, result["value"])
            current_state.pop("foregroundWork", None)
            current_state["allowedUnknownAttemptIds"] = []
            current.researchState, current.updatedAt = (
                stringify(current_state),
                next_timestamp(current.updatedAt),
            )
            current.error = None
            current.save(
                update_fields=[
                    "researchState",
                    "status",
                    "currentStage",
                    "updatedAt",
                    "error",
                    "approvalStatus",
                    "completedAt",
                ]
            )
            AgentStep.objects.filter(pk=step.pk, status="running").update(
                status="completed",
                completedAt=timezone.now(),
                output=stringify(
                    {
                        "revision": revision,
                        "attemptId": result["attemptId"],
                        "replayed": result["replayed"],
                        "workHash": state["foregroundWork"]["workHash"],
                    }
                ),
            )
            ResearchMemoryOperation.objects.filter(pk=operation.pk).update(
                result=stringify({"runId": run_id, "status": "completed"})
            )
            fence(run_id, owner, token, revision, allow_completed=True)

    try:
        graph.command(run_id, run.currentStage, execute)
    except ResearchError as error:
        if hasattr(handler, "isolate_failure"):
            with transaction.atomic():
                current = fence(run_id, owner, token, revision)
                current_state = json.loads(current.researchState)
                authorize()
                if handler.isolate_failure(current, current_state, work, error):
                    current_state.pop("foregroundWork", None)
                    current_state["allowedUnknownAttemptIds"] = []
                    current.researchState, current.updatedAt, current.error = (
                        stringify(current_state),
                        next_timestamp(current.updatedAt),
                        None,
                    )
                    current.save(update_fields=["researchState", "updatedAt", "error"])
                    AgentStep.objects.filter(pk=step.pk, status="running").update(
                        status="failed",
                        error=error.code,
                        completedAt=timezone.now(),
                        output=stringify(
                            {
                                "isolated": True,
                                "revision": revision,
                                "workHash": state["foregroundWork"]["workHash"],
                            }
                        ),
                    )
                    ResearchMemoryOperation.objects.filter(pk=operation.pk).update(
                        result=stringify(
                            {
                                "runId": run_id,
                                "status": "completed",
                                "isolatedCheckFailure": error.code,
                            }
                        )
                    )
                    return
        with transaction.atomic():
            held = ValidationRun.objects.filter(
                pk=run_id,
                leaseToken=token,
                leaseUntil__gt=timezone.now(),
                projectId__userId_id=owner,
            ).exclude(status__in=["paused", "cancelled", "completed"])
            if held.update(
                status="failed", error=error.code, updatedAt=update_timestamp()
            ):
                AgentStep.objects.filter(pk=step.pk, status="running").update(
                    status="failed", error=error.code, completedAt=timezone.now()
                )
            ResearchMemoryOperation.objects.filter(pk=operation.pk).update(
                result=stringify({"runId": run_id, "status": "interrupted"})
            )
        raise
    finally:
        release_lease(run_id, token)


def resume(owner, project_id, run_id, body):
    from . import legacy_recovery

    if legacy_recovery.applies(owner, project_id, run_id):
        return legacy_recovery.command(owner, project_id, run_id, body, "resume")
    if any(
        type(body[key]) is not bool
        for key in (
            "research_again",
            "retry_failed",
            "upgrade_execution_policy",
            "direct_feedback_confirmed",
        )
        if key in body
    ) or ("supplement" in body and not isinstance(body["supplement"], str)):
        raise ResearchError("INVALID_INPUT", 400)
    # Supplements and new revisions have different inputs and are handled by the
    # explicit revision service; they cannot fall through to checkpoint resume.
    if (
        any(
            body.get(key)
            for key in (
                "supplement",
                "research_again",
                "upgrade_execution_policy",
                "direct_feedback_confirmed",
                "retry_failed",
            )
        )
        or owned_run(owner, project_id, run_id).status == "completed"
    ):
        from .revisions import replan

        return replan(owner, project_id, run_id, body)

    def perform():
        with transaction.atomic():
            run, state, operation, replayed = _locked_run(
                owner, project_id, run_id, body, "resume"
            )
            if replayed:
                return
            handler_for(run.currentStage)
            if run.status not in ("paused", "failed", "running"):
                raise ResearchError("INVALID_STATE")
            if state.get("contentBlock"):
                raise ResearchError("BOUND_EVALUATION_BLOCKED")
            interrupted = []
            if state.get("foregroundWork"):
                step, work = _work(run, state)
                if step.status == "pending" and run.status == "running":
                    raise ResearchError("INVALID_STATE")
                # Verify every retained attempt against the exact frozen request
                # before granting any unknown attempt an explicit retry budget.
                target_hash = bound_hash(work["target"])
                scope = f"research-model:v1:{run_id}:{state['revision']}:{work['logicalTaskKey']}:0"
                rows = list(
                    ResearchMemoryOperation.objects.filter(
                        userId=owner, scope=scope
                    ).order_by("key")
                )
                for index, row in enumerate(rows, 1):
                    attempt = ledger.contracts.attempt(row.result)
                    if (
                        row.key != str(index)
                        or attempt["physicalAttempt"] != index
                        or attempt["requestSha256"] != work["requestSha256"]
                        or attempt["targetSha256"] != target_hash
                        or attempt["purpose"] != work["purpose"]
                        or row.requestHash
                        != bound_hash(
                            {
                                "requestSha256": work["requestSha256"],
                                "targetSha256": target_hash,
                                "purpose": work["purpose"],
                            }
                        )
                    ):
                        raise ResearchError("MODEL_RECOVERY_REQUEST_CHANGED")
                    if attempt["status"] == "response_discarded":
                        raise ResearchError("MODEL_RECOVERY_TERMINAL_FAILURE")
                unknown = ledger.pending_unknown_ids(
                    owner, run_id, state["revision"], unresolved_only=True
                )
                if any(key not in {row.pk for row in rows} for key in unknown):
                    raise ResearchError("UNKNOWN_CALL_OUTSIDE_FROZEN_WORK")
                state["allowedUnknownAttemptIds"] = unknown
                interrupted.append(step.pk)
                # The frozen input and prior error/output remain untouched.
                AgentStep.objects.filter(pk=step.pk).update(
                    status="pending", retryCount=F("retryCount") + 1
                )
            elif run.status == "running":
                raise ResearchError("INVALID_STATE")
            elif AgentStep.objects.filter(
                runId=run, status="running"
            ).exists() or ledger.pending_unknown_ids(
                owner, run_id, state["revision"], unresolved_only=True
            ):
                raise ResearchError("FROZEN_WORK_MISSING")
            run.status, run.error = "running", None
            run.researchState, run.updatedAt = (
                stringify(state),
                next_timestamp(run.updatedAt),
            )
            run.leaseToken = run.leaseUntil = None
            run.serverAdvance = False
            run.save(
                update_fields=[
                    "status",
                    "error",
                    "researchState",
                    "updatedAt",
                    "leaseToken",
                    "leaseUntil",
                    "serverAdvance",
                ]
            )
            ResearchMemoryAudit.objects.create(
                userId=owner,
                action="research_checkpoint_resumed",
                targetId=run_id,
                data=stringify(
                    {
                        "protocol": FOREGROUND_PROTOCOL,
                        "revision": state["revision"],
                        "interruptedStepIds": interrupted,
                        "allowedUnknownAttemptIds": state.get(
                            "allowedUnknownAttemptIds", []
                        ),
                        "originalInputsPreserved": True,
                    }
                ),
            )
            operation.result = stringify({"runId": run_id, "status": "completed"})
            operation.save(update_fields=["result"])

    return graph.command(run_id, "resume", perform)
