"""Exercise admission options without changing the frozen execution protocol."""

import json
from types import SimpleNamespace

import pytest
from test_agent_actions import create_run

from need2code.compat import iso_milliseconds
from need2code.core.models import ResearchPlan
from need2code.research import (
    agent_policy,
    analysis_budget,
    delivery_policy,
    inquiries,
    revisions,
)
from need2code.research.identity import bound_hash, stringify
from need2code.research.persistence import ResearchError
from need2code.research.plans import ResearchAutonomy, parse_plan


def adaptive_state(**changes):
    return agent_policy.initial_state(
        {
            "orchestration_mode": "agent",
            "agent_runtime": "tools",
            "agent_research": True,
            "agent_delivery_policy": delivery_policy.V6_PROTOCOL,
            "agent_reading": delivery_policy.ADAPTIVE,
            **changes,
        }
    )


@pytest.mark.parametrize("protocol", delivery_policy.CONFIGS)
def test_opt_in_preserves_sealed_contracts_and_capabilities(protocol):
    registered = dict(delivery_policy.CONFIGS[protocol])
    state = adaptive_state(agent_delivery_policy=protocol)
    assert delivery_policy.adaptive(state)
    assert agent_policy.approved_first(state)
    policy = state["deliveryPolicy"]
    assert policy["configHash"] == bound_hash(policy["config"])
    assert policy["config"] == {
        **{k: v for k, v in registered.items() if k != "maxAnalysisUnits"},
        "analysisProfile": delivery_policy.ADAPTIVE,
    }
    old = adaptive_state(agent_delivery_policy=protocol, agent_reading=None)
    assert not delivery_policy.adaptive(old)
    assert not agent_policy.approved_first(old)
    assert old["deliveryPolicy"]["config"] == registered
    assert old["deliveryPolicy"]["configHash"] == bound_hash(registered)
    assert delivery_policy.CONFIGS[protocol] == registered


@pytest.mark.parametrize(
    "changes",
    [
        {"agent_reading": "unregistered"},
        {"agent_reading": False},
        {"agent_delivery_policy": None},
        {"agent_delivery_policy": []},
        {"agent_research": False},
    ],
)
def test_invalid_adaptive_configuration_is_rejected(changes):
    with pytest.raises(ResearchError, match="INVALID_DELIVERY_POLICY"):
        adaptive_state(**changes)


@pytest.mark.parametrize(
    "change",
    [
        {"analysisProfile": "unregistered"},
        {"maxAnalysisUnits": 8},
        {"maxClaimsPerUnit": 2},
        {"maxSourceCalls": 50},
    ],
)
def test_cannot_reseal_unauthorized_policy_changes(change):
    state = adaptive_state()
    policy = state["deliveryPolicy"]
    policy["config"].update(change)
    policy["configHash"] = bound_hash(policy["config"])
    with pytest.raises(ResearchError, match="DELIVERY_POLICY_CHANGED"):
        delivery_policy.adaptive(state)


def test_reserve_scales_with_the_approved_market_and_question_count():
    state = adaptive_state()
    state["inquiryAuthority"] = {"hypotheses": ["h1"], "markets": ["en"]}
    assert (
        delivery_policy.reserve(state) == 5 + delivery_policy.CONFIG["completionMargin"]
    )
    state["inquiryAuthority"] = {"hypotheses": list(range(5)), "markets": ["en", "zh"]}
    assert (
        delivery_policy.reserve(state)
        == 50 + delivery_policy.CONFIG["completionMargin"]
    )


def test_many_scopes_preserve_room_for_sources_and_final_evaluation():
    state = adaptive_state()
    state["inquiryAuthority"] = {
        "hypotheses": list(range(12)),
        "markets": ["en", "zh"],
    }
    limits = state["agentControl"]["limits"]
    reserve = delivery_policy.reserve(state)
    assert reserve >= 2 * 24 + delivery_policy.CONFIG["completionMargin"]
    assert reserve + delivery_policy.CONFIG["maxSourceCalls"] <= limits["actions"]
    assert (
        reserve + delivery_policy.CONFIG["explorationTurnAllowance"]
        < limits["model_calls"]
    )


@pytest.mark.django_db
@pytest.mark.parametrize("stage", ["executing", "analyzing"])
def test_only_new_idle_boundaries_can_allocate_another_batch(monkeypatch, stage):
    state = adaptive_state()
    state["deliveryPolicy"]["closure"] = {"reason": "no_ready_source_work"}
    calls = []
    monkeypatch.setattr(
        analysis_budget, "advance", lambda run, state: calls.append(run.currentStage)
    )
    run = SimpleNamespace(currentStage=stage)
    delivery_policy.advance(run, {**state, "foregroundWork": {"stepId": "frozen"}})
    delivery_policy.advance(run, {**state, "pythonEvaluationScopes": {}})
    state["agentControl"]["pendingAction"] = {"candidate": {"kind": "analyze"}}
    delivery_policy.advance(run, state)
    state["agentControl"]["pendingAction"] = None
    delivery_policy.advance(SimpleNamespace(currentStage="evaluating"), state)
    assert calls == []
    delivery_policy.advance(run, state)
    assert calls == [stage]


@pytest.fixture
def approved_run(db):
    run, state, plan = create_run()
    state.update(adaptive_state())
    row = ResearchPlan.objects.get(runId=run)
    row.data = stringify(
        parse_plan({**plan, "autonomy": ResearchAutonomy().model_dump()})
    )
    row.save(update_fields=["data"])
    inquiries.approve(run, state, row)
    return run, state


def test_approved_reading_mode_cannot_be_replaced_with_a_legacy_policy(approved_run):
    run, state = approved_run
    assert inquiries.approved_scope(run, state)["deliveryPolicy"] == (
        delivery_policy.authority(state)
    )
    state["deliveryPolicy"] = delivery_policy.initial(delivery_policy.V6_PROTOCOL)
    with pytest.raises(ResearchError, match="INQUIRY_APPROVAL_CHANGED"):
        inquiries.approved_scope(run, state)


def test_replan_preserves_reading_mode_but_clears_prior_admission(approved_run):
    run, state = approved_run
    state["analysisAdmission"] = {"admittedKeys": ["previous-revision"]}
    state["deliveryPolicy"]["closure"] = {"reason": "no_ready_source_work"}
    run.status, run.researchState = "paused", stringify(state)
    run.save()
    revisions.replan(
        run.projectId.userId_id,
        run.projectId_id,
        run.pk,
        {
            "expectedRevision": 1,
            "expectedUpdatedAt": iso_milliseconds(run.updatedAt),
            "idempotencyKey": "replan-adaptive-research",
            "research_again": True,
        },
    )
    run.refresh_from_db()
    revised = json.loads(run.researchState)
    assert revised["revision"] == 2
    assert delivery_policy.adaptive(revised)
    assert not delivery_policy.closure_requested(revised)
    assert "analysisAdmission" not in revised
