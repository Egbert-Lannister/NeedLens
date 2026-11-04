"""The generic execution loop enforces boundaries before side effects."""

import subprocess
import sys
from pathlib import Path

import pytest
from pydantic import BaseModel

from need2code.harness import runtime as runtime_module
from need2code.harness.context import build_context
from need2code.harness.contracts import (
    HarnessError,
    ModelReply,
    RunContext,
    ToolCall,
    ToolResult,
)
from need2code.harness.policy import ExecutionPolicy
from need2code.harness.runtime import Runtime
from need2code.harness.tools import Tool, ToolRegistry


class Arguments(BaseModel):
    # Deliberately leave extra='ignore' as the model's default. The registry
    # must still reject undeclared tool arguments without changing this model.
    value: int


class ScriptedAdapter:
    def __init__(self, replies):
        self.replies = iter(replies)
        self.calls = 0
        self.definitions = []

    def complete(self, context, tool_definitions):
        self.calls += 1
        self.definitions.append(tool_definitions)
        reply = next(self.replies)
        return reply(context) if callable(reply) else reply


def context():
    return RunContext("run", "owner", metadata={"revision": 1})


def record_tool(effects, name="record", permission=""):
    def execute(arguments, current):
        effects.append((current.owner_id, arguments.value))
        return {"saved": arguments.value}

    return Tool(name, "Record a value", Arguments, execute, permission)


def test_tool_loop_preserves_results_and_counts():
    effects = []
    adapter = ScriptedAdapter(
        [
            ModelReply(tool_calls=(ToolCall("record", {"value": 7}, "call-1"),)),
            lambda current: ModelReply(value=current.tool_results[-1].value),
        ]
    )
    current = context()
    result = Runtime(
        adapter,
        ToolRegistry([record_tool(effects, permission="write")]),
        ExecutionPolicy(
            max_model_turns=2,
            max_tool_calls=1,
            allowed_tools=frozenset({"record"}),
            permissions=frozenset({"write"}),
        ),
    ).run(current)
    assert result.value == {"saved": 7}
    assert (result.model_turns, result.tool_calls) == (2, 1)
    assert effects == [("owner", 7)]
    assert current.tool_results == [ToolResult("call-1", "record", {"saved": 7})]
    assert [message["role"] for message in current.messages] == [
        "assistant",
        "tool",
        "assistant",
    ]
    assert adapter.definitions[0][0]["parameters"]["additionalProperties"] is False
    assert Arguments.model_validate({"value": 7, "ignored": True}).value == 7


@pytest.mark.parametrize(
    ("bad_call", "code"),
    [
        (ToolCall("missing", {"value": 3}, "call-2"), "UNKNOWN_TOOL"),
        (
            ToolCall("record", {"value": "secret-value"}, "call-2"),
            "INVALID_TOOL_ARGUMENTS",
        ),
        (
            ToolCall("record", {"value": 3, "hidden": "secret-value"}, "call-2"),
            "INVALID_TOOL_ARGUMENTS",
        ),
        (ToolCall("record", {"value": 3}, "call-1"), "DUPLICATE_TOOL_CALL"),
        (ToolCall("record", {"value": 3}, ""), "INVALID_TOOL_CALL"),
    ],
)
def test_entire_tool_batch_is_validated_before_first_effect(bad_call, code):
    effects = []
    adapter = ScriptedAdapter(
        [ModelReply(tool_calls=(ToolCall("record", {"value": 1}, "call-1"), bad_call))]
    )
    current = context()
    with pytest.raises(HarnessError, match=code) as error:
        Runtime(adapter, ToolRegistry([record_tool(effects)])).run(current)
    assert str(error.value) == code
    assert "secret-value" not in str(error.value)
    assert effects == []
    assert current.tool_results == []


