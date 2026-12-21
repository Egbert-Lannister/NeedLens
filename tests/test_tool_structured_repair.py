"""New JSON-content protocol repairs real parse failures without widening tools."""

from copy import deepcopy

import pytest
from test_research_tool_loop import run_script
from test_tool_turn_repair import execute, freeze, model
from test_tool_turn_repair import session as _session_fixture

from need2code.core import models as m
from need2code.research import session_store, tool_loop
from need2code.research import tool_turn_repair as repair
from need2code.research.identity import stringify
from need2code.research.persistence import ResearchError

pytestmark = pytest.mark.django_db(transaction=True)
DSML = '[{"name":"research_state","arguments":{}}]</\uff5c\uff5cDSML\uff5c\uff5c parameter>\n</\uff5c\uff5cDSML\uff5c\uff5c calls>'


@pytest.fixture(name="session")
def _shared_session():
    return _session_fixture.__wrapped__()


def v2(s):
    runtime = s.work["agentRuntime"]
    runtime.pop("emptyResponseRepair", None)
    runtime["responseRepair"] = repair.STRUCTURED_PROTOCOL
    runtime["tools"] = [
        {
            "name": "research_state",
            "parameters": {
                "type": "object",
                "properties": {},
                "additionalProperties": False,
            },
        }
    ]
    s.store = session_store.SessionStore(s.call, s.work, lambda: None)
    m.AgentStep.objects.filter(runId=s.run, tool="synthetic-parent").update(
        input=stringify(s.work)
    )
    return s


@pytest.mark.parametrize(
    "raw,error",
    [
        (DSML, "MODEL_INVALID_JSON"),
        ("{bad JSON", "MODEL_INVALID_JSON"),
        (" \n ", "MODEL_EMPTY_RESPONSE"),
    ],
)
def test_v2_proves_original_parse_failure_and_keeps_exact_raw(
    monkeypatch, session, raw, error
):
    s = v2(session())
    requests = model(monkeypatch, [raw, '{"ok":true}'])
    turn = freeze(s)
    result = execute(s, turn)
    s.store.save_turn(turn, result, checkpoint={})
    document = repair._documents(s.work)["1"]
    assert document["protocol"] == repair.STRUCTURED_PROTOCOL
    assert document["errorCode"] == error
    assert document["work"]["ordinal"] == 1
    assert requests[1]["messages"][-2] == {"role": "assistant", "content": raw}
    assert requests[1]["messages"][:-2] == requests[0]["messages"]
    assert "DSML/XML" in requests[1]["messages"][-1]["content"]
    assert (
        '{"tool":{"name":"research_state","arguments":{}}}'
        in requests[1]["messages"][-1]["content"]
    )
    assert (
        s.store.load()["turns"][0]["result"]["toolTurnRepairAudit"]["protocol"]
        == repair.STRUCTURED_PROTOCOL
    )
    assert len(requests) == 2


def test_empty_and_invalid_json_share_one_correction_for_the_turn(monkeypatch, session):
    s = v2(session())
    requests = model(monkeypatch, [" ", DSML])
    turn = freeze(s)
    for _ in range(2):
        with pytest.raises(ResearchError, match="MODEL_INVALID_JSON"):
            execute(s, turn)
    assert len(requests) == 2 and len(repair.frozen_calls(s.run, s.state, s.work)) == 1


def test_mixed_failures_share_session_limit(monkeypatch, session):
    s = v2(session())
    requests = model(
        monkeypatch,
        [" ", '{"ok":true}', DSML, '{"ok":true}', "{broken", '{"ok":true}', DSML],
    )
    for index in range(3):
        turn = freeze(s, index)
        s.store.save_turn(turn, execute(s, turn), checkpoint={})
    with pytest.raises(ResearchError, match="TOOL_TURN_REPAIR_LIMIT"):
        execute(s, freeze(s, 3))
    assert len(requests) == 7 and len(repair.frozen_calls(s.run, s.state, s.work)) == 3


