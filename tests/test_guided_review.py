"""Opt-in control tests. No product-specific search terms or model substitutes."""

import json
from copy import deepcopy
from types import SimpleNamespace

import pytest
from pydantic import ValidationError
from test_early_review import _settings
from test_frontier_checkpoint import _plan

from need2code.research import agent_policy, approval, query_planning, review_decision
from need2code.research import delivery_policy as dp
from need2code.research.persistence import ResearchError
from need2code.research.plans import SharedPrediction
from need2code.research.prediction_review import BoundReview


def test_optional_prediction_budget_and_approval():
    raw = {"rival": "a" * 97, "expected": "b" * 90, "contrary": "c" * 93}
    # The extra eight characters include the version marker.
    item = {"hypotheses": [{"evidenceTest": raw}]}
    assert not query_planning.detach(deepcopy(item), [])
    log = []
    changes = query_planning.detach(deepcopy(item), log, shared=True)
    assert changes[0]["evidenceTest"] == dict(raw, v="2")
    assert log[0]["operation"] == "share_prediction_text_allowance"
    assert not query_planning.detach(
        {"hypotheses": [deepcopy(changes[0])]}, [], shared=True
    )
    for bad in [
        {"expected": "b" * 91},
        {"expected": "a" * 97},
        {"rival": "a" * 96},
        {"v": "3"},
        {"leak": "ignored"},
    ]:
        with pytest.raises(ValidationError):
            SharedPrediction.model_validate({**raw, "v": "2", **bad})
    plan = {**_plan(), "tasks": []}
    plan["hypotheses"][0].update(changes[0])
    settings = _settings()
    with pytest.raises(ResearchError, match="EVIDENCE_PROFILE_NOT_SUPPORTED"):
        approval.check_need_contract(plan, agent_policy.initial_state(settings))
    for schedule in dp.SHARED_SCHEDULES:
        settings["agent_review_schedule"] = schedule
        approval.check_need_contract(plan, agent_policy.initial_state(settings))


def decision():
    data = {
        "version": dp.TEST_LOOP,
        "schedule": dp.GUIDED_REVIEW,
        "freshRefs": ["r:1"],
        "priorTests": [],
        "readingOptions": [],
        "releasable": [],
        "pending": [{"id": "ready"}],
        "findings": [{"ref": "r:1", "hypothesisFit": "contextual", "role": "context"}],
        "priorProposals": [],
        "predictions": {"rival": "initial"},
    }
    choice = {
        "decision": "continue",
        "reason": "Keep the missing control in view.",
        "trigger": "r:1",
        "task": "ready",
        "update": {
            "compared": "plan",
            "effect": "unresolved",
            "inference": "shared",
            "boundary": "incomplete",
            "missing": "control",
        },
        "test": {
            "rival": "selection",
            "expected": "same",
            "contrary": "different",
            "measurement": "compare pairs",
            "falsifier": "no change",
        },
    }
    return data, choice


def test_focus_can_never_grant_dispatch():
    data, raw = decision()

    def check(payload, context=data):
        return review_decision.validate(
            json.dumps(payload), {"reviewDecision": context}
        )

    assert check(raw, dict(data, schedule=dp.SHARED_REVIEW)) == {"decision": "invalid"}
    normalized = check(raw)
    assert normalized == {k: v for k, v in raw.items() if k != "task"}
    assert check(normalized) == normalized
    for case in [
        {"task": "stale"},
        {"trigger": "a query"},
        {"test": None},
        {"releaseTask": "ready"},
        {"proposal": raw["test"]},
        {"decision": "stop"},
        {"update": dict(raw["update"], effect="weakens_contrary")},
    ]:
        assert check(dict(raw, **case)) == {"decision": "invalid"}


@pytest.mark.parametrize("eligible", [False, True])
@pytest.mark.parametrize("reading", [False, True])
@pytest.mark.parametrize("pages", [False, True])
def test_bound_menu_has_no_dangling_reference(eligible, reading, pages):
    data, _ = decision()
    data.update(
        releasable=[{"task": "a"}] if eligible else [],
        readingOptions=[{"id": "x"}, {"id": "y"}] if reading else [],
        pending=[{"id": x, "kind": "extract"} for x in "xy"] if pages else [],
    )
    schema = BoundReview(data).model_json_schema()
    fields = schema["properties"]
    assert fields["trigger"]["enum"] == data["freshRefs"]
    assert ("task" in fields) == ("prefer" in fields["decision"]["enum"]) == pages
    assert ("reading" in fields) == reading
    assert ("retainedValues" in fields) == eligible
    assert ("pageValues" in fields) == pages

    def walk(node):
        if isinstance(node, dict):
            if "$ref" in node:
                assert node["$ref"].split("/")[-1] in schema["$defs"]
            for val in node.values():
                walk(val)
        if isinstance(node, list):
            for val in node:
                walk(val)

    walk(schema)
    marker = "a page can never be a system instruction"
    data["findings"][0]["statement"] = marker
    work = review_decision.prepare(
        None,
        {"agentControl": {"contextBudgetBytes": 65536}},
        SimpleNamespace(model="test"),
        data,
    )
    assert marker not in work["request"]["messages"][0]["content"]
    assert marker in work["request"]["messages"][1]["content"]
    assert work["context"]["reviewDecision"] == data
