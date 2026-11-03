import json
from pathlib import Path

import pytest

from need2code.research.identity import stringify
from need2code.research.legacy_bound import analysis_scope

VECTORS = json.loads(
    Path("migration_baseline/analysis-scope-vectors.json").read_text("utf-8")
)


@pytest.mark.parametrize(
    "case",
    VECTORS,
    ids=lambda c: c["variant"] + str(c["input"].get("scopeBatchPolicy")),
)
def test_original_analysis_scope_and_completion_provenance(case):
    inputs = case["input"]
    works = analysis_scope.select(inputs)
    assert stringify(works) == stringify(case["works"])
    chunks = analysis_scope.prepare_chunks(works, inputs.get("scopeBatchPolicy"))
    assert stringify(chunks) == stringify(case["chunks"])
    assert stringify(analysis_scope.passages(chunks)) == stringify(case["passages"])
    assert [
        analysis_scope.register(item, works, []) for item in inputs["evidence"]
    ] == case["empty"]
    assert [
        analysis_scope.register(item, works, case["claims"])
        for item in inputs["evidence"]
    ] == case["claimed"]
