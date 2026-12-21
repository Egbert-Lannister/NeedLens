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

from . import agent, graph, ledger, model_client
from .identity import bound_hash, stringify, text_hash
from .persistence import (
    ResearchError,
    fence,
    next_timestamp,
    release_lease,
    update_timestamp,
)
from .policies import FOREGROUND_PROTOCOL, HUMAN_WAIT_STAGES, assert_foreground
from .reads import owned_run
from .request import mutation_identity
from .tools import handler_for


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
    if action == "advance":
        from need2code.agent_runs.store import assert_execution_allowed

        assert_execution_allowed(run_id)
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
    from . import controller, investigation_calibration, investigation_cycle, tool_loop

    investigation_cycle.authorize(run, state, work)
    investigation_calibration.authorize_work(state, work)
    handler = controller.handler_for_work(work)
    if work.get("agentAction"):
        if (
            not controller.enabled(state)
            or state["agentControl"].get("pendingAction") != work["agentAction"]
        ):
            raise ResearchError("AGENT_ACTION_STALE")
        controller.legal(run, state, work["agentAction"]["candidate"])
    handler.authorize(run, state, work)
    tool_loop.authorize_work(run, state, work)
    from . import native_reply

    native_reply.authorize_work(run, state, work)
    return step, work


def advance(owner, project_id, run_id, body):
    from . import (
        agent_policy,
        controller,
        investigation_calibration,
        investigation_outcomes,
        legacy_recovery,
        parallel,
        tool_loop,
    )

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
        action = None
        if state.get("foregroundWork"):
            step, work = _work(run, state)
            handler = controller.handler_for_work(work)
            target_work = (
                parallel.children(work)[0]["work"] if parallel.is_work(work) else work
            )
            target_handler = controller.handler_for_work(target_work)
            target = model_client.for_purpose(
                getattr(target_handler, "target", model_client.configured_target)(
                    owner
                ),
                target_work["purpose"],
            )
            if step.status != "pending":
                raise ResearchError("MODEL_RECOVERY_RESUME_REQUIRED")
            if work["target"] != {"endpoint": target.endpoint, "model": target.model}:
                raise ResearchError("MODEL_RECOVERY_REQUEST_CHANGED")
            if work["targetLabel"] != target.label:
                raise ResearchError("MODEL_RECOVERY_REQUEST_CHANGED")
        else:
            if AgentStep.objects.filter(runId=run, status="running").exists():
                raise ResearchError("MODEL_RECOVERY_RESUME_REQUIRED")
            if controller.enabled(state):
                try:
                    handler, action = controller.next_unit(run, state)
                except ResearchError as error:
                    if error.code != "AGENT_BUDGET_EXHAUSTED":
                        raise
                    _budget_stop(run, state, operation)
                    return
            target = getattr(handler, "target", model_client.configured_target)(owner)
            prepared = parallel.maybe_prepare(run, state, target, action)
            if prepared is not None:
                handler = parallel
            else:
                prepared = (
                    controller.prepare_action(run, state, target, action)
                    if action
                    else handler.prepare(run, state, target)
                )
                prepared = tool_loop.prepare(run, state, prepared, target)
                from . import native_reply

                prepared = native_reply.prepare(run, state, prepared, target)
            # Freeze the tier model this step was prepared with. A parallel batch
            # is homogeneous, so its children share the first child's target.
            target = model_client.for_purpose(
                target,
                prepared["request"]["children"][0]["work"]["purpose"]
                if handler is parallel
                else prepared["purpose"],
            )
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
                **investigation_calibration.work_marker(state),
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
            if "agent" in prepared:
                # The manifest and exact prompt travel with the frozen step.
                # Resuming old work never reads the currently installed skills.
                work["agent"] = prepared["agent"]
            if "agentRuntime" in prepared:
                # Runtime context is not part of the domain handler's input.
                work["agentRuntime"] = prepared["agentRuntime"]
            if "agentCycle" in prepared:
                work["agentCycle"] = prepared["agentCycle"]
            if action:
                try:
                    agent_policy.reserve_action(
                        run,
                        state,
                        count=len(work["request"]["children"])
                        if parallel.is_work(work)
                        else 1,
                    )
                except ResearchError as error:
                    if error.code != "AGENT_BUDGET_EXHAUSTED":
                        raise
                    _budget_stop(run, state, operation)
                    return
                state["agentControl"]["wait"] = None
                work["agentAction"] = action
            sequence = (
                AgentStep.objects.filter(runId=run).aggregate(n=Max("sequence"))["n"]
                or 0
            ) + 1
            step = AgentStep.objects.create(
                **({"id": prepared["stepId"]} if parallel.is_work(work) else {}),
                runId=run,
                sequence=sequence,
                stage=run.currentStage,
                tool="research_parallel"
                if parallel.is_work(work)
                else f"research_{action['candidate']['kind']}"
                if action
                else "research_agent_decision"
                if handler is controller
                else f"research_{run.currentStage}",
                input=stringify(work),
            )
            if parallel.is_work(work):
                parallel.attach_steps(step, work)
            state["foregroundWork"] = {"stepId": step.pk, "workHash": bound_hash(work)}
            handler.authorize(run, state, work)
            tool_loop.authorize_work(run, state, work)
            from . import native_reply

            native_reply.authorize_work(run, state, work)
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
        from need2code.agent_runs.store import assert_execution_allowed

        current = owned_run(owner, project_id, run_id)
        current_state = json.loads(current.researchState)
        assert_execution_allowed(run_id)
        if (
            current.leaseToken != token
            or not current.leaseUntil
            or current.leaseUntil <= timezone.now()
            or current.status != "running"
            or current.currentStage != work["stage"]
            or current_state.get("revision") != revision
        ):
            raise ResearchError("STALE_EXECUTION")
        assert_foreground(current_state)
        if current_state.get("foregroundWork") != state["foregroundWork"]:
            raise ResearchError("FROZEN_WORK_CHANGED")
        _work(current, current_state)

    def cancelled():
        return not ValidationRun.objects.filter(
            pk=run_id,
            leaseToken=token,
            leaseUntil__gt=timezone.now(),
            status="running",
            projectId__userId_id=owner,
        ).exists()

    def commit(result):
        with transaction.atomic():
            current = fence(run_id, owner, token, revision)
            current_state = json.loads(current.researchState)
            authorize()
            active, frozen = _work(current, current_state)
            if active.pk != step.pk or frozen != work:
                raise ResearchError("FROZEN_WORK_CHANGED")
            outcome_before = investigation_outcomes.before_commit(
                current, current_state, work
            )
            handler.commit(current, current_state, result["value"])
            investigation_outcomes.record_commit(
                current,
                current_state,
                work,
                step.pk,
                outcome_before,
                result=result["value"],
            )
            controller.completed(current_state, work, result)
            tool_loop.remember_sessions(current, current_state, work)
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
            if handler is controller and current.status == "paused":
                # The authorized handoff itself pauses the run. The write lock,
                # lease and action were checked before committing this stop.
                if not ValidationRun.objects.filter(
                    pk=run_id, leaseToken=token, status="paused"
                ).exists():
                    raise ResearchError("STALE_EXECUTION")
            else:
                fence(run_id, owner, token, revision, allow_completed=True)

    def execute():
        return agent.execute_work(
            call=ledger.Call(
                owner,
                run_id,
                revision,
                token,
                work["logicalTaskKey"],
                0,
                work["purpose"],
                tuple(state.get("allowedUnknownAttemptIds", [])),
            ),
            work=work,
            target=target,
            handler=handler,
            authorize=authorize,
            cancelled=cancelled,
            commit=commit,
            runtime_cancelled=lambda: (
                not ValidationRun.objects.filter(
                    pk=run_id,
                    leaseToken=token,
                    leaseUntil__gt=timezone.now(),
                    projectId__userId_id=owner,
                )
                .exclude(status__in=["paused", "cancelled"])
                .exists()
            ),
        )

    try:
        graph.command(run_id, run.currentStage, execute)
    except ResearchError as error:
        if error.code == "AGENT_SESSION_YIELD":
            with transaction.atomic():
                current = fence(run_id, owner, token, revision)
                current_state = json.loads(current.researchState)
                authorize()
                # A bounded conversation slice is successful progress, not an
                # interrupted request. Its exact work remains runnable without
                # granting any unknown call a new retry permission.
                AgentStep.objects.filter(pk=step.pk, status="running").update(
                    status="pending",
                    error=None,
                    completedAt=None,
                    updatedAt=timezone.now(),
                )
                if parallel.is_work(work):
                    parallel.yield_steps(work)
                current.error = None
                current.updatedAt = next_timestamp(current.updatedAt)
                current.save(update_fields=["error", "updatedAt"])
                operation.result = stringify({"runId": run_id, "status": "yielded"})
                operation.save(update_fields=["result"])
            return
        if error.code == "AGENT_BUDGET_EXHAUSTED" and controller.enabled(state):
            with transaction.atomic():
                current = fence(run_id, owner, token, revision)
                current_state = json.loads(current.researchState)
                # No new physical attempt was reserved. Keep the exact work
                # pending; an explicit quota extension never approves retries.
                AgentStep.objects.filter(pk=step.pk, status="running").update(
                    status="pending", error=error.code
                )
                if parallel.is_work(work):
                    parallel.interrupt_steps(work, error.code)
                _budget_stop(current, current_state, operation)
            return
        from . import provider_quota_recovery

        if hasattr(handler, "isolate_failure") and not (
            error.code == "MODEL_HTTP_402" and provider_quota_recovery.enabled(state)
        ):
            with transaction.atomic():
                current = fence(run_id, owner, token, revision)
                current_state = json.loads(current.researchState)
                authorize()
                outcome_before = investigation_outcomes.before_commit(
                    current, current_state, work
                )
                if handler.isolate_failure(current, current_state, work, error):
                    investigation_outcomes.record_commit(
                        current,
                        current_state,
                        work,
                        step.pk,
                        outcome_before,
                        error_code=error.code,
                    )
                    controller.completed(current_state, work, {}, isolated=True)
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
                current = owned_run(owner, project_id, run_id)
                current_state = json.loads(current.researchState)
                if not parallel.is_work(work):
                    outcome_before = investigation_outcomes.before_commit(
                        current, current_state, work
                    )
                    investigation_outcomes.record_commit(
                        current,
                        current_state,
                        work,
                        step.pk,
                        outcome_before,
                        error_code=error.code,
                    )
                else:
                    for item in parallel.children(work):
                        child = item["work"]
                        outcome_before = investigation_outcomes.before_commit(
                            current, current_state, child
                        )
                        investigation_outcomes.record_commit(
                            current,
                            current_state,
                            child,
                            item["stepId"],
                            outcome_before,
                            error_code=error.code,
                        )
                AgentStep.objects.filter(pk=step.pk, status="running").update(
                    status="failed", error=error.code, completedAt=timezone.now()
                )
                if parallel.is_work(work):
                    parallel.interrupt_steps(work, error.code)
            ResearchMemoryOperation.objects.filter(pk=operation.pk).update(
                result=stringify({"runId": run_id, "status": "interrupted"})
            )
        raise
    finally:
        release_lease(run_id, token)


