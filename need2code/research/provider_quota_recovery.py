"""Explicit one-shot resume of a known provider billing refusal on frozen work."""

from need2code.core.models import ResearchMemoryOperation, ResearchUsage

from . import delivery_policy, recovery_contracts
from .identity import bound_hash, stringify
from .persistence import ResearchError

PROTOCOL = "explicit-checkpoint-402-v1"


def enabled(state):
    policy = state.get("deliveryPolicy") or {}
    return (
        policy.get("protocol") == "research-delivery-v6"
        and delivery_policy.enabled(state)
        and policy["config"].get("providerQuotaRecovery") == PROTOCOL
    )


def _is_refusal(attempt):
    return (
        attempt["status"] == "transport_failed"
        and attempt.get("errorCode") == "MODEL_HTTP_402"
        and attempt.get("httpStatus") == 402
        and attempt.get("retryable") is False
        and attempt.get("finishedAt")
        and attempt.get("usageId")
        and "response" not in attempt
        and "responseSha256" not in attempt
        and "retryNotBefore" not in attempt
        and attempt["purpose"] != "source_page"
    )


def _scope(row):
    return f"research-provider-quota-resume:v1:{row.scope}"


def _binding(row, attempt, checkpoint, model):
    return {
        "protocol": PROTOCOL,
        "checkpoint": checkpoint,
        "attemptId": row.pk,
        "originalAttemptHash": bound_hash(attempt),
        "requestHash": row.requestHash,
        "usageId": attempt["usageId"],
        "model": model,
        "nextPhysicalAttempt": attempt["physicalAttempt"] + 1,
    }


def _failed_usage(attempt):
    return ResearchUsage.objects.filter(
        pk=attempt["usageId"],
        runId_id=attempt["runId"],
        revision=attempt["revision"],
        purpose=attempt["purpose"],
        status="failed",
    ).first()


def grant(run, state, work, verified, unknown):
    """Called only by the user's revision/lease/idempotency-checked resume transaction."""
    from . import foreground, parallel

    if not enabled(state) or run.status != "failed" or run.error != "MODEL_HTTP_402":
        return None
    if unknown:
        raise ResearchError("MODEL_RECOVERY_UNKNOWN_REQUIRES_RESUME")
    units = (
        [entry["work"] for entry in parallel.children(work)]
        if parallel.is_work(work)
        else [work]
    )
    targets = {}
    for unit in units:
        runtime = unit.get("agentRuntime", {}).get("modelTarget")
        if runtime:
            targets[
                (
                    unit["logicalTaskKey"],
                    bound_hash({k: runtime[k] for k in ("endpoint", "model")}),
                )
            ] = runtime["label"]
    eligible = []
    for call in foreground._recovery_calls(work, run=run, state=state):
        ordinal = call.get("ordinal", 0)
        scope = f"research-model:v1:{run.pk}:{state['revision']}:{call['logicalTaskKey']}:{ordinal}"
        row = (
            ResearchMemoryOperation.objects.filter(
                userId=run.projectId.userId_id, scope=scope
            )
            .order_by("-key")
            .first()
        )
        if row is None or row.pk not in verified:
            continue
        attempt = recovery_contracts.attempt(row.result)
        if not _is_refusal(attempt):
            continue
        if attempt["physicalAttempt"] >= 3:
            raise ResearchError("MODEL_RECOVERY_PHYSICAL_BUDGET_EXHAUSTED")
        if ResearchMemoryOperation.objects.filter(
            userId=row.userId, scope=_scope(row)
        ).exists():
            raise ResearchError("MODEL_RECOVERY_TERMINAL_FAILURE")
        usage = _failed_usage(attempt)
        label = call.get("targetLabel") or targets.get(
            (call["logicalTaskKey"], attempt["targetSha256"])
        )
        if not usage or not label or usage.model != label:
            raise ResearchError("MODEL_RECOVERY_REQUEST_CHANGED")
        eligible.append((row, attempt, label))
    if len(eligible) != 1:
        raise ResearchError("MODEL_RECOVERY_TERMINAL_FAILURE")
    row, attempt, label = eligible[0]
    value = _binding(row, attempt, state["foregroundWork"], label)
    record = ResearchMemoryOperation.objects.create(
        userId=row.userId,
        scope=_scope(row),
        key="1",
        requestHash=bound_hash(value),
        result=stringify(value),
    )
    return record.pk


def permits(state, row, attempt, physical_count):
    """Only the immediately following physical slot can consume the verified grant."""
    if (
        not _is_refusal(attempt)
        or not enabled(state)
        or attempt["physicalAttempt"] != physical_count
        or physical_count >= 3
    ):
        return False
    grant_row = ResearchMemoryOperation.objects.filter(
        userId=row.userId, scope=_scope(row), key="1"
    ).first()
    if not grant_row:
        return False
    usage = _failed_usage(attempt)
    if not usage or not state.get("foregroundWork"):
        return False
    expected = _binding(row, attempt, state["foregroundWork"], usage.model)
    if grant_row.requestHash != bound_hash(expected) or grant_row.result != stringify(
        expected
    ):
        raise ResearchError("MODEL_RECOVERY_REQUEST_CHANGED")
    return True
