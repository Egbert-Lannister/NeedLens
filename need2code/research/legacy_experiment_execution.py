"""Legacy experiment/MVP artifacts: exact requests and unchanged saved protocols."""

import json
import uuid
from datetime import timedelta

from django.db import transaction
from django.db.models import Max
from django.utils import timezone

from need2code.core.models import (
    AgentStep,
    AiOutput,
    ResearchExperimentV3,
    ResearchExperimentVersionV3,
    ResearchMemoryOperation,
    ValidationRun,
)

from . import graph, ledger, legacy_recovery, model_client
from .identity import bound_hash, stringify, text_hash
from .legacy_bound import experiment_model as contract
from .legacy_bound import handoff_model
from .persistence import ResearchError, fence, next_timestamp, update_timestamp

PROTOCOL = "python-executor-legacy-experiment-v1"
HANDOFF_PROTOCOL = "python-executor-legacy-handoff-v1"


def marker(state):
    return (
        "pythonLegacyHandoffWork"
        if state.get("artifactMode") == "mvp"
        else "pythonLegacyExperimentWork"
    )


class InvalidResponse(ResearchError):
    inspection: dict

    def __init__(self, response, diagnostic):
        super().__init__("LEGACY_MODEL_STRUCTURED_FAILURE", 422)
        self.response, self.diagnostic = response, diagnostic


def needed(run, state):
    return run.currentStage == "artifacts" and (
        state.get("artifactMode") == "mvp"
        or state.get("artifactMode") == "experiment"
        and not ResearchExperimentV3.objects.filter(
            runId=run.pk, revision=state["revision"]
        ).exists()
    )


def inputs(run, state):
    row, evaluation, _ = legacy_recovery.snapshot(run, state)
    if not row.approvedAt or run.approvalStatus != "approved" or not needed(run, state):
        raise ResearchError("STALE_LEGACY_EXPERIMENT_WORK")
    if state.get("modelRecoveryPolicy") != ledger.PROTOCOL:
        raise ResearchError("LEGACY_MODEL_LEDGER_REQUIRED")
    target = model_client.configured_target(run.projectId.userId_id)
    payload = contract.model_input(json.loads(row.plan), evaluation)
    initial = contract.request(target.model, payload, state.get("textPolicy"))
    protocol = PROTOCOL
    logical = contract.task_key(state, row.pk, row.plan, row.evaluation)
    if state.get("artifactMode") == "mvp":
        protocol = HANDOFF_PROTOCOL
        payload, _, _ = handoff_model.prepare_design(
            json.loads(row.plan),
            evaluation,
            json.loads(row.evidence),
            state.get("textPolicy"),
        )
        initial = contract.request(
            target.model,
            payload,
            state.get("textPolicy"),
            system=handoff_model.STRINGS[handoff_model.DESIGN],
        )
        cards = sorted(
            ResearchExperimentV3.objects.filter(
                runId=run.pk, revision=state["revision"]
            ),
            key=lambda item: item.pk.encode("utf-16-be", "surrogatepass"),
        )
        logical = contract.artifact_task_key(
            state,
            "artifacts",
            {
                "snapshotId": row.pk,
                "plan": row.plan,
                "evaluation": row.evaluation,
                "evidence": row.evidence,
                "mode": "mvp",
                "experiments": [json.loads(card.data) for card in cards],
            },
        )
        identity_state = {
            key: state[key]
            for key in (
                "round",
                "planVersion",
                "scopeBatchPolicy",
                "counterevidencePolicy",
                "reportPresentationPolicy",
                "textPolicy",
            )
            if key in state
        }
    return (
        row,
        target,
        {
            "protocol": protocol,
            "ownerId": run.projectId.userId_id,
            "runId": run.pk,
            "revision": state["revision"],
            "snapshotId": row.pk,
            "snapshotHash": bound_hash(
                [row.plan, row.evaluation, row.evidence, row.report]
            ),
            "logicalTaskKey": logical,
            "target": {"endpoint": target.endpoint, "model": target.model},
            "targetLabel": target.label,
            "request": initial,
            "input": payload,
            "policy": state.get("textPolicy"),
            **(
                {
                    "experimentCards": [json.loads(card.data) for card in cards],
                    "taskIdentityState": identity_state,
                }
                if protocol == HANDOFF_PROTOCOL
                else {}
            ),
        },
    )


