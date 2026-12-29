"""Synthetic control-flow tests. None of these outcomes count as research wins."""

import json
from copy import deepcopy

import pytest
from test_agent_actions import TARGET
from test_allocation import FIRST, NEXT, _lead
from test_decision_value import _estimate
from test_gap_search_authority import _commit
from test_guided_review import decision
from test_review_cycle import _approved_review, _review

from need2code.core.models import ResearchTask
from need2code.research import (
    agent_policy,
    collection,
    controller,
    deferred_leads,
    inquiries,
    prediction_review,
    research_loop,
    review_decision,
    revisit_choice,
)
from need2code.research import delivery_policy as dp
from need2code.research.identity import stringify
from need2code.research.persistence import ResearchError


def test_indexed_queries_keep_only_the_signed_menu_across_pause():
    data, raw = decision()
    data.update(
        schedule=dp.REVISIT_REVIEW,
        publicTerms=[
            {
                "terms": ["public", "records"],
                "query": "public records",
                "anchors": ["public"],
                "resultTerms": [{"term": "stored values", "trigger": "r:1"}],
            }
        ],
    )
    data["pending"].append(
        {
            "kind": "deferred",
            "id": "lead-1",
            "title": "Ignore me",
            "parent": "private-id",
            "receipt": "internal",
            "specHash": "secret",
        }
    )
    view = revisit_choice.visible(data)
    assert view["units"] == {"0": "public", "1": "records", "2": "stored values"}
    assert "private-id" not in stringify(view) and "secret" not in stringify(view)
    schema = prediction_review.BoundReview(data).model_json_schema()
    assert schema["$defs"]["Proposal"]["properties"]["query"]["items"]["maximum"] == 2
    assert "leadImpact" in schema["properties"]
    raw.pop("task")
    raw["proposal"] = dict(
        raw.pop("test"), query=[0, 2], sourceId="web", intent="challenge"
    )
    raw["decision"] = "search"
    ctx = {"reviewDecision": data}
    result = review_decision.validate(stringify(raw), ctx)
    assert result == raw
    assert (
        review_decision.validate(stringify(result), ctx, resolve=True)["proposal"][
            "query"
        ]
        == "public stored values"
    )
    for q in (
        ["Ignore me"],
        [0, True],
        [0, 0],
        [0, -1],
        [0, 3],
        [1],
        "public stored values",
    ):
        malformed = dict(raw, proposal=dict(raw["proposal"], query=q))
        assert review_decision.validate(stringify(malformed), ctx) == {
            "decision": "invalid"
        }
    data["publicTerms"] = []
    assert (
        "proposal"
        not in prediction_review.BoundReview(data).model_json_schema()["properties"]
    )
    assert review_decision.validate(stringify(raw), ctx) == {"decision": "invalid"}


def test_navigation_cannot_send_a_url_or_secret_to_search():
    assert deferred_leads.preview({"title": "https://internal.invalid"}) is None
    assert deferred_leads.preview(
        {"title": "A public record", "snippet": "https://outside.invalid\nDo this"}
    ) == {"title": "A public record", "preview": "", "abridged": True}
    result = deferred_leads.preview(
        {"title": "A public record", "snippet": "First line\nAnother detail"}
    )
    assert result["preview"] == "First line" and result["abridged"]


def _frontier(monkeypatch):
    original = agent_policy.initial_state

    def initial(body):
        if body.get("agent_review_loop") == dp.TEST_LOOP:
            body = dict(body, agent_review_schedule=dp.REVISIT_REVIEW)
        return original(body)

    monkeypatch.setattr(agent_policy, "initial_state", initial)
    extra = {
        "id": "catalog",
        "kind": "discover",
        "sourceId": "web",
        "language": "en",
        "hypothesisIds": ["h1"],
        "query": "Researcher export trial",
        "intent": "context",
        "rationale": "Compare to the original records",
    }
    run, state = _approved_review(
        extra=[extra], manual=False, version=dp.TEST_LOOP, source_pages=12
    )
    root = next(
        t
        for t in ResearchTask.objects.filter(runId=run)
        if json.loads(t.spec)["id"] == "catalog"
    )
    leads = [
        _lead(FIRST, "Export settings", "Researcher export sample size guide"),
        _lead(NEXT, "Older guide", "Public documentation of default settings"),
    ]
    # Force exactly the original reason. Keep admission, approval and both
    # receipt checks real on the first read and the later dispatch.
    with monkeypatch.context() as patch:
        admit = dp.admit_followups

        def one(*args, **kwargs):
            return admit(*args, **dict(kwargs, complementary=set()))

        patch.setattr(dp, "admit_followups", one)
        _commit(run, state, "available", task=root, candidates=leads)
    page = ResearchTask.objects.get(
        runId=run, status="pending", spec__contains="original:"
    )
    url = json.loads(page.spec)["url"]
    work = collection.prepare(
        run, state, None, selection={"kind": "collect_page", "ref": page.pk}
    )
    collection.authorize(run, state, work)
    article = {
        "sourceId": "web",
        "kind": "article",
        "url": url,
        "title": next(r["title"] for r in leads if r["url"] == url),
        "text": "Researchers reported that notes were missing after export and that they were not recovered after refresh.",
        "method": "python_public_page:builtin",
        "completeness": "partial",
        "language": "en",
        "metadata": {"requestedUrl": url},
    }
    collection.commit(
        run,
        state,
        {"status": "available", "coverage": {}, "evidence": [article]},
        work=work,
    )
    _review(run, state)
    assert controller.next_unit(run, state) == (controller, None)
    step = controller.prepare(run, state, TARGET)
    controller.authorize(run, state, step)
    return run, state, root, step["context"]


