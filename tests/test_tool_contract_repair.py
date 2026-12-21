"""Frozen output feedback keeps original replies, quotas and execution boundaries."""

import hashlib
import json
from copy import deepcopy
from dataclasses import replace
from pathlib import Path
from types import SimpleNamespace

import pytest
from test_research_tool_loop import run_script
from test_tool_turn_repair import TARGET, freeze, model
from test_tool_turn_repair import session as _session_fixture

from need2code.core import models as m
from need2code.research import (
    controller,
    model_client,
    path_planning,
    session_store,
    tool_loop,
)
from need2code.research import tool_turn_repair as repair
from need2code.research.identity import stringify
from need2code.research.persistence import ResearchError

pytestmark = pytest.mark.django_db(transaction=True)
R3 = json.loads(
    (Path(__file__).parent / "fixtures/r3_contract_failures.json").read_text(
        encoding="utf-8"
    )
)


@pytest.fixture(name="session")
def _shared_session():
    return _session_fixture.__wrapped__()


def contract_session(s, case=None, *, protocol=repair.CONTRACT_PROTOCOL):
    fixture = R3[case] if case else None
    s.work["agentRuntime"].pop("emptyResponseRepair", None)
    s.work["agentRuntime"].update(
        responseRepair=protocol,
        maxToolCallsPerTurn=tool_loop.MAX_TOOL_CALLS_PER_TURN,
        maxToolCalls=16,
        maxModelTurns=16,
    )
    s.work["agentRuntime"]["tools"] = deepcopy(
        fixture["tools"] if fixture else [{"name": "research_state", "parameters": {}}]
    )
    if fixture and fixture["context"]:
        s.work["context"] = deepcopy(fixture["context"])
    m.AgentStep.objects.filter(runId=s.run, tool="synthetic-parent").update(
        input=stringify(s.work)
    )
    s.store = session_store.SessionStore(s.call, s.work, lambda: None)
    return s


def validator(s, turn=None):
    handler = (
        controller
        if "pathPlanning" in s.work["context"]
        else SimpleNamespace(
            validate=lambda raw, _context: model_client.strict_json(raw)
        )
    )

    class ValidationAdapter(tool_loop.PersistentAdapter):
        def __init__(self):
            self.work = s.work
            self.runtime = s.work["agentRuntime"]
            self.source = False
            self.batched = True
            self.handler = handler
            self.turn = turn or {"index": 0}
            self._saved_tool_calls = s.store.load()["toolCalls"]

        def _validate_calls(self, items):
            # Only validate the fixture's registered calls. No tool executes.
            names = {item["name"] for item in self.runtime["tools"]}
            assert all(item["name"] in names for item in items)

    return ValidationAdapter().validate


def execute(s, turn, *, authorize=lambda: None):
    return repair.execute(
        replace(
            s.call,
            logical_task_key=turn["logicalTaskKey"],
            purpose=turn["purpose"],
            ordinal=0,
        ),
        turn["request"],
        target=TARGET,
        authorize=authorize,
        validate=validator(s, turn),
        cancelled=lambda: False,
        parent_work=s.work,
        turn=turn,
    )


def corrected_fixture(case):
    """Synthetic next model answer, never an application-side repair of raw."""
    value = json.loads(R3[case]["raw"])
    if "tool" in value:
        return stringify({"tool": value["tool"]})
    if not R3[case]["context"]:
        return '{"ok":true}'
    if case == "meeting-notes-action-items":
        value["paths"][1]["evidence_refs"] = []
    else:
        value["paths"] = value["paths"][:2]
    candidate = next(
        c
        for c in R3[case]["context"]["observation"]["candidates"]
        if c["id"] == value["candidate_id"]
    )
    value["gap_ids"] = candidate["gap_ids"]
    return stringify(value)


