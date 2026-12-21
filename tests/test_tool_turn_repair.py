"""Durable blank-response corrections, quotas and receipt provenance; no network."""

import json
import uuid
from copy import deepcopy
from dataclasses import replace
from datetime import timedelta
from types import SimpleNamespace

import pytest
from django.utils import timezone

from need2code.core import models as m
from need2code.research import (
    agent_policy,
    ledger,
    model_client,
    quality_runs,
    session_store,
)
from need2code.research import tool_turn_repair as repair
from need2code.research.identity import bound_hash, stringify, text_hash
from need2code.research.persistence import ResearchError

pytestmark = pytest.mark.django_db(transaction=True)
TARGET = model_client.ModelTarget(
    "https://fixture.invalid/v1", "fixture", "fixture", "synthetic-secret"
)


def request(index=0):
    return {
        "model": TARGET.model,
        "response_format": {"type": "json_object"},
        "messages": [
            {"role": "user", "content": f"Use existing evidence; turn {index}"}
        ],
    }


@pytest.fixture
def session():
    def create(*, marked=True, calls=100):
        owner = m.User.objects.create(email=f"blank-{uuid.uuid4().hex}@example.test")
        project = m.Project.objects.create(userId=owner, title="Blank correction")
        state = {
            "revision": 1,
            "round": 1,
            "planVersion": 1,
            **agent_policy.initial_state(
                {
                    "orchestration_mode": "agent",
                    "agent_budgets": {
                        "model_calls": calls,
                        "actions": 100,
                        "source_pages": 100,
                    },
                }
            ),
        }
        run = m.ValidationRun.objects.create(
            projectId=project,
            engineVersion=3,
            status="running",
            currentStage="analyzing",
            researchState=stringify(state),
            leaseToken=uuid.uuid4().hex,
            leaseUntil=timezone.now() + timedelta(minutes=5),
        )
        identity = {
            "protocol": "python-foreground-v1",
            "runId": run.pk,
            "revision": 1,
            "stage": run.currentStage,
            "round": 1,
            "planVersion": 1,
            "input": {"synthetic": True},
        }
        target = {"endpoint": TARGET.endpoint, "model": TARGET.model}
        work = {
            "protocol": "python-foreground-v1",
            "ownerId": owner.pk,
            "runId": run.pk,
            "revision": 1,
            "stage": run.currentStage,
            "context": identity["input"],
            "identity": identity,
            "logicalTaskKey": bound_hash(identity),
            "purpose": "research_analysis",
            "request": request(),
            "requestSha256": text_hash(stringify(request())),
            "target": target,
            "targetLabel": TARGET.label,
            "agentRuntime": {
                "scope": {},
                "modelTarget": {**target, "label": TARGET.label},
                **({"emptyResponseRepair": repair.PROTOCOL} if marked else {}),
            },
        }
        m.AgentStep.objects.create(
            runId=run,
            sequence=1,
            stage=run.currentStage,
            tool="synthetic-parent",
            input=stringify(work),
            status="running",
        )
        call = ledger.Call(
            owner.pk,
            run.pk,
            1,
            run.leaseToken,
            work["logicalTaskKey"],
            0,
            "research_analysis",
        )
        store = session_store.SessionStore(call, work, lambda: None)
        return SimpleNamespace(run=run, state=state, work=work, call=call, store=store)

    return create


def model(monkeypatch, replies):
    requests = []

    async def send(target, body, timeout, cancelled):
        requests.append(json.loads(body))
        assert len(requests) <= len(replies), "Unexpected physical request"
        value = replies[len(requests) - 1]
        if isinstance(value, Exception):
            raise value
        content, finish = value if isinstance(value, tuple) else (value, "stop")
        return (
            200,
            {},
            stringify(
                {
                    "choices": [
                        {"message": {"content": content}, "finish_reason": finish}
                    ],
                    "usage": {
                        "prompt_tokens": 10,
                        "completion_tokens": 5,
                        "total_tokens": 15,
                    },
                }
            ),
        )

    monkeypatch.setattr(model_client, "_request", send)
    return requests


def execute(s, turn, **extra):
    call = replace(
        s.call,
        logical_task_key=turn["logicalTaskKey"],
        purpose=turn["purpose"],
        ordinal=0,
    )
    return repair.execute(
        call,
        turn["request"],
        target=TARGET,
        authorize=lambda: None,
        validate=model_client.strict_json,
        cancelled=lambda: False,
        parent_work=s.work,
        turn=turn,
        **extra,
    )


def freeze(s, index=0):
    return s.store.freeze_turn(
        request(index), {"endpoint": TARGET.endpoint, "model": TARGET.model}
    )


