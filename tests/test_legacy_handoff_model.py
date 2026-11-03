import json
from pathlib import Path

import pytest

from need2code.research.identity import stringify, text_hash
from need2code.research.legacy_bound import experiment_model, handoff_model

BASE = json.loads(
    Path("migration_baseline/legacy-handoff-vectors.json").read_text("utf-8")
)


@pytest.mark.parametrize("index", [0, 1])
def test_bound_handoff_original_requests_schema_and_render(index):
    fixture = BASE["fixture"]
    design, review = [call["data"] for call in BASE["calls"]]
    payload, schema, refine = (
        handoff_model.prepare_design(
            fixture["plan"],
            fixture["evaluation"],
            fixture["evidence"],
            "bounded-narrative-v1",
        )
        if index == 0
        else handoff_model.prepare_review(design)
    )
    call = BASE["calls"][index]
    assert payload == call["input"] and schema == call["schema"]
    assert handoff_model.STRINGS[call["purpose"]] == call["system"]
    for case in call["cases"]:
        assert (
            experiment_model.inspect_response(
                case["response"],
                "bounded-narrative-v1",
                schema=schema,
                strict_keys=True,
                refine=refine,
            )
            == case["expected"]
        )
    assert handoff_model.render(
        fixture["plan"],
        fixture["evaluation"],
        fixture["evidence"],
        design,
        review,
        "bounded-narrative-v1",
    ) == {key: BASE["expected"][key] for key in ("prd", "prompt")}


@pytest.mark.parametrize("index", [0, 1])
def test_original_handoff_logical_identity_and_request_bytes(index):
    vector = BASE["identities"][index]
    state = vector["state"]
    assert (
        json.loads(
            stringify(
                experiment_model.artifact_task_identity(
                    state, "artifacts", vector["supplied"]
                )
            )
        )
        == vector["identity"]
    )
    assert (
        experiment_model.artifact_task_key(state, "artifacts", vector["supplied"])
        == vector["logicalTaskKey"]
    )
    for call, frozen in zip(BASE["calls"], vector["requests"], strict=True):
        request = experiment_model.request(
            "fixture", call["input"], state.get("textPolicy"), system=call["system"]
        )
        assert request == frozen["request"]
        assert text_hash(stringify(request)) == frozen["sha256"]
    assert (
        len(
            experiment_model.artifact_task_key(
                state, "artifacts", {"unverified非ASCIIkey": 1}
            )
        )
        == 64
    )
