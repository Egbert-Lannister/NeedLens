"""Wire replay and conservative disposition of the R9 meeting draft."""

import json
from copy import deepcopy
from dataclasses import replace
from pathlib import Path

import pytest
from test_agent_actions import TARGET
from test_analysis_admission import admitted_run, extract_all
from test_domain_response_repair import domain as domain_fixture
from test_gap_evidence_choices import draft_reply, review_reply
from test_investigation_evaluation import commit as compile_evaluation
from test_tool_turn_repair import TARGET as MODEL_TARGET
from test_tool_turn_repair import model

from need2code.core import models
from need2code.research import (
    analysis_budget,
    delivery_policy,
    domain_response_repair,
    evaluation,
    quality_runs,
)
from need2code.research.identity import bound_hash, stringify
from need2code.research.persistence import ResearchError


@pytest.fixture
def meeting():
    fixture = json.loads(
        (Path(__file__).parent / "fixtures" / "r9-meeting-draft.json").read_text(
            encoding="utf-8"
        )
    )
    assert (
        bound_hash(fixture["response"])
        == fixture["responseSha256"]
        == "8244072b8a94d4c47010f33afae60b9f5f1f944532486c0d67ad46d242280516"
    )
    context = {
        "phase": "draft",
        "gaps": [
            {"kind": kind, "id": ident} for kind, ident in fixture["gapIds"].items()
        ],
        "available": fixture["observations"],
        "analysisAdmission": {"deliveryContract": "research-delivery-v5"},
        "inputs": {
            "plan": fixture["plan"],
            "evidence": [],
            "analysisAdmission": {"optionalFailureReport": {}},
        },
    }
    return context, fixture["response"]["content"]


def test_original_meeting_response_rejects_only_the_unsubstantiated_proposal(meeting):
    context, raw = meeting
    old = {**context, "analysisAdmission": {"deliveryContract": "research-delivery-v4"}}
    with pytest.raises(ResearchError, match="EVALUATION_UNGROUNDED_ANSWER"):
        evaluation.validate(raw, old)
    result = evaluation.validate(raw, context)
    assert evaluation.validate_canonical(result, context) == result
    judgments = {
        g["kind"]: j for g, j in zip(context["gaps"], result["judgments"], strict=True)
    }
    alternatives = judgments["alternatives"]
    assert (
        alternatives["proposalStatus"],
        alternatives["status"],
        alternatives["admissionReason"],
    ) == ("answered", "open", "missing_directional_evidence")
    assert len(alternatives["observationRefs"]) == 6
    assert len(result["consideredRefs"]) == 13
    assert all(
        j["admissionReason"] == "retained"
        for k, j in judgments.items()
        if k != "alternatives"
    )
    assert judgments["payment_behavior"]["status"] == "user_required"
    for changed in (
        {"status": "answered"},
        {"admissionReason": "retained"},
        {"proposalStatus": "open"},
    ):
        invalid = deepcopy(result)
        next(
            j for j in invalid["judgments"] if j["gapId"] == alternatives["gapId"]
        ).update(changed)
        with pytest.raises(ResearchError, match="EVALUATION_ADJUDICATION_CHANGED"):
            evaluation.validate_canonical(invalid, context)
    with pytest.raises(ResearchError, match="INVALID_EVALUATION_OUTPUT"):
        evaluation.validate_canonical(result, old)


def test_counterproposal_needs_opposition_and_sufficient_question_needs_independent_review(
    meeting,
):
    context, raw = meeting
    wire = json.loads(raw)
    wire["gapStatus"]["counterevidence"] = "answered"
    wire["evidenceUse"]["e1"]["gaps"].append("alternatives")
    context["available"][0]["role"] = "support"
    result = evaluation.validate(stringify(wire), context)
    judgments = {
        g["kind"]: j for g, j in zip(context["gaps"], result["judgments"], strict=True)
    }
    assert (
        judgments["counterevidence"]["admissionReason"],
        judgments["counterevidence"]["status"],
    ) == ("missing_opposing_evidence", "open")
    assert (
        judgments["alternatives"]["admissionReason"],
        judgments["alternatives"]["status"],
    ) == ("retained", "answered")
    assert "review" not in result and all(
        "verdict" not in j for j in result["judgments"]
    )
    context["available"][0]["role"] = "oppose"
    updated = evaluation.validate(stringify(wire), context)
    assert (
        next(
            j
            for j in updated["judgments"]
            if j["gapId"] == judgments["counterevidence"]["gapId"]
        )["status"]
        == "answered"
    )


