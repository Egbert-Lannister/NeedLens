"""Compose the execution kernel with existing research protocols and ledgers."""

from need2code.harness.contracts import (
    HarnessError,
    ModelReply,
    RunContext,
    ToolCall,
)
from need2code.harness.policy import ExecutionPolicy
from need2code.harness.runtime import Runtime

from . import acceptance, model_client
from .persistence import ResearchError
from .tools import commit_tools


class ResearchModelAdapter:
    """Adapt one frozen model/source call and its subsequent committed receipt.

    Existing prompts, source requests, validation and physical-attempt billing
    stay in the research adapters. The completion turn is local and does not
    make a second model request or grant authority to choose another stage.
    """

    def __init__(self, call, work, target, handler, authorize, cancelled):
        self.call = call
        self.work = work
        self.target = target
        self.handler = handler
        self.authorize = authorize
        self.cancelled = cancelled
        self.call_id = "commit_" + call.logical_task_key
        self.executed = False

    def complete(self, context, tool_definitions):
        if self.executed:
            if (
                len(context.tool_results) != 1
                or context.tool_results[0].call_id != self.call_id
                or context.tool_results[0].name != "research_commit"
            ):
                raise ResearchError("RESEARCH_COMMIT_RECEIPT_MISSING", 500)
            return ModelReply(value=context.tool_results[0].value)
        self.executed = True
        result = acceptance.execution_result(
            getattr(self.handler, "execute", model_client.execute)(
                self.call,
                self.work["request"],
                target=self.target,
                authorize=self.authorize,
                validate=lambda raw: acceptance.validate_response(
                    self.handler, raw, self.work["context"]
                ),
                cancelled=self.cancelled,
            )
        )
        return ModelReply(
            tool_calls=(
                ToolCall(
                    name="research_commit",
                    arguments={
                        "value": result["value"],
                        "attempt_id": result["attemptId"],
                        "replayed": result["replayed"],
                    },
                    call_id=self.call_id,
                ),
            )
        )


def execute_work(
    *, call, work, target, handler, authorize, cancelled, commit, runtime_cancelled
):
    context = RunContext(
        run_id=call.run_id,
        owner_id=call.owner_id,
        metadata={
            "revision": call.revision,
            "stage": work["stage"],
            "logical_task_key": call.logical_task_key,
            "request_sha256": work["requestSha256"],
        },
    )
    runtime = Runtime(
        ResearchModelAdapter(call, work, target, handler, authorize, cancelled),
        commit_tools(commit),
        ExecutionPolicy(
            max_model_turns=2,
            max_tool_calls=1,
            allowed_tools=frozenset({"research_commit"}),
            permissions=frozenset({"research.commit"}),
            cancelled=runtime_cancelled,
            # Source pages allow 2M UTF-16 units; JSON escaping can expand them.
            max_context_bytes=16 * 1024 * 1024,
        ),
    )
    try:
        return runtime.run(context)
    except HarnessError as error:
        raise ResearchError(error.code) from None


def advance(owner, project_id, run_id, body, *, job_token=None):
    from need2code.agent_runs import store

    from . import foreground

    if job_token is not None:
        claim = store.execution_claim.get()
        if not claim or claim[1] != job_token:
            raise ResearchError("STALE_AGENT_CLAIM")
    return foreground.advance(owner, project_id, run_id, body)
