import json
from pathlib import Path

import pytest

from need2code.research.identity import stringify
from need2code.research.legacy_bound import experiment_model, replanning_model
from need2code.research.persistence import ResearchError

DATA = json.loads(Path("migration_baseline/replanning-vectors.json").read_text("utf-8"))


@pytest.mark.parametrize("case", DATA["vectors"], ids=lambda c: c["variant"])
def test_original_replanning_request_and_tasks(case):
    ctx = replanning_model.context(case["input"])
    assert len(case["calls"]) == 1
    call = case["calls"][0]
    assert stringify(ctx["payload"]) == stringify(call["input"])
    assert ctx["system"] == call["system"] and ctx["schema"] == call["schema"]
    result = experiment_model.inspect_response(
        {"content": stringify(case["response"]), "finishReason": "stop"},
        ctx["policy"],
        schema=ctx["schema"],
        strict_keys=True,
        refine_node=replanning_model.refinements,
    )
    assert "data" in result
    if case.get("error"):
        with pytest.raises(ResearchError) as error:
            replanning_model.finish(case["input"], result["data"]["tasks"])
        assert error.value.code == case["error"]
    else:
        assert stringify(
            replanning_model.finish(case["input"], result["data"]["tasks"])
        ) == stringify(case["result"]["tasks"])


@pytest.mark.parametrize("case", DATA["discoveryVectors"])
def test_original_discovery_window_scoped_urls(case):
    assert replanning_model.known_urls(case["input"]) == case["knownUrls"]
    assert stringify(replanning_model.discovery(case["input"])) == stringify(
        case["window"]
    )
