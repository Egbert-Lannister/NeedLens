"""Local controller and receipt contracts, never a measured provider response."""

import json
from copy import deepcopy

import pytest
from test_agent_actions import TARGET
from test_gap_search_authority import _commit
from test_review_cycle import _approved_review, _review

from need2code.core.models import ResearchTask
from need2code.research import (
    agent_actions,
    agent_policy,
    analysis,
    collection,
    controller,
    inquiries,
    probe_trace,
    research_loop,
    review_decision,
    tool_loop,
)
from need2code.research import (
    delivery_policy as dp,
)
from need2code.research.identity import stringify
from need2code.research.persistence import ResearchError

pytestmark = pytest.mark.django_db


def test_pending_direction_changes_only_within_the_offered_set():
    options = [{"intent": "context"}, {"intent": "support"}, {"intent": "challenge"}]
    for roles, first in [
        ([], 0),
        (["context"], 2),
        (["support"], 2),
        (["oppose"], 1),
        (["oppose", "support"], 0),
    ]:
        result = review_decision.order_pending(options, [{"role": r} for r in roles])
        assert result[0] is options[first] and sorted(map(id, result)) == sorted(
            map(id, options)
        )


def _turn():
    run, state = _approved_review()
    _commit(run, state, "available")
    _review(run, state)
    assert controller.next_unit(run, state) == (controller, None)
    work = controller.prepare(run, state, TARGET)
    assert "agentRuntime" not in tool_loop.prepare(run, state, work, TARGET)
    controller.authorize(run, state, work)
    data = work["context"]["reviewDecision"]
    assert data["publicTerms"], data
    return run, state, work["context"], _search(data)


def _search(data):
    return {
        "decision": "search",
        "trigger": data["freshRefs"][0],
        "reason": "The account lacks a check of the saved record.",
        "proposal": {
            "rival": "Export filters may exclude the record.",
            "expected": "A full export still lacks the record.",
            "contrary": "The full export restores the record.",
            "measurement": "Compare a full and filtered export of a fixed set.",
            "falsifier": "Records are present when filters are cleared.",
            "query": "export refresh",
            "sourceId": "web",
            "intent": "challenge",
        },
    }


def test_new_query_is_bound_to_review_and_followup():
    run, state, ctx, choice = _turn()
    assert controller.validate(stringify(choice), ctx) == choice
    research_loop.commit(run, state, ctx, choice)
    batch = state["deliveryPolicy"]["reviewBatches"][0]
    assert batch["status"] == "queued", batch
    task = ResearchTask.objects.get(pk=batch["selected"])
    inquiries.authorize_task(run, state, task)
    assert choice["proposal"]["rival"] not in task.spec
    assert json.loads(task.spec)["query"] == "export refresh"
    forged = deepcopy(state)
    forged["deliveryPolicy"]["reviewBatches"][0]["choice"]["trigger"] = "other:0"
    with pytest.raises(ResearchError):
        inquiries.authorize_task(run, forged, task)
    module, pending = controller.next_unit(run, state)
    assert module is collection and pending["candidate"]["ref"] == task.pk
    assert controller.next_unit(run, state)[1] == pending
    assert inquiries.derived_count(run) == 1
    _commit(run, state, "available", "https://docs.archivist.org/export", task=task)
    controller.completed(state, {"agentAction": pending}, {})
    child = ResearchTask.objects.get(runId=run, status="pending")
    inquiries.authorize_task(run, state, child)
    assert json.loads(child.spec)["kind"] == "extract"
    module, pending = controller.next_unit(run, state)
    assert module is collection and pending["candidate"]["ref"] == child.pk
    item = {
        "sourceId": "web",
        "kind": "article",
        "title": "Researchers export notes",
        "text": "I exported all my researcher notes. After I cleared the filters the missing notes reappeared in the export.",
        "url": json.loads(child.spec)["url"],
        "language": "en",
        "method": "web",
        "completeness": "full",
        "metadata": {},
    }
    work = collection.prepare(
        run, state, None, selection={"kind": "collect_page", "ref": child.pk}
    )
    collection.authorize(run, state, work)
    collection.commit(
        run,
        state,
        {"status": "available", "coverage": {}, "evidence": [item]},
        work=work,
    )
    controller.completed(state, {"agentAction": pending}, {})
    assert len(batch["returns"]) == 2
    assert batch["returns"][0]["new"] == []
    (new_id,) = batch["returns"][1]["new"]
    module, pending = controller.next_unit(run, state)
    assert module is analysis
    work = agent_actions.prepare(run, state, TARGET, pending["candidate"])
    analysis.authorize(run, state, work)
    assert work["context"]["material"]["id"] == new_id
    assert work["context"]["probeTest"]["rival"] == choice["proposal"]["rival"]
    assert choice["proposal"]["rival"] not in work["request"]["messages"][0]["content"]
    assert "unverifiedPredictions" in work["request"]["messages"][1]["content"]
    unit = work["context"]["work"]
    assert (
        probe_trace.reading_test(run, state, dict(unit, market={"language": "de"}))
        is None
    )
    assert len(state["analysisAdmission"]["rounds"]) == 2
    # A fetched and admitted page is not yet a reviewed finding.
    trace = probe_trace.project(
        [batch],
        {
            "inputSnapshot": {
                "analysisAdmission": state["analysisAdmission"],
                "observations": [],
            },
            "scopes": [],
        },
    )
    assert trace[0]["admitted"] == [new_id] and trace[0]["reviewed"] == []
    assert agent_policy.usage(run, state)["source_pages"] == 0


@pytest.mark.parametrize(
    "case",
    ["without_trigger", "unapproved", "same_explanation", "same_prediction", "spent"],
)
def test_optional_change_never_widens_authority(case):
    run, state, ctx, choice = _turn()
    if case == "without_trigger":
        changed = deepcopy(ctx)
        changed["reviewDecision"]["freshRefs"] = []
        assert controller.validate(stringify(choice), changed) == {
            "decision": "invalid"
        }
        with pytest.raises(ResearchError):
            research_loop.commit(run, state, changed, choice)
        return
    if case == "unapproved":
        choice["proposal"]["query"] = "export secret"
    if case == "same_explanation":
        choice["proposal"]["rival"] = ctx["reviewDecision"]["predictions"]["rival"]
    if case == "same_prediction":
        choice["proposal"]["expected"] = choice["proposal"]["contrary"]
    if case == "spent":
        state["agentControl"]["actionsUsed"] = state["agentControl"]["limits"][
            "actions"
        ]
    research_loop.commit(run, state, ctx, choice)
    batch = state["deliveryPolicy"]["reviewBatches"][0]
    assert batch["selected"] is None
    if case == "unapproved":
        assert batch["choice"] == choice
    assert inquiries.derived_count(run) == 0


def test_loop_disabled_and_revision_cannot_refill_resources():
    with pytest.raises(ResearchError):
        agent_policy.initial_state({"agent_review_loop": dp.REVIEW_LOOP})
    run, state = _approved_review()
    state["agentControl"]["actionsUsed"] = 100
    state["deliveryUsageAtRevision"] = agent_policy.usage(run, state)
    with pytest.raises(ResearchError, match="AGENT_BUDGET_EXHAUSTED"):
        agent_policy.reserve_action(run, state)
    assert not research_loop._fits(
        research_loop._room(
            run,
            {
                **state,
                "deliveryPolicy": {
                    **state["deliveryPolicy"],
                    "progress": {"actionsAtGain": 0, "sourceCallsAtGain": 0},
                },
            },
            dp.exploration_usage(run, state),
        )[1],
        True,
    )
