"""Owner-scoped physical-call ledger, compatible with persisted v1 row layout."""

import json
import re
from dataclasses import dataclass

from django.db import transaction
from django.utils import timezone
from django.utils.dateparse import parse_datetime

from need2code.compat import iso_milliseconds
from need2code.core.models import (
    ResearchMemoryAudit,
    ResearchMemoryOperation,
    ResearchUsage,
    ValidationRun,
)

from . import recovery_contracts as contracts
from .identity import bound_hash, stringify, text_hash
from .persistence import ResearchError, fence

PROTOCOL = "persistent-model-attempts-v1"


@dataclass(frozen=True)
class Call:
    owner_id: str
    run_id: str
    revision: int
    lease_token: str
    logical_task_key: str
    ordinal: int
    purpose: str
    allowed_unknown_ids: tuple = ()
    # A corrective request has its own frozen body (ordinal 1), but can
    # spend only the remainder of the original three physical attempts.
    physical_limit: int = 3

    def __post_init__(self):
        contracts.ensure(
            self.owner_id
            and self.run_id
            and self.lease_token
            and contracts.safe_int(self.revision, 1)
            and contracts.safe_int(self.ordinal)
            and type(self.physical_limit) is int
            and 1 <= self.physical_limit <= 3
            and contracts.sha(self.logical_task_key)
            and isinstance(self.purpose, str)
            and re.fullmatch(r"[a-zA-Z0-9_:-]{1,128}", self.purpose)
            and all(isinstance(key, str) and key for key in self.allowed_unknown_ids)
            and len(set(self.allowed_unknown_ids)) == len(self.allowed_unknown_ids),
            "MODEL_RECOVERY_SCOPE",
        )

    @property
    def scope(self):
        return f"research-model:v1:{self.run_id}:{self.revision}:{self.logical_task_key}:{self.ordinal}"