def test_blank_corrects_once_and_receipt_export_binds_both_costs(monkeypatch, session):
    s = session()
    requests = model(monkeypatch, [" \n " * 100, '{"ok":true}'])
    turn = freeze(s)
    result = execute(s, turn)
    saved = s.store.save_turn(turn, result, checkpoint={})
    assert (
        saved["turns"][0]["result"]["toolTurnRepairAudit"]
        == result["toolTurnRepairAudit"]
    )
    assert requests[1]["messages"][:-2] == requests[0]["messages"]
    assert requests[1]["response_format"] == {"type": "json_object"}
    assert "synthetic-secret" not in stringify(requests)
    assert len(repair.frozen_calls(s.run, s.state, s.work)) == 1
    inputs = {
        row.pk: json.loads(row.input) for row in m.AgentStep.objects.filter(runId=s.run)
    }
    calls, _ = quality_runs._ledger(
        s.run, 1, quality_runs._work_bindings(inputs), quality_runs._ReadBudget()
    )
    assert calls["summary"]["model"]["physical_attempts"] == 2
    assert calls["summary"]["model"]["input_tokens"]["total"] == 20
    assert [row["ordinal"] for row in calls["attempts"]] == [0, 1]
    assert all(
        row["bound_step_ids"] and not row["raw_content_withheld"]
        for row in calls["attempts"]
    )


def test_corrected_failure_is_replayed_without_a_second_correction(
    monkeypatch, session
):
    s = session()
    requests = model(monkeypatch, [" ", "\n\t "])
    turn = freeze(s)
    for _ in range(2):
        with pytest.raises(ResearchError, match="MODEL_EMPTY_RESPONSE"):
            execute(s, turn)
    assert len(requests) == 2
    assert m.ResearchUsage.objects.filter(runId=s.run).count() == 2
    assert len(repair.frozen_calls(s.run, s.state, s.work)) == 1


def test_session_allows_three_distinct_corrections_then_stops(monkeypatch, session):
    s = session()
    requests = model(monkeypatch, [" ", '{"ok":true}'] * 3 + [" "])
    for index in range(3):
        turn = freeze(s, index)
        s.store.save_turn(turn, execute(s, turn), checkpoint={"turn": index})
    with pytest.raises(ResearchError, match="TOOL_TURN_REPAIR_LIMIT"):
        execute(s, freeze(s, 3))
    assert len(requests) == 7
    assert len(repair.frozen_calls(s.run, s.state, s.work)) == 3
    assert s.store.load()["modelTurns"] == 4


@pytest.mark.parametrize("reply", [(" ", "length"), (" ", "content_filter")])
def test_nonterminal_blank_is_not_eligible(monkeypatch, session, reply):
    s = session()
    requests = model(monkeypatch, [reply])
    with pytest.raises(ResearchError, match="TOOL_TURN_REPAIR_ORIGINAL_NOT_ELIGIBLE"):
        execute(s, freeze(s))
    assert len(requests) == 1 and not repair.frozen_calls(s.run, s.state, s.work)


@pytest.mark.parametrize("reply", [TimeoutError(), RuntimeError("unknown"), "not JSON"])
def test_other_failures_never_trigger_blank_correction(monkeypatch, session, reply):
    s = session()
    requests = model(monkeypatch, [reply])
    with pytest.raises((ResearchError, RuntimeError)):
        execute(s, freeze(s))
    assert len(requests) == 1 and not repair.frozen_calls(s.run, s.state, s.work)


def test_unmarked_old_session_keeps_original_behavior(monkeypatch, session):
    s = session(marked=False)
    requests = model(monkeypatch, [" "])
    with pytest.raises(ResearchError, match="MODEL_EMPTY_RESPONSE"):
        execute(s, freeze(s))
    assert len(requests) == 1 and not repair.frozen_calls(s.run, s.state, s.work)


def test_one_correction_billed_past_legacy_model_limit(monkeypatch, session):
    s = session(calls=1)
    requests = model(monkeypatch, [" ", '{"ok":true}'])
    turn = freeze(s)
    assert execute(s, turn)["value"] == {"ok": True}
    assert execute(s, turn)["replayed"]
    assert len(requests) == m.ResearchUsage.objects.filter(runId=s.run).count() == 2
    assert len(repair.frozen_calls(s.run, s.state, s.work)) == 1


def test_valid_response_cannot_be_resealed_as_eligible_blank(monkeypatch, session):
    s = session()
    requests = model(monkeypatch, ['{"ok":true}'])
    turn = freeze(s)
    execute(s, turn)
    m.ResearchUsage.objects.filter(runId=s.run).update(status="failed")
    with pytest.raises(ResearchError, match="TOOL_TURN_REPAIR_ORIGINAL_NOT_ELIGIBLE"):
        repair._original(s.work, turn)
    assert len(requests) == 1


def test_resealed_suffix_and_forged_receipt_audit_are_rejected(monkeypatch, session):
    s = session()
    model(monkeypatch, [" ", '{"ok":true}'])
    turn = freeze(s)
    result = execute(s, turn)
    forged = deepcopy(result)
    forged["toolTurnRepairAudit"]["originalAttemptId"] = "other-attempt"
    with pytest.raises(ResearchError, match="AGENT_TURN_RECEIPT_CHANGED"):
        s.store.save_turn(turn, forged, checkpoint={})
    row = m.ResearchMemoryOperation.objects.get(
        userId=s.call.owner_id, scope=repair.scope(s.work)
    )
    value = json.loads(row.result)
    value["work"]["request"]["messages"][-1]["content"] = "Widen scope"
    row.result, row.requestHash = stringify(value), bound_hash(value)
    row.save(update_fields=["result", "requestHash"])
    with pytest.raises(ResearchError, match="TOOL_TURN_REPAIR_CHANGED"):
        repair.frozen_calls(s.run, s.state, s.work)
