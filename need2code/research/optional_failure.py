"""V2-only isolation of proven, known optional output-contract failures.

No rejected reply is committed as a tool result, finding, lifecycle update or
domain observation. Authorization, unknown outcomes and evidence failures stay
fatal. Receipts retain the failed work and physical-call provenance.
"""

import json

from django.db import connection
from django.utils import timezone

from need2code.compat import iso_milliseconds
from need2code.core.inquiry_models import ResearchMission
from need2code.core.models import ResearchMemoryOperation, ResearchUsage

from . import (
    delivery_policy,
    ledger,
    model_client,
    session_store,
    tool_loop,
    tool_turn_repair,
)
from .identity import bound_hash, stringify
from .persistence import ResearchError

PROTOCOL = "research-optional-failure-v1"
REPORT_PROTOCOL = "research-optional-failure-report-v1"
READ_TOOLS = frozenset(
    {
        "research_state",
        "research_find_evidence",
        "research_read_evidence",
        "research_list_skills",
        "research_read_skill",
        "research_read_working_memory",
        "research_read_history",
        "research_list_subagents",
    }
)
CONTENT_ERRORS = frozenset(
    {
        "MODEL_INVALID_JSON",
        "MODEL_EMPTY_RESPONSE",
        "INVALID_MISSION_RESULT",
        "AGENT_RESPONSE_CONTRACT",
        "MISSION_ROLE_MISMATCH",
        "MISSION_FOLLOWUP_NOT_READY",
    }
)


def enabled(state):
    return (
        delivery_policy.v2(state)
        and state["deliveryPolicy"]["config"].get("optionalFailureIsolation")
        == PROTOCOL
    )


def scope(run_id, revision):
    return f"research-optional-failure:v1:{run_id}:{revision}"


def _require(condition):
    if not condition:
        raise ResearchError("OPTIONAL_FAILURE_RECEIPT_CHANGED", 409)


def _verify_receipt(receipt):
    _require(isinstance(receipt, dict) and receipt.get("protocol") == PROTOCOL)
    _require(
        receipt.get("receiptHash")
        == bound_hash({k: v for k, v in receipt.items() if k != "receiptHash"})
    )
    _require(receipt.get("purpose") in {"agent_decision", "research_mission"})
    _require(receipt.get("errorCode") in CONTENT_ERRORS)
    _require(
        isinstance(receipt.get("attemptIds"), list) and bool(receipt["attemptIds"])
    )
    return receipt


def verify_report(report):
    _require(isinstance(report, dict) and report.get("protocol") == REPORT_PROTOCOL)
    _require(
        report.get("reportHash")
        == bound_hash({k: v for k, v in report.items() if k != "reportHash"})
    )
    _require(isinstance(report.get("failures"), list))
    for receipt in report["failures"]:
        _verify_receipt(receipt)
    return report


def report(run, state):
    if not enabled(state):
        return None
    failures = []
    seen = set()
    for ref in state["deliveryPolicy"]["optionalFailures"]:
        _require(
            set(ref) == {"scope", "key", "receiptHash"}
            and ref["scope"] == scope(run.pk, state["revision"])
        )
        _require(ref["key"] not in seen)
        seen.add(ref["key"])
        row = ResearchMemoryOperation.objects.filter(
            userId=run.projectId.userId_id, scope=ref["scope"], key=ref["key"]
        ).first()
        if row is None:
            raise ResearchError("OPTIONAL_FAILURE_RECEIPT_CHANGED", 409)
        receipt = _verify_receipt(json.loads(row.result))
        _require(row.requestHash == ref["receiptHash"] == receipt["receiptHash"])
        _require(
            receipt["runId"] == run.pk
            and receipt["revision"] == state["revision"]
            and receipt["logicalTaskKey"] == ref["key"]
        )
        failures.append(receipt)
    value = {
        "protocol": REPORT_PROTOCOL,
        "failures": failures,
        "explorationClosure": state["deliveryPolicy"]["optionalFailureClosure"],
    }
    return {**value, "reportHash": bound_hash(value)}


