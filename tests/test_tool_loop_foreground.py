"""Conversation slices preserve the research lease, exact work and retry gates."""

import copy
import json
import uuid
from datetime import timedelta

import pytest
from django.utils import timezone
from test_agent_actions import create_run
from test_parallel_research import run_script

from need2code.compat import iso_milliseconds
from need2code.core.models import AgentStep, ResearchMemoryOperation, ResearchTask
from need2code.research import (
    agent,
    agent_policy,
    controller,
    foreground,
    ledger,
    tool_loop,
)
from need2code.research.identity import bound_hash, stringify, text_hash
from need2code.research.persistence import ResearchError


def command(run):
    run.refresh_from_db()
    return {
        "expectedRevision": json.loads(run.researchState)["revision"],
        "expectedUpdatedAt": iso_milliseconds(run.updatedAt),
        "idempotencyKey": uuid.uuid4().hex,
    }


@pytest.mark.django_db
def test_soft_yield_keeps_the_same_frozen_work_runnable_without_resume(monkeypatch):
    run, state, _ = create_run()
    state.update(agent_policy.initial_state({"orchestration_mode": "agent"}))
    choice = controller.candidates(run, state)[0]
    state["agentControl"]["pendingAction"] = {
        "candidate": choice,
        "summary": "Read approved material.",
        "gap_ids": choice["gap_ids"],
        "decision_sequence": 0,
    }
    run.researchState = stringify(state)
    run.save()
    frozen_runtime = {
        "protocol": "synthetic-frozen-runtime",
        "scope": {"identity": "fixed"},
    }
    prepared, authorized, executed = [], [], []

    def prepare(_run, _state, value, _target):
        prepared.append(True)
        return {**value, "agentRuntime": frozen_runtime}

    def execute(**kwargs):
        kwargs["authorize"]()
        executed.append(copy.deepcopy(kwargs["work"]))
        if len(executed) == 1:
            raise ResearchError("AGENT_SESSION_YIELD")
        kwargs["commit"](
            {
                "value": {
                    "status": "empty",
                    "coverage": {},
                    "evidence": [],
                    "candidates": [],
                },
                "attemptId": None,
                "replayed": True,
            }
        )

    monkeypatch.setattr(tool_loop, "prepare", prepare)
    monkeypatch.setattr(tool_loop, "authorize_work", lambda *_: authorized.append(True))
    monkeypatch.setattr(
        tool_loop,
        "remember_sessions",
        lambda _run, current, _work: current["agentControl"].update(
            lastSessions=[{"sessionId": "persisted"}]
        ),
    )
    monkeypatch.setattr(agent, "execute_work", execute)
    owner = run.projectId.userId_id
    foreground.advance(owner, run.projectId_id, run.pk, command(run))
    run.refresh_from_db()
    after = json.loads(run.researchState)
    step = AgentStep.objects.get(pk=after["foregroundWork"]["stepId"])
    assert run.status == "running" and run.error is None and run.leaseToken is None
    assert step.status == "pending" and step.error is None and step.retryCount == 0
    assert after.get("allowedUnknownAttemptIds", []) == []
    assert after["agentControl"]["actionsUsed"] == 1
    frozen = step.input
    assert json.loads(frozen)["agentRuntime"] == frozen_runtime
    assert "agentRuntime" not in json.loads(frozen)["context"]
    assert not ResearchTask.objects.filter(runId=run, status="completed").exists()
    assert any(
        json.loads(row.result).get("status") == "yielded"
        for row in ResearchMemoryOperation.objects.filter(userId=owner)
    )
    foreground.advance(owner, run.projectId_id, run.pk, command(run))
    run.refresh_from_db()
    step.refresh_from_db()
    completed = json.loads(run.researchState)
    assert executed[0] == executed[1] and len(prepared) == 1 and authorized
    assert step.input == frozen and step.status == "completed" and step.retryCount == 0
    assert "foregroundWork" not in completed
    assert completed["agentControl"]["actionsUsed"] == 1
    assert completed["agentControl"]["lastSessions"] == [{"sessionId": "persisted"}]
    assert ResearchTask.objects.filter(runId=run, status="completed").count() == 1


def test_parallel_yield_joins_siblings_and_real_failure_wins(tmp_path):
    run_script(
        tmp_path,
        r"""
from need2code.research import agent
run=setup()
original=agent.execute_work
first_yielded=threading.Event();release=threading.Event();errors=[]
def execute(**kwargs):
    if not kwargs['work'].get('delegation'): return original(**kwargs)
    if kwargs['work']['delegation']['index']==0:
        first_yielded.set()
        raise ResearchError('AGENT_SESSION_YIELD')
    assert release.wait(10)
    raise ResearchError('REAL_SIBLING_FAILURE')
agent.execute_work=execute
def drive():
    try: advance(run)
    except Exception as error: errors.append(error)
    finally: connection.close()
parent=threading.Thread(target=drive);parent.start()
assert first_yielded.wait(10)
run.refresh_from_db()
assert parent.is_alive() and run.leaseToken
release.set();parent.join(10)
assert not parent.is_alive() and len(errors)==1
assert errors[0].code=='REAL_SIBLING_FAILURE',errors
run.refresh_from_db()
assert run.status=='failed' and run.error=='REAL_SIBLING_FAILURE'
assert run.leaseToken is None
assert AgentStep.objects.filter(runId=run,status='interrupted').count()==2
""",
    )


