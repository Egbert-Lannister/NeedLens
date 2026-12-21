"""Durable agent conversations over existing steps and physical-call ledgers.

Requests are immutable rows. Mutable conversation checkpoints reference those
rows and are changed only while holding the research write fence. This module
never sends a request, retries a call, or grants permission to execute a tool.
"""

import json
import re
import uuid
from contextlib import contextmanager
from types import SimpleNamespace

from django.db import connection, transaction
from django.db.models import F, Max
from django.utils import timezone

from need2code.core.models import AgentStep, ResearchMemoryOperation, ValidationRun

from . import ledger
from .identity import bound_hash, stringify, text_hash
from .persistence import ResearchError, fence

PROTOCOL = "research-agent-session-v1"
TURN_PROTOCOL = "research-agent-turn-v1"
MESSAGE_PROTOCOL = "research-agent-message-v1"
SESSION_TOOL = "research_agent_session"
TURN_TOOL = "research_agent_turn"
MESSAGE_TOOL = "research_agent_message"
MAX_CONTEXT_BYTES = 16 * 1024 * 1024
MAX_TURNS = 1024
MAX_PENDING_MESSAGES = 128


def _require(condition, code="AGENT_SESSION_CHANGED"):
    if not condition:
        raise ResearchError(code)


def _copy(value):
    try:
        raw = json.dumps(value, ensure_ascii=True, allow_nan=False)
        _require(
            len(raw.encode("utf-8")) <= MAX_CONTEXT_BYTES, "AGENT_SESSION_TOO_LARGE"
        )
        return json.loads(raw)
    except (TypeError, ValueError, OverflowError, RecursionError):
        raise ResearchError("AGENT_SESSION_INVALID_DATA") from None


def _parse(raw):
    try:
        value = json.loads(raw)
        _require(isinstance(value, dict))
        return value
    except (TypeError, ValueError, RecursionError):
        raise ResearchError("AGENT_SESSION_CHANGED") from None


def session_id(work):
    return bound_hash([PROTOCOL, work["runId"], work["logicalTaskKey"]])


def _header(run, state, work):
    accepted = (
        isinstance(work, dict)
        and work.get("runId") == run.pk
        and work.get("ownerId") == run.projectId.userId_id
        and work.get("revision") == state.get("revision")
        and work.get("stage") == run.currentStage
        and ledger.contracts.sha(work.get("logicalTaskKey"))
        and not state.get("purged")
    )
    _require(accepted)
    return {
        "protocol": PROTOCOL,
        "ownerId": work["ownerId"],
        "runId": run.pk,
        "revision": work["revision"],
        "stage": work["stage"],
        "workHash": bound_hash(work),
        # Retain structured source-version dependencies for permanent deletion.
        "work": work,
    }


def _new_step(run, *, pk, tool, input_value, output_value=None, status="pending"):
    sequence = (
        AgentStep.objects.filter(runId=run).aggregate(value=Max("sequence"))["value"]
        or 0
    ) + 1
    return AgentStep.objects.create(
        id=pk,
        runId=run,
        sequence=sequence,
        stage=run.currentStage,
        tool=tool,
        status=status,
        input=stringify(input_value),
        output=stringify(output_value) if output_value is not None else None,
    )


def _initial():
    value = {
        "protocol": PROTOCOL,
        "version": 0,
        "turns": [],
        "checkpoint": {},
        "checkpointHash": bound_hash({}),
        "modelTurns": 0,
        "toolCalls": 0,
        "completed": None,
        "completedHash": None,
        "inbox": [],
    }
    return {**value, "stateHash": bound_hash(value)}


def _session_row(run, state, work, *, create=False):
    header = _header(run, state, work)
    pk = session_id(work)
    row = AgentStep.objects.filter(pk=pk, runId=run).first()
    if row is None and create:
        _require(connection.in_atomic_block, "AGENT_SESSION_REQUIRES_TRANSACTION")
        row = _new_step(
            run, pk=pk, tool=SESSION_TOOL, input_value=header, output_value=_initial()
        )
    if row is not None:
        expected = stringify(header)
        _require(row.tool == SESSION_TOOL and row.input == expected)
    return row


