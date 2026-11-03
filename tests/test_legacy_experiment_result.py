import json
from pathlib import Path

import pytest

from need2code.research.legacy_bound.experiment_result import parse
from need2code.research.persistence import ResearchError


@pytest.mark.parametrize(
    "case",
    json.loads(
        Path("migration_baseline/experiment-result-vectors.json").read_text("utf-8")
    ),
    ids=lambda c: c["name"],
)
def test_original_result_schema(case):
    if case["ok"]:
        assert parse(case["input"]) == case["result"]
    else:
        with pytest.raises(ResearchError, match="INVALID_INPUT"):
            parse(case["input"])
