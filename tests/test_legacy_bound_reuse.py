import json
from pathlib import Path

import pytest

from need2code.research.identity import stringify
from need2code.research.legacy_bound import bound_work
from need2code.research.persistence import ResearchError

VECTORS = json.loads(
    Path("migration_baseline/bound-reuse-vectors.json").read_text("utf-8")
)


@pytest.mark.parametrize(
    "case", VECTORS, ids=lambda c: f"{c['variant']}-{c['policies']}"
)
def test_original_confirmed_scope_reuse(case):
    if "error" in case:
        with pytest.raises(ResearchError) as caught:
            bound_work.prepare(case["input"])
        assert caught.value.code == case["error"]
    else:
        assert stringify(bound_work.prepare(case["input"])) == stringify(case["work"])