@pytest.mark.parametrize("case", list(R3))
def test_r3_raw_contract_failures_get_one_frozen_correction(monkeypatch, session, case):
    s = contract_session(session(), case)
    raw = R3[case]["raw"]
    assert (
        hashlib.sha256(raw.encode()).hexdigest() == R3[case]["origin"]["content_sha256"]
    )
    original_work = deepcopy(s.work)
    requests = model(monkeypatch, [raw, corrected_fixture(case)])
    turn = freeze(s)
    result = execute(s, turn)
    s.store.save_turn(turn, result, checkpoint={})
    document = repair._documents(s.work)["1"]
    assert document["protocol"] == repair.CONTRACT_PROTOCOL
    assert document["errorCode"] == repair.CONTRACT_ERROR
    assert document["validationFeedback"]["action_executed"] is False
    assert requests[1]["messages"][:-2] == requests[0]["messages"]
    assert requests[1]["messages"][-2] == {"role": "assistant", "content": raw}
    assert "Host validation feedback" in requests[1]["messages"][-1]["content"]
    assert s.work == original_work
    assert s.store.load()["toolCalls"] == 0
    assert m.ResearchUsage.objects.filter(runId=s.run).count() == 2
    assert len(requests) == 2
    assert execute(s, turn)["replayed"]
    assert len(requests) == 2


@pytest.mark.parametrize("case", list(R3))
def test_old_v2_never_gains_contract_correction(monkeypatch, session, case):
    s = contract_session(session(), case, protocol=repair.STRUCTURED_PROTOCOL)
    requests = model(monkeypatch, [R3[case]["raw"]])
    with pytest.raises(
        ResearchError,
        match="INVALID_AGENT_TOOL_REPLY|INVESTIGATION_PATH_OUTSIDE_APPROVAL",
    ):
        execute(s, freeze(s))
    assert len(requests) == 1 and not repair.frozen_calls(s.run, s.state, s.work)


def test_feedback_exposes_masked_gaps_and_does_not_apply_old_fallback(session):
    s = contract_session(session(), "meeting-notes-action-items")
    raw = R3["meeting-notes-action-items"]["raw"]
    issues = repair.contract_feedback(s.work, raw)["issues"]
    assert {i["path"] for i in issues} >= {"$.paths[1].evidence_refs[0]", "$.gap_ids"}
    value = json.loads(corrected_fixture("meeting-notes-action-items"))
    value["gap_ids"].append("not-selected-gap")
    with pytest.raises(ResearchError, match=repair.CONTRACT_ERROR):
        validator(s)(stringify(value))
    with pytest.raises(ResearchError, match="INVALID_AGENT_CHOICE"):
        path_planning.validate(value, s.work["context"])


@pytest.mark.parametrize("field", ["protocol", "projection"])
def test_scope_or_projection_mismatch_is_not_contract_feedback(session, field):
    s = contract_session(session(), "meeting-notes-action-items")
    if field == "protocol":
        s.work["context"]["pathPlanning"]["responseProtocol"] = "changed"
    else:
        s.work["context"]["observation"]["path_planning"]["evidence_refs"] = []
    raw = R3["meeting-notes-action-items"]["raw"]
    assert repair.contract_feedback(s.work, raw) is None
    with pytest.raises(ResearchError, match="INQUIRY_(PROTOCOL|DECISION)_CHANGED"):
        validator(s)(raw)


def test_contract_correction_is_billed_once_past_legacy_limit(monkeypatch, session):
    case = "read-later-backlog"
    s = contract_session(session(calls=1), case)
    requests = model(monkeypatch, [R3[case]["raw"], corrected_fixture(case)])
    turn = freeze(s)
    assert not execute(s, turn)["replayed"]
    assert execute(s, turn)["replayed"]
    assert len(requests) == m.ResearchUsage.objects.filter(runId=s.run).count() == 2
    assert len(repair.frozen_calls(s.run, s.state, s.work)) == 1


def test_rejected_correction_is_replayed_without_another_attempt(monkeypatch, session):
    s = contract_session(session(), "read-later-backlog")
    raw = R3["read-later-backlog"]["raw"]
    requests = model(monkeypatch, [raw, raw])
    turn = freeze(s)
    for _ in range(2):
        with pytest.raises(ResearchError, match=repair.CONTRACT_ERROR):
            execute(s, turn)
    assert len(requests) == 2
    assert len(repair.frozen_calls(s.run, s.state, s.work)) == 1


def test_contract_and_json_failures_share_session_limit(monkeypatch, session):
    s = contract_session(session(), "invoice-freelancers")
    bad = R3["invoice-freelancers"]["raw"]
    requests = model(
        monkeypatch,
        [bad, '{"ok":true}', "{bad", '{"ok":true}', " ", '{"ok":true}', bad],
    )
    for index in range(3):
        turn = freeze(s, index)
        s.store.save_turn(turn, execute(s, turn), checkpoint={})
    with pytest.raises(ResearchError, match="TOOL_TURN_REPAIR_LIMIT"):
        execute(s, freeze(s, 3))
    assert len(requests) == 7