def _budget_stop(run, state, operation):
    state["agentControl"]["wait"] = {
        "reason": "budget_exhausted",
        "message": "Extend the integer action or call quota to continue.",
        "gap_ids": [],
    }
    run.status, run.error = "paused", "AGENT_BUDGET_EXHAUSTED"
    run.researchState, run.updatedAt = stringify(state), next_timestamp(run.updatedAt)
    run.save(update_fields=["status", "error", "researchState", "updatedAt"])
    operation.result = stringify(
        {"runId": run.pk, "status": "waiting", "reason": "budget_exhausted"}
    )
    operation.save(update_fields=["result"])


def _recovery_calls(work, *, run=None, state=None):
    """Enumerate only the calls sealed by this one durable parent step."""
    from . import domain_response_repair, parallel, planning_repair, tool_loop

    units = (work,)
    if parallel.is_work(work):
        children = work.get("request", {}).get("children")
        if (
            not isinstance(children, list)
            or not 2 <= len(children) <= 4
            or any(
                not isinstance(child, dict)
                or set(child) != {"stepId", "work"}
                or not isinstance(child["work"], dict)
                for child in children
            )
        ):
            raise ResearchError("FROZEN_WORK_CHANGED")
        units = tuple(child["work"] for child in children)
    keys = [unit.get("logicalTaskKey") for unit in units]
    if (
        any(not isinstance(key, str) for key in keys)
        or len(set(keys)) != len(keys)
        or any(parallel.is_work(unit) for unit in units)
    ):
        raise ResearchError("FROZEN_WORK_CHANGED")
    calls = []
    for unit in units:
        if tool_loop.is_work(unit):
            if run is None or state is None:
                raise ResearchError("FROZEN_WORK_CHANGED")
            # The session store owns the exact saved turn requests. In source
            # sessions the adapter also returns the original source call;
            # model sessions have no independently authorized base request.
            calls.extend(tool_loop.frozen_calls(run, state, unit))
        else:
            calls.append(unit)
            if run is not None:
                calls.extend(planning_repair.frozen_calls(run, state, unit))
                calls.extend(domain_response_repair.frozen_calls(run, state, unit))
    identities = [(call["logicalTaskKey"], call.get("ordinal", 0)) for call in calls]
    if len(set(identities)) != len(identities):
        raise ResearchError("FROZEN_WORK_CHANGED")
    return tuple(calls)


