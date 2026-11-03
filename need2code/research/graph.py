"""One foreground invocation, one node, END; SQLite owns durable state."""

from collections.abc import Callable
from typing import Any, TypedDict

from langgraph.graph import END, START, StateGraph
from langsmith import tracing_context

from .persistence import ResearchError

NODES = (
    "planning",
    "clarification",
    "plan_edit",
    "plan_confirmation",
    "executing",
    "analyzing",
    "evaluating",
    "replanning",
    "reporting",
    "conclusion_confirmation",
    "artifacts",
    "experiment_design",
    "memory",
    "pause",
    "resume",
    "cancel",
)


class GraphState(TypedDict):
    runId: str
    node: str
    executed: bool


def command(run_id: str, node: str, operation: Callable[[], Any]):
    if node not in NODES or not run_id:
        raise ResearchError("INVALID_RESEARCH_NODE", 400)
    results = []

    def invoke(state: GraphState):
        if state["runId"] != run_id or state["node"] != node or state["executed"]:
            raise ResearchError("RESEARCH_GRAPH_INPUT_CHANGED", 409)
        results.append(operation())
        return {"executed": True}

    graph = StateGraph(GraphState)
    graph.add_node(node, invoke)
    graph.add_edge(START, node)
    graph.add_edge(node, END)
    compiled = graph.compile(checkpointer=None, store=None, cache=None)
    # No external tracing, even when inherited shell variables enable LangSmith.
    # Only identifiers enter graph state; business data stays in fenced services.
    with tracing_context(enabled=False):
        completed = compiled.invoke(
            {"runId": run_id, "node": node, "executed": False},
            config={
                "recursion_limit": 4,
                "callbacks": [],
                "tags": ["need2code-research"],
            },
        )
    if not completed["executed"] or len(results) != 1:
        raise ResearchError("RESEARCH_STEP_NOT_COMMITTED", 500)
    return results[0]