def frozen(run, state):
    ref = state.get(marker(state))
    if not isinstance(ref, dict) or set(ref) != {"stepId", "workHash"}:
        raise ResearchError("FROZEN_WORK_MISSING")
    step = AgentStep.objects.filter(pk=ref["stepId"], runId=run).first()
    try:
        work = json.loads(step.input) if step else None
    except ValueError:
        raise ResearchError("FROZEN_WORK_CORRUPT") from None
    row, target, expected = inputs(run, state)
    if bound_hash(work) != ref["workHash"] or work != expected:
        raise ResearchError("FROZEN_WORK_CHANGED")
    return step, row, target, work


def validate(response, policy, descriptor=None):
    options = descriptor.get("validation", {}) if descriptor else {}
    result = contract.inspect_response(response, policy, **options)
    if "failure" in result:
        raise InvalidResponse(response, result["failure"])
    return result["data"]


def model_sequence(work):
    def call(purpose, payload, schema=None, refine=None):
        current = payload
        for attempt in range(2):
            system = (
                handoff_model.STRINGS[purpose]
                if work["protocol"] == HANDOFF_PROTOCOL
                else None
            )
            descriptor = {
                "purpose": purpose,
                "request": contract.request(
                    work["target"]["model"], current, work["policy"], system=system
                ),
                "validation": {
                    "schema": schema,
                    "strict_keys": purpose.startswith("research_v3_"),
                    "refine": refine,
                },
            }
            outcome = yield descriptor
            if not isinstance(outcome, InvalidResponse):
                return outcome
            if outcome.diagnostic["finishReason"] == "content_filter":
                raise ResearchError("MODEL_CONTENT_FILTERED", 422)
            if attempt == 1:
                raise ResearchError(
                    "MODEL_OUTPUT_TRUNCATED"
                    if outcome.diagnostic["failureKind"] == "truncated"
                    else "INVALID_MODEL_OUTPUT",
                    422,
                )
            current = contract.repair_input(
                payload, outcome.response, outcome.diagnostic
            )

    if work["protocol"] == PROTOCOL:
        value = yield from call(contract.CONTRACT["purpose"], work["input"])
        return contract.cards(value, work["input"]["plan"], work["policy"])
    schema, refine = handoff_model.design_schema(work["input"]["basis"], work["policy"])
    features = yield from call(handoff_model.DESIGN, work["input"], schema, refine)
    payload, schema, refine = handoff_model.prepare_review(features)
    review = yield from call(handoff_model.REVIEW, payload, schema, refine)
    if any(item["verdict"] != "proposal_only" for item in review["checks"]):
        raise ResearchError(
            "BOUND_HANDOFF_DESIGN_CONTAINS_UNVERIFIED_FACT_OR_UNCERTAINTY", 422
        )
    return {"features": features, "review": review}


def verify_handoff(snapshot, artifacts):
    try:
        _verify_handoff(snapshot, artifacts)
    except (ValueError, TypeError, KeyError, AttributeError, StopIteration):
        raise ResearchError("LEGACY_HANDOFF_RECEIPT_CHANGED") from None


