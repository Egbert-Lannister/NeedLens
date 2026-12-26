"""Replay the two observed reference failures against an isolated model."""

import json
from copy import deepcopy
from dataclasses import replace

import pytest
from django.db import transaction
from test_agent_actions import add_material, create_run
from test_agent_policy import command
from test_domain_response_repair import domain as domain_fixture
from test_tool_contract_repair import contract_session
from test_tool_turn_repair import TARGET, freeze, model
from test_tool_turn_repair import session as session_fixture

from need2code.core import models as m
from need2code.research import (
    agent,
    agent_policy,
    analysis,
    controller,
    domain_response_repair,
    foreground,
    model_client,
    tool_turn_repair,
)
from need2code.research.identity import stringify
from need2code.research.persistence import ResearchError

pytestmark = pytest.mark.django_db(transaction=True)
domain = domain_fixture
session = session_fixture
VALID = {"claims": [], "reviewedPassageRefs": ["p0"]}
EXTRA = ["a" * 32, "b" * 32, "c" * 32]
MIXED = {
    "reviewedPassageRefs": ["p0", *EXTRA],
    "claims": [
        {
            "semanticKey": "other-record",
            "statement": "Different record, not in the assigned passage",
            "stance": "support",
            "passageRefs": [EXTRA[0]],
            "limitations": [],
            "relation": "new",
        }
    ],
}


def tool_analysis(s):
    s.work["context"] = {
        "protocol": analysis.PROTOCOL,
        "phase": "analysis",
        "work": {"passages": [{"ref": "p0", "quote": "一条原文"}]},
    }
    contract_session(s)
    turn = freeze(s)
    call = replace(
        s.call, logical_task_key=turn["logicalTaskKey"], purpose=turn["purpose"]
    )
    return turn, call


def tool_call(s, turn, call):
    return tool_turn_repair.execute(
        call,
        turn["request"],
        target=TARGET,
        authorize=lambda: None,
        validate=lambda raw: analysis.validate(raw, s.work["context"]),
        cancelled=lambda: False,
        parent_work=s.work,
        turn=turn,
    )


def test_existing_failed_tool_response_can_resume_without_rebilling(
    monkeypatch, session
):
    s = session()
    turn, call = tool_analysis(s)
    original = deepcopy(s.work)
    requests = model(monkeypatch, [stringify(MIXED), stringify(VALID)])
    # The old tool loop retained the paid response even when domain validation failed.
    with pytest.raises(ResearchError, match="ANALYSIS_COVERAGE_MISMATCH"):
        model_client.execute(
            call,
            turn["request"],
            target=TARGET,
            validate=lambda raw: analysis.validate(raw, s.work["context"]),
            retain_rejected_response=True,
        )
    assert not tool_turn_repair.frozen_calls(s.run, s.state, s.work)
    result = tool_call(s, turn, call)
    assert result["value"] == VALID
    assert s.work == original
    assert requests[1]["messages"][:-1] == requests[0]["messages"]
    feedback = requests[1]["messages"][-1]["content"]
    assert '"requiredReviewedPassageRefs":["p0"]' in feedback
    assert all(other not in feedback for other in EXTRA)
    assert tool_call(s, turn, call)["replayed"]
    assert len(requests) == m.ResearchUsage.objects.filter(runId=s.run).count() == 2
    s.store.save_turn(turn, result, checkpoint={})
    assert len(tool_turn_repair.frozen_calls(s.run, s.state, s.work)) == 1


@pytest.mark.parametrize(
    "bad,code",
    [
        (
            {"tool": {"name": "research_state", "arguments": {}}},
            "INVALID_ANALYSIS_OUTPUT",
        ),
        ({**MIXED, "reviewedPassageRefs": ["p0"]}, "UNREGISTERED_QUOTE"),
        (MIXED, "ANALYSIS_COVERAGE_MISMATCH"),
    ],
)
def test_tool_repair_is_final_and_never_relabels_other_evidence(
    monkeypatch, session, bad, code
):
    s = session()
    turn, call = tool_analysis(s)
    requests = model(monkeypatch, [stringify(MIXED), stringify(bad)])
    for _ in range(2):
        with pytest.raises(ResearchError, match=code):
            tool_call(s, turn, call)
    assert len(requests) == 2


