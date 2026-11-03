import copy
import json
from pathlib import Path

import pytest

from need2code.research.identity import stringify
from need2code.research.legacy_bound import bound_work
from need2code.research.persistence import ResearchError

VECTORS = json.loads(
    Path("migration_baseline/bound-work-vectors.json").read_text("utf-8")
)


@pytest.mark.parametrize("case", VECTORS, ids=lambda c: c["variant"])
def test_original_bound_evaluation_work_and_fingerprint(case):
    assert bound_work.input_fingerprint(case["input"]) == case["fingerprint"]
    work = bound_work.prepare(case["input"])
    assert stringify(work) == stringify(case["work"])
    bound_work.verify(case["input"], work)
    changed = copy.deepcopy(work)
    changed["sequence"] += 1
    with pytest.raises(ResearchError, match="BOUND_EVALUATION_CHECKPOINT_CHANGED"):
        bound_work.verify(case["input"], changed)
