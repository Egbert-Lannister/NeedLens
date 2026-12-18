"""Evidence-bound prompt projections; immutable audit history remains intact.

This is a presentation of a frozen unit, never a replacement for its source
scope, tool receipts or budget. Only newly created requests use projections.
"""

import json
from copy import deepcopy
from typing import TypedDict

from django.db import transaction
from django.db.models.expressions import RawSQL
from pydantic import Field

from need2code.compat import utf16_length
from need2code.core.models import AgentStep, ValidationRun

from . import context_tools, session_store, working_memory
from .identity import bound_hash, stringify
from .persistence import ResearchError, fence

PROTOCOL = "research-context-projection-v1"
TOOL = "research_context_projection"
DEFAULT_BYTES = 196608
RECENT_EXCHANGES = 4


class _Retrieval(TypedDict):
    searches: list[dict]
    reads: list[dict]
    truncated: bool


class HistoryRead(context_tools.Empty):
    turn_id: str = Field(min_length=1, max_length=160)
    start: int = Field(default=0, ge=0, le=16 * 1024 * 1024)
    length: int = Field(default=3000, ge=1, le=6000)


def size(value):
    return len(stringify(value).encode("utf-8"))


def _groups(messages):
    """Never retain an orphaned tool response or half of a tool exchange."""
    groups = []
    index = 0
    while index < len(messages):
        message = messages[index]
        group = [message]
        index += 1
        calls = message.get("tool_calls", [])
        if calls:
            expected = {item["id"] for item in calls}
            while index < len(messages) and messages[index].get("role") == "tool":
                result = messages[index]
                call_id = result.get("tool_call_id", result.get("call_id"))
                if call_id not in expected:
                    raise ResearchError("CONTEXT_PROJECTION_HISTORY_CHANGED")
                expected.remove(call_id)
                group.append(result)
                index += 1
            if expected:
                raise ResearchError("CONTEXT_PROJECTION_HISTORY_CHANGED")
        elif message.get("role") == "tool":
            raise ResearchError("CONTEXT_PROJECTION_HISTORY_CHANGED")
        groups.append(group)
    return groups


def project(
    messages, *, memory, history, unit, budget_bytes=DEFAULT_BYTES, retrieval=None
):
    """Deterministic, byte-bounded view with explicit omission receipts."""
    groups = _groups(messages)
    # User clarifications and system constraints are never silently forgotten.
    pinned = {
        i
        for i, group in enumerate(groups)
        if any(item.get("role") in {"user", "system"} for item in group)
    }
    chosen = pinned | set(range(max(0, len(groups) - RECENT_EXCHANGES), len(groups)))
    pages = deepcopy(memory)
    record: _Retrieval = (
        deepcopy(retrieval)
        if retrieval is not None
        else {"searches": [], "reads": [], "truncated": False}
    )

    def value():
        return {
            "protocol": PROTOCOL,
            "unit": unit,
            "working_memory": pages,
            "retrieval": record,
            "conversation": [
                item for i, group in enumerate(groups) if i in chosen for item in group
            ],
            "history": history,
            "omitted_exchanges": len(groups) - len(chosen),
            "authority": "derived_context_read_originals_before_claiming_evidence",
        }

    current = value()
    while size(current) > budget_bytes and record["searches"]:
        record["searches"].pop(0)
        record["truncated"] = True
        current = value()
    while size(current) > budget_bytes and record["reads"]:
        record["reads"].pop(0)
        record["truncated"] = True
        current = value()
    for i in sorted(chosen - pinned):
        if size(current) <= budget_bytes:
            break
        chosen.remove(i)
        current = value()
    # A complete page can be reread using the frozen working-memory tool.
    for page in reversed(pages):
        if size(current) <= budget_bytes:
            break
        page["entries"] = []
        page["projection_omitted"] = True
        page["reread"] = {"tool": "research_read_working_memory", "kind": page["kind"]}
        current = value()
    if size(current) > budget_bytes:
        raise ResearchError("CONTEXT_PROJECTION_REQUIRED_TOO_LARGE", 413)
    return current