def _response_attempts(run, state, descriptor, target_label):
    model_scope = f"research-model:v1:{run.pk}:{state['revision']}:{descriptor['logicalTaskKey']}:{descriptor['ordinal']}"
    rows = list(
        ResearchMemoryOperation.objects.filter(
            userId=run.projectId.userId_id, scope=model_scope
        ).order_by("key")
    )
    values = []
    target_hash = bound_hash(descriptor["target"])
    request_hash = bound_hash(
        {
            "requestSha256": descriptor["requestSha256"],
            "targetSha256": target_hash,
            "purpose": descriptor["purpose"],
        }
    )
    for index, row in enumerate(rows, 1):
        attempt = ledger.contracts.attempt(row.result)
        _require(row.key == str(index) and row.requestHash == request_hash)
        _require(
            all(
                attempt.get(k) == v
                for k, v in {
                    "runId": run.pk,
                    "revision": state["revision"],
                    "logicalTaskKey": descriptor["logicalTaskKey"],
                    "ordinal": descriptor["ordinal"],
                    "purpose": descriptor["purpose"],
                    "physicalAttempt": index,
                    "requestSha256": descriptor["requestSha256"],
                    "targetSha256": target_hash,
                }.items()
            )
        )
        # Conservative: a transport attempt is not converted to content failure.
        if attempt["status"] != "response":
            return None
        response = attempt.get("response")
        _require(
            isinstance(response, dict)
            and attempt.get("responseSha256") == bound_hash(response)
            and attempt.get("finishedAt")
        )
        from . import native_reply

        if not native_reply.normal_completion(response):
            return None
        if not ResearchUsage.objects.filter(
            pk=attempt.get("usageId"),
            runId=run,
            revision=state["revision"],
            purpose=descriptor["purpose"],
            model=target_label,
            status="failed",
        ).exists():
            return None
        values.append((row.pk, attempt))
    return values or None


def _proof(run, state, work, error):
    from . import controller

    snapshot = session_store.read_session(run, state, work)
    if not snapshot or not snapshot["pendingTurn"] or snapshot["completed"] is not None:
        return None
    tools = [receipt for turn in snapshot["turns"] for receipt in turn["tool_receipts"]]
    if any(receipt["name"] not in READ_TOOLS for receipt in tools):
        return None
    pending = snapshot["pendingTurn"]
    # These helpers independently check frozen session/sidecar hashes and the
    # paid original failure. They never create attempts or replay tools.
    corrections = tool_turn_repair.frozen_calls(run, state, work)
    original = {**pending, "ordinal": 0}
    matching = [
        d for d in corrections if d["logicalTaskKey"] == pending["logicalTaskKey"]
    ]
    _require(len(matching) <= 1)
    descriptors = [original, *matching]
    all_attempts = []
    for descriptor in descriptors:
        found = _response_attempts(
            run, state, descriptor, work["agentRuntime"]["modelTarget"]["label"]
        )
        if found is None:
            return None
        all_attempts.extend(found)
    _final_id, final = all_attempts[-1]
    response = final["response"]
    handler = controller.handler_for_work(work)

    def validate(raw):
        tool_turn_repair.validate_contract(work, raw)
        return handler.validate(raw, work["context"])

    try:
        # Native transport validation is added through its shared pure decoder;
        # legacy representation is validated literally, never stripped/rewritten.
        from . import native_reply

        native_reply.validate_response(response, descriptors[-1]["request"], validate)
    except ResearchError as observed:
        if observed.status != 422 or observed.code != error.code:
            return None
        if observed.code in {"MISSION_FOLLOWUP_NOT_READY", "MISSION_ROLE_MISMATCH"}:
            from . import path_mission_bindings

            if not path_mission_bindings.response_issues(
                model_client.strict_json(response["content"]), work["context"]
            ):
                return None
    else:
        return None
    return {
        "attemptIds": [key for key, _ in all_attempts],
        "failedResponseHash": final["responseSha256"],
        "readToolCount": len(tools),
    }