@pytest.mark.parametrize("code", ["MEMORY_ACCESS_REVOKED", repair.CONTRACT_ERROR])
def test_authorization_failure_never_becomes_contract_correction(
    monkeypatch, session, code
):
    s = contract_session(session(), "read-later-backlog")
    requests = model(monkeypatch, [R3["read-later-backlog"]["raw"]])
    turn = freeze(s)

    def denied():
        raise ResearchError(code, 403)

    with pytest.raises(ResearchError, match=code):
        execute(s, turn, authorize=denied)
    assert requests == []
    assert not repair.frozen_calls(s.run, s.state, s.work)


def test_scope_revocation_after_bad_reply_prevents_correction(monkeypatch, session):
    s = contract_session(session(), "read-later-backlog")
    requests = model(monkeypatch, [R3["read-later-backlog"]["raw"]])
    turn = freeze(s)

    def revoked_after_response():
        if m.ResearchUsage.objects.filter(runId=s.run).exists():
            raise ResearchError("MEMORY_ACCESS_REVOKED", 403)

    with pytest.raises(ResearchError, match="MEMORY_ACCESS_REVOKED"):
        execute(s, turn, authorize=revoked_after_response)
    assert len(requests) == 1 and not repair.frozen_calls(s.run, s.state, s.work)


@pytest.mark.parametrize(
    "raw",
    [
        '{"tool":{"name":"unregistered","arguments":{}},"extra":1}',
        '{"tool":{"name":"research_state","arguments":{}},"tools":[]}',
        '{"tool":{"name":"research_state","arguments":[]},"extra":1}',
        '{"tool":{"name":"research_state","arguments":{}},"x":1,"x":2}',
    ],
)
def test_unknown_mixed_malformed_and_duplicate_keys_not_repairable(session, raw):
    s = contract_session(session())
    assert repair.contract_feedback(s.work, raw) is None
    assert repair._content_error(s.work, raw) is None


@pytest.mark.parametrize("crash_point", ["checkpoint", "commit"])
def test_contract_correction_keeps_source_once_after_resume(tmp_path, crash_point):
    run_script(
        tmp_path,
        f"CRASH_POINT={crash_point!r}\n"
        + r"""
from need2code.research import tool_turn_repair
run=setup('executing',width=1)
source_calls=[]
def collect(source,owner,spec,saved,**kwargs):
    source_calls.append(spec);return EMPTY.copy()
collection.deep.collect_page=collect
async def request(target,body,timeout,cancelled):
    req=json.loads(body);calls.append(req)
    if len(calls)==1:return reply(ask('research_collect_page'))
    if len(calls)==2:return reply({**ask('research_state'),'tool_call_id':'1'})
    if len(calls)==3:return reply({'finish':True})
    raise AssertionError('Saved response must replay')
model_client._request=request
save=session_store.SessionStore.save_turn
commit=collection.commit
def crash_save(self,turn,result,**kwargs):
    if result.get('toolTurnRepairAudit'):raise ResearchError('SYNTHETIC_CONTRACT_CRASH')
    return save(self,turn,result,**kwargs)
def crash_commit(*args,**kwargs):raise ResearchError('SYNTHETIC_CONTRACT_CRASH')
if CRASH_POINT=='checkpoint':session_store.SessionStore.save_turn=crash_save
else:collection.commit=crash_commit
try:advance(run)
except ResearchError as error:assert error.code=='SYNTHETIC_CONTRACT_CRASH',error.code
else:raise AssertionError('Expected interruption')
assert len(calls)==3 and len(source_calls)==1
assert snapshots(run)[0]['toolCalls']==1
work=frozen(run)
descriptors=foreground._recovery_calls(work,run=run,state=json.loads(run.researchState))
assert len([d for d in descriptors if d['ordinal']==1])==1
session_store.SessionStore.save_turn=save
collection.commit=commit
resume(run);advance(run)
assert len(calls)==3 and len(source_calls)==1
assert ResearchTask.objects.filter(runId=run,status='completed').count()==1
assert snapshots(run)[0]['toolCalls']==1
assert calls[2]['messages'][:-2]==calls[1]['messages']
""",
    )
