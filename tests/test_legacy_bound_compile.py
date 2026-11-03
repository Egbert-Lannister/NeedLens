import json
from pathlib import Path

import pytest

from need2code.research.identity import stringify
from need2code.research.legacy_bound.compile import compile_evaluation

VECTORS = [
    v
    for v in json.loads(
        Path("migration_baseline/bound-transition-vectors.json").read_text("utf-8")
    )
    if "evaluation" in v["result"]
]


@pytest.mark.parametrize("case", VECTORS)
def test_original_bound_compilation_and_seals(case):
    result = compile_evaluation(case["input"], case["result"]["work"])
    assert stringify(result) == stringify(
        {key: value for key, value in case["result"].items() if key != "work"}
    )
