import json
from pathlib import Path

import pytest

from need2code.research.identity import stringify
from need2code.research.legacy_bound import claims_model, experiment_model

VECTORS = json.loads(
    Path("migration_baseline/legacy-claims-vectors.json").read_text("utf-8")
)


@pytest.mark.parametrize(
    "case", VECTORS, ids=lambda c: f"{c['name']}-{c['policy']}-{c['batch']}"
)
def test_original_claim_selection_request_and_diagnostics(case):
    context = claims_model.context(
        case["plan"],
        case["chunks"],
        case["previous"],
        case["corrections"],
        case["policy"],
        case["batch"],
    )
    if case["name"] == "request":
        assert stringify(claims_model.request("fixture", context)) == stringify(
            case["request"]
        )
        assert stringify(claims_model.bind(case["selection"], context)) == stringify(
            case["result"]
        )
    else:
        result = experiment_model.inspect_response(
            case["response"],
            case["policy"],
            schema=context["schema"],
            refine_node=lambda value, path: claims_model.refinements(
                context, value, path
            ),
        )
        assert json.loads(stringify(result)) == case["expected"]
