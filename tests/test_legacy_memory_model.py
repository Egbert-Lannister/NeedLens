import json
from pathlib import Path

import pytest

from need2code.research.identity import stringify
from need2code.research.legacy_bound import experiment_model, memory_model

VECTORS = json.loads(
    Path("migration_baseline/legacy-memory-vectors.json").read_text("utf-8")
)


@pytest.mark.parametrize(
    "case", VECTORS, ids=lambda case: f"{case['name']}-{case['policy']}"
)
def test_original_memory_contract(case):
    if case["name"] == "freshness":
        assert (
            memory_model.freshness(case["original"], case["asOf"]) == case["expected"]
        )
    elif case["name"] == "schema":
        result = experiment_model.inspect_response(
            case["response"],
            case["policy"],
            schema=memory_model.CONTRACT["schemas"][
                experiment_model.policy_name(case["policy"])
            ],
        )
        assert json.loads(stringify(result)) == case["expected"]
    else:
        candidates = sorted(
            [
                {**version, "originProjectId": version["document"]["originProjectId"]}
                for version in case["versions"]
            ],
            key=lambda item: experiment_model.ascii_key(item["id"]),
        )
        payload = memory_model.payload(
            "original 中文 notes", case["markets"], case["asOf"], candidates
        )
        assert stringify(payload) == stringify(case["payload"])
        assert stringify(
            memory_model.request("fixture", payload, case["policy"])
        ) == stringify(case["request"])
        assert (
            memory_model.identity(
                "synthetic-owner",
                "synthetic-project",
                "synthetic-run",
                case["policy"],
                payload,
                candidates,
            )
            == case["identity"]
        )
        assert (
            memory_model.selected(
                candidates,
                case["assessments"],
                case["markets"],
                case["policy"],
                case["asOf"],
                case["asOf"],
            )
            == case["result"]
        )