def _validate_turn(row, value, session, header, index, previous_hash):
    request = value.get("request")
    target = value.get("target")
    identity = {
        "protocol": TURN_PROTOCOL,
        "sessionId": session.pk,
        "index": index,
        "previousHash": previous_hash,
        "requestSha256": text_hash(stringify(request)),
        "target": target,
        "purpose": value.get("purpose"),
    }
    _require(
        row.tool == TURN_TOOL
        and row.status in {"pending", "completed"}
        and value.get("protocol") == TURN_PROTOCOL
        and value.get("sessionId") == session.pk
        and all(
            value.get(key) == header[key]
            for key in ("ownerId", "runId", "revision", "stage", "workHash")
        )
        and value.get("index") == index
        and type(value.get("index")) is int
        and value.get("previousHash") == previous_hash
        and value.get("ordinal") == 0
        and type(value.get("ordinal")) is int
        and isinstance(request, dict)
        and isinstance(target, dict)
        and set(target) == {"endpoint", "model"}
        and all(isinstance(item, str) and item for item in target.values())
        and isinstance(value.get("purpose"), str)
        and re.fullmatch(r"[a-zA-Z0-9_:-]{1,128}", value["purpose"])
        and value.get("requestSha256") == identity["requestSha256"]
        and value.get("logicalTaskKey") == bound_hash(identity)
        and row.pk == bound_hash([TURN_PROTOCOL, session.pk, index])
    )
    from . import native_reply

    native_reply.authorize_request(header["work"], request)


def _saved_state(row):
    saved = _parse(row.output)
    _require(
        set(saved)
        == {
            "protocol",
            "version",
            "turns",
            "checkpoint",
            "checkpointHash",
            "modelTurns",
            "toolCalls",
            "completed",
            "completedHash",
            "inbox",
            "stateHash",
        }
        and saved["protocol"] == PROTOCOL
        and saved["stateHash"]
        == bound_hash(
            {key: value for key, value in saved.items() if key != "stateHash"}
        )
        and ledger.contracts.safe_int(saved["version"])
        and ledger.contracts.safe_int(saved["modelTurns"], maximum=MAX_TURNS)
        and ledger.contracts.safe_int(saved["toolCalls"])
        and isinstance(saved["turns"], list)
        and len(saved["turns"]) == saved["modelTurns"]
        and isinstance(saved["checkpoint"], dict)
        and saved["checkpointHash"] == bound_hash(saved["checkpoint"])
        and saved["completedHash"]
        == (bound_hash(saved["completed"]) if saved["completed"] is not None else None)
        and isinstance(saved["inbox"], list)
        and row.status == ("completed" if saved["completed"] is not None else "pending")
    )
    return saved


def _snapshot(row):
    try:
        # Session output and turn rows are written by another parallel
        # investigation. Read them in one transaction so a search cannot observe
        # a new turn body beside the previous session header.
        with transaction.atomic():
            row.refresh_from_db()
            return _snapshot_value(row)
    except (KeyError, TypeError, ValueError, AttributeError):
        raise ResearchError("AGENT_SESSION_CHANGED") from None