def _recovery_attempt_ids(owner, run_id, revision, work):
    """Verify every child request identity before authorizing unknown retries.

    The caller first validates the frozen work and its current domain authority.
    The parallel parent performs no physical request. Runtime sessions enumerate
    their sealed turns; old single-call work retains its original ordinal zero.
    """
    verified = set()
    run = ValidationRun.objects.filter(pk=run_id, projectId__userId_id=owner).first()
    if run is None:
        raise ResearchError("NOT_FOUND", 404)
    state = json.loads(run.researchState)
    for call in _recovery_calls(work, run=run, state=state):
        ordinal = call.get("ordinal", 0)
        if (
            type(ordinal) is not int
            or ordinal < 0
            or not ledger.contracts.sha(call.get("logicalTaskKey"))
            or call.get("requestSha256") != text_hash(stringify(call.get("request")))
            or not isinstance(call.get("target"), dict)
            or set(call["target"]) != {"endpoint", "model"}
        ):
            raise ResearchError("FROZEN_WORK_CHANGED")
        target_hash = bound_hash(call["target"])
        scope = (
            f"research-model:v1:{run_id}:{revision}:{call['logicalTaskKey']}:{ordinal}"
        )
        rows = list(
            ResearchMemoryOperation.objects.filter(userId=owner, scope=scope).order_by(
                "key"
            )
        )
        for index, row in enumerate(rows, 1):
            attempt = ledger.contracts.attempt(row.result)
            if (
                row.key != str(index)
                or attempt.get("runId") != run_id
                or attempt.get("revision") != revision
                or attempt.get("logicalTaskKey") != call["logicalTaskKey"]
                or attempt.get("ordinal") != ordinal
                or attempt["physicalAttempt"] != index
                or attempt["requestSha256"] != call["requestSha256"]
                or attempt["targetSha256"] != target_hash
                or attempt.get("purpose") != call["purpose"]
                or row.requestHash
                != bound_hash(
                    {
                        "requestSha256": call["requestSha256"],
                        "targetSha256": target_hash,
                        "purpose": call["purpose"],
                    }
                )
            ):
                raise ResearchError("MODEL_RECOVERY_REQUEST_CHANGED")
            if attempt["status"] == "response_discarded":
                raise ResearchError("MODEL_RECOVERY_TERMINAL_FAILURE")
            verified.add(row.pk)
    return verified