def begin(call, request_sha256, target, authorize=lambda: None):
    if (
        not re.fullmatch(r"[0-9a-f]{64}", request_sha256)
        or not target.get("endpoint")
        or not target.get("model")
    ):
        raise ResearchError("MODEL_RECOVERY_REQUEST_IDENTITY")
    target_sha256 = bound_hash(target)
    request_hash = bound_hash(
        {
            "requestSha256": request_sha256,
            "targetSha256": target_sha256,
            "purpose": call.purpose,
        }
    )
    with transaction.atomic():
        run = fence(call.run_id, call.owner_id, call.lease_token, call.revision)
        work = json.loads(run.researchState).get("inflightWork")
        if work is not None:
            contracts.inflight(work, call.owner_id, call.run_id, call.revision)
        if work and (
            work.get("status") != "ready"
            or work.get("logicalTaskKey") != call.logical_task_key
            or (call.ordinal == 0 and work.get("requestSha256") != request_sha256)
        ):
            raise ResearchError("MODEL_RECOVERY_INFLIGHT_WORK_CHANGED")
        authorize()
        from . import capability_eval

        capability_eval.guard_call(
            run, json.loads(run.researchState), call.purpose, target
        )
        rows = list(
            ResearchMemoryOperation.objects.filter(
                userId=call.owner_id, scope=call.scope
            ).order_by("key")
        )
        attempts = []
        for index, row in enumerate(rows, 1):
            attempt = contracts.attempt(row.result)
            identity = {
                "protocol": PROTOCOL,
                "runId": call.run_id,
                "revision": call.revision,
                "logicalTaskKey": call.logical_task_key,
                "ordinal": call.ordinal,
                "purpose": call.purpose,
                "physicalAttempt": index,
                "requestSha256": request_sha256,
                "targetSha256": target_sha256,
            }
            if (
                row.key != str(index)
                or row.requestHash != request_hash
                or any(attempt.get(k) != v for k, v in identity.items())
            ):
                raise ResearchError("MODEL_RECOVERY_REQUEST_CHANGED")
            attempts.append((row, attempt))
        for row, attempt in attempts:
            if attempt["status"] == "response":
                if (
                    not attempt.get("usageId")
                    or not attempt.get("finishedAt")
                    or bound_hash(attempt.get("response"))
                    != attempt.get("responseSha256")
                ):
                    raise ResearchError("MODEL_RECOVERY_CORRUPT_RESPONSE")
                fence(call.run_id, call.owner_id, call.lease_token, call.revision)
                return {
                    "call": call,
                    "row": row,
                    "attempt": attempt,
                    "replay": attempt["response"],
                }
        for row, attempt in attempts:
            if attempt["status"] in ("started", "inherited_unknown"):
                if attempt["leaseTokenSha256"] == text_hash(call.lease_token):
                    raise ResearchError("MODEL_RECOVERY_CALL_ALREADY_INFLIGHT")
                if row.pk not in call.allowed_unknown_ids:
                    raise ResearchError("MODEL_RECOVERY_UNKNOWN_REQUIRES_RESUME")
            if attempt["status"] == "response_discarded":
                raise ResearchError("MODEL_RECOVERY_TERMINAL_FAILURE")
            if (
                attempt["status"] == "transport_failed"
                and attempt.get("retryable") is not True
            ):
                from . import provider_quota_recovery

                if not provider_quota_recovery.permits(
                    json.loads(run.researchState), row, attempt, len(attempts)
                ):
                    raise ResearchError("MODEL_RECOVERY_TERMINAL_FAILURE")
            if attempt.get("retryNotBefore"):
                deadline = parse_datetime(attempt["retryNotBefore"])
                if (
                    deadline is None
                    or deadline.tzinfo is None
                    or deadline > timezone.now()
                ):
                    raise ResearchError("MODEL_RECOVERY_RETRY_NOT_BEFORE")
        if len(attempts) >= call.physical_limit:
            raise ResearchError("MODEL_RECOVERY_PHYSICAL_BUDGET_EXHAUSTED")
        from . import agent_policy

        # Replaying a durable response above is free; each new physical request,
        # including a decision or an explicitly retried unknown, consumes quota.
        agent_policy.check_call_budget(run, json.loads(run.researchState), call.purpose)
        attempt = {
            "protocol": PROTOCOL,
            "runId": call.run_id,
            "revision": call.revision,
            "logicalTaskKey": call.logical_task_key,
            "ordinal": call.ordinal,
            "purpose": call.purpose,
            "physicalAttempt": len(attempts) + 1,
            "leaseTokenSha256": text_hash(call.lease_token),
            "requestSha256": request_sha256,
            "targetSha256": target_sha256,
            "status": "started",
            "startedAt": iso_milliseconds(timezone.now()),
            "unknownOutcomePossible": True,
        }
        row = ResearchMemoryOperation.objects.create(
            userId=call.owner_id,
            scope=call.scope,
            key=str(len(attempts) + 1),
            requestHash=request_hash,
            result=stringify(attempt),
        )
        unknown = [
            old.pk
            for old, value in attempts
            if value["status"] in ("started", "inherited_unknown")
        ]
        if unknown:
            ResearchMemoryAudit.objects.create(
                userId=call.owner_id,
                action="model_unknown_attempt_inherited",
                targetId=call.run_id,
                data=stringify(
                    {
                        "protocol": PROTOCOL,
                        "revision": call.revision,
                        "logicalTaskKey": call.logical_task_key,
                        "ordinal": call.ordinal,
                        "unknownAttemptIds": unknown,
                        "successorAttemptId": row.pk,
                        "priorOutcomesPreserved": True,
                        "costsRemainUnknown": True,
                    }
                ),
            )
        fence(call.run_id, call.owner_id, call.lease_token, call.revision)
        return {"call": call, "row": row, "attempt": attempt}


def release_rejected_replay(ticket, error_code):
    """Stop replaying a sealed body that the checker still rejects."""
    if "replay" not in ticket or not isinstance(error_code, str) or not error_code:
        raise ResearchError("MODEL_RECOVERY_CORRUPT_ATTEMPT")
    call = ticket["call"]
    row = ticket["row"]
    value = {
        key: item
        for key, item in ticket["attempt"].items()
        if key not in ("response", "responseSha256")
    }
    value.update(
        status="transport_failed",
        hostRejected=True,
        retryable=True,
        errorCode=error_code,
        unknownOutcomePossible=False,
    )
    contracts.attempt(stringify(value))
    with transaction.atomic():
        fence(call.run_id, call.owner_id, call.lease_token, call.revision)
        if (
            ResearchMemoryOperation.objects.filter(
                pk=row.pk,
                userId=call.owner_id,
                scope=call.scope,
                result=row.result,
            ).update(result=stringify(value))
            != 1
        ):
            raise ResearchError("MODEL_RECOVERY_ATTEMPT_CHANGED")
        fence(call.run_id, call.owner_id, call.lease_token, call.revision)


