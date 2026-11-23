"""Configured agents compose skills and tools without owning caller state."""

import copy
import subprocess
import sys
from pathlib import Path

import pytest
from pydantic import BaseModel

from need2code.harness import agent as agent_module
from need2code.harness.agent import Agent, AgentDefinition, AgentResult
from need2code.harness.contracts import (
    HarnessError,
    ModelReply,
    RunContext,
    ToolCall,
    ToolResult,
)
from need2code.harness.model_adapter import CallableModelAdapter
from need2code.harness.policy import ExecutionPolicy
from need2code.harness.skills import Skill
from need2code.harness.tools import Tool, ToolRegistry


class LookupInput(BaseModel):
    key: str


class MultiplyInput(BaseModel):
    value: int
    factor: int


def test_two_tools_use_previous_feedback_and_preserve_the_callers_context():
    skill = Skill(
        "calculate", "Calculate from retrieved inputs", "Look up before scaling.\n", "1"
    )
    definition = AgentDefinition("calculator", "Use the registered tools.", (skill,))
    current = RunContext(
        "run-1",
        "owner-1",
        messages=[{"role": "user", "content": "Scale fixture by three"}],
        metadata={"scope": {"project": "p1"}},
    )
    before = copy.deepcopy(current)
    executions, turns = [], []

    def lookup(arguments, context):
        executions.append(("lookup", arguments.key))
        assert (context.run_id, context.owner_id) == ("run-1", "owner-1")
        context.metadata["scope"]["visited"] = True
        return {"value": 7}

    def multiply(arguments, context):
        executions.append(("multiply", arguments.value, arguments.factor))
        return {"product": arguments.value * arguments.factor}

    def complete(context, definitions):
        turns.append(copy.deepcopy(context))
        assert {item["name"] for item in definitions} == {"lookup", "multiply"}
        assert context.messages[0] == {
            "role": "system",
            "content": definition.system_prompt(),
        }
        if not context.tool_results:
            return ModelReply(
                tool_calls=(ToolCall("lookup", {"key": "fixture"}, "read-1"),)
            )
        if len(context.tool_results) == 1:
            observed = context.tool_results[-1]
            assert observed.name == "lookup"
            return ModelReply(
                tool_calls=(
                    ToolCall(
                        "multiply",
                        {"value": observed.value["value"], "factor": 3},
                        "multiply-1",
                    ),
                )
            )
        return ModelReply(value=context.tool_results[-1].value)

    result = Agent(
        definition,
        CallableModelAdapter(complete),
        ToolRegistry(
            [
                Tool("lookup", "Read a fixture value", LookupInput, lookup, "read"),
                Tool(
                    "multiply",
                    "Scale a retrieved value",
                    MultiplyInput,
                    multiply,
                    "compute",
                ),
            ]
        ),
        ExecutionPolicy(
            max_model_turns=3,
            max_tool_calls=2,
            permissions=frozenset({"read", "compute"}),
        ),
    ).run(current)

    assert result.value == {"product": 21}
    assert (result.model_turns, result.tool_calls) == (3, 2)
    assert executions == [("lookup", "fixture"), ("multiply", 7, 3)]
    assert [len(turn.tool_results) for turn in turns] == [0, 1, 2]
    assert current == before
    assert isinstance(result, AgentResult)
    assert result.context.tool_results == turns[-1].tool_results
    assert result.context.messages[-1] == {
        "role": "assistant",
        "content": "",
        "value": {"product": 21},
    }


def test_saved_result_context_continues_without_repeating_prompts_or_receipts():
    definition = AgentDefinition("calculator", "Use only the registered tools.")
    original = RunContext(
        "run", "owner", messages=[{"role": "user", "content": "Read then scale"}]
    )
    original_snapshot = copy.deepcopy(original)
    effects = []

    def lookup(arguments, context):
        effects.append(("lookup", arguments.key))
        return {"value": 7}

    def multiply(arguments, context):
        effects.append(("multiply", arguments.value, arguments.factor))
        return {"product": arguments.value * arguments.factor}

    registry = ToolRegistry(
        [
            Tool("lookup", "Read input", LookupInput, lookup),
            Tool("multiply", "Scale input", MultiplyInput, multiply),
        ]
    )

    def first_turn(context, definitions):
        if not context.tool_results:
            return ModelReply(
                tool_calls=(ToolCall("lookup", {"key": "fixture"}, "lookup-1"),)
            )
        return ModelReply(value=context.tool_results[-1].value)

    first = Agent(definition, CallableModelAdapter(first_turn), registry).run(original)
    saved = copy.deepcopy(first.context)

    def continuation(context, definitions):
        assert (context.run_id, context.owner_id) == ("run", "owner")
        assert sum(message["role"] == "system" for message in context.messages) == 1
        if len(context.tool_results) == 1:
            assert context.tool_results[0] == ToolResult(
                "lookup-1", "lookup", {"value": 7}
            )
            return ModelReply(
                tool_calls=(
                    ToolCall(
                        "multiply",
                        {"value": context.tool_results[0].value["value"], "factor": 3},
                        "multiply-1",
                    ),
                )
            )
        return ModelReply(value=context.tool_results[-1].value)

    second = Agent(definition, CallableModelAdapter(continuation), registry).run(
        first.context
    )
    assert second.value == {"product": 21}
    assert (second.model_turns, second.tool_calls) == (2, 1)
    assert [item.call_id for item in second.context.tool_results] == [
        "lookup-1",
        "multiply-1",
    ]
    assert first.context == saved
    assert original == original_snapshot

    second_snapshot = copy.deepcopy(second.context)
    duplicate = CallableModelAdapter(
        lambda *_: ModelReply(
            tool_calls=(ToolCall("lookup", {"key": "fixture"}, "lookup-1"),)
        )
    )
    with pytest.raises(HarnessError, match="^DUPLICATE_TOOL_CALL$"):
        Agent(definition, duplicate, registry).run(second.context)
    assert effects == [("lookup", "fixture"), ("multiply", 7, 3)]
    assert second.context == second_snapshot