def resume(owner, project_id, run_id, body):
    from . import legacy_recovery, parallel, provider_quota_recovery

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
            wait = state.get("agentControl", {}).get("wait") or {}
            if wait.get("reason") == "user_input":
                raise ResearchError("AGENT_SUPPLEMENT_REQUIRED", 400)
            if wait.get("reason") == "budget_exhausted":
                state["agentControl"]["wait"] = None
            elif wait.get("reason") in {
                # "budget_exhausted",
                "user_input",
                "plan_revision",
            }:
                raise ResearchError("AGENT_WAIT_REQUIRES_INPUT")
            resume_status = "running"
            paused_status = state.pop("pausedFromStatus", None)
            if run.status == "paused" and paused_status is not None:
                if (
                    not isinstance(paused_status, str)
                    or HUMAN_WAIT_STAGES.get(paused_status) != run.currentStage
                    or state.get("foregroundWork")
                ):
                    raise ResearchError("INVALID_CHECKPOINT")
                resume_status = paused_status
            interrupted = []
            quota_grant = None
            if state.get("foregroundWork"):
                step, work = _work(run, state)
                if step.status == "pending" and run.status == "running":
                    raise ResearchError("INVALID_STATE")
                # Verify every retained attempt against the exact frozen request
                # before granting any unknown attempt an explicit retry budget.
                verified = _recovery_attempt_ids(owner, run_id, state["revision"], work)
                unknown = ledger.pending_unknown_ids(
                    owner, run_id, state["revision"], unresolved_only=True
                )
                if any(key not in verified for key in unknown):
                    raise ResearchError("UNKNOWN_CALL_OUTSIDE_FROZEN_WORK")
                if step.status == "failed" and step.error == "MODEL_HTTP_402":
                    quota_grant = provider_quota_recovery.grant(
                        run, state, work, verified, unknown
                    )
                state["allowedUnknownAttemptIds"] = unknown
                interrupted.append(step.pk)
                # The frozen input and prior error/output remain untouched.
                AgentStep.objects.filter(pk=step.pk).update(
                    status="pending", retryCount=F("retryCount") + 1
                )
                if parallel.is_work(work):
                    parallel.resume_steps(work)
            elif run.status == "running":
                raise ResearchError("INVALID_STATE")
            elif AgentStep.objects.filter(
                runId=run, status="running"
            ).exists() or ledger.pending_unknown_ids(
                owner, run_id, state["revision"], unresolved_only=True
            ):
                raise ResearchError("FROZEN_WORK_MISSING")
            run.status, run.error = resume_status, None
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
                        **(
                            {"providerQuotaRecoveryGrantId": quota_grant}
                            if quota_grant
                            else {}
                        ),
                    }
                ),
            )
            operation.result = stringify({"runId": run_id, "status": "completed"})
            operation.save(update_fields=["result"])

    return graph.command(run_id, "resume", perform)
