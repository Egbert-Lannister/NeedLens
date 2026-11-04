"""Per-invocation limits, permission checks, and cooperative cancellation."""

from collections.abc import Callable
from dataclasses import dataclass

from .context import DEFAULT_CONTEXT_BYTES, DEFAULT_TOOL_RESULT_BYTES
from .contracts import HarnessError, RunContext, ToolCall


def _not_cancelled():
    return False


def _authorize(context: RunContext, call: ToolCall | None):
    return None


@dataclass(frozen=True)
class ExecutionPolicy:
    max_model_turns: int = 8
    max_tool_calls: int = 16
    allowed_tools: frozenset[str] | None = None
    permissions: frozenset[str] = frozenset()
    cancelled: Callable[[], bool] = _not_cancelled
    authorize: Callable[[RunContext, ToolCall | None], None] = _authorize
    max_context_bytes: int = DEFAULT_CONTEXT_BYTES
    max_tool_result_bytes: int = DEFAULT_TOOL_RESULT_BYTES

    def __post_init__(self):
        if (
            type(self.max_model_turns) is not int
            or self.max_model_turns < 1
            or type(self.max_tool_calls) is not int
            or self.max_tool_calls < 0
            or type(self.max_context_bytes) is not int
            or self.max_context_bytes < 1
            or type(self.max_tool_result_bytes) is not int
            or self.max_tool_result_bytes < 1
            or not callable(self.cancelled)
            or not callable(self.authorize)
            or not isinstance(self.permissions, frozenset)
            or any(not isinstance(value, str) for value in self.permissions)
            or self.allowed_tools is not None
            and (
                not isinstance(self.allowed_tools, frozenset)
                or any(not isinstance(value, str) for value in self.allowed_tools)
            )
        ):
            raise HarnessError("INVALID_EXECUTION_POLICY")

    def permits(self, name: str, permission: str) -> bool:
        return (self.allowed_tools is None or name in self.allowed_tools) and (
            not permission or permission in self.permissions
        )

    def check(
        self, context: RunContext, call: ToolCall | None = None, permission: str = ""
    ):
        if self.cancelled():
            raise HarnessError("RUN_CANCELLED")
        if call is not None:
            if self.allowed_tools is not None and call.name not in self.allowed_tools:
                raise HarnessError("TOOL_NOT_ALLOWED")
            if permission and permission not in self.permissions:
                raise HarnessError("TOOL_PERMISSION_DENIED")
        self.authorize(context, call)
