"""Constructed observations and choices. These checks never grade the model."""

from copy import deepcopy

import pytest
from test_agent_actions import TARGET
from test_allocation import _pair
from test_decision_value import _estimate
from test_gap_search_authority import _commit
from test_reading_options import _options_pair
from test_review_dispatch import _search

from need2code.core.models import ResearchTask
from need2code.research import (
    adaptive_reading,
    agent_actions,
    analysis,
    analysis_budget,
    controller,
    evaluation,
    inquiries,
    probe_trace,
    research_loop,
)
from need2code.research import (
    delivery_policy as dp,
)
from need2code.research.identity import stringify
from need2code.research.persistence import ResearchError

pytestmark = pytest.mark.django_db


def _update():
    return {
        "compared": "plan",
        "effect": "unresolved",
        "inference": "A missing note could still be hidden by a filter.",
        "boundary": "Only one export was observed, before checking the underlying record.",
        "missing": "Check the saved record with filters cleared on the same export.",
    }


def _reading(data):
    choice = _search(data)
    test = choice.pop("proposal")
    for k in ("query", "sourceId", "intent"):
        test.pop(k)
    first, second = data["readingOptions"]
    return dict(
        choice,
        decision="continue",
        test=test,
        update=_update(),
        reading=[
            dict(id=first["id"], **_estimate(0, 10)),
            dict(id=second["id"], **_estimate(45, 80)),
        ],
    )


def _close(run, state, ctx, choice):
    assert controller.validate(stringify(choice), ctx) == choice
    research_loop.commit(run, state, ctx, choice)
    pending = ResearchTask.objects.get(runId=run, status="pending")
    _, action = controller.next_unit(run, state)
    assert action["candidate"]["ref"] == pending.pk
    _commit(run, state, "blocked", task=pending)
    controller.completed(state, {"agentAction": action}, {})
    dp.advance(run, state)
    assert dp.closure_requested(state)
    return state["analysisAdmission"]


@pytest.mark.parametrize("mode", ["switch", "remove", "uncertain", "focus"])
def test_previews_can_direct_existing_read_without_an_extra_call(mode, monkeypatch):
    import test_reading_options as leads

    monkeypatch.setattr(
        leads,
        "FIRST_TEXT",
        "Research notes for researchers during the current study. The research notes have titles from an existing catalog in the standard archive documentation for this project.",
    )
    sentence = "Researchers recovered all their study notes after a refresh."
    monkeypatch.setattr(
        leads, "SECOND_TEXT", sentence + " Their notes were present in the archive."
    )
    run, state, ctx = _options_pair()
    data = ctx["reviewDecision"]
    choice = _reading(data)
    first, second = data["readingOptions"]
    if mode in ("remove", "focus"):
        choice.pop("reading")
    if mode == "remove":
        choice.pop("test")
    if mode == "uncertain":
        choice["reading"][0]["high"] = 50
    final = _close(run, state, ctx, choice)
    manifest = deepcopy(final)
    analysis_budget.check_profile(state, manifest)
    assert len(manifest["rounds"]) == 2
    row = manifest["rounds"][-1]
    material = next(
        u["evidenceId"] for u in manifest["units"] if u["key"] == row["keys"][0]
    )
    if mode == "focus":
        assert material == first["id"] and row["readTests"][0]["status"] == "focus_only"
        module, pending = controller.next_unit(run, state)
        assert module is analysis
        work = agent_actions.prepare(run, state, TARGET, pending["candidate"])
        analysis.authorize(run, state, work)
        assert work["context"]["probeTest"] == choice["test"]
        return
    if mode != "switch":
        assert material == first["id"] and "readTests" not in row
        return
    assert row["readTests"][0]["status"] == "substituted", row["readTests"]
    assert material == second["id"]
    module, pending = controller.next_unit(run, state)
    assert module is analysis
    work = agent_actions.prepare(run, state, TARGET, pending["candidate"])
    analysis.authorize(run, state, work)
    assert work["context"]["probeTest"] == choice["test"]
    assert "unverifiedPredictions" in work["request"]["messages"][1]["content"]
    changed = deepcopy(state)
    changed["deliveryPolicy"]["reviewBatches"][0]["choice"]["test"]["rival"] = "changed"
    with pytest.raises(ResearchError):
        analysis.authorize(run, changed, work)
    from test_agent_observation import commit_analysis

    from need2code.research import evaluation_audit

    refs = [p["ref"] for p in analysis._registered(work["context"])]
    commit_analysis(
        run,
        state,
        work,
        {
            "claims": [
                {
                    "semanticKey": "restored",
                    "statement": sentence,
                    "stance": "oppose",
                    "passageRefs": refs[:1],
                    "limitations": ["One sample only"],
                    "relation": "new",
                }
            ],
            "reviewedPassageRefs": refs,
            "contribution": "observation",
        },
    )
    controller.completed(state, {"agentAction": pending}, {})
    for kind, fields in [
        (
            "semantic",
            {
                "audienceFit": "not_required",
                "grounding": "explicit",
                "role": "oppose",
                "groundedStatement": sentence,
                "limitationNote": "One sample only",
            },
        ),
        (
            "fidelity",
            {"decision": "passed_direct_oppose_not_required", "witnessIds": ["c0s0"]},
        ),
    ]:
        _, pending = controller.next_unit(run, state)
        assert pending["candidate"]["kind"] == kind
        work = agent_actions.prepare(run, state, TARGET, pending["candidate"])
        assert "probeTest" not in work["context"]
        commit_analysis(
            run,
            state,
            work,
            {
                "citations": [
                    {
                        "citationIndex": 0,
                        "reason": "The notes were recovered.",
                        **fields,
                    }
                ]
            },
        )
        controller.completed(state, {"agentAction": pending}, {})
    source = evaluation.inputs(run, state, reading=True)
    evaluation_audit.verify_claims(source)
    adaptive_reading.verify_history(final, source)
    with pytest.raises(ResearchError):
        adaptive_reading.verify_history(final, dict(source, observations=[]))
    trace = probe_trace.project(
        state["deliveryPolicy"]["reviewBatches"],
        {"inputSnapshot": source, "scopes": []},
    )[0]
    assert trace["guidedOriginals"] == [material]
    assert [o["role"] for o in trace["reviewed"]] == ["oppose"]
    assert not trace["reviewed"][0]["acceptedScope"] and not trace["newOriginals"]
    # Finish any remaining ordinary reading before examining the real draft
    # request. No model or adjudicator reply is imputed for this request.
    adaptive_reading.advance(run, state)
    if not state["analysisAdmission"]["stopReason"]:
        module, pending = controller.next_unit(run, state)
        assert module is analysis
        work = agent_actions.prepare(run, state, TARGET, pending["candidate"])
        assert "probeTest" not in work["context"]
        refs = [p["ref"] for p in analysis._registered(work["context"])]
        commit_analysis(
            run,
            state,
            work,
            {"claims": [], "reviewedPassageRefs": refs, "contribution": "no_finding"},
        )
        controller.completed(state, {"agentAction": pending}, {})
        adaptive_reading.advance(run, state)
    assert state["analysisAdmission"]["stopReason"]
    draft = evaluation.prepare(run, state, TARGET)
    assert {o["role"] for o in draft["context"]["available"]} == {"support", "oppose"}
    message = draft["request"]["messages"][1]["content"]
    assert sentence in message and choice["test"]["rival"] not in message


