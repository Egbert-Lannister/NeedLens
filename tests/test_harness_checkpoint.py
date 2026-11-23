"""Host checkpoints observe validated feedback and stop the loop on failure."""

import copy

import pytest
from pydantic import BaseModel

from need2code.harness.agent import Agent, AgentDefinition
from need2code.harness.contracts import HarnessError, ModelReply, RunContext, ToolCall
from need2code.harness.policy import ExecutionPolicy
from need2code.harness.runtime import Runtime
from need2code.harness.tools import Tool, ToolRegistry


class Arguments(BaseModel):
    value: int


class Adapter:
    def __init__(self, replies):
        self.replies = iter(replies)
        self.calls = 0

    def complete(self, context, tools):
        self.calls += 1
        reply = next(self.replies)
        return reply(context) if callable(reply) else reply


def tools(effects, callback=None):
    def execute(args, context):
        effects.append(args.value)
        return callback(args, context) if callback else {"saved": args.value}

    return ToolRegistry([Tool("save", "Save a fixture value", Arguments, execute)])


def tool_reply(*ids):
    return ModelReply(
        tool_calls=tuple(
            ToolCall("save", {"value": index}, key) for index, key in enumerate(ids, 1)
        )
    )


def test_checkpoints_include_feedback_before_followup_and_final_before_return():
    effects, saved = [], []

    def checkpoint(context, reason):
        saved.append((reason, copy.deepcopy(context)))

    def followup(context):
        assert len(saved) == 1
        assert saved[0][0] == "tool"
        assert saved[0][1].tool_results[-1].value == {"saved": 1}
        assert saved[0][1].messages[-1]["role"] == "tool"
        assert saved[0][1] == context
        return ModelReply(value={"final": "done"}, content="Finished")

    result = Runtime(
        Adapter([tool_reply("one"), followup]), tools(effects), checkpoint=checkpoint
    ).run(RunContext("run", "owner"))
    assert result.value == {"final": "done"}
    assert [reason for reason, _ in saved] == ["tool", "final"]
    assert [message["role"] for message in saved[1][1].messages] == [
        "assistant",
        "tool",
        "assistant",
    ]
    assert saved[1][1].messages[-1]["value"] == result.value
    assert effects == [1]


def test_checkpoint_failure_after_tool_preserves_receipt_and_stops_remaining_batch():
    effects, captured = [], []
    adapter = Adapter([tool_reply("one", "two"), ModelReply(value="must not run")])

    def checkpoint(context, reason):
        captured.append(copy.deepcopy(context))
        raise RuntimeError("host checkpoint unavailable")

    with pytest.raises(RuntimeError, match="host checkpoint unavailable"):
        Runtime(adapter, tools(effects), checkpoint=checkpoint).run(
            RunContext("run", "owner")
        )
    assert adapter.calls == 1
    assert effects == [1]
    assert [item.call_id for item in captured[0].tool_results] == ["one"]
    assert captured[0].messages[-1]["role"] == "tool"


def test_final_checkpoint_failure_is_not_reported_as_success_or_retried():
    adapter = Adapter([ModelReply(value="done"), ModelReply(value="unexpected retry")])
    observed = []

    def checkpoint(context, reason):
        observed.append((reason, copy.deepcopy(context.messages)))
        raise RuntimeError("durable final write failed")

    with pytest.raises(RuntimeError, match="durable final write failed"):
        Runtime(adapter, ToolRegistry(), checkpoint=checkpoint).run(
            RunContext("run", "owner")
        )
    assert adapter.calls == 1
    assert observed == [
        ("final", [{"role": "assistant", "content": "", "value": "done"}])
    ]


def test_restored_checkpoint_receipts_prevent_repeating_a_committed_tool():
    effects, saved = [], []

    def checkpoint(context, reason):
        saved.append(copy.deepcopy(context))
        raise RuntimeError("process stopped after durable checkpoint")

    with pytest.raises(RuntimeError, match="process stopped"):
        Runtime(
            Adapter([tool_reply("one")]), tools(effects), checkpoint=checkpoint
        ).run(RunContext("run", "owner"))
    with pytest.raises(HarnessError, match="DUPLICATE_TOOL_CALL"):
        Runtime(Adapter([tool_reply("one")]), tools(effects)).run(saved[0])
    assert effects == [1]


