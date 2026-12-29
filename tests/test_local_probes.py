"""Local selection and disclosure contracts. These fixtures have no outcome labels."""

import json
from copy import deepcopy
from types import SimpleNamespace

import pytest
from test_agent_actions import TARGET
from test_agent_observation import GROUNDED
from test_allocation import _pair
from test_decision_value import _estimate
from test_gap_search_authority import _commit
from test_query_planning import PAIR, creation_body, creation_url, project_fixture
from test_review_dispatch import _search

from need2code.core.models import ResearchTask, ValidationRun
from need2code.research import (
    adaptive_reading,
    agent_actions,
    agent_policy,
    analysis,
    analysis_budget,
    collection,
    controller,
    inquiries,
    local_probes,
    probe_trace,
    research_loop,
)
from need2code.research import (
    delivery_policy as dp,
)
from need2code.research import (
    query_planning as qp,
)
from need2code.research.identity import stringify
from need2code.research.persistence import ResearchError

project = project_fixture


@pytest.mark.django_db
@pytest.mark.parametrize("version", dp.VALUE_VERSIONS)
def test_extended_review_needs_both_web_options(client, project, version):
    url = creation_url(project)
    page = client.get(url).content
    for name in (b"agent_body_loop", b"agent_review_loop"):
        assert b"checked" not in page.split(name, 1)[1].split(b">", 1)[0]
    req = creation_body(
        agent_runtime="tools",
        agent_research="true",
        agent_delivery_policy=dp.V6_PROTOCOL,
        agent_reading=dp.FOCUSED,
        agent_evidence_planning=qp.VERSION,
        source_ids=["web"],
        execution_mode="foreground",
    )
    for invalid in [
        {"agent_review_loop": version},
        {"agent_body_loop": version},
    ]:
        assert client.post(url, {**req, **invalid}).status_code == 400
    assert (
        client.post(
            url,
            dict(req, agent_review_loop=dp.REVIEW_LOOP, agent_body_loop=version),
        ).status_code
        == 302
    )
    run = ValidationRun.objects.get(projectId=project)
    assert (
        json.loads(run.researchState)["deliveryPolicy"]["config"]["reviewLoop"]
        == version
    )
    assert not ResearchTask.objects.filter(runId=run).exists()


def test_local_open_vocabulary_needs_same_citation_and_registered_question():
    h = {"id": "h", "question": "Is the checksum current?", "evidenceTest": PAIR}
    plan = {"hypotheses": [h]}
    claim = {
        "id": "c",
        "data": {
            "hypothesisId": "h",
            "analysisWorkKey": "u",
            "quoteFidelity": {
                "citations": [
                    {
                        "quoteSpans": [
                            {"text": "The checksum changes after reinsertion."}
                        ]
                    }
                ]
            },
        },
    }
    observation = {
        "ref": "c:0",
        "claimId": "c",
        "role": "context",
        "statement": "Checksum after reinsertion. Unrelated unreleased words.",
    }
    source = {"plan": plan, "claims": [claim], "observations": [observation]}
    normal = adaptive_reading._outcomes(source, ["u"])
    augmented = adaptive_reading._outcomes(source, ["u"], local=True)
    queries = augmented[0]["localSearch"]
    assert local_probes.valid(queries) and "reinsertion" not in stringify(queries)
    assert local_probes.compile_queries(plan, claim, []) == []

    def unit(*passages):
        return {"hypothesis": h, "passages": [{"quote": p} for p in passages]}

    assert not local_probes.match(unit("Checksum", "reinsertion"), queries)
    assert not local_probes.match(unit("Checksum unreleased words"), queries)
    units = {
        "a": unit("Checksum details under inspection"),
        "b": unit("Checksum after reinsertion"),
    }
    original = {
        "scope": "h",
        "key": "a",
        "evidenceId": "i",
        "independentKey": "j",
        "project": False,
        "needed": False,
        "direct": False,
        "counter": False,
        "reason": "r",
        "score": 1,
    }
    sibling = dict(original, key="b")
    fit = SimpleNamespace(
        kind="account",
        terms=set(),
        process=set(),
        practices=set(),
        quality=2,
        detail=0,
        challenge=False,
    )
    args = (original, [original, sibling], units, {"a": fit, "b": fit}, {})
    assert qp.select_window(*args) == original
    assert qp.select_window(*args, queries=queries) == sibling
    sibling["independentKey"] = "different"
    assert qp.select_window(*args, queries=queries) == original
    manifest = {
        "selection": dp.FOCUSED,
        "rounds": [{"keys": ["u"]}],
        "checkpoints": [{}, {"outcomes": augmented}],
    }
    adaptive_reading.verify_history(manifest, source)
    with pytest.raises(ResearchError):
        analysis_budget.check_profile(
            {
                "deliveryPolicy": {
                    "config": {
                        "analysisProfile": dp.FOCUSED,
                        "reviewLoop": dp.REVIEW_LOOP,
                    }
                }
            },
            manifest,
        )
    queries[0]["keys"][0] = "f" * 64
    with pytest.raises(ResearchError):
        adaptive_reading.verify_history(manifest, source)
    del h["evidenceTest"]
    assert adaptive_reading._outcomes(source, ["u"], local=True) == normal