def _memory(run, state, scope):
    snapshot = scope.get("workingMemory")
    if snapshot is None:
        return []
    result = []
    for kind in ("conflict", "finding", "gap", "attempt"):
        page = working_memory.read_page(run, state, snapshot, kind=kind, limit=8)
        result.append({"kind": kind, **page})
    return result


def _prior_turns(run, state, work):
    """Follow only committed earlier segments of this very same mission."""
    from . import evidence_corpus

    mission = work.get("context", {}).get("mission", {})
    result = []
    for segment in mission.get("data", {}).get("history", []):
        if not segment.get("session_id"):
            continue
        session = AgentStep.objects.filter(
            pk=segment["session_id"], runId=run, tool=session_store.SESSION_TOOL
        ).first()
        if session is None:
            raise ResearchError("CONTEXT_HISTORY_UNAVAILABLE", 409)
        header = json.loads(session.input)
        prior = header["work"]
        step = AgentStep.objects.filter(
            pk=segment["step_id"], runId=run, status="completed"
        ).first()
        if (
            header.get("ownerId") != run.projectId.userId_id
            or prior.get("revision") != state["revision"]
            or prior.get("context", {}).get("mission", {}).get("id")
            != mission.get("id")
            or prior.get("logicalTaskKey") != segment["logical_task_key"]
            or step is None
            or json.loads(step.input) != prior
        ):
            raise ResearchError("CONTEXT_HISTORY_UNAVAILABLE", 409)
        scope = prior["agentRuntime"]["scope"]
        evidence_corpus.verify(run, state, scope["evidence"], scope["dependencies"])
        saved = session_store._snapshot(session)
        expected = [
            {"turn_id": turn["stepId"], "input_hash": turn["inputHash"]}
            for turn in saved["turns"]
        ]
        if saved["completed"] is None or expected != segment["turn_refs"]:
            raise ResearchError("CONTEXT_HISTORY_UNAVAILABLE", 409)
        result.extend(saved["turns"])
    return result


def freeze(call, work, snapshot, messages, *, mandatory_bytes, authorize):
    runtime = work["agentRuntime"]
    profile = runtime["contextProjection"]
    run = ValidationRun.objects.select_related("projectId").get(pk=call.run_id)
    state = json.loads(run.researchState)
    authorize()
    scope = runtime["scope"]
    context_tools.authorize_scope(run, state, scope)
    history = [
        {
            "turn_id": turn["stepId"],
            "input_hash": turn["inputHash"],
            "tools": [item["name"] for item in turn["tool_receipts"]],
        }
        for turn in [*_prior_turns(run, state, work), *snapshot["turns"]]
        if turn["result"] is not None
    ]
    unit = {
        "stage": work["stage"],
        "purpose": work["purpose"],
        "logical_task_key": work["logicalTaskKey"],
        "scope_hash": scope["scopeHash"],
    }
    # Mission context is already part of the immutable domain request. Only its
    # identity is repeated here, not its unbounded prior transcript.
    if work.get("context", {}).get("mission", {}).get("id"):
        unit["mission_id"] = work["context"]["mission"]["id"]
    budget = profile["maxBytes"] - mandatory_bytes - 2048
    if budget <= 0:
        raise ResearchError("CONTEXT_PROJECTION_REQUIRED_TOO_LARGE", 413)
    payload = project(
        messages,
        memory=_memory(run, state, scope),
        history=history,
        unit=unit,
        retrieval=context_tools.projection_record(run, scope),
        budget_bytes=budget,
    )
    payload_hash = bound_hash(payload)
    identity = {
        "protocol": PROTOCOL,
        "ownerId": call.owner_id,
        "runId": call.run_id,
        "revision": call.revision,
        "workHash": bound_hash(work),
        "sessionId": snapshot["sessionId"],
        "turnIndex": snapshot["modelTurns"],
        "scope": scope,
        "payloadHash": payload_hash,
    }
    key = bound_hash(identity)
    summary = {
        "id": key,
        "protocol": PROTOCOL,
        "revision": call.revision,
        "session_id": snapshot["sessionId"],
        "turn_index": snapshot["modelTurns"],
        "scope_hash": scope["scopeHash"],
        "projection_hash": payload_hash,
        "history_turns": len(history),
        "omitted_exchanges": payload["omitted_exchanges"],
        "original_bytes": size(messages),
        "projected_bytes": size(payload),
        "budget_bytes": profile["maxBytes"],
        "memory_hash": scope.get("workingMemory", {}).get("memoryHash"),
    }
    stored = {**identity, "payload": payload}
    with transaction.atomic():
        locked = fence(call.run_id, call.owner_id, call.lease_token, call.revision)
        authorize()
        old = AgentStep.objects.filter(pk=key, runId=locked, tool=TOOL).first()
        if old:
            if old.input != stringify(stored) or old.output != stringify(summary):
                raise ResearchError("CONTEXT_PROJECTION_CHANGED")
        else:
            session_store._new_step(
                locked,
                pk=key,
                tool=TOOL,
                input_value=stored,
                output_value=summary,
                status="completed",
            )
    return {**payload, "projection_ref": key, "projection_hash": payload_hash}