def finish(ticket, result, usage, authorize=lambda: None):
    call = ticket["call"]
    if result.get("retryNotBefore"):
        deadline = parse_datetime(result["retryNotBefore"])
        if (
            result.get("response") is not None
            or result.get("retryable") is not True
            or deadline is None
            or deadline.tzinfo is None
        ):
            raise ResearchError("MODEL_RECOVERY_RETRY_DEADLINE_INVALID")
    denied = None
    with transaction.atomic():
        fence(call.run_id, call.owner_id, call.lease_token, call.revision)
        if "replay" in ticket:
            authorize()
            fence(call.run_id, call.owner_id, call.lease_token, call.revision)
            return
        row = ticket["row"]
        current = ResearchMemoryOperation.objects.get(pk=row.pk)
        if (
            current.userId != call.owner_id
            or current.scope != call.scope
            or current.result != row.result
            or current.requestHash != row.requestHash
        ):
            raise ResearchError("MODEL_RECOVERY_ATTEMPT_CHANGED")
        try:
            authorize()
        except Exception as error:  # noqa: BLE001 - Fail closed across process/authorization boundaries.
            denied = error
        recorded = ResearchUsage.objects.create(
            runId_id=call.run_id, revision=call.revision, **usage
        )
        response = result.get("response")
        host_rejected = result.get("hostRejected") is True
        if host_rejected and response is not None:
            raise ResearchError("MODEL_RECOVERY_CORRUPT_ATTEMPT")
        value = {
            **ticket["attempt"],
            "finishedAt": iso_milliseconds(timezone.now()),
            "status": "response" if response is not None else "transport_failed",
            "unknownOutcomePossible": response is None and not host_rejected,
            "usageId": recorded.pk,
        }
        if response is not None:
            value.update(response=response, responseSha256=bound_hash(response))
        else:
            value.update(
                {
                    k: v
                    for k, v in result.items()
                    if k in ("retryable", "retryNotBefore", "errorCode", "httpStatus")
                }
            )
            if host_rejected:
                value["hostRejected"] = True
        if denied is None:
            try:
                authorize()
            except Exception as error:  # noqa: BLE001 - Fail closed across process/authorization boundaries.
                denied = error
        if denied:
            value.pop("response", None)
            value.pop("retryNotBefore", None)
            value.pop("hostRejected", None)
            value.update(
                retryable=False,
                errorCode="MODEL_RESPONSE_AUTHORIZATION_REVOKED",
                status="response_discarded"
                if response is not None
                else "transport_failed",
            )
            recorded.status = "failed"
            recorded.save(update_fields=["status"])
        if (
            ResearchMemoryOperation.objects.filter(
                pk=row.pk, result=row.result, requestHash=row.requestHash
            ).update(result=stringify(value))
            != 1
        ):
            raise ResearchError("MODEL_RECOVERY_ATTEMPT_CHANGED")
        fence(call.run_id, call.owner_id, call.lease_token, call.revision)
    if denied:
        raise denied


def pending_unknown_ids(owner_id, run_id, revision, *, unresolved_only=False):
    """Read exact unknown IDs for an explicit resume; this does not authorize it."""
    contracts.ensure(contracts.safe_int(revision, 1), "MODEL_RECOVERY_SCOPE")
    run = ValidationRun.objects.filter(
        pk=run_id, engineVersion=3, projectId__userId_id=owner_id
    ).first()
    contracts.ensure(
        run is not None and json.loads(run.researchState).get("revision") == revision,
        "MODEL_RECOVERY_RESUME_OWNER",
    )
    result = []
    resolved = set()
    for row in ResearchMemoryOperation.objects.filter(
        userId=owner_id, scope__startswith=f"research-model:v1:{run_id}:{revision}:"
    ).order_by("pk"):
        value = contracts.attempt(row.result)
        contracts.ensure(
            value.get("runId") == run_id
            and value.get("revision") == revision
            and contracts.sha(value.get("logicalTaskKey"))
            and contracts.safe_int(value.get("ordinal"))
            and row.scope
            == f"research-model:v1:{run_id}:{revision}:{value['logicalTaskKey']}:{value['ordinal']}"
            and row.key == str(value["physicalAttempt"])
            and row.requestHash
            == bound_hash(
                {
                    "requestSha256": value["requestSha256"],
                    "targetSha256": value["targetSha256"],
                    "purpose": value.get("purpose"),
                }
            ),
            "MODEL_RECOVERY_CORRUPT_ATTEMPT",
        )
        if value["status"] == "response":
            contracts.ensure(
                value.get("usageId")
                and value.get("finishedAt")
                and bound_hash(value.get("response")) == value.get("responseSha256"),
                "MODEL_RECOVERY_CORRUPT_RESPONSE",
            )
            resolved.add(row.scope)
        if value["status"] in ("started", "inherited_unknown"):
            result.append((row.pk, row.scope))
    # Resolution only means a reusable successor response exists for this exact
    # logical call. Unknown historical physical costs and quota rows remain.
    return [
        key for key, scope in result if not unresolved_only or scope not in resolved
    ]