def test_option_selection_repair_never_assigns_a_default_or_invents_an_option(meeting):
    context, raw = meeting
    wire = json.loads(raw)
    wire["optionId"] = "invented-option"
    work = {"purpose": "research_evaluation_draft", "context": context}
    with pytest.raises(ResearchError, match="DECISION_OPTION_CHANGED"):
        evaluation.validate(stringify(wire), context)
    diag = domain_response_repair._diagnostic(work, stringify(wire))
    assert diag["code"] == "DECISION_OPTION_CHANGED" and not diag["action_executed"]
    assert diag["expected"] == [
        o["id"] for o in context["inputs"]["plan"]["decisionFrame"]["options"]
    ]
    assert domain_response_repair._diagnostic(work, raw) is None
    context["analysisAdmission"]["deliveryContract"] = "research-delivery-v4"
    wire["gapStatus"]["alternatives"] = "open"
    assert domain_response_repair._diagnostic(work, stringify(wire)) is None


@pytest.mark.django_db(transaction=True)
def test_v5_invalid_option_has_one_ledgered_choice_correction(monkeypatch, meeting):
    s = domain_fixture.__wrapped__(monkeypatch)()
    context, raw = meeting
    context["analysisAdmission"].update(s.work["context"]["analysisAdmission"])
    context["domainResponseRepair"] = domain_response_repair.PROTOCOL
    s.work.update(context=context, purpose="research_evaluation_draft")
    s.call = replace(s.call, purpose=s.work["purpose"])
    invalid = json.loads(raw)
    invalid["optionId"] = "unregistered"
    requests = model(monkeypatch, [stringify(invalid), raw])

    def execute():
        return domain_response_repair.execute(
            s.call,
            s.work["request"],
            target=MODEL_TARGET,
            validate=lambda reply: evaluation.validate(reply, context),
        )

    result = execute()
    assert result["value"]["optionId"] == "opt-validate"
    assert (
        next(
            j for j in result["value"]["judgments"] if j["proposalStatus"] == "answered"
        )["status"]
        == "open"
    )
    assert (
        len(requests) == 2
        and len(domain_response_repair.frozen_calls(s.run, s.state, s.work)) == 1
    )
    assert execute()["replayed"] and len(requests) == 2
    assert list(
        models.ResearchUsage.objects.filter(runId=s.run)
        .order_by("createdAt")
        .values_list("status", flat=True)
    ) == ["failed", "success"]


@pytest.mark.django_db
def test_v5_prepare_authorize_commit_independent_review_audit_and_proof_binding():
    run, state, plan = admitted_run(text="A synthetic original.", closed=False)
    state["deliveryPolicy"] = delivery_policy.initial(delivery_policy.V5_PROTOCOL)
    state["deliveryPolicy"]["closure"] = {"reason": "fixture"}
    analysis_budget.freeze(run, state)
    extract_all(run, state, plan, empty=True)
    run.currentStage = "evaluating"
    proofs = []
    while True:
        work = evaluation.prepare(run, state, TARGET)
        context = work["context"]
        if context["phase"] == "compile":
            break
        payload = json.loads(work["request"]["messages"][1]["content"])
        assert payload["allowedOptionIds"] == [""]
        if context["phase"] == "draft":
            wire = draft_reply(payload["evidence"])
            wire["gapStatus"]["audience"] = "answered"
        else:
            reviewed_question = payload["questions"]["audience"]
            assert (
                reviewed_question["proposedStatus"],
                reviewed_question["draftStatus"],
                reviewed_question["admissionReason"],
            ) == ("answered", "open", "missing_directional_evidence")
            wire = review_reply()
            wire["gapDecisions"]["audience"]["verdict"] = "reject"
        evaluation.authorize(run, state, work)
        value = evaluation.validate(stringify(wire), context)
        step = models.AgentStep.objects.create(
            runId=run,
            sequence=1 + models.AgentStep.objects.filter(runId=run).count(),
            stage="evaluating",
            tool="fixture-evaluation",
            input=stringify(work),
        )
        state["foregroundWork"] = {"stepId": step.pk}
        evaluation.commit(run, state, value)
        state.pop("foregroundWork")
        # Supply explicit in-memory normalized calls to exercise the exporter's binding comparator.
        proofs.append(
            {
                "value": value,
                "context": context,
                "work_bound": True,
                "attempt_id": "synthetic-" + step.pk,
            }
        )
    result = json.loads(compile_evaluation(run, state, work).data)
    evaluation.verify(
        result,
        plan,
        result["inputSnapshot"]["evidence"],
        expected_admission=state["analysisAdmission"],
    )
    assert all(not scope["reviewAccepted"] for scope in result["scopes"])
    audience = [g for g in result["gaps"] if g["kind"] == "audience"]
    assert audience and all(
        (g["status"], g["proposalStatus"], g["admissionReason"], g["reviewVerdict"])
        == ("open", "answered", "missing_directional_evidence", "rejected")
        for g in audience
    )
    assert (
        quality_runs._proofs(result, proofs)["status"] == "database_receipts_verified"
    )
    forged = deepcopy(result)
    j = forged["reviews"]["scopes"][0]["draft"]["judgments"][0]
    j.update(proposalStatus="open", admissionReason="retained")
    assert quality_runs._proofs(forged, proofs)["status"] == "incomplete"