@pytest.mark.parametrize("raw", ['{"x":1,"x":2}', ("{broken", "length")])
def test_duplicate_keys_and_truncated_reply_are_not_format_corrections(
    monkeypatch, session, raw
):
    s = v2(session())
    requests = model(monkeypatch, [raw])
    with pytest.raises(
        ResearchError, match="MODEL_DUPLICATE_JSON_KEYS|MODEL_OUTPUT_TRUNCATED"
    ):
        execute(s, freeze(s))
    assert len(requests) == 1 and not repair.frozen_calls(s.run, s.state, s.work)


def test_v1_runtime_never_gains_invalid_json_repair(monkeypatch, session):
    s = session()
    requests = model(monkeypatch, [DSML])
    with pytest.raises(ResearchError, match="MODEL_INVALID_JSON"):
        execute(s, freeze(s))
    assert len(requests) == 1 and not repair.frozen_calls(s.run, s.state, s.work)


def test_valid_json_cannot_be_forged_into_v2_eligibility(monkeypatch, session):
    s = v2(session())
    model(monkeypatch, ['{"ok":true}'])
    turn = freeze(s)
    execute(s, turn)
    m.ResearchUsage.objects.filter(runId=s.run).update(status="failed")
    with pytest.raises(ResearchError, match="TOOL_TURN_REPAIR_ORIGINAL_NOT_ELIGIBLE"):
        repair._original(s.work, turn)


@pytest.mark.parametrize(
    "constraint",
    [
        "Return only the supplied schema.",
        "Return JSON matching the supplied schema.",
        "Return only candidate_id, summary, and gap_ids, matching the supplied schema.",
    ],
)
def test_new_domain_prompt_is_final_only_without_changing_authority(constraint):
    authority = "Never invent a source, permission or task."
    schema = '{"type":"object","required":["status"],"additionalProperties":false}'
    value = {
        "request": {
            "messages": [
                {
                    "role": "system",
                    "content": authority + "\n" + constraint + "\nSchema: " + schema,
                },
                {"role": "user", "content": "unchanged approved context"},
            ]
        }
    }
    old = deepcopy(value)
    converted = tool_loop._final_only_request(value)
    content = converted["request"]["messages"][0]["content"]
    assert value == old and constraint not in content
    assert authority in content and content.endswith(schema)
    assert "final domain reply only" in content
    assert converted["request"]["messages"][1] == old["request"]["messages"][1]
    assert "not native function/tool" in tool_loop.STRUCTURED_OUTPUT_CONTRACT
    assert "bare array" in tool_loop.STRUCTURED_OUTPUT_CONTRACT


def test_dsml_correction_keeps_completed_source_and_saved_turn_receipt(tmp_path):
    run_script(
        tmp_path,
        r"""
run=setup('executing',width=1)
source_calls=[]
def collect(source,owner,spec,saved,**kwargs):
    source_calls.append(spec);return EMPTY.copy()
collection.deep.collect_page=collect
async def request(target,body,timeout,cancelled):
    req=json.loads(body);calls.append(req)
    if len(calls)==1:return reply(ask('research_collect_page'))
    if len(calls)==2:
        raw='[{"name":"research_state","arguments":{}}]</DSML parameter>'
        return 200,{},json.dumps({'choices':[{'message':{'content':raw},'finish_reason':'stop'}],'usage':{'prompt_tokens':10,'completion_tokens':5,'total_tokens':15}}).encode()
    if len(calls)==3:return reply({'finish':True})
    raise AssertionError('Unexpected physical call')
model_client._request=request
advance(run)
assert len(calls)==3 and len(source_calls)==1
assert ResearchTask.objects.filter(runId=run,status='completed').count()==1
snapshot=snapshots(run)[0]
assert snapshot['toolCalls']==1 and snapshot['modelTurns']==2
turn=AgentStep.objects.filter(runId=run,tool=session_store.TURN_TOOL).order_by('sequence').last()
receipt=json.loads(turn.output)['result']
assert receipt['toolTurnRepairAudit']['protocol']=='tool-contract-response-repair-v3'
assert calls[2]['messages'][:-2]==calls[1]['messages']
""",
    )
