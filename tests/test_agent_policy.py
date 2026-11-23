"""Agent quotas count physical attempts, while replay and recovery stay explicit."""

import json
import uuid
from datetime import timedelta

import pytest
from django.db import transaction
from django.utils import timezone

from need2code.agent_runs import services, store
from need2code.compat import iso_milliseconds
from need2code.core import models as m
from need2code.research import agent_policy, foreground, ledger, model_client
from need2code.research.identity import stringify
from need2code.research.persistence import ResearchError, release_lease

pytestmark = pytest.mark.django_db


def command(run, **extra):
    run.refresh_from_db()
    return {
        "expectedRevision": json.loads(run.researchState)["revision"],
        "expectedUpdatedAt": iso_milliseconds(run.updatedAt),
        "idempotencyKey": uuid.uuid4().hex,
        **extra,
    }


def new_run(*, worker=False, limits=None):
    owner = m.User.objects.create(email=f"budget-{uuid.uuid4().hex}@example.invalid")
    project = m.Project.objects.create(userId=owner, title="Research budgets")
    run_id = services.create(
        owner.pk,
        project.pk,
        {
            "idempotencyKey": uuid.uuid4().hex,
            "orchestration_mode": "agent",
            "agent_budgets": limits
            or {"actions": 3, "model_calls": 1, "source_pages": 1},
            "execution_mode": "worker" if worker else "foreground",
        },
    )
    return m.ValidationRun.objects.get(pk=run_id)


def call_for(run, key="a", purpose="agent_decision", allowed=()):
    token = uuid.uuid4().hex
    run.leaseToken, run.leaseUntil = token, timezone.now() + timedelta(minutes=5)
    run.save(update_fields=["leaseToken", "leaseUntil"])
    return ledger.Call(
        run.projectId.userId_id, run.pk, 1, token, key * 64, 0, purpose, allowed
    )


def begin(call):
    return ledger.begin(
        call, "b" * 64, {"endpoint": "https://fixture.invalid/v1", "model": "fixture"}
    )


def finish(ticket):
    ledger.finish(
        ticket,
        {"response": {"content": "{}", "finishReason": "stop", "usage": None}},
        {
            "purpose": ticket["call"].purpose,
            "model": "fixture",
            "status": "success",
            "durationMs": 1,
        },
    )


@pytest.mark.parametrize("invalid", [True, 1.0, 0, -1, 10001, "2"])
def test_initial_budgets_require_bounded_integers(invalid):
    with pytest.raises(ResearchError, match="INVALID_AGENT_BUDGET"):
        agent_policy.initial_state(
            {
                "orchestration_mode": "agent",
                "agent_budgets": {
                    "actions": invalid,
                    "model_calls": 10,
                    "source_pages": 10,
                },
            }
        )


def test_initial_workflow_is_unchanged_and_agent_defaults_are_independent():
    assert agent_policy.initial_state({}) == {}
    assert (
        agent_policy.initial_state(
            {"orchestration_mode": "workflow", "agent_budgets": {}}
        )
        == {}
    )
    with pytest.raises(ResearchError, match="INVALID_AGENT_BUDGET"):
        agent_policy.initial_state({"agent_budgets": {"actions": 1}})
    with pytest.raises(ResearchError, match="INVALID_AGENT_BUDGET"):
        agent_policy.initial_state(
            {"orchestration_mode": "agent", "agent_budgets": {"actions": 1}}
        )
    first = agent_policy.initial_state({"orchestration_mode": "agent"})
    first["agentControl"]["limits"]["actions"] = 1
    assert (
        agent_policy.initial_state({"orchestration_mode": "agent"})["agentControl"][
            "limits"
        ]["actions"]
        == 100
    )


def test_unknown_attempts_consume_quota_without_authorizing_retry():
    run = new_run()
    call = call_for(run)
    ticket = begin(call)
    retry = call_for(run)
    with pytest.raises(ResearchError, match="MODEL_RECOVERY_UNKNOWN_REQUIRES_RESUME"):
        begin(retry)
    retry = call_for(run, allowed=(ticket["row"].pk,))
    with pytest.raises(ResearchError, match="AGENT_BUDGET_EXHAUSTED"):
        begin(retry)
    source = begin(call_for(run, key="c", purpose="source_page"))
    assert source["attempt"]["physicalAttempt"] == 1
    with pytest.raises(ResearchError, match="AGENT_BUDGET_EXHAUSTED"):
        begin(call_for(run, key="d", purpose="source_page"))
    assert agent_policy.usage(run, json.loads(run.researchState)) == {
        "actions": 0,
        "model_calls": 1,
        "source_pages": 1,
    }


def test_cached_response_replay_is_free_at_the_call_limit():
    run = new_run()
    ticket = begin(call_for(run))
    finish(ticket)
    assert "replay" in begin(call_for(run))
    with pytest.raises(ResearchError, match="AGENT_BUDGET_EXHAUSTED"):
        begin(call_for(run, key="d"))
    assert (
        m.ResearchMemoryOperation.objects.filter(
            scope__startswith=f"research-model:v1:{run.pk}:"
        ).count()
        == 1
    )


