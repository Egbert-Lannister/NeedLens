import json
from pathlib import Path

import pytest

from need2code.research.identity import stringify
from need2code.research.legacy_bound import progress
from need2code.research.persistence import ResearchError

VECTORS = json.loads(
    Path("migration_baseline/information-progress-vectors.json").read_text("utf-8")
)


@pytest.mark.parametrize("case", VECTORS["vectors"], ids=lambda c: c["variant"])
def test_original_information_progress(case):
    assert stringify(progress.fact_units(case["input"])) == stringify(case["units"])
    assert (
        progress.milestones(case["evaluation"], case["gaps"], case["input"]["evidence"])
        == case["milestones"]
    )
    args = (
        case["state"],
        case["current"],
        case["milestones"],
        case["hasPrior"],
        case["scopes"],
    )
    if case.get("error"):
        with pytest.raises(ResearchError):
            progress.advance(*args)
    else:
        assert stringify(progress.advance(*args)) == stringify(case["expected"])


@pytest.mark.parametrize("case", VECTORS["facts"])
def test_original_append_only_overlapping_fact_credits(case):
    assert progress.facts(case["prior"], case["units"]) == case["expected"]