@pytest.mark.parametrize(
    ("policy", "code"),
    [
        (ExecutionPolicy(allowed_tools=frozenset({"record"})), "TOOL_NOT_ALLOWED"),
        (ExecutionPolicy(), "TOOL_PERMISSION_DENIED"),
    ],
)
def test_batch_permission_checks_happen_before_effects(policy, code):
    effects = []
    adapter = ScriptedAdapter(
        [
            ModelReply(
                tool_calls=(
                    ToolCall("record", {"value": 1}, "one"),
                    ToolCall("restricted", {"value": 2}, "two"),
                )
            )
        ]
    )
    tools = ToolRegistry(
        [record_tool(effects), record_tool(effects, "restricted", "admin")]
    )
    with pytest.raises(HarnessError, match=code):
        Runtime(adapter, tools, policy).run(context())
    assert effects == []
    assert [item["name"] for item in adapter.definitions[0]] == ["record"]


def test_duplicate_call_id_is_not_reexecuted_on_later_turn():
    effects = []
    reply = ModelReply(tool_calls=(ToolCall("record", {"value": 1}, "same-id"),))
    current = context()
    with pytest.raises(HarnessError, match="DUPLICATE_TOOL_CALL"):
        Runtime(
            ScriptedAdapter([reply, reply]), ToolRegistry([record_tool(effects)])
        ).run(current)
    assert effects == [("owner", 1)]
    assert len(current.tool_results) == 1


def test_retained_tool_receipts_prevent_reexecution():
    effects = []
    current = context()
    current.tool_results.append(ToolResult("saved-id", "record", {"saved": 1}))
    adapter = ScriptedAdapter(
        [ModelReply(tool_calls=(ToolCall("record", {"value": 1}, "saved-id"),))]
    )
    with pytest.raises(HarnessError, match="DUPLICATE_TOOL_CALL"):
        Runtime(adapter, ToolRegistry([record_tool(effects)])).run(current)
    assert effects == []


def test_tool_budget_preflights_whole_batch():
    effects = []
    adapter = ScriptedAdapter(
        [
            ModelReply(
                tool_calls=(
                    ToolCall("record", {"value": 1}, "one"),
                    ToolCall("record", {"value": 2}, "two"),
                )
            )
        ]
    )
    with pytest.raises(HarnessError, match="TOOL_CALL_LIMIT"):
        Runtime(
            adapter,
            ToolRegistry([record_tool(effects)]),
            ExecutionPolicy(max_tool_calls=1),
        ).run(context())
    assert effects == []


def test_model_turn_budget_stops_loop_without_another_model_call():
    effects = []
    adapter = ScriptedAdapter(
        [ModelReply(tool_calls=(ToolCall("record", {"value": 1}, "one"),))]
    )
    current = context()
    with pytest.raises(HarnessError, match="MODEL_TURN_LIMIT"):
        Runtime(
            adapter,
            ToolRegistry([record_tool(effects)]),
            ExecutionPolicy(max_model_turns=1),
        ).run(current)
    assert adapter.calls == 1
    assert effects == [("owner", 1)]
    assert current.tool_results[0].value == {"saved": 1}


def test_cancelled_run_never_calls_model():
    adapter = ScriptedAdapter([])
    with pytest.raises(HarnessError, match="RUN_CANCELLED"):
        Runtime(adapter, ToolRegistry(), ExecutionPolicy(cancelled=lambda: True)).run(
            context()
        )
    assert adapter.calls == 0


@pytest.mark.parametrize("with_tool", [False, True])
def test_cancellation_after_model_blocks_completion_and_tools(with_tool):
    effects = []
    cancelled = False

    def complete(current):
        nonlocal cancelled
        cancelled = True
        return (
            ModelReply(tool_calls=(ToolCall("record", {"value": 1}, "one"),))
            if with_tool
            else ModelReply(value="done")
        )

    with pytest.raises(HarnessError, match="RUN_CANCELLED"):
        Runtime(
            ScriptedAdapter([complete]),
            ToolRegistry([record_tool(effects)]),
            ExecutionPolicy(cancelled=lambda: cancelled),
        ).run(context())
    assert effects == []


def test_cancellation_after_tool_prevents_followup_and_never_retries():
    cancelled = False
    effects = []

    def save(arguments, current):
        nonlocal cancelled
        effects.append(arguments.value)
        cancelled = True
        return "saved"

    adapter = ScriptedAdapter(
        [ModelReply(tool_calls=(ToolCall("save", {"value": 1}, "one"),))]
    )
    with pytest.raises(HarnessError, match="RUN_CANCELLED"):
        Runtime(
            adapter,
            ToolRegistry([Tool("save", "Save", Arguments, save)]),
            ExecutionPolicy(cancelled=lambda: cancelled),
        ).run(context())
    assert effects == [1]
    assert adapter.calls == 1


