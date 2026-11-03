import json
from pathlib import Path

import pytest

from need2code.research.identity import stringify
from need2code.research.legacy_bound import revision
from need2code.research.persistence import ResearchError

DATA = json.loads(Path("migration_baseline/revision-vectors.json").read_text("utf-8"))


@pytest.mark.parametrize("case", DATA["evaluations"], ids=lambda c: c["variant"])
def test_original_narrative_remap_preserves_quotes_and_removes_old_seal(case):
    result, invalid = revision.evaluation(case["input"], dict(case["mapping"]))
    assert stringify(result) == stringify(case["result"])
    assert invalid == case["invalid"]


@pytest.mark.parametrize("case", DATA["transfers"], ids=lambda c: c["variant"])
def test_original_analysis_completion_transfer(case):
    args = (case["previous"], case["next"], dict(case["mapping"]))
    if case.get("error"):
        with pytest.raises(ResearchError):
            revision.analysis_completions(*args)
    else:
        assert stringify(revision.analysis_completions(*args)) == stringify(
            case["result"]
        )