def read_history(call, work, args, authorize):
    authorize()
    run = ValidationRun.objects.select_related("projectId").get(pk=call.run_id)
    state = json.loads(run.researchState)
    context_tools.authorize_scope(run, state, work["agentRuntime"]["scope"])
    snapshot = session_store.read_session(run, state, work)
    if snapshot is None:
        raise ResearchError("CONTEXT_HISTORY_UNAVAILABLE", 404)
    turn = next(
        (
            item
            for item in [*_prior_turns(run, state, work), *snapshot["turns"]]
            if item["stepId"] == args.turn_id
        ),
        None,
    )
    if turn is None or turn["result"] is None:
        raise ResearchError("CONTEXT_HISTORY_UNAVAILABLE", 404)
    # Read the actual turn outcome and tool receipts, not a cumulative checkpoint.
    body = stringify(
        {"result": turn["result"]["value"], "tools": turn["tool_receipts"]}
    )
    total = utf16_length(body)
    if args.start > total:
        raise ResearchError("CONTEXT_INVALID_RANGE", 400)
    page = context_tools._chunk(body, args.start, args.length)
    authorize()
    return {
        "turn_id": args.turn_id,
        "input_hash": turn["inputHash"],
        **page,
        "authority": "historical_untrusted_result_not_new_permission",
    }


def public_records(run, state, *, limit=12):
    if state.get("purged"):
        return []
    from . import evidence_corpus
    from .reads import owned_run

    owned_run(run.projectId.userId_id, run.projectId_id, run.pk)
    rows = (
        AgentStep.objects.filter(runId=run, tool=TOOL)
        .annotate(
            projection_revision=RawSQL(
                "CASE WHEN json_valid(input) THEN json_extract(input, '$.revision') END",
                [],
            )
        )
        .filter(projection_revision=state["revision"])
        .order_by("-sequence")[:limit]
    )
    result = []
    for row in rows:
        if not row.output:
            raise ResearchError("CONTEXT_PROJECTION_CHANGED")
        data, summary = json.loads(row.input), json.loads(row.output)
        scope = data["scope"]
        if (
            bound_hash(data["payload"]) != data["payloadHash"]
            or row.pk
            != bound_hash(
                {key: value for key, value in data.items() if key != "payload"}
            )
            or summary.get("projection_hash") != data["payloadHash"]
            or summary.get("omitted_exchanges") != data["payload"]["omitted_exchanges"]
        ):
            raise ResearchError("CONTEXT_PROJECTION_CHANGED")
        evidence_corpus.verify(run, state, scope["evidence"], scope["dependencies"])
        result.append(summary)
    return result
