"""Isolated domain fixture. No source calls, provider replies or quality labels."""

import json
from copy import deepcopy

import pytest
from test_agent_actions import TARGET
from test_gap_search_authority import _commit
from test_review_cycle import _approved_review, _review
from test_review_dispatch import _search

from need2code.core.models import AgentStep, ResearchTask
from need2code.research import (
    agent_policy,
    collection,
    controller,
    delivery_policy,
    inquiries,
    page_transfer,
    research_loop,
)
from need2code.research.identity import stringify
from need2code.research.persistence import ResearchError

pytestmark = pytest.mark.django_db
PUBLIC = "https://docs.archivist.org/guide"
REQUESTED = "https://docs.archivist.org/export-guide"
TITLE = "Export settings"


def _setup(*, intent="context", start=False):
    extra = {
        "id": "also",
        "kind": "discover",
        "sourceId": "web",
        "hypothesisIds": ["h1"],
        "language": "en",
        "query": "Researcher exports catalog",
        "intent": intent,
        "rationale": "Check the publishing record",
    }
    run, state = _approved_review(extra=[extra], manual=False, source_pages=3)
    roots = {
        json.loads(r.spec)["id"]: r for r in ResearchTask.objects.filter(runId=run)
    }
    first, second = roots["exports"], roots["also"]
    for root, url in [(first, REQUESTED), (second, PUBLIC)]:
        _commit(
            run,
            state,
            "available",
            task=root,
            candidates=[{"url": url, "sourceId": "web", "title": TITLE}],
        )
    extracts = {
        json.loads(t.spec)["url"]: t
        for t in ResearchTask.objects.filter(runId=run, status="pending")
    }
    assert len(extracts) == 2
    task, donor = extracts[REQUESTED], extracts[PUBLIC]
    if start:
        donor.attempts = 1
        donor.save()
    work = collection.prepare(
        run, state, None, selection={"kind": "collect_page", "ref": task.pk}
    )
    collection.authorize(run, state, work)
    article = {
        "sourceId": "web",
        "kind": "article",
        "url": PUBLIC,
        "title": TITLE,
        "text": "# Export settings\nSome synthetic researchers lose notes. The researchers reported that the notes were missing after export and that they were not recovered after refresh.",
        "method": "python_public_page:builtin",
        "completeness": "partial",
        "language": "en",
        "metadata": {"requestedUrl": REQUESTED},
    }
    collection.commit(
        run,
        state,
        {"status": "available", "coverage": {}, "evidence": [article]},
        work=work,
    )
    _review(run, state)
    assert controller.next_unit(run, state) == (controller, None)
    work = controller.prepare(run, state, TARGET)
    controller.authorize(run, state, work)
    ctx = work["context"]
    data = ctx["reviewDecision"]
    choice = _search(data)
    choice["proposal"]["query"] = "export settings notes"
    choice["reason"] = (
        "This page has already been reviewed. Look for the settings under which export retains omitted notes."
    )
    choice["releaseTask"] = donor.pk
    return run, state, ctx, choice, donor


@pytest.mark.parametrize(
    "change",
    ["neither", "no_evidence", "no_release", "bad_query", "challenge", "started"],
)
def test_one_unspent_slot_funds_a_new_concept_only_after_review(change):
    run, state, ctx, choice, donor = _setup(
        intent="challenge" if change == "challenge" else "context",
        start=change == "started",
    )
    data = ctx["reviewDecision"]
    assert not any("settings" in row["terms"] for row in data["publicTerms"])
    if change in ("challenge", "started"):
        assert not data["releasable"]
        assert controller.validate(stringify(choice), ctx) == {"decision": "invalid"}
        return
    assert [t["task"] for t in data["releasable"]] == [donor.pk]
    if change == "no_evidence":
        altered = deepcopy(ctx)
        altered["reviewDecision"]["freshRefs"] = []
        assert controller.validate(stringify(choice), altered) == {
            "decision": "invalid"
        }
        with pytest.raises(ResearchError):
            research_loop.commit(run, state, altered, choice)
        assert not inquiries.derived_count(run)
        return
    if change == "no_release":
        del choice["releaseTask"]
    if change == "bad_query":
        choice["proposal"]["query"] = "export private account"
    before = agent_policy.usage(run, state)
    step = AgentStep.objects.create(
        runId=run,
        sequence=501,
        stage="executing",
        tool="agent_decision",
        input=stringify({"purpose": "agent_decision", "context": ctx}),
    )
    state["foregroundWork"] = {"stepId": step.pk}
    controller.commit(run, state, controller.validate(stringify(choice), ctx))
    state.pop("foregroundWork")
    donor.refresh_from_db()
    batch = state["deliveryPolicy"]["reviewBatches"][0]
    assert agent_policy.usage(run, state) == before
    assert len(list(delivery_policy._pending(run, state))) == 1
    if change in ("no_release", "bad_query"):
        assert donor.status == "pending" and not batch.get("transfer")
        assert not inquiries.derived_count(run)
        if change == "no_release":
            assert batch["status"] == "reserve"
        else:
            assert batch["status"] != "reserve"
        return
    assert any(
        t["term"] == "export settings"
        for row in data["publicTerms"]
        for t in row.get("resultTerms", [])
    ), data
    assert (
        donor.attempts == 0
        and donor.result is None
        and page_transfer.retired(state, donor)
    )
    assert batch["transfer"]["released"] == {
        "actions": 1,
        "source_pages": 1,
        "model_calls": 0,
    }
    task = ResearchTask.objects.get(pk=batch["transfer"]["receiver"])
    assert task.pk == batch["selected"]
    assert json.loads(task.spec)["query"] == "export settings notes"
    inquiries.authorize_task(run, state, task)
    assert controller.next_unit(run, state)[1]["candidate"]["ref"] == task.pk
    with pytest.raises(ResearchError):
        research_loop.commit(run, state, ctx, choice)
    assert inquiries.derived_count(run) == 1
    with pytest.raises(ResearchError):
        collection.prepare(
            run, state, None, selection={"kind": "collect_page", "ref": donor.pk}
        )
    _commit(run, state, "empty", task=task)
    assert batch["returns"][0]["task"] == task.pk
    assert batch["returns"][0]["new"] == []
    # A committed test page with no physical ledger entry cannot prove spend.
    assert batch["returns"][0]["after"]["source_pages"] == 0
    assert batch["transfer"]["spent"] is None
    controller.completed(
        state, {"agentAction": state["agentControl"]["pendingAction"]}, {}
    )
    delivery_policy.advance(run, state)
    assert delivery_policy.closure_requested(state)
    assert not ResearchTask.objects.filter(runId=run, status="pending").exists()