def _verify_handoff(snapshot, artifacts):
    saved = artifacts["boundHandoff"]
    step = AgentStep.objects.filter(
        pk=saved["workStepId"], runId=snapshot.runId, status="completed"
    ).first()
    if step is None:
        raise ResearchError("LEGACY_HANDOFF_RECEIPT_CHANGED")
    work = json.loads(step.input)
    if (
        saved["protocol"] != HANDOFF_PROTOCOL
        or work["protocol"] != HANDOFF_PROTOCOL
        or json.loads(step.output or "null") != saved
        or work["ownerId"] != snapshot.runId.projectId.userId_id
        or work["runId"] != snapshot.runId_id
        or work["revision"] != snapshot.revision
        or work["snapshotId"] != snapshot.pk
        or work["snapshotHash"]
        != bound_hash(
            [snapshot.plan, snapshot.evaluation, snapshot.evidence, snapshot.report]
        )
    ):
        raise ResearchError("LEGACY_HANDOFF_RECEIPT_CHANGED")
    payload, _, _ = handoff_model.prepare_design(
        json.loads(snapshot.plan),
        json.loads(snapshot.evaluation),
        json.loads(snapshot.evidence),
        work["policy"],
    )
    if work["input"] != payload:
        raise ResearchError("LEGACY_HANDOFF_RECEIPT_CHANGED")
    sequence = model_sequence(work)
    descriptor = next(sequence)
    if work["request"] != descriptor["request"] or work[
        "logicalTaskKey"
    ] != contract.artifact_task_key(
        work["taskIdentityState"],
        "artifacts",
        {
            "snapshotId": snapshot.pk,
            "plan": snapshot.plan,
            "evaluation": snapshot.evaluation,
            "evidence": snapshot.evidence,
            "mode": "mvp",
            "experiments": work["experimentCards"],
        },
    ):
        raise ResearchError("LEGACY_HANDOFF_RECEIPT_CHANGED")
    successful = []
    for ordinal in range(4):
        request_sha = text_hash(stringify(descriptor["request"]))
        target_sha = bound_hash(work["target"])
        scope = f"research-model:v1:{snapshot.runId_id}:{snapshot.revision}:{work['logicalTaskKey']}:{ordinal}"
        rows = ResearchMemoryOperation.objects.filter(
            userId=work["ownerId"], scope=scope
        ).order_by("key")
        response = None
        for index, row in enumerate(rows, 1):
            attempt = ledger.contracts.attempt(row.result)
            expected = {
                "runId": snapshot.runId_id,
                "revision": snapshot.revision,
                "logicalTaskKey": work["logicalTaskKey"],
                "ordinal": ordinal,
                "purpose": descriptor["purpose"],
                "physicalAttempt": index,
                "requestSha256": request_sha,
                "targetSha256": target_sha,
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
                raise ResearchError("LEGACY_HANDOFF_RECEIPT_CHANGED")
            if attempt["status"] == "response":
                if response is not None:
                    raise ResearchError("LEGACY_HANDOFF_RECEIPT_CHANGED")
                response = attempt["response"]
                attempt_id = row.pk
        if response is None:
            raise ResearchError("LEGACY_HANDOFF_RESPONSE_MISSING")
        try:
            outcome = validate(response, work["policy"], descriptor)
            successful.append(attempt_id)
        except InvalidResponse as error:
            outcome = error
        try:
            descriptor = sequence.send(outcome)
        except StopIteration as finished:
            value = finished.value
            break
    else:
        raise ResearchError("LEGACY_MODEL_ORDINAL_CHANGED")
    if (
        value != {"features": saved["features"], "review": saved["review"]}
        or successful != saved["attemptIds"]
    ):
        raise ResearchError("LEGACY_HANDOFF_RECEIPT_CHANGED")
    generated = handoff_model.render(
        json.loads(snapshot.plan),
        json.loads(snapshot.evaluation),
        json.loads(snapshot.evidence),
        value["features"],
        value["review"],
        work["policy"],
    )
    if any(artifacts.get(key) != value for key, value in generated.items()):
        raise ResearchError("LEGACY_HANDOFF_CONTENT_CHANGED")


def resume(run, state):
    """Reconstruct ordinals from retained responses before granting retry consent."""
    if state.get(marker(state)):
        step, _row, _target, work = frozen(run, state)
    else:
        _row, _target, work = inputs(run, state)
        step = None
    prefix = f"research-model:v1:{run.pk}:{state['revision']}:{work['logicalTaskKey']}:"
    pending = ledger.pending_unknown_ids(
        run.projectId.userId_id, run.pk, state["revision"], unresolved_only=True
    )
    sequence = model_sequence(work)
    descriptor = next(sequence)
    validated = set()
    for ordinal in range(4):
        request_sha = text_hash(stringify(descriptor["request"]))
        target_sha = bound_hash(work["target"])
        purpose = descriptor["purpose"]
        rows = list(
            ResearchMemoryOperation.objects.filter(
                userId=run.projectId.userId_id, scope=prefix + str(ordinal)
            ).order_by("key")
        )
        response = None
        for index, row in enumerate(rows, 1):
            attempt = ledger.contracts.attempt(row.result)
            expected = {
                "runId": run.pk,
                "revision": state["revision"],
                "logicalTaskKey": work["logicalTaskKey"],
                "ordinal": ordinal,
                "purpose": purpose,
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
                        "purpose": purpose,
                    }
                )
            ):
                raise ResearchError("MODEL_RECOVERY_REQUEST_CHANGED")
            if attempt["status"] == "response_discarded":
                raise ResearchError("MODEL_RECOVERY_TERMINAL_FAILURE")
            validated.add(row.pk)
            if attempt["status"] == "response":
                if response is not None:
                    raise ResearchError("MODEL_RECOVERY_CORRUPT_RESPONSE")
                response = attempt["response"]
        if response is None:
            break
        try:
            outcome = validate(response, work["policy"], descriptor)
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
        .exclude(pk__in=validated)
        .exists()
    ):
        raise ResearchError("LEGACY_MODEL_ORDINAL_CHANGED")
    if set(pending) - validated:
        raise ResearchError("UNKNOWN_CALL_OUTSIDE_FROZEN_WORK")
    state["allowedUnknownAttemptIds"] = pending
    if step:
        step.status = "pending"
        step.retryCount += 1
        step.save(update_fields=["status", "retryCount"])


