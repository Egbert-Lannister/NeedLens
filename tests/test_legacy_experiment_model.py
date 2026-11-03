import json
from pathlib import Path

import pytest

from need2code.research.identity import stringify, text_hash
from need2code.research.legacy_bound import experiment_model as contract

CASES = json.loads(
    Path("migration_baseline/legacy-experiment-vectors.json").read_text("utf-8")
)


@pytest.mark.parametrize(
    "case", CASES, ids=lambda case: case["name"] + "-" + str(case["policy"])
)
def test_original_experiment_request_schema_and_repair_contract(case):
    if case["name"] == "request":
        payload = contract.model_input(case["plan"], case["evaluation"])
        actual = contract.request("fixture", payload, case["policy"])
        assert stringify(actual) == stringify(case["request"])
        assert text_hash(stringify(actual)) == case["requestSha256"]
        identity = case["identity"]
        assert (
            contract.task_key(
                case["state"],
                identity["snapshotId"],
                identity["plan"],
                identity["evaluation"],
            )
            == case["logicalTaskKey"]
        )
    else:
        actual = contract.inspect_response(case["response"], case["policy"])
        assert actual == case["expected"]
        if case["repair"]:
            repair = contract.repair_input(
                case["repair"]["originalInput"], case["response"], actual["failure"]
            )
            assert stringify(repair) == stringify(case["repair"])
