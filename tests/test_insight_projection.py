import json
from pathlib import Path

import pytest

from need2code.research import insight_projection
from need2code.research.identity import stringify


@pytest.mark.parametrize(
    "case",
    json.loads(
        Path("migration_baseline/insight-projection-vectors.json").read_text("utf-8")
    ),
    ids=lambda c: c["variant"],
)
def test_original_citation_context_and_revision_difference(case):
    result = {
        "conclusions": insight_projection.conclusions(
            case["evaluation"], case["evidence"]
        ),
        "comparison": insight_projection.comparison(
            case["snapshots"], case["revisions"]
        ),
    }
    assert stringify(result) == stringify(case["result"])