def _snapshot_value(row):
    header, saved = _parse(row.input), _saved_state(row)
    previous_hash, tool_count = bound_hash(header), 0
    turns, pending, ids = [], None, set()
    for index, ref in enumerate(saved["turns"]):
        _require(
            isinstance(ref, dict) and set(ref) == {"stepId", "inputHash", "outputHash"}
        )
        _require(isinstance(ref["stepId"], str) and ref["stepId"] not in ids)
        ids.add(ref["stepId"])
        turn_row = AgentStep.objects.filter(
            pk=ref["stepId"], runId_id=row.runId_id
        ).first()
        _require(turn_row is not None and pending is None)
        assert turn_row is not None
        value = _parse(turn_row.input)
        _require(bound_hash(value) == ref["inputHash"])
        _validate_turn(turn_row, value, row, header, index, previous_hash)
        receipt = _parse(turn_row.output) if turn_row.output else None
        _require(
            ref["outputHash"] == (bound_hash(receipt) if receipt is not None else None)
        )
        if receipt is None:
            _require(turn_row.status == "pending")
        else:
            _require(
                turn_row.status == "completed"
                and receipt.get("protocol") == TURN_PROTOCOL
                and isinstance(receipt.get("result"), dict)
                and isinstance(receipt.get("tool_receipts"), list)
                and isinstance(receipt.get("checkpoint"), dict)
            )
            call = SimpleNamespace(
                owner_id=header["ownerId"],
                run_id=header["runId"],
                revision=header["revision"],
            )
            _require(
                _result_receipt(call, value, receipt["result"], header["work"])
                == receipt["result"],
                "AGENT_TURN_RECEIPT_CHANGED",
            )
            tool_count += len(receipt["tool_receipts"])
        descriptor = {
            **value,
            "stepId": turn_row.pk,
            "inputHash": ref["inputHash"],
            "result": receipt["result"] if receipt else None,
            "tool_receipts": receipt["tool_receipts"] if receipt else [],
        }
        turns.append(descriptor)
        if receipt is None:
            pending = descriptor
        previous_hash = bound_hash({"input": value, "output": receipt})
    _require(
        tool_count == saved["toolCalls"]
        and not (pending and saved["completed"] is not None)
    )
    messages = []
    for ref in saved["inbox"]:
        _require(
            isinstance(ref, dict) and set(ref) == {"stepId", "inputHash", "outputHash"}
        )
        _require(isinstance(ref["stepId"], str) and ref["stepId"] not in ids)
        ids.add(ref["stepId"])
        message = AgentStep.objects.filter(
            pk=ref["stepId"], runId_id=row.runId_id
        ).first()
        _require(
            message is not None
            and message.tool == MESSAGE_TOOL
            and message.status in {"pending", "completed"}
        )
        assert message is not None
        value = _parse(message.input)
        _require(
            value.get("protocol") == MESSAGE_PROTOCOL
            and value.get("sessionId") == row.pk
            and all(
                value.get(key) == header[key]
                for key in ("ownerId", "runId", "revision", "stage", "workHash")
            )
            and bound_hash(value) == ref["inputHash"]
        )
        receipt = _parse(message.output) if message.output else None
        _require(
            ref["outputHash"] == (bound_hash(receipt) if receipt is not None else None)
            and (message.status == "pending") == (receipt is None)
        )
        if message.status == "pending":
            messages.append(
                {"id": message.pk, "text": value["text"], "sender": value["sender"]}
            )
    _require(not (messages and saved["completed"] is not None))
    return {
        **saved,
        "sessionId": row.pk,
        "turns": turns,
        "pendingTurn": pending,
        "inbox": messages,
    }


def read_session(run, state, work):
    """Read an authorized work's checkpoint without creating or modifying rows."""
    with transaction.atomic():
        row = _session_row(run, state, work)
        return _snapshot(row) if row is not None else None


def session_status(run, state, work):
    with transaction.atomic():
        row = _session_row(run, state, work)
        saved = _saved_state(row) if row is not None else _initial()
        try:
            message_ids = [ref["stepId"] for ref in saved["inbox"]]
        except (KeyError, TypeError):
            raise ResearchError("AGENT_SESSION_CHANGED") from None
        return {
            "sessionId": session_id(work),
            "version": saved["version"],
            "modelTurns": saved["modelTurns"],
            "toolCalls": saved["toolCalls"],
            "pendingMessages": AgentStep.objects.filter(
                runId=run, pk__in=message_ids, tool=MESSAGE_TOOL, status="pending"
            ).count()
            if message_ids
            else 0,
            "completed": saved["completed"] is not None,
        }


def frozen_calls(run, state, work):
    """Enumerate exact saved requests; ledger contents never grant authority."""
    snapshot = read_session(run, state, work)
    return (
        [
            {
                key: turn[key]
                for key in (
                    "stepId",
                    "logicalTaskKey",
                    "ordinal",
                    "purpose",
                    "requestSha256",
                    "target",
                    "request",
                )
            }
            for turn in snapshot["turns"]
        ]
        if snapshot
        else []
    )


def _update(row, saved):
    saved = _copy(saved)
    saved["version"] += 1
    saved["checkpointHash"] = bound_hash(saved["checkpoint"])
    saved["completedHash"] = (
        bound_hash(saved["completed"]) if saved["completed"] is not None else None
    )
    saved["stateHash"] = bound_hash(
        {key: value for key, value in saved.items() if key != "stateHash"}
    )
    now = timezone.now()
    _require(
        AgentStep.objects.filter(
            pk=row.pk, runId_id=row.runId_id, input=row.input, output=row.output
        ).update(
            output=stringify(saved),
            status="completed" if saved["completed"] is not None else "pending",
            completedAt=now if saved["completed"] is not None else None,
            updatedAt=now,
        )
        == 1
    )
    row.refresh_from_db()
    return _snapshot(row)