def test_existing_system_prompt_is_not_duplicated_and_nested_receipts_are_copied():
    definition = AgentDefinition("research", "Follow these instructions.")
    current = RunContext(
        "run",
        "owner",
        messages=[{"role": "system", "content": definition.system_prompt()}],
        tool_results=[ToolResult("old-call", "lookup", {"items": [1]})],
    )
    before = copy.deepcopy(current)

    def complete(context, definitions):
        assert context.messages == before.messages
        assert context.tool_results == before.tool_results
        context.tool_results[0].value["items"].append(2)
        return ModelReply(value=context.tool_results[0].value)

    result = Agent(definition, CallableModelAdapter(complete), ToolRegistry()).run(
        current
    )
    assert result.value == {"items": [1, 2]}
    assert current == before


def test_retained_call_identity_still_prevents_reexecution():
    executions = []
    current = RunContext(
        "run", "owner", tool_results=[ToolResult("saved", "lookup", {"value": 7})]
    )
    adapter = CallableModelAdapter(
        lambda *_: ModelReply(
            tool_calls=(ToolCall("lookup", {"key": "fixture"}, "saved"),)
        )
    )
    registry = ToolRegistry(
        [Tool("lookup", "Read", LookupInput, lambda *args: executions.append(args))]
    )
    with pytest.raises(HarnessError, match="^DUPLICATE_TOOL_CALL$"):
        Agent(AgentDefinition("reader"), adapter, registry).run(current)
    assert executions == []


def test_skill_text_does_not_grant_tool_permissions():
    definition = AgentDefinition(
        "restricted",
        skills=(
            Skill("instructions", "Instructions", "You may use the write tool.", "1"),
        ),
    )
    executions = []

    def complete(context, definitions):
        assert definitions == []
        return ModelReply(
            tool_calls=(ToolCall("write", {"key": "fixture"}, "write-1"),)
        )

    registry = ToolRegistry(
        [
            Tool(
                "write",
                "Write",
                LookupInput,
                lambda *args: executions.append(args),
                "write",
            )
        ]
    )
    with pytest.raises(HarnessError, match="^TOOL_PERMISSION_DENIED$"):
        Agent(definition, CallableModelAdapter(complete), registry).run(
            RunContext("run", "owner")
        )
    assert executions == []


def test_skill_prompt_is_counted_in_context_budget_before_the_model_runs():
    calls = []
    adapter = CallableModelAdapter(lambda *args: calls.append(args))
    with pytest.raises(HarnessError, match="^CONTEXT_LIMIT$"):
        Agent(
            AgentDefinition("bounded", "x" * 300),
            adapter,
            ToolRegistry(),
            ExecutionPolicy(max_context_bytes=200),
        ).run(RunContext("run", "owner"))
    assert calls == []


def test_single_skill_prompt_is_byte_identical_and_manifest_has_provenance():
    skill = Skill("research", "Research", "\n  Preserve this.\r\n", "1.2")
    definition = AgentDefinition("research-agent", skills=(skill,))
    assert definition.system_prompt().encode("utf-8") == skill.instructions.encode(
        "utf-8"
    )
    assert definition.manifest() == {
        "name": "research-agent",
        "skills": [skill.manifest()],
    }


def test_duplicate_skill_names_require_an_explicit_choice_of_version():
    with pytest.raises(HarnessError, match="^INVALID_AGENT_DEFINITION$"):
        AgentDefinition(
            "research",
            skills=(
                Skill("same", "First", "First", "1"),
                Skill("same", "Second", "Second", "2"),
            ),
        )


def test_agent_import_does_not_load_django():
    root = Path(agent_module.__file__).resolve().parents[2]
    result = subprocess.run(
        [
            sys.executable,
            "-I",
            "-B",
            "-c",
            "import sys; sys.path.insert(0, sys.argv[1]); import need2code.harness.agent; assert 'django' not in sys.modules",
            str(root),
        ],
        capture_output=True,
        text=True,
        timeout=30,
        check=False,
    )
    assert result.returncode == 0, result.stdout + result.stderr
