import json
from pathlib import Path

import pytest

from need2code.core.github_aggregation import aggregate, repo


@pytest.mark.parametrize(
    "case",
    json.loads(
        Path("migration_baseline/github-aggregation-vectors.json").read_text("utf-8")
    ),
    ids=lambda c: c["variant"],
)
def test_original_cross_repository_aggregation(case):
    rows = [
        repo(
            s,
            s["publicComments"],
            json.loads(s["validationInsights"][0]["content"])
            if s["validationInsights"]
            else {},
        )
        for s in case["sources"]
    ]
    assert aggregate(rows) == case["result"]