@pytest.mark.parametrize("first", [0, 1, 2])
def test_replayed_tool_turn_and_its_correction_share_three_attempts(
    monkeypatch, session, first
):
    s = session()
    turn, call = tool_analysis(s)
    # Advance the retry deadline deterministically, without sleeping.
    monkeypatch.setattr(
        model_client, "retry_deadline", lambda *_: "2020-01-01T00:00:00.000Z"
    )
    requests = model(
        monkeypatch,
        [TimeoutError()] * first + [stringify(MIXED)] + [TimeoutError()] * (2 - first),
    )
    for _ in range(3):
        with pytest.raises(
            ResearchError,
            match="MODEL_TIMEOUT|MODEL_RECOVERY_TERMINAL_FAILURE|ANALYSIS_COVERAGE_MISMATCH",
        ):
            tool_call(s, turn, call)
    assert len(requests) == m.ResearchUsage.objects.filter(runId=s.run).count() == 3
    assert len(tool_turn_repair.frozen_calls(s.run, s.state, s.work)) == int(first < 2)


def registered(s, *, admitted=False, phase="analysis"):
    s.work["agent"] = {"referenceRepair": domain_response_repair.REFERENCE_PROTOCOL}
    s.work["context"].update(protocol=analysis.PROTOCOL, phase=phase)
    s.work["purpose"] = "research_" + phase
    s.call = replace(s.call, purpose=s.work["purpose"])
    if not admitted:
        s.work["context"].pop("analysisAdmission")
        s.work["context"].pop("domainResponseRepair")
        s.state.pop("deliveryPolicy")
        s.run.researchState = stringify(s.state)
        s.run.save(update_fields=["researchState"])
    if phase == "fidelity":
        s.work["context"]["claim"] = {
            "citations": [{"quote": "原文"}],
            "semanticReview": {
                "citations": [{"grounding": "qualified", "role": "context"}]
            },
        }
    return s


def execute(s):
    return agent._executor(analysis, s.work)(
        s.call,
        s.work["request"],
        target=TARGET,
        validate=lambda raw: analysis.validate(raw, s.work["context"]),
    )


@pytest.mark.parametrize("admitted", [True, False])
def test_role_correction_stays_within_semantic_review(monkeypatch, domain, admitted):
    s = registered(domain(), admitted=admitted, phase="fidelity")
    bad = {
        "citationIndex": 0,
        "verdict": "passed",
        "effectiveRole": "support",
        "hypothesisFit": "contextual",
        "audienceFit": "uncertain",
        "quoteSpans": [{"text": "原文", "start": 0, "end": 2}],
        "reason": "No direct support",
    }
    good = {"citations": [{**bad, "effectiveRole": "context"}]}
    requests = model(monkeypatch, [stringify({"citations": [bad]}), stringify(good)])
    result = execute(s)
    assert result["value"] == good
    feedback = requests[1]["messages"][-1]["content"]
    assert "REVIEW_ROLE_ESCALATION" in feedback
    assert '"allowedRolesByCitationIndex":[["context","irrelevant"]]' in feedback
    assert execute(s)["replayed"]
    assert len(requests) == 2
    assert len(domain_response_repair.frozen_calls(s.run, s.state, s.work)) == 1


@pytest.mark.parametrize("first", [0, 1, 2])
def test_registered_ordinary_attempts_share_the_original_three_call_limit(
    monkeypatch, domain, first
):
    s = registered(domain())
    requests = model(monkeypatch, ["{}"] * first + [stringify(MIXED)] * (3 - first))
    with pytest.raises(ResearchError, match="ANALYSIS_COVERAGE_MISMATCH"):
        execute(s)
    assert len(requests) == 3
    if first < 2:
        assert "requiredReviewedPassageRefs" in requests[-1]["messages"][-1]["content"]
    else:
        assert not domain_response_repair.frozen_calls(s.run, s.state, s.work)
    with pytest.raises(
        ResearchError, match="PHYSICAL_BUDGET_EXHAUSTED|COVERAGE_MISMATCH"
    ):
        execute(s)
    assert len(requests) == 3
    statuses = list(
        m.ResearchUsage.objects.filter(runId=s.run).values_list("status", flat=True)
    )
    assert statuses == ["failed"] * 3


def test_unmarked_ordinary_recovery_preserves_the_exact_request(monkeypatch, domain):
    s = registered(domain())
    s.work.pop("agent")
    requests = model(monkeypatch, [stringify(MIXED), stringify(VALID)])
    assert execute(s)["value"] == VALID
    assert requests[1] == requests[0]
    assert not domain_response_repair.frozen_calls(s.run, s.state, s.work)