@pytest.mark.parametrize("phase", ["tool", "final"])
def test_checkpoint_cannot_change_run_identity(phase):
    effects = []
    reply = tool_reply("one") if phase == "tool" else ModelReply(value="done")
    adapter = Adapter([reply, ModelReply(value="unexpected")])

    def checkpoint(context, reason):
        assert reason == phase
        context.owner_id = "different-owner"

    with pytest.raises(HarnessError, match="RUN_IDENTITY_CHANGED"):
        Runtime(adapter, tools(effects), checkpoint=checkpoint).run(
            RunContext("run", "owner")
        )
    assert adapter.calls == 1


def test_tool_exception_does_not_produce_a_success_checkpoint_or_retry():
    effects, checkpoints = [], []

    def failure(args, context):
        raise RuntimeError("tool response unknown")

    adapter = Adapter([tool_reply("one")])
    with pytest.raises(RuntimeError, match="tool response unknown"):
        Runtime(
            adapter,
            tools(effects, failure),
            checkpoint=lambda *args: checkpoints.append(args),
        ).run(RunContext("run", "owner"))
    assert effects == [1]
    assert adapter.calls == 1
    assert checkpoints == []


def test_invalid_or_forbidden_batch_never_reaches_checkpoint():
    effects, checkpoints = [], []
    adapter = Adapter([tool_reply("one")])
    with pytest.raises(HarnessError, match="TOOL_NOT_ALLOWED"):
        Runtime(
            adapter,
            tools(effects),
            ExecutionPolicy(allowed_tools=frozenset()),
            checkpoint=lambda *args: checkpoints.append(args),
        ).run(RunContext("run", "owner"))
    assert effects == checkpoints == []


def test_cancellation_during_checkpoint_stops_before_followup():
    effects, saved = [], []
    stopped = False

    def checkpoint(context, reason):
        nonlocal stopped
        saved.append(copy.deepcopy(context))
        stopped = True

    adapter = Adapter([tool_reply("one"), ModelReply(value="unexpected")])
    with pytest.raises(HarnessError, match="RUN_CANCELLED"):
        Runtime(
            adapter,
            tools(effects),
            ExecutionPolicy(cancelled=lambda: stopped),
            checkpoint=checkpoint,
        ).run(RunContext("run", "owner"))
    assert adapter.calls == 1
    assert effects == [1]
    assert len(saved[0].tool_results) == 1


def test_agent_forwards_checkpoint_with_isolated_conversation():
    original = RunContext(
        "run",
        "owner",
        messages=[{"role": "user", "content": "question"}],
        metadata={"revision": 1},
    )
    before, observed = copy.deepcopy(original), []

    def checkpoint(context, reason):
        assert context is not original
        observed.append((reason, copy.deepcopy(context)))

    result = Agent(
        AgentDefinition("research-helper", instructions="Fixture instructions"),
        Adapter([ModelReply(value="answer")]),
        ToolRegistry(),
        checkpoint=checkpoint,
    ).run(original)
    assert original == before
    assert observed == [("final", result.context)]
    assert result.context.messages[0] == {
        "role": "system",
        "content": "Fixture instructions",
    }


@pytest.mark.parametrize("value", [False, 7, "callback", {}, []])
def test_invalid_checkpoint_callback_is_rejected_before_execution(value):
    adapter = Adapter([])
    with pytest.raises(HarnessError, match="INVALID_CHECKPOINT_CALLBACK"):
        Runtime(adapter, ToolRegistry(), checkpoint=value)
    with pytest.raises(HarnessError, match="INVALID_CHECKPOINT_CALLBACK"):
        Agent(AgentDefinition("fixture"), adapter, ToolRegistry(), checkpoint=value)
    assert adapter.calls == 0
