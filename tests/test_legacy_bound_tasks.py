import json
from pathlib import Path

import pytest

from need2code.research.identity import stringify
from need2code.research.legacy_bound import (
    bound_tasks,
    bound_transition,
    experiment_model,
)

VECTORS = json.loads(
    Path("migration_baseline/bound-transition-vectors.json").read_text("utf-8")
)


@pytest.mark.parametrize("case", VECTORS, ids=lambda c: c["work"]["stage"])
def test_original_bound_task_request_and_valid_response(case):
    ctx = bound_tasks.context(case["input"], case["work"])
    if not case["calls"]:
        assert ctx is None
        return
    call = case["calls"][0]
    assert len(case["calls"]) == 1
    assert stringify(ctx["payload"]) == stringify(call["input"])
    assert ctx["system"] == call["system"]
    assert ctx["schema"] == call["schema"]
    result = experiment_model.inspect_response(
        {"content": stringify(call["response"]), "finishReason": "stop"},
        ctx["policy"],
        schema=ctx["schema"],
        strict_keys=True,
        refine_node=lambda value, path: bound_tasks.refinements(ctx, value, path),
    )
    assert result == {"data": call["response"]}


@pytest.mark.parametrize("case", VECTORS, ids=lambda c: c["work"]["stage"])
def test_original_bound_task_checkpoint_transition(case):
    usage = None
    if case["calls"]:
        purpose = case["calls"][0]["purpose"]
        key = {
            "research_v3_bound_statements": "draftAudits",
            "research_v3_bound_statement_review": "reviewAudits",
            "research_v3_bound_scope": "scopeAudits",
            "research_v3_bound_gap_verification": "scopeAudits",
        }.get(purpose)
        audit = (
            case["result"]["work"][key][-1]
            if key
            else case["result"]["work"]["aggregateAudit"]
        )
        usage = audit["usage"]
    result = bound_transition.apply(
        case["input"],
        case["work"],
        case["calls"][0]["response"] if case["calls"] else None,
        usage,
    )
    assert stringify(result) == stringify(case["result"])
