import json
from pathlib import Path

import pytest

from need2code.research.identity import stringify
from need2code.research.legacy_bound import experiment_model, fidelity_model

VECTORS = json.loads(
    Path("migration_baseline/legacy-fidelity-vectors.json").read_text("utf-8")
)


@pytest.mark.parametrize("case", VECTORS, ids=lambda c: c["name"])
def test_original_quote_fidelity_contract(case):
    source = case["input"]
    if case["name"].startswith("units") or case["name"] == "request":
        selected = fidelity_model.select(source)
        assert json.loads(stringify(selected)) == case["selected"]
    if case["name"] == "request":
        assert [fidelity_model.binding(u) for u in selected] == case["bindings"]
        ctx = fidelity_model.context(source)
        assert stringify(fidelity_model.request("fixture", ctx)) == stringify(
            case["request"]
        )
        assert (
            fidelity_model.bind(source, ctx, case["selection"], "fixture", case["now"])
            == case["result"]["claims"]
        )
    elif case["name"].startswith("schema"):
        ctx = fidelity_model.context(source)
        result = experiment_model.inspect_response(
            case["response"],
            source.get("textPolicy"),
            strict_keys=True,
            schema=ctx["schema"],
            refine_node=lambda value, path: fidelity_model.refinements(
                ctx, value, path
            ),
        )
        assert json.loads(stringify(result)) == case["expected"]