def test_uncertainty_and_authority_must_survive_model_output():
    run, state, ctx = _options_pair()
    data = ctx["reviewDecision"]
    choice = _reading(data)
    for bad in [
        dict(choice, trigger="unobserved:0"),
        dict(choice, reading=choice["reading"][:1]),
        dict(choice, reading=choice["reading"][:1] * 2),
        dict(choice, update=dict(_update(), effect="conflict")),
        dict(choice, update=dict(_update(), effect="weakens_expected")),
        dict(choice, update=dict(_update(), compared="unknown")),
        dict(choice, test=dict(choice["test"], expected=choice["test"]["contrary"])),
    ]:
        assert controller.validate(stringify(bad), ctx) == {"decision": "invalid"}
    mutated = deepcopy(ctx)
    mutated["reviewDecision"]["readingOptions"][1]["snippet"] = "Switched"
    with pytest.raises(ResearchError):
        research_loop.commit(run, state, mutated, choice)


def test_new_prediction_still_requires_a_real_reserved_page():
    run, state, ctx, donor = _pair(source_pages=4, version=dp.TEST_LOOP)
    data = ctx["reviewDecision"]
    choice = _search(data)
    choice["proposal"]["query"] = "export settings Researcher"
    choice.update(
        update=_update(),
        releaseTask=donor.pk,
        proposedValue=_estimate(70, 90),
        retainedValues=[dict(task=donor.pk, **_estimate(1, 5))],
    )
    research_loop.commit(run, state, ctx, choice)
    batch = state["deliveryPolicy"]["reviewBatches"][0]
    assert batch["status"] == "queued"
    assert batch["transfer"]["spent"] is None
    receiver = ResearchTask.objects.get(pk=batch["selected"])
    inquiries.authorize_task(run, state, receiver)
    assert "localSearch" not in batch["outcomes"][0]


@pytest.mark.parametrize("mode", ["prefer", "uncertain", "unrelated", "ablated"])
def test_pending_siblings_can_be_prioritized_before_either_return(mode):
    run, state, ctx = _options_pair(change="pending")
    data = ctx["reviewDecision"]
    assert not data["readingOptions"]
    first, second = [t for t in data["pending"] if t.get("kind") == "extract"]
    decision = _search(data)
    test = decision.pop("proposal")
    for k in ("query", "sourceId", "intent"):
        test.pop(k)
    decision.update(
        decision="prefer",
        task=second["id"],
        test=test,
        update=_update(),
        pageValues=[
            dict(task=second["id"], **_estimate(50, 75)),
            dict(task=first["id"], **_estimate(0, 15)),
        ],
    )
    if mode == "ablated":
        data["freshRefs"] = []
        with pytest.raises(ResearchError):
            research_loop.commit(run, state, ctx, decision)
        return
    if mode == "uncertain":
        decision["pageValues"][0]["low"] = 5
        assert controller.validate(stringify(decision), ctx) == {"decision": "invalid"}
        return
    assert controller.validate(stringify(decision), ctx) == decision
    research_loop.commit(run, state, ctx, decision)
    batch = state["deliveryPolicy"]["reviewBatches"][0]
    assert not batch.get("transfer") and not batch.get("returns")
    if mode == "unrelated":
        head = {"ref": "protected"}
        assert (
            research_loop.choose(run, state, [head, {"ref": second["id"]}], head)
            == head
        )
        assert not batch["selected"] and not batch.get("dispatch")
        return
    _, action = controller.next_unit(run, state)
    assert action["candidate"]["ref"] == second["id"]
    assert batch["dispatch"]["paused"] == first["id"]
    assert ResearchTask.objects.get(pk=first["id"]).status == "pending"
    assert batch["dispatch"]["before"]["source_pages"] == 0
