"""Bounded, JSON-compatible context; identity and history are never truncated."""

import json
from typing import Any

from .contracts import HarnessError, RunContext, ToolResult

DEFAULT_CONTEXT_BYTES = 4 * 1024 * 1024
DEFAULT_TOOL_RESULT_BYTES = 2 * 1024 * 1024


def json_bytes(value: Any, *, error_code: str = "INVALID_CONTEXT_VALUE") -> bytes:
    """Reject non-JSON values and non-string keys rather than coercing identity."""
    pending = [value]
    seen = set()
    while pending:
        item = pending.pop()
        if type(item) in (dict, list):
            if id(item) in seen:
                continue
            seen.add(id(item))
            if isinstance(item, dict):
                if any(not isinstance(key, str) for key in item):
                    raise HarnessError(error_code)
                pending.extend(item.values())
            else:
                pending.extend(item)
        elif type(item) not in (str, int, float, bool, type(None)):
            raise HarnessError(error_code)
    try:
        # ASCII escaping also safely represents isolated UTF-16 surrogate units.
        return json.dumps(
            value, ensure_ascii=True, allow_nan=False, separators=(",", ":")
        ).encode("ascii")
    except (TypeError, ValueError, RecursionError, OverflowError):
        raise HarnessError(error_code) from None


def validate_context(context: RunContext, max_bytes: int = DEFAULT_CONTEXT_BYTES):
    if (
        not isinstance(context, RunContext)
        or not isinstance(context.run_id, str)
        or not context.run_id
        or not isinstance(context.owner_id, str)
        or not context.owner_id
        or not isinstance(context.messages, list)
        or any(not isinstance(message, dict) for message in context.messages)
        or not isinstance(context.metadata, dict)
        or not isinstance(context.tool_results, list)
        or any(not isinstance(result, ToolResult) for result in context.tool_results)
    ):
        raise HarnessError("INVALID_RUN_CONTEXT")
    payload = {
        "run_id": context.run_id,
        "owner_id": context.owner_id,
        "metadata": context.metadata,
        "messages": context.messages,
        "tool_results": [
            {"call_id": result.call_id, "name": result.name, "value": result.value}
            for result in context.tool_results
        ],
    }
    if len(json_bytes(payload)) > max_bytes:
        raise HarnessError("CONTEXT_LIMIT")


def build_context(
    run_id: str,
    owner_id: str,
    *,
    messages: list[dict[str, Any]] | None = None,
    metadata: dict[str, Any] | None = None,
    max_bytes: int = DEFAULT_CONTEXT_BYTES,
) -> RunContext:
    """Copy caller-owned JSON inputs before exposing them to an adapter."""
    context = RunContext(
        run_id,
        owner_id,
        json.loads(json_bytes(messages if messages is not None else [])),
        json.loads(json_bytes(metadata if metadata is not None else {})),
    )
    validate_context(context, max_bytes)
    return context


def append_message(context: RunContext, message: dict, max_bytes: int):
    candidate = RunContext(
        context.run_id,
        context.owner_id,
        [*context.messages, message],
        context.metadata,
        context.tool_results,
    )
    validate_context(candidate, max_bytes)
    context.messages.append(message)


def record_tool_result(
    context: RunContext,
    result: ToolResult,
    *,
    max_context_bytes: int,
    max_tool_result_bytes: int,
):
    if len(json_bytes(result.value, error_code="INVALID_TOOL_RESULT")) > (
        max_tool_result_bytes
    ):
        raise HarnessError("TOOL_RESULT_LIMIT")
    message = {
        "role": "tool",
        "tool_call_id": result.call_id,
        "name": result.name,
        "content": result.value,
    }
    candidate = RunContext(
        context.run_id,
        context.owner_id,
        [*context.messages, message],
        context.metadata,
        [*context.tool_results, result],
    )
    validate_context(candidate, max_context_bytes)
    context.messages.append(message)
    context.tool_results.append(result)