def test_parallel_soft_yield_retains_saved_sibling_and_does_not_require_resume(
    tmp_path,
):
    run_script(
        tmp_path,
        r"""
from need2code.research import agent
run=setup()
original=agent.execute_work
visits={};yield_once=True
def execute(**kwargs):
    if not kwargs['work'].get('delegation'): return original(**kwargs)
    index=kwargs['work']['delegation']['index']
    visits[index]=visits.get(index,0)+1
    if index==0 and yield_once: raise ResearchError('AGENT_SESSION_YIELD')
    kwargs['commit']({'value':EMPTY.copy(),'attemptId':None,'replayed':True})
agent.execute_work=execute
advance(run)
state=json.loads(run.researchState)
frozen=AgentStep.objects.get(pk=state['foregroundWork']['stepId']).input
assert run.status=='running' and run.error is None and run.leaseToken is None
assert AgentStep.objects.filter(runId=run,status='pending').count()==3
assert not ResearchTask.objects.filter(runId=run,status='completed').exists()
assert len([step for step in AgentStep.objects.filter(runId=run) if json.loads(step.output or '{}').get('responseSaved')])==1
assert state['agentControl']['actionsUsed']==2
yield_once=False
advance(run)
state=json.loads(run.researchState)
assert 'foregroundWork' not in state
assert AgentStep.objects.filter(runId=run,status='completed').count()==3
assert ResearchTask.objects.filter(runId=run,status='completed').count()==2
assert AgentStep.objects.get(tool='research_parallel',runId=run).input==frozen
assert all(step.retryCount==0 for step in AgentStep.objects.filter(runId=run))
assert state['agentControl']['actionsUsed']==2
""",
    )


def descriptor(key, *, ordinal=0, purpose="agent_tool_turn"):
    request = {"messages": [{"role": "user", "content": "Frozen " + key}]}
    return {
        "logicalTaskKey": bound_hash(key),
        "ordinal": ordinal,
        "purpose": purpose,
        "request": request,
        "requestSha256": text_hash(stringify(request)),
        "target": {"endpoint": "https://fixture.invalid/v1", "model": "fixture"},
    }


@pytest.mark.django_db
@pytest.mark.parametrize("source", [False, True])
def test_recovery_enumerates_only_saved_session_calls_never_ledger_guesses(
    monkeypatch, source
):
    run, _state, _ = create_run()
    token = uuid.uuid4().hex
    run.leaseToken, run.leaseUntil = token, timezone.now() + timedelta(minutes=5)
    run.save()
    work = {
        **descriptor("base", purpose="source_page" if source else "research_analysis"),
        "agentRuntime": {"protocol": "synthetic-runtime"},
    }
    turns = [descriptor("turn-one"), descriptor("turn-two", ordinal=3)]
    allowed = ([work] if source else []) + turns
    tickets = {}
    for call in [work, *turns]:
        value = ledger.Call(
            run.projectId.userId_id,
            run.pk,
            1,
            token,
            call["logicalTaskKey"],
            call["ordinal"],
            call["purpose"],
        )
        tickets[call["logicalTaskKey"]] = ledger.begin(
            value, call["requestSha256"], call["target"]
        )["row"].pk
    monkeypatch.setattr(tool_loop, "is_work", lambda value: "agentRuntime" in value)
    requested = []

    def frozen_calls(current, current_state, frozen):
        assert (
            current.pk == run.pk and current_state["revision"] == 1 and frozen == work
        )
        requested.append(True)
        return allowed

    monkeypatch.setattr(tool_loop, "frozen_calls", frozen_calls)
    verified = foreground._recovery_attempt_ids(
        run.projectId.userId_id, run.pk, 1, work
    )
    assert verified == {tickets[call["logicalTaskKey"]] for call in allowed}
    assert requested == [True]
    # A ledger row for the original model request is deliberately outside the
    # allow-list; resume's existing unknown-subset check will reject it.
    if not source:
        assert tickets[work["logicalTaskKey"]] not in verified


@pytest.mark.django_db
@pytest.mark.parametrize("change", ["request", "target", "ordinal", "duplicate"])
def test_changed_or_aliased_turn_descriptors_cannot_grant_recovery(monkeypatch, change):
    run, _state, _ = create_run()
    token = uuid.uuid4().hex
    run.leaseToken, run.leaseUntil = token, timezone.now() + timedelta(minutes=5)
    run.save()
    work = {**descriptor("base"), "agentRuntime": {"protocol": "synthetic-runtime"}}
    turn = descriptor("saved-turn")
    call = ledger.Call(
        run.projectId.userId_id,
        run.pk,
        1,
        token,
        turn["logicalTaskKey"],
        0,
        turn["purpose"],
    )
    ledger.begin(call, turn["requestSha256"], turn["target"])
    altered = copy.deepcopy(turn)
    if change == "request":
        altered["request"]["messages"][0]["content"] = "Changed request"
    elif change == "target":
        altered["target"]["model"] = "other-model"
    elif change == "ordinal":
        altered["ordinal"] = True
    monkeypatch.setattr(tool_loop, "is_work", lambda value: "agentRuntime" in value)
    monkeypatch.setattr(
        tool_loop,
        "frozen_calls",
        lambda *_: [altered, altered] if change == "duplicate" else [altered],
    )
    with pytest.raises(
        ResearchError, match="FROZEN_WORK_CHANGED|MODEL_RECOVERY_REQUEST_CHANGED"
    ):
        foreground._recovery_attempt_ids(run.projectId.userId_id, run.pk, 1, work)