def advance(owner, project_id, run_id, body):
    from .foreground import _locked_run

    def perform():
        with transaction.atomic():
            run, state, operation, replayed = _locked_run(
                owner, project_id, run_id, body, "advance", legacy_terminal=True
            )
            if replayed:
                return
            if run.status != "running":
                raise ResearchError("INVALID_STATE")
            if state.get(marker(state)):
                step, snapshot, target, work = frozen(run, state)
                if step.status != "pending":
                    raise ResearchError("MODEL_RECOVERY_RESUME_REQUIRED")
            else:
                snapshot, target, work = inputs(run, state)
                pending = ledger.pending_unknown_ids(
                    owner, run_id, state["revision"], unresolved_only=True
                )
                if set(pending) - set(state.get("allowedUnknownAttemptIds", [])):
                    raise ResearchError("MODEL_RECOVERY_UNKNOWN_REQUIRES_RESUME")
                sequence = (
                    AgentStep.objects.filter(runId=run).aggregate(n=Max("sequence"))[
                        "n"
                    ]
                    or 0
                ) + 1
                step = AgentStep.objects.create(
                    runId=run,
                    sequence=sequence,
                    stage="artifacts",
                    tool="research_experiment_design",
                    input=stringify(work),
                )
                state[marker(state)] = {
                    "stepId": step.pk,
                    "workHash": bound_hash(work),
                }
            token = uuid.uuid4().hex
            now = timezone.now()
            run.leaseToken, run.leaseUntil = token, now + timedelta(seconds=2460)
            run.researchState, run.updatedAt, run.serverAdvance, run.error = (
                stringify(state),
                next_timestamp(run.updatedAt, now),
                False,
                None,
            )
            run.save(
                update_fields=[
                    "leaseToken",
                    "leaseUntil",
                    "researchState",
                    "updatedAt",
                    "serverAdvance",
                    "error",
                ]
            )
            step.status, step.startedAt, step.error = "running", now, None
            step.save(update_fields=["status", "startedAt", "error"])

        def authorize():
            fresh = fence(run_id, owner, token, state["revision"])
            frozen(fresh, json.loads(fresh.researchState))

        def cancelled():
            return not ValidationRun.objects.filter(
                pk=run_id,
                leaseToken=token,
                status="running",
                leaseUntil__gt=timezone.now(),
            ).exists()

        try:
            sequence = model_sequence(work)
            descriptor = next(sequence)
            receipts = []
            for ordinal in range(4):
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
                    result = model_client.execute(
                        call,
                        descriptor["request"],
                        target=target,
                        authorize=authorize,
                        cancelled=cancelled,
                        response_validate=lambda response, descriptor=descriptor: (
                            validate(response, work["policy"], descriptor)
                        ),
                    )
                    outcome = result["value"]
                    receipts.append(result["attemptId"])
                except InvalidResponse as error:
                    outcome = error
                try:
                    descriptor = sequence.send(outcome)
                except StopIteration as finished:
                    value = finished.value
                    break
            else:
                raise ResearchError("LEGACY_MODEL_ORDINAL_CHANGED")
            with transaction.atomic():
                fresh = fence(run_id, owner, token, state["revision"])
                current = json.loads(fresh.researchState)
                frozen(fresh, current)
                if work["protocol"] == PROTOCOL:
                    ids = []
                    for card in value:
                        row = ResearchExperimentV3.objects.create(
                            runId=run_id,
                            revision=state["revision"],
                            data=stringify(card),
                        )
                        ResearchExperimentVersionV3.objects.create(
                            experimentId=row.pk,
                            runId=run_id,
                            revision=state["revision"],
                            version=1,
                            data=row.data,
                            status="draft",
                        )
                        ids.append(row.pk)
                    output = {"experimentIds": ids}
                else:
                    generated = handoff_model.render(
                        json.loads(snapshot.plan),
                        json.loads(snapshot.evaluation),
                        json.loads(snapshot.evidence),
                        value["features"],
                        value["review"],
                        work["policy"],
                    )
                    artifacts = (
                        json.loads(snapshot.artifacts) if snapshot.artifacts else {}
                    )
                    artifacts.update(generated)
                    artifacts.update(
                        report=snapshot.report,
                        mode="mvp",
                        boundHandoff={
                            "protocol": HANDOFF_PROTOCOL,
                            "features": value["features"],
                            "review": value["review"],
                            "attemptIds": receipts,
                            "workStepId": step.pk,
                        },
                    )
                    if not isinstance(artifacts.get("actionPlan"), str):
                        evaluation = json.loads(snapshot.evaluation)
                        bullets = lambda values: (
                            "\n".join("- " + item for item in values)
                            if values
                            else "- 暂无已记录条目 / None recorded"
                        )
                        artifacts["actionPlan"] = (
                            "# 验证行动 / Validation actions\n\n"
                            + bullets(evaluation["nextActions"])
                            + "\n\n所有阈值待用户确认；未执行外联、发布、购买或代码。\n\n"
                            + bullets(evaluation["unknowns"])
                        )
                    snapshot.artifacts = stringify(artifacts)
                    snapshot.save(update_fields=["artifacts"])
                    for kind, key in (
                        ("research_report", "report"),
                        ("action_plan", "actionPlan"),
                        ("prd", "prd"),
                        ("coding_prompt", "prompt"),
                    ):
                        AiOutput.objects.get_or_create(
                            pk=f"research-{snapshot.pk}-{kind}",
                            defaults={
                                "projectId_id": project_id,
                                "type": kind,
                                "content": stringify(
                                    {
                                        "markdown": artifacts[key],
                                        "snapshot_id": snapshot.pk,
                                        "research_revision": state["revision"],
                                        "mode": "mvp",
                                    }
                                ),
                                "modelName": "research-v3",
                                "promptVersion": "research-v3",
                            },
                        )
                    fresh.status, fresh.currentStage, fresh.completedAt = (
                        "completed",
                        "complete",
                        timezone.now(),
                    )
                    output = artifacts["boundHandoff"]
                current.pop(marker(current), None)
                current.pop("allowedUnknownAttemptIds", None)
                fresh.researchState, fresh.updatedAt = (
                    stringify(current),
                    next_timestamp(fresh.updatedAt),
                )
                fresh.leaseToken = fresh.leaseUntil = None
                fresh.save(
                    update_fields=[
                        "researchState",
                        "updatedAt",
                        "status",
                        "currentStage",
                        "completedAt",
                        "leaseToken",
                        "leaseUntil",
                    ]
                )
                step.status, step.output, step.completedAt = (
                    "completed",
                    stringify(output),
                    timezone.now(),
                )
                step.save(update_fields=["status", "output", "completedAt"])
                operation.result = stringify({"runId": run_id, "status": "completed"})
                operation.save(update_fields=["result"])
        except Exception as error:
            # Retain frozen input and all physical responses. A later explicit
            # resume, even after process loss, cannot reserve fresh quota.
            with transaction.atomic():
                if ValidationRun.objects.filter(pk=run_id, leaseToken=token).update(
                    status="failed",
                    error=error.code
                    if isinstance(error, ResearchError)
                    else "LEGACY_EXPERIMENT_INTERRUPTED",
                    leaseToken=None,
                    leaseUntil=None,
                    updatedAt=update_timestamp(),
                ):
                    AgentStep.objects.filter(pk=step.pk).update(
                        status="failed",
                        error=error.code
                        if isinstance(error, ResearchError)
                        else "LEGACY_EXPERIMENT_INTERRUPTED",
                    )
            raise

    return graph.command(run_id, "artifacts", perform)
