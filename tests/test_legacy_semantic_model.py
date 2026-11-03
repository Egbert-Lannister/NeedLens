import json
from pathlib import Path

import pytest

from need2code.research.identity import stringify
from need2code.research.legacy_bound import experiment_model, semantic_model

VECTORS = json.loads(
    Path("migration_baseline/legacy-semantic-vectors.json").read_text("utf-8")
)


@pytest.mark.parametrize("case", VECTORS, ids=lambda c: c["name"])
def test_original_semantic_review_contract(case):
    source = case["input"]
    if case["name"].startswith("units") or case["name"] == "request":
        assert json.loads(stringify(semantic_model.units(source))) == case["units"]
        assert json.loads(stringify(semantic_model.select(source))) == case["selected"]
    if case["name"] == "request":
        ctx = semantic_model.context(source)
        assert stringify(semantic_model.request("fixture", ctx)) == stringify(
            case["request"]
        )
        assert (
            semantic_model.bind(source, ctx, case["selection"], "fixture", case["now"])
            == case["result"]["claims"]
        )
    elif case["name"] == "schema":
        ctx = semantic_model.context(source)
        result = experiment_model.inspect_response(
            case["response"],
            source.get("textPolicy"),
            strict_keys=True,
            schema=ctx["schema"],
            refine_node=lambda value, path: semantic_model.refinements(
                ctx, value, path
            ),
        )
        assert json.loads(stringify(result)) == case["expected"]
