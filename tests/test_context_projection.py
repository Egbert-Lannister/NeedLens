"""Prompt compaction preserves tool pairs, provenance and physical-call replay."""

from copy import deepcopy

import pytest

from need2code.research import agent_policy, context_tools
from need2code.research import context_projection as projection
from need2code.research.identity import stringify
from need2code.research.persistence import ResearchError


def exchange(index, length=2000):
    return [
        {
            "role": "assistant",
            "content": None,
            "tool_calls": [
                {
                    "id": str(index),
                    "name": "research_read_evidence",
                    "arguments": {"start": index},
                }
            ],
        },
        {
            "role": "tool",
            "tool_call_id": str(index),
            "name": "research_read_evidence",
            "content": {"text": "证据" * length, "source": str(index)},
        },
    ]


def test_projection_retains_constraints_and_pairs_without_mutating_history():
    messages = [{"role": "user", "content": "Keep checking the counterevidence"}]
    for index in range(12):
        messages += exchange(index)
    original = deepcopy(messages)
    result = projection.project(
        messages,
        memory=[],
        history=[{"turn_id": str(i)} for i in range(12)],
        unit={"question": "Does this work?"},
        budget_bytes=20000,
    )
    assert messages == original
    assert result["omitted_exchanges"] > 0
    assert projection.size(result) <= 20000
    assert result["conversation"][0] == messages[0]
    tools = [message for message in result["conversation"] if message["role"] == "tool"]
    ids = {
        call["id"]
        for message in result["conversation"]
        for call in message.get("tool_calls", [])
    }
    assert {message["tool_call_id"] for message in tools} == ids
    assert len(result["history"]) == 12


def test_required_user_clarifications_are_not_silently_dropped():
    with pytest.raises(ResearchError, match="CONTEXT_PROJECTION_REQUIRED_TOO_LARGE"):
        projection.project(
            [{"role": "user", "content": "x" * 20000}],
            memory=[],
            history=[],
            unit={},
            budget_bytes=2000,
        )


def test_omitted_memory_has_explicit_reread_and_conflicts_remain_separate():
    memory = [
        {
            "kind": "conflict",
            "entries": [{"support": "x" * 5000, "oppose": "y" * 5000}],
            "complete": True,
            "total_matches": 1,
        }
    ]
    result = projection.project(
        [], memory=memory, history=[], unit={}, budget_bytes=2000
    )
    assert result["working_memory"][0]["projection_omitted"]
    assert result["working_memory"][0]["reread"]["kind"] == "conflict"
    assert memory[0]["entries"]


def test_projection_lists_retrieval_and_drops_it_before_user_text():
    record = {
        "searches": [
            {
                "ids": ("e",),
                "query": f"q{index}",
                "matched_ids": ["e"],
                "hypothesis_id": None,
                "variants": (),
                "value": {"excerpt": "x" * 40},
            }
            for index in range(40)
        ],
        "reads": [
            {"evidence_id": "e", "content_hash": "current", "ranges": [[0, 12]]},
            {"evidence_id": "e", "content_hash": "stale", "ranges": [[0, 4]]},
        ],
    }
    view = context_tools.projection_retrieval(record, ["e"], {"e": "current"})
    assert view["truncated"] is True and len(view["searches"]) == 32
    assert view["searches"][0]["query"] == "q8"
    assert "excerpt" not in stringify(view["searches"])
    assert view["reads"] == [
        {"evidence_id": "e", "content_hash": "current", "ranges": [[0, 12]]}
    ]
    assert record["searches"][0]["query"] == "q0"
    messages = [{"role": "user", "content": "Keep this"}]
    shown = projection.project(
        messages,
        memory=[],
        history=[],
        unit={},
        retrieval=view,
        budget_bytes=100000,
    )
    assert shown["retrieval"]["searches"] and shown["retrieval"]["reads"]
    assert shown["conversation"][0]["content"] == "Keep this"
    empty = projection.project(
        messages, memory=[], history=[], unit={}, budget_bytes=100000
    )
    tight = projection.project(
        messages,
        memory=[],
        history=[],
        unit={},
        retrieval=view,
        budget_bytes=projection.size(empty),
    )
    assert tight["retrieval"]["searches"] == [] and tight["retrieval"]["reads"] == []
    assert tight["retrieval"]["truncated"] is True
    assert tight["conversation"][0]["content"] == "Keep this"


def test_orphaned_tool_result_is_rejected():
    with pytest.raises(ResearchError, match="CONTEXT_PROJECTION_HISTORY_CHANGED"):
        projection.project(exchange(1)[1:], memory=[], history=[], unit={})


def test_new_profiles_are_opt_in_and_fixed_at_creation():
    old = agent_policy.initial_state(
        {"orchestration_mode": "agent", "agent_runtime": "tools"}
    )
    assert "inquiryProtocol" not in old
    new = agent_policy.initial_state(
        {
            "orchestration_mode": "agent",
            "agent_runtime": "tools",
            "agent_research": True,
            "agent_profiles": {"contextProfile": "full-v1"},
        }
    )
    assert new["inquiryProtocol"] == "research-inquiries-v1"
    assert new["agentControl"]["contextProfile"] == "full-v1"
    assert new["agentControl"]["retrievalProfile"] == "hybrid-v1"
    with pytest.raises(ResearchError, match="INVALID_AGENT_RESEARCH"):
        agent_policy.initial_state({"agent_research": True})


def test_durable_projected_turns_read_history_and_replay_without_double_billing(
    tmp_path,
):
    from test_research_tool_loop import run_script

    run_script(
        tmp_path,
        r"""
from need2code.research import context_projection
run=setup('analyzing',width=1)
state=json.loads(run.researchState)
state['agentControl'].update(contextProfile='projection-v1',contextBudgetBytes=196608)
run.researchState=stringify(state);run.save()
seen=[]
async def request(target,body,timeout,cancelled):
    req=json.loads(body);calls.append(req)
    view=json.loads(req['messages'][-1]['content']);seen.append(view)
    if len(calls)<=5: return reply(ask('research_list_skills'))
    if len(calls)==6:
        assert view['omitted_exchanges']>=1
        return reply(ask('research_read_history',turn_id=view['history'][0]['turn_id']))
    assert any(m.get('name')=='research_read_history' for m in view['conversation'])
    return reply(final(req))
model_client._request=request
original=session_store.SessionStore.save_turn
def crash(*args,**kwargs): raise ResearchError('SYNTHETIC_CHECKPOINT_CRASH')
session_store.SessionStore.save_turn=crash
try: advance(run)
except ResearchError as error: assert error.code=='SYNTHETIC_CHECKPOINT_CRASH'
else: raise AssertionError('Expected persisted request crash')
first=frozen(run)
session_store.SessionStore.save_turn=original
resume(run)
for _ in range(4):
    advance(run)
    if ResearchProcessedEvidenceV3.objects.filter(runId=run.pk).exists(): break
assert len(calls)==7
assert ResearchUsage.objects.filter(runId=run).count()==7
records=AgentStep.objects.filter(runId=run,tool=context_projection.TOOL)
assert records.count()==7
assert snapshots(run)[0]['toolCalls']==6
assert len(snapshots(run)[0]['checkpoint']['tool_results'])==6
assert ResearchProcessedEvidenceV3.objects.filter(runId=run.pk).count()==1
assert first['agentRuntime']['contextProjection']['protocol']==context_projection.PROTOCOL
""",
    )
