"""Named tools with strict argument models and explicit execution boundaries."""

import re
from collections.abc import Callable, Iterable
from dataclasses import dataclass
from typing import Any

from pydantic import BaseModel, ValidationError

from .context import json_bytes
from .contracts import HarnessError, RunContext, ToolCall, ToolResult

_NAME = re.compile(r"[A-Za-z_][A-Za-z0-9_.-]{0,63}\Z")


@dataclass(frozen=True)
class Tool:
    name: str
    description: str
    input_model: type[BaseModel]
    execute: Callable[[BaseModel, RunContext], Any]
    permission: str = ""


class ToolRegistry:
    def __init__(self, tools: Iterable[Tool] = ()):
        self._tools: dict[str, Tool] = {}
        self._models: dict[str, type[BaseModel]] = {}
        for tool in tools:
            self.register(tool)

    def register(self, tool: Tool):
        if (
            not isinstance(tool, Tool)
            or not isinstance(tool.name, str)
            or not _NAME.fullmatch(tool.name)
            or not isinstance(tool.description, str)
            or not isinstance(tool.permission, str)
            or not isinstance(tool.input_model, type)
            or not issubclass(tool.input_model, BaseModel)
            or not callable(tool.execute)
        ):
            raise HarnessError("INVALID_TOOL_DEFINITION")
        if tool.name in self._tools:
            raise HarnessError("DUPLICATE_TOOL")
        # Keep the caller's model unchanged, while refusing undeclared arguments
        # even when it uses Pydantic's default extra='ignore'.
        strict_model = type(
            tool.input_model.__name__,
            (tool.input_model,),
            {
                "__module__": tool.input_model.__module__,
                "model_config": {**tool.input_model.model_config, "extra": "forbid"},
            },
        )
        self._tools[tool.name] = tool
        self._models[tool.name] = strict_model

    def get(self, name: str) -> Tool:
        try:
            return self._tools[name]
        except (KeyError, TypeError):
            raise HarnessError("UNKNOWN_TOOL") from None

    def definitions(self) -> list[dict]:
        return [
            {
                "name": tool.name,
                "description": tool.description,
                "parameters": self._models[tool.name].model_json_schema(),
            }
            for tool in self._tools.values()
        ]

    def validate(self, call: ToolCall) -> BaseModel:
        if (
            not isinstance(call, ToolCall)
            or not isinstance(call.call_id, str)
            or not 1 <= len(call.call_id) <= 160
            or not isinstance(call.name, str)
            or not isinstance(call.arguments, dict)
        ):
            raise HarnessError("INVALID_TOOL_CALL")
        self.get(call.name)
        json_bytes(call.arguments, error_code="INVALID_TOOL_ARGUMENTS")
        try:
            return self._models[call.name].model_validate(
                call.arguments, strict=True, extra="forbid"
            )
        except (ValidationError, ValueError, TypeError):
            raise HarnessError("INVALID_TOOL_ARGUMENTS") from None

    def execute(self, call: ToolCall, context: RunContext) -> ToolResult:
        arguments = self.validate(call)
        # Domain failures remain domain failures. No retry, exception text
        # serialization, or fallback execution is performed by the registry.
        value = self.get(call.name).execute(arguments, context)
        return ToolResult(call.call_id, call.name, value)
