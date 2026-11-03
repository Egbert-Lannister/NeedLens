import json
from pathlib import Path

import pytest

from need2code.research.identity import stringify
from need2code.research.legacy_bound import bound_transition
from need2code.research.persistence import ResearchError

VECTORS = json.loads(
    Path("migration_baseline/bound-failure-vectors.json").read_text("utf-8")
)


@pytest.mark.parametrize("case", VECTORS)
def test_original_bound_terminal_failure(case):
    if case.get("error"):
        with pytest.raises(ResearchError) as error:
            bound_transition.failed(case["input"], case["work"], case["failure"])
        assert error.value.code == case["error"]
    else:
        result = bound_transition.failed(case["input"], case["work"], case["failure"])
        assert stringify(result) == stringify(case["result"])
