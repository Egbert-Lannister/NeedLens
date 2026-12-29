"""Isolated domain transitions. No provider, charges or outcome labels."""

from copy import deepcopy

import pytest
from test_allocation import _pair
from test_review_dispatch import _search

from need2code.core.models import ResearchTask
from need2code.research import (
    controller,
    decision_value,
    delivery_policy,
    inquiries,
    page_transfer,
    research_loop,
)
from need2code.research.identity import bound_hash, stringify
from need2code.research.persistence import ResearchError


def _estimate(low, high):
    return {
        "low": low,
        "high": high,
        "observation": "Records missing after a full export",
        "decisionEffect": "Would reject the partial export explanation",
    }


def test_compare_uses_all_eligible_alternatives_and_dominant_cost():
    data = {
        "releasable": [
            {"task": "a", "trigger": "one"},
            {"task": "b", "trigger": "one"},
            {"task": "c", "trigger": "two"},
        ],
        "costs": decision_value.costs(
            {"source_pages": 3, "actions": 30, "model_calls": 30}, 2
        ),
    }
    choice = {
        "trigger": "one",
        "proposedValue": _estimate(30, 80),
        "releaseTask": "a",
        "retainedValues": [dict(task="a", **_estimate(1, 10))],
    }

    def assess():
        return decision_value.assess(data, choice)

    assert assess() == "incomplete_comparison"
    choice["retainedValues"].append(dict(task="b", **_estimate(2, 15)))
    choice["releaseTask"] = "b"
    assert assess() == "protect_more_valuable_task"
    choice["releaseTask"] = "a"
    assert assess() == "uncertain_gain"
    choice["proposedValue"]["low"] = 31
    data["costs"]["available"]["model_calls"] = 5
    assert assess() == "reserve"
    data["costs"]["available"]["model_calls"] = 30
    assert assess() is None
    assert choice["releaseHash"] == bound_hash(data["releasable"][0])


@pytest.mark.django_db
@pytest.mark.parametrize(
    "change",
    [
        "accept",
        "ambiguous",
        "over_budget",
        "withhold",
        "invalid",
        "no_review",
        "no_authority",
        "no_release",
    ],
)
def test_cross_url_comparison_cannot_create_or_refund_capacity(change):
    run, state, ctx, donor = _pair(source_pages=3 if change == "over_budget" else 4)
    data = ctx["reviewDecision"]
    choice = _search(data)
    choice["proposal"]["query"] = "export settings Researcher"
    choice.update(
        releaseTask=donor.pk,
        proposedValue=_estimate(75, 95),
        retainedValues=[
            {
                "task": donor.pk,
                "low": 1,
                "high": 5,
                "observation": "Duplicate description of the export workflow",
                "decisionEffect": "Cannot distinguish a filter from an old view",
            }
        ],
    )
    if change == "invalid":
        choice["proposedValue"]["high"] = 60
        assert controller.validate(stringify(choice), ctx) == {"decision": "invalid"}
        return
    if change == "no_release":
        del choice["releaseTask"]
        del choice["retainedValues"]
    if change == "ambiguous":
        choice["proposedValue"]["low"] = 5
    if change == "withhold":
        del choice["retainedValues"]
    if change == "no_authority":
        choice["proposal"]["query"] = "export private account"
    if change == "no_review":
        changed = deepcopy(ctx)
        changed["reviewDecision"]["freshRefs"] = []
        with pytest.raises(ResearchError):
            research_loop.commit(run, state, changed, choice)
        assert not inquiries.derived_count(run)
        return
    assert controller.validate(stringify(choice), ctx) == choice
    research_loop.commit(run, state, ctx, choice)
    donor.refresh_from_db()
    batch = state["deliveryPolicy"]["reviewBatches"][0]
    if change != "accept":
        assert donor.status == "pending" and not batch.get("transfer")
        assert not inquiries.derived_count(run)
        if change != "no_authority":
            assert batch["status"] == {
                "ambiguous": "uncertain_gain",
                "withhold": "incomplete_comparison",
            }.get(change, "reserve")
        return
    assert batch["status"] == "queued", (batch["status"], data["publicTerms"])
    assert page_transfer.retired(state, donor) and not donor.attempts
    assert batch["transfer"]["spent"] is None
    assert batch["transfer"]["released"] == page_transfer.PAGE
    assert len(list(delivery_policy._pending(run, state))) == 2
    receiver = ResearchTask.objects.get(pk=batch["selected"])
    inquiries.authorize_task(run, state, receiver)
    assert controller.next_unit(run, state)[1]["candidate"]["ref"] == receiver.pk
    batch["choice"]["proposedValue"]["low"] = 50
    with pytest.raises(ResearchError):
        inquiries.authorize_task(run, state, receiver)