def _consume(row, saved, message_ids):
    _require(
        isinstance(message_ids, (list, tuple))
        and all(isinstance(key, str) for key in message_ids)
    )
    _require(len(set(message_ids)) == len(message_ids))
    allowed = {item["stepId"] for item in saved["inbox"]}
    _require(set(message_ids) <= allowed, "AGENT_MESSAGE_CHANGED")
    for key in message_ids:
        message = AgentStep.objects.get(pk=key, runId_id=row.runId_id)
        _require(message.status in {"pending", "completed"}, "AGENT_MESSAGE_CHANGED")
        if message.status == "pending":
            message.status = "completed"
            message.completedAt = message.updatedAt = timezone.now()
            message.output = stringify(
                {
                    "protocol": MESSAGE_PROTOCOL,
                    "consumedByVersion": saved["version"] + 1,
                }
            )
            message.save(update_fields=["status", "completedAt", "updatedAt", "output"])
            next(item for item in saved["inbox"] if item["stepId"] == key)[
                "outputHash"
            ] = bound_hash(_parse(message.output))


def _result_receipt(call, turn, result, parent_work):
    _require(
        isinstance(result, dict) and {"value", "attemptId", "replayed"} <= set(result),
        "AGENT_TURN_RECEIPT_CHANGED",
    )
    _require(
        type(result["replayed"]) is bool and isinstance(result["attemptId"], str),
        "AGENT_TURN_RECEIPT_CHANGED",
    )
    binding = {**turn, "ordinal": 0}
    if "toolTurnRepairAudit" in result:
        from . import tool_turn_repair

        # A caller cannot turn an arbitrary later attempt into this turn's
        # receipt. The immutable repair sidecar binds the original rejected reply,
        # parent work, frozen request, and the single allowed correction call.
        binding = tool_turn_repair.receipt_binding(parent_work, turn, result)
    scope = (
        f"research-model:v1:{call.run_id}:{call.revision}:"
        f"{binding['logicalTaskKey']}:{binding['ordinal']}"
    )
    row = ResearchMemoryOperation.objects.filter(
        pk=result["attemptId"], userId=call.owner_id, scope=scope
    ).first()
    _require(row is not None, "AGENT_TURN_RECEIPT_CHANGED")
    assert row is not None
    attempt = ledger.contracts.attempt(row.result)
    expected = {
        "runId": call.run_id,
        "revision": call.revision,
        "logicalTaskKey": binding["logicalTaskKey"],
        "ordinal": binding["ordinal"],
        "purpose": binding["purpose"],
        "requestSha256": binding["requestSha256"],
        "targetSha256": bound_hash(binding["target"]),
    }
    _require(
        all(attempt.get(key) == value for key, value in expected.items())
        and row.key == str(attempt["physicalAttempt"])
        and row.requestHash
        == bound_hash(
            {key: expected[key] for key in ("requestSha256", "targetSha256", "purpose")}
        )
        and attempt["status"] == "response"
        and attempt.get("usageId")
        and bound_hash(attempt.get("response")) == attempt.get("responseSha256"),
        "AGENT_TURN_RECEIPT_CHANGED",
    )
    return {**_copy(result), "responseSha256": attempt["responseSha256"]}


