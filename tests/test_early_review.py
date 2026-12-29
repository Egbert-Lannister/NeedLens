"""Time-appropriate scope and protected credit tests. These are not accuracy trials."""

from copy import deepcopy

import pytest
from test_frontier_checkpoint import _build, _doc, _plan, _report
from test_reading_priority import plan

from need2code.research import (
    adaptive_reading,
    agent_policy,
    analysis_budget,
    query_planning,
    review_schedule,
)
from need2code.research import (
    delivery_policy as dp,
)
from need2code.research.persistence import ResearchError


def _settings():
    return {
        "orchestration_mode": "agent",
        "agent_runtime": "tools",
        "agent_research": True,
        "agent_parallelism": 3,
        "agent_dispatch": agent_policy.APPROVED_FIRST,
        "agent_delivery_policy": dp.V6_PROTOCOL,
        "agent_reading": dp.FOCUSED,
        "agent_evidence_planning": query_planning.VERSION,
        "agent_review_loop": dp.TEST_LOOP,
        "agent_review_schedule": dp.EARLY_REVIEW,
        "source_ids": ["web"],
    }


def test_frozen_membership_accepts_append_only_and_binds_old_attribution():
    p, receipts = _plan(), _report()
    other = plan("First?", "Do library reminders reduce overdue loans?")["hypotheses"][
        1
    ]
    p["hypotheses"].append(other)
    docs = [_doc("limited", method="python_public_page:builtin")]
    assert adaptive_reading.frontier_checkpoint(p, docs, [], [], receipts) is None
    step = adaptive_reading.frontier_checkpoint(p, docs, [], [], receipts, scoped=True)
    before = _build(p, docs, [step], receipts)
    assert len(before["admittedKeys"]) == 1
    after_docs = deepcopy(docs)
    after_docs[0]["hypothesisIds"].append("h1")
    after = _build(p, after_docs, [step], receipts)
    assert after["rounds"] == before["rounds"]
    assert after["admittedKeys"] == before["admittedKeys"]
    assert after["totalUnits"] == 2
    assert after["materialsHash"] != before["materialsHash"]
    assert analysis_budget.review_original(after, after_docs[0], "h0") == docs[0]
    assert analysis_budget.review_original(after, after_docs[0], "h1") == after_docs[0]
    assert (
        analysis_budget.review_original(
            after, dict(after_docs[0], text="changed"), "h0"
        )["text"]
        == "changed"
    )
    state = agent_policy.initial_state(_settings())
    state["analysisAdmission"] = after
    assert [x["key"] for x in analysis_budget.admitted(state, p, after_docs)] == before[
        "admittedKeys"
    ]
    standard = _settings()
    del standard["agent_review_schedule"]
    with pytest.raises(ResearchError, match="ANALYSIS_ADMISSION_CHANGED"):
        analysis_budget.check_profile(agent_policy.initial_state(standard), after)
    resumed = _build(
        p,
        after_docs,
        [step, {"capacity": 1, "outcomes": [{"roles": [], "claimHash": None}]}],
        receipts,
    )
    # Both links exist on the complete corpus. The same text is still one source.
    full = _build(p, after_docs, [{"capacity": 2, "outcomes": []}], receipts)
    assert [u["hypothesisId"] for u in resumed["units"]] == ["h0", "h1"]
    assert [u["admitted"] for u in resumed["units"]] == [
        u["admitted"] for u in full["units"]
    ]
    assert resumed["rounds"][0] == before["rounds"][0]
    for changed in [
        {"hypothesisIds": ["h1", "h0"]},
        {"hypothesisIds": ["h1"]},
        {"text": "new body"},
        {"url": "https://example.org/another"},
        {"metadata": {"imported": True}},
    ]:
        with pytest.raises(ResearchError, match="ANALYSIS_ADMISSION_CHANGED"):
            _build(p, [{**after_docs[0], **changed}], [step], receipts)


def test_schedule_requires_explicit_approval_and_real_capacity():
    settings = _settings()
    with pytest.raises(ResearchError):
        agent_policy.initial_state({**settings, "agent_review_loop": dp.BODY_LOOP})
    state = agent_policy.initial_state(settings)
    assert dp.enabled(state)
    assert dp.authority(state)["config"]["reviewSchedule"] == dp.EARLY_REVIEW
    costs = {"source_pages": 20, "actions": 18, "model_calls": 11}
    room = {"source_pages": 4, "actions": 10, "model_calls": 40}
    snapshot = review_schedule.headroom(state, costs, room, pending=1, before_read=True)
    assert snapshot["fitsWithoutTransfer"]
    assert not review_schedule.headroom(
        state, costs, room, pending=2, before_read=True
    )["fitsWithoutTransfer"]
    # One spent page never returns on a replan or failed read.
    more = review_schedule.headroom(
        state, dict(costs, source_pages=21), room, pending=1, before_read=False
    )
    assert not more["fitsWithoutTransfer"]
    assert (
        more["followupCost"]["model_calls"]
        == snapshot["followupCost"]["model_calls"] - 3
    )
    state["deliveryPolicy"]["config"].pop("reviewSchedule")
    with pytest.raises(ResearchError, match="DELIVERY_POLICY_CHANGED"):
        dp.enabled(state)


def test_same_question_optional_extraction_never_takes_parallel_slot():
    seed = {"kind": "discover", "intent": "support", "hypothesisIds": ["h1"]}
    assert review_schedule._independent(seed, dict(seed, intent="challenge"))
    assert review_schedule._independent(seed, dict(seed, hypothesisIds=["h2"]))
    assert not review_schedule._independent(seed, dict(seed, kind="extract"))
    assert not review_schedule._independent(seed, dict(seed, intent="context"))
    assert not review_schedule._independent(seed, dict(seed))