def test_actions_are_reserved_only_when_creating_new_frozen_work():
    run = new_run(limits={"actions": 1, "model_calls": 1, "source_pages": 1})
    state = json.loads(run.researchState)
    with transaction.atomic():
        agent_policy.reserve_action(run, state)
        state["foregroundWork"] = {"stepId": "existing", "workHash": "existing"}
        agent_policy.reserve_action(run, state)
        assert state["agentControl"]["actionsUsed"] == 1
        state.pop("foregroundWork")
        with pytest.raises(ResearchError, match="AGENT_BUDGET_EXHAUSTED"):
            agent_policy.reserve_action(run, state)


def test_budget_extension_is_monotone_owned_and_replay_does_not_requeue():
    run = new_run(worker=True)
    state = json.loads(run.researchState)
    state["agentControl"]["wait"] = {"reason": "budget_exhausted"}
    state["agentControl"]["actionsUsed"] = 3
    run.status, run.researchState = "paused", stringify(state)
    run.save()
    store.sync_job(run)
    body = command(
        run, agent_budgets={"actions": 5, "model_calls": 2, "source_pages": 1}
    )
    with pytest.raises(ResearchError, match="NOT_FOUND"):
        services.extend_budget("another-owner", run.projectId_id, run.pk, body)
    services.extend_budget(run.projectId.userId_id, run.projectId_id, run.pk, body)
    run.refresh_from_db()
    assert run.status == "running" and run.agent_job.status == "queued"
    state = json.loads(run.researchState)
    assert (
        state["agentControl"]["wait"] is None
        and state["agentControl"]["actionsUsed"] == 3
    )
    run.agent_job.status = "interrupted"
    run.agent_job.save(update_fields=["status"])
    services.extend_budget(run.projectId.userId_id, run.projectId_id, run.pk, body)
    run.agent_job.refresh_from_db()
    assert run.agent_job.status == "interrupted"
    with pytest.raises(ResearchError, match="IDEMPOTENCY_CONFLICT"):
        services.extend_budget(
            run.projectId.userId_id,
            run.projectId_id,
            run.pk,
            {
                **body,
                "agent_budgets": {"actions": 6, "model_calls": 2, "source_pages": 1},
            },
        )
    with pytest.raises(ResearchError, match="AGENT_BUDGET_NOT_INCREASED"):
        services.extend_budget(
            run.projectId.userId_id,
            run.projectId_id,
            run.pk,
            command(
                run, agent_budgets={"actions": 4, "model_calls": 3, "source_pages": 1}
            ),
        )


def test_budget_extension_cannot_authorize_an_unknown_request():
    run = new_run()
    call = call_for(run)
    begin(call)
    release_lease(run.pk, call.lease_token)
    run.refresh_from_db()
    state = json.loads(run.researchState)
    state["agentControl"]["wait"] = {"reason": "budget_exhausted"}
    run.status, run.researchState = "paused", stringify(state)
    run.save()
    with pytest.raises(ResearchError, match="MODEL_RECOVERY_RESUME_REQUIRED"):
        services.extend_budget(
            run.projectId.userId_id,
            run.projectId_id,
            run.pk,
            command(
                run, agent_budgets={"actions": 3, "model_calls": 2, "source_pages": 1}
            ),
        )
    run.refresh_from_db()
    assert (
        run.status == "paused"
        and json.loads(run.researchState)["allowedUnknownAttemptIds"] == []
    )
    assert json.loads(run.researchState)["agentControl"]["limits"]["model_calls"] == 1


@pytest.mark.django_db(transaction=True)
def test_extension_preserves_pending_frozen_work_without_another_action_charge(
    monkeypatch,
):
    run = new_run()
    call = call_for(run)
    finish(begin(call))
    release_lease(run.pk, call.lease_token)
    target = model_client.ModelTarget(
        "https://fixture.invalid/v1", "fixture", "Fixture", "synthetic"
    )
    monkeypatch.setattr(model_client, "configured_target", lambda _: target)
    monkeypatch.setattr(
        model_client,
        "_request",
        lambda *args, **kwargs: pytest.fail("Budget must stop before networking"),
    )
    # Force the model quota boundary after preparation; a saved pending action
    # can become unaffordable between its decision and physical invocation.
    from need2code.research import controller

    choices = controller.candidates(run, json.loads(run.researchState))
    state = json.loads(run.researchState)
    state["agentControl"]["pendingAction"] = {
        "candidate": choices[0],
        "summary": "Continue the approved stage",
        "gap_ids": [],
        "decision_sequence": 0,
    }
    run.researchState = stringify(state)
    run.save(update_fields=["researchState"])
    foreground.advance(run.projectId.userId_id, run.projectId_id, run.pk, command(run))
    run.refresh_from_db()
    assert run.status == "paused"
    step = m.AgentStep.objects.get(runId=run)
    frozen = step.input
    assert step.status == "pending"
    used = json.loads(run.researchState)["agentControl"]["actionsUsed"]
    services.extend_budget(
        run.projectId.userId_id,
        run.projectId_id,
        run.pk,
        command(run, agent_budgets={"actions": 3, "model_calls": 2, "source_pages": 1}),
    )
    step.refresh_from_db()
    run.refresh_from_db()
    assert run.status == "running" and step.status == "pending" and step.input == frozen
    assert (
        step.retryCount == 0
        and json.loads(run.researchState)["agentControl"]["actionsUsed"] == used
    )
