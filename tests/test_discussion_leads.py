"""Check the scheduling boundary independently of model choices."""

from copy import deepcopy

import pytest
from test_discussion_budget import DISCOVERY, _page, _thread
from test_gap_search_authority import _approved, _commit

from need2code.core.models import ResearchTask
from need2code.research import delivery_policy, discussion_leads, planning_records

PLAN = {
    "targetUsers": "technicians at print shops",
    "hypotheses": [
        {"id": "h1", "question": "Can thermal sensors reduce nozzle failures?"},
        {"id": "h2", "question": "Can cashiers issue receipts?"},
    ],
}
PARENT = {
    "sourceId": "github",
    "query": "thermal sensors nozzle failures",
    "hypothesisIds": ["h1"],
    "intent": "challenge",
}


def _lead(i, title, snippet=""):
    return {
        "sourceId": "github",
        "language": "en",
        "discoveryMethod": "github_search_api",
        "url": f"https://github.com/acme/controls/issues/{i}",
        "title": title,
        "snippet": snippet,
    }


def _selected(*candidates):
    requests = [{"url": c["url"]} for c in candidates]
    frozen = deepcopy(requests)
    ordered, rejects = discussion_leads.prioritize(
        PLAN, PARENT, requests, {"candidates": candidates}
    )
    assert frozen == requests
    assert {x["url"] for x in requests} == {x["url"] for x in ordered}
    return [x["url"] for x in ordered if x["url"] not in rejects]


def test_firsthand_challenge_ahead_of_generic_topic():
    topic = _lead(1, "Thermal sensors overview")
    observation = _lead(
        2, "Thermal nozzle failures", "We observed 12 failures despite sensors"
    )
    unrelated = _lead(
        3, "Receipt failures", "I observed 3 mistakes in a payment system"
    )
    assert _selected(unrelated, topic, observation) == [
        observation["url"],
        topic["url"],
    ]


def test_allow_one_sparse_record_with_actor_and_constraints():
    spec = _lead(
        1, "Technicians design document", "Calibration must precede production."
    )
    extra = _lead(2, "Technicians specification", "Only if enabled")
    unrelated = _lead(3, "Cashiers specification", "Must sign receipts")
    assert _selected(unrelated, spec, extra) == [spec["url"]]
    assert _selected(unrelated) == []
    assert _selected({**unrelated, "url": "https://github.com/acme/controls"}) == [
        "https://github.com/acme/controls"
    ]


@pytest.mark.django_db
@pytest.mark.parametrize("version", ["adaptive-evidence-v17", delivery_policy.FOCUSED])
def test_low_signal_retained_as_deferred_proposal_only_in_new_runs(version):
    run, state = _approved(extra=[DISCOVERY], reading_version=version)
    task = ResearchTask.objects.get(runId=run, spec__contains="github")
    hit = _lead(2, "Graphics card", "Observed a temperature spike after update.")
    _commit(run, state, "available", task=task, candidates=[hit])
    dropped = state["deliveryPolicy"]["deferredProposals"]
    assert bool(dropped) == (version == delivery_policy.FOCUSED)
    assert ResearchTask.objects.filter(
        runId=run, spec__contains=hit["url"]
    ).exists() == (not dropped)
    if dropped:
        assert dropped[0]["reason"] == "low_relevance_discussion"
        assert dropped[0]["spec"]["url"] == hit["url"]


@pytest.mark.django_db
@pytest.mark.parametrize("version", ["adaptive-evidence-v17", delivery_policy.FOCUSED])
def test_ready_record_search_gets_turn_before_more_comments(version):
    run, state, task = _thread(version)
    _page(run, state, task, "We measured 15 library metadata export failures.")
    assert task.status == "pending"
    other = ResearchTask.objects.filter(
        runId=run, status="pending", spec__contains="web"
    ).first()
    choices = [{"kind": "collect_page", "ref": x.pk} for x in (task, other)]
    expected = other if version == delivery_policy.FOCUSED else task
    assert delivery_policy.preferred_source(run, state, choices)["ref"] == expected.pk
    assert delivery_policy.preferred_source(run, state, choices[:1])["ref"] == task.pk


@pytest.mark.parametrize(
    "intent,expected", [("support", True), ("context", False), ("challenge", False)]
)
def test_separate_operational_lead_from_blended_search(intent, expected):
    seed = {
        "id": "p1",
        "marketId": "m1",
        "sourceId": "web",
        "kind": "discover",
        "query": "现场 传感器 复核 误报 记录 操作手册",
        "searchPivot": {
            "focus": "传感器 复核 误报",
            "alternative": "",
            "gapKind": "alternatives",
            "publisher": "",
        },
        "hypothesisIds": ["h1"],
        "intent": intent,
    }
    draft = {"tasks": [deepcopy(seed)]}
    markets = [{"marketId": "m1", "language": "zh"}]
    adaptations = []
    assert not planning_records.propose_records(
        draft, markets, adaptations, workflow_gaps=True
    )
    assert (
        planning_records.propose_records(
            draft, markets, adaptations, workflow_gaps=True, separate_records=True
        )
        == expected
    )
    assert draft["tasks"][0] == seed
    if expected:
        assert draft["tasks"][1]["query"] == "传感器 复核 帮助中心"
        assert draft["tasks"][1]["intent"] == "context"
        assert not planning_records.propose_records(
            draft, markets, adaptations, workflow_gaps=True, separate_records=True
        )
