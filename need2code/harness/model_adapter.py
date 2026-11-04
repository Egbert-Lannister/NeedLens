"""Adapters own model transport; the kernel sees only normalized replies."""

from collections.abc import Callable
from typing import Protocol

from .contracts import ModelReply, RunContext


class ModelAdapter(Protocol):
    def complete(
        self, context: RunContext, tool_definitions: list[dict]
    ) -> ModelReply: ...


class CallableModelAdapter:
    """Adapt an existing model client without adding requests or retry behavior."""

    def __init__(self, complete: Callable[[RunContext, list[dict]], ModelReply]):
        self._complete = complete

    def complete(self, context: RunContext, tool_definitions: list[dict]) -> ModelReply:
        return self._complete(context, tool_definitions)
