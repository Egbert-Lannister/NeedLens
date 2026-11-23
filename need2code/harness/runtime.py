"""A bounded model/tool loop; storage and recovery belong to the host application."""

from collections.abc import Callable

from .context import append_message, json_bytes, record_tool_result, validate_context
from .contracts import HarnessError, ModelReply, RunContext, RunResult
from .model_adapter import ModelAdapter
from .policy import ExecutionPolicy
from .tools import ToolRegistry


class Runtime:
    def __init__(
        self,
        adapter: ModelAdapter,
        tools: ToolRegistry,
        policy: ExecutionPolicy | None = None,
        *,
        checkpoint: Callable[[RunContext, str], None] | None = None,
    ):
        if checkpoint is not None and not callable(checkpoint):
            raise HarnessError("INVALID_CHECKPOINT_CALLBACK")
        self.adapter = adapter
        self.tools = tools
        self.policy = policy if policy is not None else ExecutionPolicy()
        self.checkpoint = checkpoint

    def run(self, context: RunContext) -> RunResult:
        policy = self.policy
        validate_context(context, policy.max_context_bytes)
        identity = (context.run_id, context.owner_id)
        seen = {result.call_id for result in context.tool_results}
        if len(seen) != len(context.tool_results):
            raise HarnessError("DUPLICATE_TOOL_CALL")
        model_turns = tool_calls = 0

        def check_context():
            if (context.run_id, context.owner_id) != identity:
                raise HarnessError("RUN_IDENTITY_CHANGED")
            validate_context(context, policy.max_context_bytes)

        while True:
            check_context()
            policy.check(context)
            if model_turns >= policy.max_model_turns:
                raise HarnessError("MODEL_TURN_LIMIT")
            definitions = [
                definition
                for definition in self.tools.definitions()
                if policy.permits(
                    definition["name"], self.tools.get(definition["name"]).permission
                )
            ]
            model_turns += 1
            reply = self.adapter.complete(context, definitions)
            check_context()
            policy.check(context)
            if (
                not isinstance(reply, ModelReply)
                or not isinstance(reply.content, str)
                or not isinstance(reply.tool_calls, (tuple, list))
            ):
                raise HarnessError("INVALID_MODEL_REPLY")
            json_bytes(reply.value, error_code="INVALID_MODEL_REPLY")
            if not reply.tool_calls:
                append_message(
                    context,
                    {
                        "role": "assistant",
                        "content": reply.content,
                        "value": reply.value,
                    },
                    policy.max_context_bytes,
                )
                policy.check(context)
                if self.checkpoint is not None:
                    self.checkpoint(context, "final")
                    check_context()
                return RunResult(reply.value, model_turns, tool_calls)

            # Preflight the whole batch before allowing its first side effect.
            if tool_calls + len(reply.tool_calls) > policy.max_tool_calls:
                raise HarnessError("TOOL_CALL_LIMIT")
            pending_ids = set()
            for call in reply.tool_calls:
                self.tools.validate(call)
                if call.call_id in seen or call.call_id in pending_ids:
                    raise HarnessError("DUPLICATE_TOOL_CALL")
                pending_ids.add(call.call_id)
                policy.check(context, call, self.tools.get(call.name).permission)
            append_message(
                context,
                {
                    "role": "assistant",
                    "content": reply.content,
                    "tool_calls": [
                        {
                            "id": call.call_id,
                            "name": call.name,
                            "arguments": call.arguments,
                        }
                        for call in reply.tool_calls
                    ],
                },
                policy.max_context_bytes,
            )
            for call in reply.tool_calls:
                check_context()
                permission = self.tools.get(call.name).permission
                policy.check(context, call, permission)
                # Mark the call before invocation. The kernel never retries it,
                # even if the host's side effect raises or the response is lost.
                seen.add(call.call_id)
                tool_calls += 1
                result = self.tools.execute(call, context)
                check_context()
                policy.check(context, call, permission)
                record_tool_result(
                    context,
                    result,
                    max_context_bytes=policy.max_context_bytes,
                    max_tool_result_bytes=policy.max_tool_result_bytes,
                )
                if self.checkpoint is not None:
                    self.checkpoint(context, "tool")
                    check_context()