class SessionStore:
    def __init__(self, call, work, authorize):
        self.call, self.work, self.authorize = call, _copy(work), authorize

    @contextmanager
    def _locked(self):
        with transaction.atomic():
            run = fence(
                self.call.run_id,
                self.call.owner_id,
                self.call.lease_token,
                self.call.revision,
            )
            self.authorize()
            state = json.loads(run.researchState)
            _require(self.call.logical_task_key == self.work["logicalTaskKey"])
            row = _session_row(run, state, self.work, create=True)
            # Share this freshly verified read only within this transaction.
            # Callers inspect it before writing; _update verifies new state again.
            snapshot = _snapshot(row)
            yield run, state, row, snapshot
            self.authorize()
            fence(
                self.call.run_id,
                self.call.owner_id,
                self.call.lease_token,
                self.call.revision,
            )

    def load(self):
        with self._locked() as (_, _, _, snapshot):
            return snapshot

    def freeze_turn(self, request, target, purpose="research_agent_turn"):
        request, target = _copy(request), _copy(target)
        _require(
            isinstance(request, dict) and isinstance(target, dict),
            "AGENT_SESSION_INVALID_DATA",
        )
        _require(
            isinstance(purpose, str)
            and re.fullmatch(r"[a-zA-Z0-9_:-]{1,128}", purpose),
            "AGENT_SESSION_INVALID_DATA",
        )
        with self._locked() as (run, _, row, snapshot):
            _require(snapshot["completed"] is None, "AGENT_SESSION_COMPLETED")
            if snapshot["pendingTurn"] is not None:
                turn = snapshot["pendingTurn"]
                _require(
                    turn["request"] == request
                    and turn["target"] == target
                    and turn["purpose"] == purpose,
                    "MODEL_RECOVERY_REQUEST_CHANGED",
                )
                return turn
            index = snapshot["modelTurns"]
            _require(index < MAX_TURNS, "AGENT_SESSION_TURN_LIMIT")
            header, saved = _parse(row.input), _parse(row.output)
            previous_hash = bound_hash(header)
            if saved["turns"]:
                previous = AgentStep.objects.get(
                    pk=saved["turns"][-1]["stepId"], runId=run
                )
                previous_hash = bound_hash(
                    {"input": _parse(previous.input), "output": _parse(previous.output)}
                )
            identity = {
                "protocol": TURN_PROTOCOL,
                "sessionId": row.pk,
                "index": index,
                "previousHash": previous_hash,
                "requestSha256": text_hash(stringify(request)),
                "target": target,
                "purpose": purpose,
            }
            value = {
                **identity,
                **{
                    key: header[key]
                    for key in ("ownerId", "runId", "revision", "stage", "workHash")
                },
                "logicalTaskKey": bound_hash(identity),
                "ordinal": 0,
                "request": request,
            }
            turn_row = _new_step(
                run,
                pk=bound_hash([TURN_PROTOCOL, row.pk, index]),
                tool=TURN_TOOL,
                input_value=value,
            )
            saved["turns"].append(
                {
                    "stepId": turn_row.pk,
                    "inputHash": bound_hash(value),
                    "outputHash": None,
                }
            )
            saved["modelTurns"] += 1
            return _update(row, saved)["pendingTurn"]

    def save_turn(
        self, turn, result, *, checkpoint, tool_receipts=None, consumed_message_ids=()
    ):
        checkpoint, tools = (
            _copy(checkpoint),
            _copy(tool_receipts if tool_receipts is not None else []),
        )
        _require(
            isinstance(checkpoint, dict) and isinstance(tools, list),
            "AGENT_SESSION_INVALID_DATA",
        )
        with self._locked() as (_, _, row, snapshot):
            saved_turn = next(
                (
                    item
                    for item in snapshot["turns"]
                    if item["stepId"] == turn.get("stepId")
                ),
                None,
            )
            _require(
                saved_turn is not None
                and all(
                    turn.get(key) == saved_turn[key]
                    for key in (
                        "inputHash",
                        "logicalTaskKey",
                        "requestSha256",
                        "request",
                        "target",
                        "purpose",
                    )
                ),
                "AGENT_TURN_CHANGED",
            )
            assert saved_turn is not None
            receipt = _result_receipt(self.call, saved_turn, result, self.work)
            turn_row = AgentStep.objects.get(
                pk=saved_turn["stepId"], runId_id=row.runId_id
            )
            value = {
                "protocol": TURN_PROTOCOL,
                "result": receipt,
                "tool_receipts": tools,
                "checkpoint": checkpoint,
                "consumed_message_ids": list(consumed_message_ids),
            }
            if turn_row.output:
                old = _parse(turn_row.output)
                value["result"]["replayed"] = old["result"]["replayed"]
                _require(value == old, "AGENT_TURN_RECEIPT_CHANGED")
                return snapshot
            _require(
                snapshot["pendingTurn"] is not None
                and snapshot["pendingTurn"]["stepId"] == turn_row.pk,
                "AGENT_TURN_CHANGED",
            )
            saved = _parse(row.output)
            _consume(row, saved, consumed_message_ids)
            _require(
                AgentStep.objects.filter(
                    pk=turn_row.pk,
                    input=turn_row.input,
                    output__isnull=True,
                    status="pending",
                ).update(
                    output=stringify(value),
                    status="completed",
                    completedAt=timezone.now(),
                    updatedAt=timezone.now(),
                )
                == 1,
                "AGENT_TURN_CHANGED",
            )
            saved["checkpoint"] = checkpoint
            saved["toolCalls"] += len(tools)
            next(item for item in saved["turns"] if item["stepId"] == turn_row.pk)[
                "outputHash"
            ] = bound_hash(value)
            return _update(row, saved)

    def checkpoint(self, checkpoint, *, consumed_message_ids=(), expected_version=None):
        checkpoint = _copy(checkpoint)
        _require(isinstance(checkpoint, dict), "AGENT_SESSION_INVALID_DATA")
        with self._locked() as (_, _, row, _):
            saved = _parse(row.output)
            _require(saved["completed"] is None, "AGENT_SESSION_COMPLETED")
            _require(
                expected_version is None
                or type(expected_version) is int
                and expected_version == saved["version"]
            )
            _consume(row, saved, consumed_message_ids)
            saved["checkpoint"] = checkpoint
            return _update(row, saved)

    def complete(self, receipt, *, checkpoint=None):
        receipt = _copy(receipt)
        _require(receipt is not None, "AGENT_SESSION_INVALID_DATA")
        with self._locked() as (_, _, row, snapshot):
            saved = _parse(row.output)
            if saved["completed"] is not None:
                _require(saved["completed"] == receipt, "AGENT_SESSION_RECEIPT_CHANGED")
                return snapshot
            _require(snapshot["pendingTurn"] is None, "AGENT_SESSION_PENDING")
            _require(not snapshot["inbox"], "AGENT_MESSAGES_PENDING")
            if checkpoint is not None:
                checkpoint = _copy(checkpoint)
                _require(isinstance(checkpoint, dict), "AGENT_SESSION_INVALID_DATA")
                saved["checkpoint"] = checkpoint
            saved["completed"] = receipt
            return _update(row, saved)


