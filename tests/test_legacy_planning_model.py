import json
from pathlib import Path

import pytest

from need2code.research.identity import stringify, text_hash
from need2code.research.legacy_bound import experiment_model, planning_model

VECTORS = json.loads(
    Path("migration_baseline/legacy-planning-vectors.json").read_text("utf-8")
)


@pytest.mark.parametrize(
    "vector", VECTORS, ids=lambda item: item["name"] + str(item["policy"])
)
def test_original_planning_contract(vector):
    if vector["name"] == "collation":
        assert (
            sorted(vector["keys"], key=experiment_model.ascii_key) == vector["expected"]
        )
        return
    if vector["name"] == "schema":
        assert (
            planning_model.inspect(vector["response"], vector["policy"])
            == vector["expected"]
        )
        return
    sequence = planning_model.sequence(
        {
            "target": {"model": "fixture"},
            "policy": vector["policy"],
            "input": vector["input"],
        }
    )
    call = next(sequence)
    for response, expected in zip(vector["responses"], vector["calls"], strict=True):
        assert call["request"] == expected["request"]
        assert text_hash(stringify(call["request"])) == expected["requestSha256"]
        try:
            call = sequence.send(response)
        except StopIteration as finished:
            assert finished.value == vector["expected"]
            break
    else:
        pytest.fail("Original semantic sequence did not complete")
