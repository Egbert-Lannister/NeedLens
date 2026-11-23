"""Agent configuration and composition over the existing execution kernel."""

import json
import re
from collections.abc import Callable
from dataclasses import dataclass

from .context import json_bytes, validate_context
from .contracts import HarnessError, RunContext, RunResult, ToolResult
from .model_adapter import ModelAdapter
from .policy import ExecutionPolicy
from .runtime import Runtime
from .skills import Skill
from .tools import ToolRegistry

_NAME = re.compile(r"[a-z0-9]+(?:-[a-z0-9]+)*\Z")


@dataclass(frozen=True)
class AgentDefinition:
    name: str
    instructions: str = ""
    skills: tuple[Skill, ...] = ()

    def __post_init__(self):
        if (
            not isinstance(self.name, str)
            or len(self.name) > 64
            or not _NAME.fullmatch(self.name)
            or not isinstance(self.instructions, str)
            or not isinstance(self.skills, tuple)
            or any(not isinstance(skill, Skill) for skill in self.skills)
            or len({skill.name for skill in self.skills}) != len(self.skills)
        ):
            raise HarnessError("INVALID_AGENT_DEFINITION")

    def system_prompt(self) -> str:
        # No headings or trimming: one skill's body can replace a frozen prompt
        # source without changing its bytes. Composition order is explicit.
        return "\n\n".join(
            part
            for part in (
                self.instructions,
                *(skill.instructions for skill in self.skills),
            )
            if part
        )

    def manifest(self) -> dict:
        return {
            "name": self.name,
            "skills": [skill.manifest() for skill in self.skills],
        }


@dataclass(frozen=True)
class AgentResult(RunResult):
    """A completed run and its isolated context for host-owned persistence."""

    context: RunContext


class Agent:
    def __init__(
        self,
        definition: AgentDefinition,
        adapter: ModelAdapter,
        tools: ToolRegistry,
        policy: ExecutionPolicy | None = None,
        *,
        checkpoint: Callable[[RunContext, str], None] | None = None,
    ):
        if not isinstance(definition, AgentDefinition):
            raise HarnessError("INVALID_AGENT_DEFINITION")
        self.definition = definition
        self.runtime = Runtime(adapter, tools, policy, checkpoint=checkpoint)

    def run(self, context: RunContext) -> AgentResult:
        """Execute with an isolated context, retaining prior identities/receipts.

        The caller owns its conversation and persistence. Neither a model nor a
        tool can mutate that caller-owned data through the execution copy. On
        success, result.context contains the updated messages and tool receipts
        that the caller can save and supply to a subsequent invocation.
        """
        validate_context(context, self.runtime.policy.max_context_bytes)
        copied = json.loads(
            json_bytes(
                {
                    "messages": context.messages,
                    "metadata": context.metadata,
                    "tool_results": [
                        {
                            "call_id": item.call_id,
                            "name": item.name,
                            "value": item.value,
                        }
                        for item in context.tool_results
                    ],
                }
            )
        )
        current = RunContext(
            run_id=context.run_id,
            owner_id=context.owner_id,
            messages=copied["messages"],
            metadata=copied["metadata"],
            tool_results=[ToolResult(**item) for item in copied["tool_results"]],
        )
        prompt = self.definition.system_prompt()
        if prompt and not any(
            message.get("role") == "system" and message.get("content") == prompt
            for message in current.messages
        ):
            current.messages.insert(0, {"role": "system", "content": prompt})
        result = self.runtime.run(current)
        return AgentResult(
            value=result.value,
            model_turns=result.model_turns,
            tool_calls=result.tool_calls,
            context=current,
        )