def enqueue_message(
    run, state, work, text, sender, idempotency_key=None, expected_version=None
):
    """Append to an authorized active work; the message service owns user CAS."""
    _require(connection.in_atomic_block, "AGENT_SESSION_REQUIRES_TRANSACTION")
    _require(
        isinstance(text, str) and bool(text.strip()) and len(text) <= 10000,
        "INVALID_AGENT_MESSAGE",
    )
    _require(
        isinstance(sender, str) and bool(sender) and len(sender) <= 200,
        "INVALID_AGENT_MESSAGE",
    )
    key = uuid.uuid4().hex if idempotency_key is None else idempotency_key
    _require(
        isinstance(key, str) and bool(key) and len(key) <= 200, "INVALID_AGENT_MESSAGE"
    )
    _require(
        expected_version is None or ledger.contracts.safe_int(expected_version),
        "AGENT_SESSION_CHANGED",
    )
    _require(
        ValidationRun.objects.filter(
            pk=run.pk,
            projectId__userId_id=work.get("ownerId"),
            status__in=["running", "paused"],
        ).update(status=F("status"))
        == 1,
        "AGENT_SESSION_INACTIVE",
    )
    current = ValidationRun.objects.get(pk=run.pk)
    current_state = json.loads(current.researchState)
    _require(current_state.get("revision") == state.get("revision"))
    row = _session_row(current, current_state, work, create=True)
    snapshot, saved, header = _snapshot(row), _parse(row.output), _parse(row.input)
    pk = bound_hash([MESSAGE_PROTOCOL, row.pk, sender, key])
    body = {
        "protocol": MESSAGE_PROTOCOL,
        "sessionId": row.pk,
        **{
            name: header[name]
            for name in ("ownerId", "runId", "revision", "stage", "workHash")
        },
        "logicalTaskKey": work["logicalTaskKey"],
        "scope": work.get("agentRuntime", {}).get("scope", {}),
        "text": text,
        "sender": sender,
        "idempotencyKey": key,
    }
    prior = AgentStep.objects.filter(pk=pk, runId=current).first()
    if prior is not None:
        previous = _parse(prior.input)
        _require(
            prior.tool == MESSAGE_TOOL
            and {
                name: value
                for name, value in previous.items()
                if name != "queuedVersion"
            }
            == body,
            "IDEMPOTENCY_CONFLICT",
        )
        return {
            "id": pk,
            "sessionId": row.pk,
            "version": previous["queuedVersion"],
            "status": prior.status,
        }
    _require(snapshot["completed"] is None, "AGENT_SESSION_COMPLETED")
    _require(expected_version is None or expected_version == saved["version"])
    _require(len(snapshot["inbox"]) < MAX_PENDING_MESSAGES, "AGENT_MESSAGE_LIMIT")
    body["queuedVersion"] = saved["version"] + 1
    message = _new_step(current, pk=pk, tool=MESSAGE_TOOL, input_value=body)
    saved["inbox"].append(
        {"stepId": message.pk, "inputHash": bound_hash(body), "outputHash": None}
    )
    result = _update(row, saved)
    return {
        "id": message.pk,
        "sessionId": row.pk,
        "version": result["version"],
        "status": "pending",
    }