@pytest.mark.parametrize("phase", ["model", "tool"])
def test_domain_exception_is_propagated_once_without_retry(phase):
    failure = RuntimeError("domain commit interrupted")
    calls = []

    def fail(*args):
        calls.append(phase)
        raise failure

    adapter = ScriptedAdapter(
        [
            fail
            if phase == "model"
            else ModelReply(tool_calls=(ToolCall("save", {"value": 1}, "one"),))
        ]
    )
    with pytest.raises(RuntimeError) as error:
        Runtime(adapter, ToolRegistry([Tool("save", "Save", Arguments, fail)])).run(
            context()
        )
    assert error.value is failure
    assert calls == [phase]


def test_context_limits_reject_without_silently_truncating_identity():
    adapter = ScriptedAdapter([])
    current = RunContext("run", "owner", metadata={"large": "x" * 2000})
    with pytest.raises(HarnessError, match="CONTEXT_LIMIT"):
        Runtime(adapter, ToolRegistry(), ExecutionPolicy(max_context_bytes=1000)).run(
            current
        )
    assert current.metadata["large"] == "x" * 2000
    assert current.owner_id == "owner"
    assert adapter.calls == 0


def test_oversized_tool_result_is_not_retried_or_added_to_context():
    effects = []

    def save(arguments, current):
        effects.append(arguments.value)
        return "x" * 1000

    current = context()
    with pytest.raises(HarnessError, match="TOOL_RESULT_LIMIT"):
        Runtime(
            ScriptedAdapter(
                [ModelReply(tool_calls=(ToolCall("save", {"value": 1}, "one"),))]
            ),
            ToolRegistry([Tool("save", "Save", Arguments, save)]),
            ExecutionPolicy(max_tool_result_bytes=50),
        ).run(current)
    assert effects == [1]
    assert current.tool_results == []


def test_context_builder_copies_inputs_and_rejects_invalid_json():
    metadata = {"revision": 1, "nested": ["original"]}
    current = build_context("run", "owner", metadata=metadata)
    metadata["nested"].append("changed")
    assert current.metadata == {"revision": 1, "nested": ["original"]}
    for invalid in ({1: "identity-coercion"}, {"nan": float("nan")}, {"bytes": b"x"}):
        with pytest.raises(HarnessError, match="INVALID_CONTEXT_VALUE"):
            build_context("run", "owner", metadata=invalid)


def test_registry_rejects_duplicate_and_invalid_tool_names():
    tool = record_tool([])
    with pytest.raises(HarnessError, match="DUPLICATE_TOOL"):
        ToolRegistry([tool, tool])
    with pytest.raises(HarnessError, match="INVALID_TOOL_DEFINITION"):
        ToolRegistry([record_tool([], "../escape")])


def test_nested_model_extras_are_not_silently_discarded():
    class NestedArguments(BaseModel):
        item: Arguments

    tools = ToolRegistry(
        [Tool("nested", "Nested argument", NestedArguments, lambda *_: None)]
    )
    with pytest.raises(HarnessError, match="INVALID_TOOL_ARGUMENTS"):
        tools.validate(
            ToolCall("nested", {"item": {"value": 1, "secret": "hidden"}}, "one")
        )
    assert (
        tools.validate(ToolCall("nested", {"item": {"value": 1}}, "two")).item.value
        == 1
    )


def test_kernel_import_does_not_load_django():
    root = Path(runtime_module.__file__).resolve().parents[2]
    result = subprocess.run(
        [
            sys.executable,
            "-I",
            "-B",
            "-c",
            (
                "import sys; sys.path.insert(0, sys.argv[1]); "
                "import need2code.harness.runtime; assert 'django' not in sys.modules"
            ),
            str(root),
        ],
        capture_output=True,
        text=True,
        timeout=30,
        check=False,
    )
    assert result.returncode == 0, result.stdout + result.stderr