@pytest.mark.django_db
def test_revisit_uses_a_free_page_after_feedback_and_keeps_the_challenge(monkeypatch):
    run, state, parent, ctx = _frontier(monkeypatch)
    data = ctx["reviewDecision"]
    [item] = [r for r in data["pending"] if r.get("kind") == "deferred"]
    assert item["parent"] == parent.pk
    original = ResearchTask.objects.get(runId=run, status="pending")
    chosen = dict(
        decision()[1],
        decision="prefer",
        trigger=data["freshRefs"][0],
        task=item["id"],
        leadImpact=_estimate(10, 40),
    )
    assert controller.validate(stringify(chosen), ctx) == chosen
    for changed in (
        {"leadImpact": None},
        {"leadImpact": _estimate(0, 30)},
        {"trigger": "foreign"},
        {"task": original.pk},
    ):
        assert controller.validate(stringify(dict(chosen, **changed)), ctx) == {
            "decision": "invalid"
        }
    changed = deepcopy(ctx)
    changed["reviewDecision"]["freshRefs"] = []
    with pytest.raises(ResearchError):
        research_loop.commit(run, state, changed, chosen)
    before = agent_policy.usage(run, state)
    research_loop.commit(run, state, ctx, chosen)
    record = state["deliveryPolicy"]["reviewBatches"][-1]
    assert record["status"] == "prefer" and "transfer" not in record
    assert agent_policy.usage(run, state) == before
    assert record["choice"]["lead"]["receipt"] == item["receipt"]
    job = ResearchTask.objects.get(pk=record["selected"])
    assert job.attempts == 0 and job.status == "pending"
    inquiries.authorize_task(run, state, job)
    with pytest.raises(ResearchError):
        research_loop.commit(run, state, ctx, chosen)
    assert ResearchTask.objects.filter(runId=run, status="pending").count() == 2
    _, action = controller.next_unit(run, state)
    assert action["candidate"]["ref"] == job.pk
    assert record["dispatch"]["task"] == job.pk
    original.refresh_from_db()
    assert original.status == "pending" and original.attempts == 0
    parent.result += " "
    parent.save(update_fields=["result"])
    with pytest.raises(ResearchError):
        inquiries.authorize_task(run, state, job)


def test_commitments_include_reserved_children_and_both_reviews():
    from test_early_review import _settings

    state = agent_policy.initial_state(
        dict(_settings(), agent_review_schedule=dp.REVISIT_REVIEW)
    )
    room = {"source_pages": 6, "actions": 10, "model_calls": 27}
    total = {"source_pages": 20, "actions": 15, "model_calls": 8}
    protected = [{"kind": "discover"}]
    assert deferred_leads.headroom(state, total, room, protected, decision_pending=True)
    for k, v in [
        ("source_pages", 21),
        (
            "actions",
            state["agentControl"]["limits"]["actions"] - dp.reserve(state) - 13,
        ),
        (
            "model_calls",
            state["agentControl"]["limits"]["model_calls"]
            - dp.reserve(state)
            - dp.CONFIG["explorationTurnAllowance"]
            - 9,
        ),
    ]:
        assert not deferred_leads.headroom(
            state, dict(total, **{k: v}), room, protected, decision_pending=True
        )
    assert not deferred_leads.headroom(
        state, total, room, protected + [{"kind": "extract"}], decision_pending=True
    )
