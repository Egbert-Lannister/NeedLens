import json
from pathlib import Path

import pytest

from need2code.research.identity import stringify
from need2code.research.legacy_bound import brief_model, experiment_model
from need2code.research.persistence import ResearchError

VECTORS = json.loads(
    Path("migration_baseline/brief-model-vectors.json").read_text("utf-8")
)


@pytest.mark.parametrize("case", VECTORS, ids=lambda c: c["variant"])
def test_original_brief_requests_result_and_rendering(case):
    source, content = case["input"], None
    for call in case["calls"]:
        ctx = brief_model.context(source, content)
        assert stringify(ctx["payload"]) == stringify(call["input"])
        assert ctx["system"] == call["system"] and ctx["schema"] == call["schema"]
        inspected = experiment_model.inspect_response(
            {"content": stringify(call["response"]), "finishReason": "stop"},
            ctx["policy"],
            schema=ctx["schema"],
            strict_keys=True,
            refine_node=lambda v, p, ctx=ctx: brief_model.refinements(ctx, v, p),
        )
        assert inspected == {"data": call["response"]}
        if content is None:
            content = inspected["data"]
    if len(case["calls"]) == 1:
        with pytest.raises(ResearchError) as error:
            brief_model.context(source, content)
        assert error.value.code == case["error"]
        return
    args = (
        source,
        content,
        case["calls"][-1]["response"]["checks"],
        "fixture",
        case["now"],
    )
    if case.get("error"):
        with pytest.raises(ResearchError) as error:
            brief_model.bind(*args)
        assert error.value.code == case["error"]
    else:
        result = brief_model.bind(*args)
        assert stringify(result) == stringify(case["result"]["brief"])
        if "rendered" in case:
            assert brief_model.render(result, source) == case["rendered"]
        else:
            assert case["renderError"]
