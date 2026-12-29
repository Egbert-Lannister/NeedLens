"""Exercise public-phrase binding with synthetic documents and no provider."""

import json
from copy import deepcopy

import pytest
import test_review_cycle
from test_agent_actions import TARGET
from test_body_terms import _reviewed_body
from test_guided_review import decision

from need2code.core.models import ResearchClaimV3, ResearchEvidence, ResearchTask
from need2code.research import (
    agent_policy,
    controller,
    inquiries,
    probe_authority,
    public_phrase,
    research_loop,
    revisit_choice,
)
from need2code.research import delivery_policy as dp
from need2code.research.identity import bound_hash, stringify, text_hash
from need2code.research.persistence import ResearchError

pytestmark = pytest.mark.django_db


def _reviewed_phrase(monkeypatch, phrase):
    create = agent_policy.initial_state
    commit = test_review_cycle.commit_analysis

    def guided(body):
        if body.get("agent_review_loop") == dp.TEST_LOOP:
            body = dict(body, agent_review_schedule=dp.REVISIT_REVIEW)
        return create(body)

    def nominate(run, state, work, reply):
        if work["context"]["phase"] in ("semantic", "fidelity"):
            reply = dict(reply, publicPhrase={"citationIndex": 0, "term": phrase})
        commit(run, state, work, reply)

    monkeypatch.setattr(agent_policy, "initial_state", guided)
    monkeypatch.setattr(test_review_cycle, "commit_analysis", nominate)
    return _reviewed_body(monkeypatch, dp.TEST_LOOP)


@pytest.mark.parametrize(
    "phrase,anchors", [("lost notes", ["export"]), ("lost", ["export", "notes"])]
)
def test_public_phrase_can_be_bound_and_rechecked(monkeypatch, phrase, anchors):
    run, state, root, child, finding = _reviewed_phrase(monkeypatch, phrase)
    claim = json.loads(ResearchClaimV3.objects.get(pk=finding["claimId"]).data)
    spec = json.loads(root.spec)
    # Traversal order and repeated focus words may not change the binding.
    for focus in ("notes export", "export notes export"):
        pivot = dict(spec["searchPivot"], focus=focus)
        assert public_phrase.bound(dict(spec, searchPivot=pivot), claim, 0) == (
            phrase,
            tuple(anchors),
        )
    [entry] = probe_authority.menu(run, state, "h1", "en", "", evidence=[finding])
    [vote] = [t for t in entry["resultTerms"] if t["term"] == phrase]
    assert vote["trigger"] == finding["ref"] and vote["anchors"] == anchors
    [without_trigger] = probe_authority.menu(run, state, "h1", "en", "")
    assert not without_trigger.get("resultTerms")
    proposal = {
        "hypothesis_id": "h1",
        "language": "en",
        "region": "",
        "source_id": "web",
        "intent": "challenge",
        "review_hash": bound_hash(finding),
        "query": "export " + phrase,
        "evidence": [finding],
        "trigger": finding["ref"],
    }
    assert probe_authority.enqueue(run, state, **proposal)[0]
    [entry] = state["deliveryPolicy"]["searchTrail"]
    assert set(entry["inputs"]) == {root.pk, child.pk}
    assert entry["term"] == phrase
    citation = finding["citation"]
    doc = ResearchEvidence.objects.get(pk=citation["evidenceId"])
    seal = [
        public_phrase.PROTOCOL,
        finding["ref"],
        finding["reviewHash"],
        citation,
        text_hash(json.loads(doc.data)["text"]),
        phrase,
    ]
    assert entry["termBinding"] == bound_hash([*seal, anchors])
    with pytest.raises(TypeError, match="Unsupported identity value"):
        bound_hash([*seal, tuple(anchors)])
    probe_authority.verify_term(run, state, entry, finding)
    with pytest.raises(ResearchError, match="DERIVED_QUERY_PROOF_CHANGED"):
        probe_authority.verify_term(
            run, state, dict(entry, termBinding="0" * 64), finding
        )
    with pytest.raises(ResearchError, match="DERIVED_QUERY_PROOF_CHANGED"):
        probe_authority.verify_term(
            run, state, dict(entry, query="researcher " + phrase), finding
        )


def test_recovered_menu_binds_one_search_and_rechecks_the_source(monkeypatch):
    run, state, _, child, finding = _reviewed_phrase(monkeypatch, "lost")
    assert controller.next_unit(run, state) == (controller, None)
    work = controller.prepare(run, state, TARGET)
    context = work["context"]
    data = context["reviewDecision"]
    assert data["freshRefs"] == [finding["ref"]]
    units = revisit_choice.terms(data)
    payload = json.loads(work["request"]["messages"][1]["content"])
    [slot] = payload["publicTerms"]
    assert {
        "id": units.index("lost"),
        "trigger": finding["ref"],
        "with": [units.index("export"), units.index("notes")],
    } in slot["resultTerms"]
    _, raw = decision()
    raw.pop("task")
    raw.update(
        decision="search",
        trigger=finding["ref"],
        proposal=dict(
            raw.pop("test"),
            sourceId="web",
            intent="challenge",
            query=[units.index("export"), units.index("lost")],
        ),
    )
    assert controller.validate(stringify(raw), context) == raw
    run.status = "paused"
    run.researchState = stringify(state)
    run.save(update_fields=["status", "researchState"])
    run.refresh_from_db()
    state = json.loads(run.researchState)
    recovered = controller.prepare(run, state, TARGET)
    assert recovered["context"] == context
    assert recovered["request"] == work["request"]
    assert not inquiries.derived_count(run)
    run.status = "running"
    run.save(update_fields=["status"])
    controller.authorize(run, state, work)
    changed = deepcopy(work)
    [slot] = changed["context"]["reviewDecision"]["publicTerms"]
    [vote] = [item for item in slot["resultTerms"] if item["term"] == "lost"]
    vote["anchors"].reverse()
    with pytest.raises(ResearchError, match="RESEARCH_REVIEW_CHANGED"):
        controller.authorize(run, state, changed)
    research_loop.commit(run, state, context, raw)
    [entry] = state["deliveryPolicy"]["searchTrail"]
    assert entry["query"] == "export lost"
    task = ResearchTask.objects.get(pk=entry["taskId"])
    inquiries.authorize_task(run, state, task)
    # A second commit of the same decision cannot enqueue or bill another task.
    state = json.loads(stringify(state))
    before = agent_policy.usage(run, state)
    with pytest.raises(ResearchError, match="RESEARCH_REVIEW_CHANGED"):
        research_loop.commit(run, state, context, raw)
    assert agent_policy.usage(run, state) == before
    assert inquiries.derived_count(run) == 1
    assert state["deliveryPolicy"]["searchTrail"] == [entry]
    inquiries.authorize_task(run, state, task)
    ResearchTask.objects.filter(pk=child.pk).update(result='{"status":"empty"}')
    with pytest.raises(ResearchError):
        inquiries.authorize_task(run, state, task)
    task.refresh_from_db()
    assert task.status == "pending" and task.attempts == 0
