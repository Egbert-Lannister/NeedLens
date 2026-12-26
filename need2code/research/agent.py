"""Compose the execution kernel with existing research protocols and ledgers."""

from functools import partial

from need2code.harness.agent import Agent, AgentDefinition
from need2code.harness.contracts import (
    HarnessError,
    ModelReply,
    RunContext,
    ToolCall,
)
from need2code.harness.policy import ExecutionPolicy

from . import acceptance, model_client
from .definition import AGENT_NAME
from .persistence import ResearchError
from .tools import commit_tools


def _executor(handler, work):
    """Keep the retry policy attached to the frozen contract on resume."""
    from . import analysis, domain_response_repair, planning, planning_repair

    execute = getattr(handler, "execute", model_client.execute)
    if execute is planning.execute and not planning_repair.enabled(work):
        return model_client.execute
    # Evaluation shares analysis.execute, including its local-only transitions.
    if execute is analysis.execute and not work["request"].get("internal"):
        if not domain_response_repair.enabled(work):
            return model_client.execute
        if "analysisAdmission" not in work["context"]:
            # Ordinary validation failures still use unchanged physical retries.
            return partial(execute, selective=True)
    return execute


class SelectedActionAdapter:
    """The server's saved choice invokes exactly one registered domain tool."""

    def __init__(self, name, candidate_id, call_id):
        self.name, self.candidate_id, self.call_id = name, candidate_id, call_id
        self.executed = False

    def complete(self, context, tool_definitions):
        if self.executed:
            if (
                len(context.tool_results) != 1
                or context.tool_results[0].call_id != self.call_id
                or context.tool_results[0].name != self.name
            ):
                raise ResearchError("RESEARCH_COMMIT_RECEIPT_MISSING", 500)
            return ModelReply(value=context.tool_results[0].value)
        self.executed = True
        return ModelReply(
            tool_calls=(
                ToolCall(
                    name=self.name,
                    arguments={"candidate_id": self.candidate_id},
                    call_id=self.call_id,
                ),
            )
        )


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
            _executor(self.handler, self.work)(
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
    *,
    call,
    work,
    target,
    handler,
    authorize,
    cancelled,
    commit,
    runtime_cancelled,
    agent_name=AGENT_NAME,
):
    from . import tool_loop

    if tool_loop.is_work(work):
        return tool_loop.execute_work(
            call=call,
            work=work,
            target=target,
            handler=handler,
            authorize=authorize,
            cancelled=cancelled,
            commit=commit,
            runtime_cancelled=runtime_cancelled,
            agent_name=agent_name,
        )
    context = RunContext(
        run_id=call.run_id,
        owner_id=call.owner_id,
        metadata={
            "revision": call.revision,
            "stage": work["stage"],
            "logical_task_key": call.logical_task_key,
            "request_sha256": work["requestSha256"],
            "agent": work.get("agent", {"name": AGENT_NAME, "skills": []}),
            "delegation": work.get("delegation"),
        },
    )
    adapter: ResearchModelAdapter | SelectedActionAdapter = ResearchModelAdapter(
        call, work, target, handler, authorize, cancelled
    )
    registry, tool_names = commit_tools(commit), frozenset({"research_commit"})
    action_committed = False
    if work.get("agentAction"):
        from .tools import action_tools

        action = work["agentAction"]["candidate"]
        name = "research_" + action["kind"]

        def execute_action():
            nonlocal action_committed
            authorize()
            result = acceptance.execution_result(
                _executor(handler, work)(
                    call,
                    work["request"],
                    target=target,
                    authorize=authorize,
                    validate=lambda raw: acceptance.validate_response(
                        handler, raw, work["context"]
                    ),
                    cancelled=cancelled,
                )
            )
            commit(result)
            action_committed = True
            return {"attemptId": result["attemptId"], "replayed": result["replayed"]}

        adapter = SelectedActionAdapter(
            name, action["id"], "action_" + call.logical_task_key
        )
        registry = action_tools(name, action["id"], execute_action)
        tool_names = frozenset({name})
    runtime = Agent(
        AgentDefinition(agent_name),
        adapter,
        registry,
        ExecutionPolicy(
            max_model_turns=2,
            max_tool_calls=1,
            allowed_tools=tool_names,
            permissions=frozenset({"research.commit"}),
            # A successful handoff may pause the run before the local receipt
            # turn; cancellation must still be checked before its tool executes.
            cancelled=lambda: (
                runtime_cancelled()
                and not (
                    work.get("agentAction", {}).get("candidate", {}).get("kind")
                    in {"request_input", "propose_revision"}
                    and action_committed
                )
            ),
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
    try:
        return foreground.advance(owner, project_id, run_id, body)
    finally:
        from .delivery import finalize_if_stopped

        finalize_if_stopped(owner, project_id, run_id)