def test_failed_tool_step_resumes_and_commits_through_foreground(monkeypatch):
    run, state, _plan = create_run(stage="analyzing", tasks=False)
    with transaction.atomic():
        add_material(run)
    state.update(
        agent_policy.initial_state(
            {"orchestration_mode": "agent", "agent_runtime": "tools"}
        )
    )
    candidate = controller.candidates(run, state)[0]
    state["agentControl"]["pendingAction"] = {
        "candidate": candidate,
        "summary": "Read the original evidence",
        "gap_ids": candidate["gap_ids"],
        "decision_sequence": 0,
    }
    run.researchState = stringify(state)
    run.save()
    monkeypatch.setattr(model_client, "configured_target", lambda *_: TARGET)
    requests = model(monkeypatch, [stringify(MIXED), stringify(VALID)])
    args = run.projectId.userId_id, run.projectId_id, run.pk
    with monkeypatch.context() as old:
        old.setattr(tool_turn_repair, "_analysis_turn", lambda *_: False)
        with pytest.raises(ResearchError, match="ANALYSIS_COVERAGE_MISMATCH"):
            foreground.advance(*args, command(run))
    run.refresh_from_db()
    assert run.status == "failed"
    assert not m.ResearchProcessedEvidenceV3.objects.filter(runId=run.pk).exists()
    foreground.resume(*args, command(run))
    foreground.advance(*args, command(run))
    run.refresh_from_db()
    assert run.status == "running" and "foregroundWork" not in json.loads(
        run.researchState
    )
    assert m.ResearchProcessedEvidenceV3.objects.filter(runId=run.pk).count() == 1
    assert len(requests) == 2


def test_ordinary_fidelity_repairs_without_changing_the_review_input(monkeypatch):
    run, _state, _plan = create_run(stage="analyzing", tasks=False)
    with transaction.atomic():
        add_material(run)
    monkeypatch.setattr(model_client, "configured_target", lambda *_: TARGET)
    first = {
        "semanticKey": "lost_notes",
        "statement": "Notes can be lost",
        "stance": "context",
        "passageRefs": ["p0"],
        "limitations": [],
        "relation": "new",
    }
    semantic = {
        "citationIndex": 0,
        "audienceFit": "uncertain",
        "grounding": "qualified",
        "role": "context",
        "groundedStatement": first["statement"],
        "limitations": [],
        "reason": "No direct observation.",
    }
    citation = {
        "citationIndex": 0,
        "audienceFit": "uncertain",
        "hypothesisFit": "contextual",
        "effectiveRole": "support",
        "verdict": "passed",
        "reason": "Context only.",
        "quoteSpans": [{"start": 0, "end": 7, "text": "Private"}],
    }
    requests = model(
        monkeypatch,
        [
            stringify({**VALID, "claims": [first]}),
            stringify(VALID),
            stringify({"citations": [semantic]}),
            stringify({"citations": [citation]}),
            stringify({"citations": [{**citation, "effectiveRole": "context"}]}),
        ],
    )
    for _ in range(4):
        foreground.advance(
            run.projectId.userId_id, run.projectId_id, run.pk, command(run)
        )
    claim = json.loads(m.ResearchClaimV3.objects.get(runId=run.pk).data)
    assert claim["quoteFidelity"]["citations"][0]["effectiveRole"] == "context"
    assert len(requests) == 5
    assert "REVIEW_ROLE_ESCALATION" in requests[-1]["messages"][-1]["content"]


def test_disallowed_direction_in_selection_mode_never_earns_a_verdict(
    monkeypatch, domain
):
    s = registered(domain(), admitted=True, phase="fidelity")
    s.work["context"]["analysisAdmission"]["deliveryContract"] = "research-delivery-v4"
    bad = stringify(
        {
            "citations": [
                {
                    "citationIndex": 0,
                    "decision": "passed_direct_support_match",
                    "witnessIds": ["c0s0"],
                    "reason": "Unsupported direction",
                }
            ]
        }
    )
    requests = model(monkeypatch, [bad, bad])
    for _ in range(2):
        with pytest.raises(ResearchError, match="REVIEW_ROLE_ESCALATION"):
            execute(s)
    assert len(requests) == 2
    feedback = requests[1]["messages"][-1]["content"]
    assert "allowedDecisionsByCitationIndex" in feedback
    assert "passed_direct_support_match" not in feedback
    assert "passed_context_match" in feedback
