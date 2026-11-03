import json
from pathlib import Path

import pytest

from need2code.research.identity import stringify
from need2code.research.legacy_bound import bound_model, bound_tasks, experiment_model
from need2code.research.legacy_experiment_execution import InvalidResponse

VECTORS = json.loads(
    Path("migration_baseline/bound-model-vectors.json").read_text("utf-8")
)


@pytest.mark.parametrize("case", VECTORS, ids=lambda c: c["variant"])
def test_original_registered_qualification_repair(case):
    ctx = bound_tasks.context(case["input"], case["work"])
    work = {
        "context": ctx,
        "request": bound_tasks.request("fixture", ctx),
        "target": {"model": "fixture"},
    }
    sequence = bound_model.sequence(work)
    descriptor = next(sequence)
    for i, call in enumerate(case["calls"]):
        assert descriptor["purpose"] == call["purpose"]
        expected = experiment_model.request(
            "fixture", call["input"], ctx["policy"], system=call["system"]
        )
        assert stringify(descriptor["request"]) == stringify(expected)
        response = {**call["response"], "usage": {"completion_tokens": 17}}
        try:
            outcome = bound_model.validate(response, work, descriptor)
            assert stringify({"data": outcome["data"]}) == stringify(call["inspection"])
        except InvalidResponse as error:
            outcome = error
            assert stringify({"failure": error.diagnostic}) == stringify(
                call["inspection"]
            )
        try:
            descriptor = sequence.send(outcome)
        except StopIteration as done:
            assert i == len(case["calls"]) - 1
            if "result" in case:
                assert stringify(done.value) == stringify(
                    {k: v for k, v in case["result"].items() if k != "usage"}
                )
            else:
                assert stringify(done.value) == stringify(
                    {"terminalFailure": case["error"]}
                )
            return
    pytest.fail("Python requested an additional physical call")
