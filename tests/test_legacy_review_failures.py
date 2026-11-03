import json
from pathlib import Path

import pytest

from need2code.research.legacy_bound import (
    fidelity_model,
    review_sequence,
    semantic_model,
)

VECTORS = json.loads(
    Path("migration_baseline/legacy-review-failure-vectors.json").read_text("utf-8")
)


@pytest.mark.parametrize("case", VECTORS, ids=lambda c: c["kind"] + "-" + c["variant"])
def test_original_terminal_failure_binding_and_scope(case):
    model = fidelity_model if case["kind"] == "fidelity" else semantic_model
    ctx = model.context(case["input"])
    result = review_sequence.bind_failure(
        case["input"], ctx, case["failure"], case["now"], case["kind"] == "fidelity"
    )
    assert result == case["result"]["claims"]
    units = semantic_model.units(case["changed"])
    assert [model.current_failure(u, case["changed"]) for u in units] == case["current"]