def isolate_failure(run, state, work, error):
    if not enabled(state) or error.status != 422 or error.code not in CONTENT_ERRORS:
        return False
    # Admission binds the complete technical-failure report. Never append a
    # receipt after that boundary, even if stale optional work is restored.
    if state.get("analysisAdmission") is not None or delivery_policy.closure_requested(
        state
    ):
        return False
    if work.get("purpose") not in {
        "agent_decision",
        "research_mission",
    } or not work.get("agentRuntime"):
        return False
    if not connection.in_atomic_block:
        raise ResearchError("OPTIONAL_FAILURE_REQUIRES_TRANSACTION", 500)
    from . import agent_policy, analysis, controller, native_reply

    # No permission/identity error is caught and reclassified by this module.
    controller.handler_for_work(work).authorize(run, state, work)
    tool_loop.authorize_work(run, state, work)
    native_reply.authorize_work(run, state, work)
    if ledger.pending_unknown_ids(
        run.projectId.userId_id, run.pk, state["revision"], unresolved_only=True
    ):
        return False
    used = agent_policy.usage(run, state)
    originals = [
        item
        for item in analysis.originals(run, state)
        if item.get("kind") != "search_snippet"
    ]
    if (
        work["purpose"] == "agent_decision"
        and used["source_pages"] == 0
        and not originals
    ):
        return False
    proof = _proof(run, state, work, error)
    if proof is None:
        return False
    frozen = work["context"].get("mission")
    receipt = {
        "protocol": PROTOCOL,
        "runId": run.pk,
        "revision": state["revision"],
        "logicalTaskKey": work["logicalTaskKey"],
        "workHash": bound_hash(work),
        "purpose": work["purpose"],
        "errorCode": error.code,
        **proof,
        "missionId": frozen["id"] if frozen else None,
        "missionStatusBefore": frozen["status"] if frozen else None,
        "missionVersionBefore": frozen["version"] if frozen else None,
        "missionSegmentBefore": frozen["segment"] if frozen else None,
        "sourcePagesAtFailure": used["source_pages"],
        "originalCountAtFailure": len(originals),
        "isolatedAt": iso_milliseconds(timezone.now()),
    }
    receipt["receiptHash"] = bound_hash(receipt)
    row_scope, key = scope(run.pk, state["revision"]), work["logicalTaskKey"]
    # The normal foreground idempotency record prevents a second transition.
    _require(
        not ResearchMemoryOperation.objects.filter(
            userId=run.projectId.userId_id, scope=row_scope, key=key
        ).exists()
    )
    ResearchMemoryOperation.objects.create(
        userId=run.projectId.userId_id,
        scope=row_scope,
        key=key,
        requestHash=receipt["receiptHash"],
        result=stringify(receipt),
    )
    state["deliveryPolicy"]["optionalFailures"].append(
        {"scope": row_scope, "key": key, "receiptHash": receipt["receiptHash"]}
    )
    if frozen:
        row = ResearchMission.objects.select_for_update().get(
            pk=frozen["id"], inquiry__runId=run
        )
        row.status = "technical_failed"
        row.version += 1
        row.data = stringify(
            {**json.loads(row.data), "technicalFailureReceipt": receipt["receiptHash"]}
        )
        row.updatedAt = timezone.now()
        row.save(update_fields=["status", "version", "data", "updatedAt"])
    if (
        not frozen
        or len(state["deliveryPolicy"]["optionalFailures"])
        >= state["deliveryPolicy"]["config"]["maxOptionalFailures"]
    ):
        state["deliveryPolicy"]["optionalFailureClosure"] = {
            "reason": "known_optional_contract_failure",
            "receiptHash": receipt["receiptHash"],
        }
    return True