def test_revision_cannot_reuse_the_lifetime_delivery_reserve(monkeypatch):
    state = {
        "agentControl": {"limits": {"model_calls": 100, "actions": 100}},
        "deliveryPolicy": {"config": {"reviewLoop": dp.BODY_LOOP}},
    }
    monkeypatch.setattr(
        dp, "exploration_usage", lambda *_: {"actions": 2, "model_calls": 2}
    )
    monkeypatch.setattr(
        agent_policy, "usage", lambda *_: {"actions": 87, "model_calls": 45}
    )
    step = adaptive_reading.checkpoint(
        None, state, {"hypotheses": [{}], "markets": [{}]}
    )
    assert step["capacity"] == 1


@pytest.mark.django_db
def test_body_only_word_funds_one_cross_url_query_and_returns_to_reading(monkeypatch):
    sentence = "The researchers lost notes when the export failed."
    monkeypatch.setitem(GROUNDED, "support", sentence)
    run, state, ctx, donor = _pair(
        source_pages=4,
        body=sentence
        + " The same researchers said notes were missing from the local view after export.",
    )
    data = ctx["reviewDecision"]
    assert all("failed" not in row["terms"] for row in data["publicTerms"])
    choice = _search(data)
    choice["proposal"]["query"] = "export failed"
    choice.update(
        releaseTask=donor.pk,
        proposedValue=_estimate(70, 95),
        retainedValues=[dict(task=donor.pk, **_estimate(1, 5))],
    )
    research_loop.commit(run, state, ctx, choice)
    state = json.loads(stringify(state))
    batch = state["deliveryPolicy"]["reviewBatches"][0]
    assert (
        batch["status"] == "queued" and batch["transfer"]["basis"] == "same_discovery"
    )
    task = ResearchTask.objects.get(pk=batch["selected"])
    inquiries.authorize_task(run, state, task)
    forged = deepcopy(state)
    forged["deliveryPolicy"]["reviewBatches"][0]["outcomes"][0]["localSearch"][0][
        "keys"
    ][0] = "0" * 64
    with pytest.raises(ResearchError):
        inquiries.authorize_task(run, forged, task)
    module, pending = controller.next_unit(run, state)
    assert module is collection and pending["candidate"]["ref"] == task.pk
    _commit(run, state, "available", "https://docs.archivist.org/export", task=task)
    controller.completed(state, {"agentAction": pending}, {})
    module, pending = controller.next_unit(run, state)
    child = ResearchTask.objects.get(pk=pending["candidate"]["ref"])
    assert module is collection and json.loads(child.spec)["kind"] == "extract"
    item = {
        "sourceId": "web",
        "kind": "article",
        "title": "Researchers export notes",
        "url": json.loads(child.spec)["url"],
        "text": "I exported all my researcher notes. After I cleared the filters the missing notes reappeared in the export.",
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
    module, pending = controller.next_unit(run, state)
    assert module is analysis
    work = agent_actions.prepare(run, state, TARGET, pending["candidate"])
    analysis.authorize(run, state, work)
    assert work["context"]["probeTest"]["falsifier"] == choice["proposal"]["falsifier"]
    trace = probe_trace.project(
        [batch],
        {
            "inputSnapshot": {
                "analysisAdmission": state["analysisAdmission"],
                "observations": [],
            },
            "scopes": [],
        },
    )[0]
    assert (
        trace["admitted"]
        and not trace["reviewed"]
        and trace["transfer"]["spent"] is None
    )
    assert "lead" not in trace["transfer"] and "decisionEffect" not in stringify(trace)


@pytest.mark.django_db
def test_unavailable_preference_does_not_lock_later_batches():
    run, state, ctx, _ = _pair()
    data = ctx["reviewDecision"]
    pending = data["pending"][0]["id"]
    research_loop.commit(
        run,
        state,
        ctx,
        {
            "decision": "prefer",
            "trigger": data["freshRefs"][0],
            "task": pending,
            "reason": "Test the other explanation first.",
        },
    )
    batch = state["deliveryPolicy"]["reviewBatches"][0]
    assert batch["selected"] == pending
    assert not research_loop.advance(run, state, [], dp.exploration_usage(run, state))
    assert batch["status"] == "preference_unavailable" and not batch.get("dispatch")
    assert batch["choice"]["task"] == pending
    assert ResearchTask.objects.get(pk=pending).status == "pending"
