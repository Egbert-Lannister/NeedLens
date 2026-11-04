"""Values passed between an agent, its model adapter, and registered tools."""

from dataclasses import dataclass, field
from typing import Any


class HarnessError(Exception):
    """A stable kernel error code; never includes prompts or tool arguments."""

    def __init__(self, code: str):
        self.code = code
        super().__init__(code)


@dataclass(frozen=True)
class ToolCall:
    name: str
    arguments: dict[str, Any]
    call_id: str


@dataclass(frozen=True)
class ToolResult:
    call_id: str
    name: str
    value: Any


@dataclass(frozen=True)
class ModelReply:
    value: Any = None
    tool_calls: tuple[ToolCall, ...] = ()
    content: str = ""


@dataclass
class RunContext:
    run_id: str
    owner_id: str
    messages: list[dict[str, Any]] = field(default_factory=list)
    metadata: dict[str, Any] = field(default_factory=dict)
    tool_results: list[ToolResult] = field(default_factory=list)


@dataclass(frozen=True)
class RunResult:
    value: Any
    model_turns: int
    tool_calls: int
