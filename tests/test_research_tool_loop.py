"""Real foreground/session/ledger integration with synthetic provider replies."""

import os
import subprocess
import sys

import pytest
from test_parallel_research import COMMON

PREFIX = (
    COMMON.replace(
        "'orchestration_mode':'agent','agent_parallelism':width,",
        "'orchestration_mode':'agent','agent_runtime':'tools','agent_parallelism':width,",
    )
    + r"""
from need2code.research import tool_loop, session_store, agent_messages
target=model_client.ModelTarget('https://fixture.invalid/v1','fixture','fixture','synthetic')
model_client.configured_target=lambda _:target
calls=[]
def reply(value):
    return 200,{},json.dumps({'choices':[{'message':{'content':json.dumps(value)},'finish_reason':'stop'}],
        'usage':{'prompt_tokens':10,'completion_tokens':5,'total_tokens':15}}).encode()
def ask(tool_name, **arguments): return {'tool':{'name':tool_name,'arguments':arguments}}
def final(request):
    payload=json.loads(request['messages'][1]['content'])
    return {'claims':[],'reviewedPassageRefs':[p['ref'] for p in payload['passages']]}
def frozen(run):
    run.refresh_from_db();state=json.loads(run.researchState)
    return json.loads(AgentStep.objects.get(pk=state['foregroundWork']['stepId']).input)
def snapshots(run):
    return [json.loads(row.output) for row in AgentStep.objects.filter(runId=run,tool=session_store.SESSION_TOOL)]
"""
)


def run_script(tmp_path, script):
    result = subprocess.run(
        [sys.executable, "-c", PREFIX + script],
        check=False,
        env={
            **os.environ,
            "NEED2CODE_DATABASE": str(tmp_path / "loop.db"),
            "NEED2CODE_SECRET_KEY": "synthetic-tool-loop",
            "DJANGO_SETTINGS_MODULE": "need2code.settings",
        },
        capture_output=True,
        text=True,
        timeout=90,
    )
    assert result.returncode == 0, result.stdout + result.stderr


def test_model_selects_skills_and_context_across_durable_advances(tmp_path):
    run_script(
        tmp_path,
        r"""
run=setup('analyzing',width=1)
async def request(target,body,timeout,cancelled):
    req=json.loads(body);calls.append(req)
    count=len(calls)
    if count==1: return reply(ask('research_list_skills'))
    if count==2: return reply(ask('research_read_skill',name='research-analysis'))
    if count==3: return reply(ask('research_find_evidence',query='lost'))
    if count==4:
        history=json.loads(req['messages'][-1]['content'])['conversation']
        assert any(m.get('name')=='research_read_skill' for m in history)
        assert any(m.get('name')=='research_find_evidence' for m in history)
        return reply(final(req))
    raise AssertionError('unexpected repeat')
model_client._request=request
advance(run)
assert run.status=='running' and run.error is None and run.leaseToken is None
assert len(calls)==3 and not ResearchProcessedEvidenceV3.objects.filter(runId=run.pk).exists()
work=frozen(run);assert work['agentRuntime']['protocol']==tool_loop.PROTOCOL
assert len(foreground._recovery_calls(work,run=run,state=json.loads(run.researchState)))==3
assert snapshots(run)[0]['modelTurns']==3 and snapshots(run)[0]['toolCalls']==3
advance(run)
assert len(calls)==4
assert ResearchProcessedEvidenceV3.objects.filter(runId=run.pk).count()==1
assert ResearchUsage.objects.filter(runId=run).count()==4
state=json.loads(run.researchState)
assert 'foregroundWork' not in state and run.currentStage=='analyzing'
public=agent_policy.public_state(run,state)
assert public['sessions'][0]['turn_count']==4 and public['sessions'][0]['tool_count']==3
assert not public['sessions'][0]['can_message']
""",
    )


def test_parallel_sources_use_model_loops_and_source_ledger_atomically(tmp_path):
    run_script(
        tmp_path,
        r"""
run=setup(width=2)
barrier=threading.Barrier(2);source_calls=[]
def collect(source,owner,spec,saved,**kwargs):
    source_calls.append(spec['query']);barrier.wait(8);return EMPTY.copy()
collection.deep.collect_page=collect
async def request(target,body,timeout,cancelled):
    req=json.loads(body);calls.append(req)
    history=json.loads(req['messages'][-1]['content'])['conversation']
    return reply({'finish':True} if history else ask('research_collect_page'))
model_client._request=request
advance(run)
assert sorted(source_calls)==['first query','second query']
assert len(calls)==4 and ResearchUsage.objects.filter(runId=run).count()==6
assert ResearchTask.objects.filter(runId=run,status='completed').count()==2
assert len(snapshots(run))==2 and all(s['modelTurns']==2 and s['toolCalls']==1 and s['completed'] for s in snapshots(run))
assert run.currentStage=='executing' and run.status=='running'
assert all(s['turn_count']==2 for s in agent_policy.public_state(run,json.loads(run.researchState))['sessions'])
""",
    )


def test_final_receipt_crash_reuses_paid_session(tmp_path):
    run_script(
        tmp_path,
        r"""
run=setup('analyzing',width=1)
async def request(target,body,timeout,cancelled):
    req=json.loads(body);calls.append(req);return reply(final(req))
model_client._request=request
original=analysis.commit
def crash(*args,**kwargs):raise ResearchError('SYNTHETIC_COMMIT_CRASH')
analysis.commit=crash
try:advance(run)
except ResearchError as e:assert e.code=='SYNTHETIC_COMMIT_CRASH'
else:raise AssertionError('expected crash')
assert snapshots(run)[0]['completed']
assert ResearchUsage.objects.filter(runId=run).count()==1
assert not ResearchProcessedEvidenceV3.objects.filter(runId=run.pk).exists()
analysis.commit=original
resume(run);advance(run)
assert len(calls)==1 and ResearchUsage.objects.filter(runId=run).count()==1
assert ResearchProcessedEvidenceV3.objects.filter(runId=run.pk).count()==1
""",
    )


def test_tool_checkpoint_crash_replays_request_and_skills_without_charge(tmp_path):
    run_script(
        tmp_path,
        r"""
run=setup('analyzing',width=1)
async def request(target,body,timeout,cancelled):
    req=json.loads(body);calls.append(req)
    return reply(ask('research_read_skill',name='research-analysis') if len(calls)==1 else final(req))
model_client._request=request
original=session_store.SessionStore.save_turn
def crash(*args,**kwargs):raise ResearchError('SYNTHETIC_CHECKPOINT_CRASH')
session_store.SessionStore.save_turn=crash
try:advance(run)
except ResearchError as e:assert e.code=='SYNTHETIC_CHECKPOINT_CRASH'
else:raise AssertionError('expected crash')
assert len(calls)==1 and snapshots(run)[0]['toolCalls']==0
session_store.SessionStore.save_turn=original
resume(run);advance(run)
assert len(calls)==2 and ResearchUsage.objects.filter(runId=run).count()==2
assert snapshots(run)[0]['toolCalls']==1
assert ResearchProcessedEvidenceV3.objects.filter(runId=run.pk).count()==1
""",
    )


def test_invalid_tool_response_is_billed_saved_and_never_executes(tmp_path):
    run_script(
        tmp_path,
        r"""
run=setup('analyzing',width=1)
async def request(target,body,timeout,cancelled):
    req=json.loads(body);calls.append(req)
    if len(calls)==1:return reply(ask('research_approve_plan'))
    return reply(final(req))
model_client._request=request
try:advance(run)
except ResearchError as e:assert e.code=='UNKNOWN_TOOL',e.code
else:raise AssertionError('must reject tool')
assert len(calls)==1 and ResearchUsage.objects.filter(runId=run).count()==1
ops=ResearchMemoryOperation.objects.filter(scope__startswith=f'research-model:v1:{run.pk}:')
record=json.loads(ops.get().result)
assert record['status']=='transport_failed' and record['hostRejected'] is True
assert record['retryable'] is True and record['errorCode']=='UNKNOWN_TOOL'
assert 'response' not in record and not ResearchProcessedEvidenceV3.objects.filter(runId=run.pk).exists()
resume(run);advance(run)
assert len(calls)==2 and ResearchUsage.objects.filter(runId=run).count()==2
assert ResearchProcessedEvidenceV3.objects.filter(runId=run.pk).count()==1
""",
    )


@pytest.mark.parametrize("width", [1, 2])
def test_multiturn_budget_counts_every_model_request(tmp_path, width):
    run_script(
        tmp_path,
        f"WIDTH={width}\n"
        + r"""
run=setup('analyzing',width=WIDTH,limit=3)
async def request(target,body,timeout,cancelled):
    calls.append(body);return reply(ask('research_state'))
model_client._request=request
advance(run)
if run.status=='running': advance(run)
assert run.error!='AGENT_BUDGET_EXHAUSTED'
assert len(calls)>=3 and ResearchUsage.objects.filter(runId=run).count()==len(calls)
assert json.loads(run.researchState)['foregroundWork']
""",
    )


def test_collection_transition_stays_local_and_preserves_stage_gate(tmp_path):
    run_script(
        tmp_path,
        r"""
run=setup(width=1)
ResearchTask.objects.filter(runId=run).update(status='completed')
state=json.loads(run.researchState)
choices=controller.candidates(run,state)
choice=next(item for item in choices if item['kind']=='transition')
state['agentControl']['pendingAction']={'candidate':choice,'summary':'Ready for analysis','gap_ids':choice['gap_ids'],'decision_sequence':0}
run.researchState=stringify(state);run.save()
def no_network(*args,**kwargs):raise AssertionError('transition must stay local')
model_client._request=no_network
advance(run)
assert run.currentStage=='analyzing' and run.status=='running'
assert not ResearchUsage.objects.filter(runId=run).exists()
assert not snapshots(run)
""",
    )


def test_coordinator_reads_scope_before_selecting_frozen_action(tmp_path):
    run_script(
        tmp_path,
        r"""
run=setup('analyzing',width=1)
from need2code.core.models import ResearchPlan
planrow=ResearchPlan.objects.get(runId=run)
plan=json.loads(planrow.data);plan['hypotheses'][0]['importance']='supporting'
planrow.data=stringify(plan);planrow.save()
state=json.loads(run.researchState);state['agentControl']['pendingAction']=None
run.researchState=stringify(state);run.save()
async def request(target,body,timeout,cancelled):
    req=json.loads(body);calls.append(req)
    if len(calls)==1:return reply(ask('research_state'))
    payload=json.loads(req['messages'][1]['content'])
    assert payload['observation_version']==3
    eligible=payload['investigation']['eligible_ids']
    assert len(eligible)<len(payload['candidates'])
    selected=next(item for item in payload['candidates'] if item['id'] in eligible)
    return reply({'candidate_id':selected['id'],'summary':'Read the approved original evidence.','gap_ids':selected['gap_ids']})
model_client._request=request
advance(run)
assert len(calls)==2 and snapshots(run)[0]['toolCalls']==1
assert not ResearchProcessedEvidenceV3.objects.filter(runId=run.pk).exists()
state=json.loads(run.researchState)
assert state['agentControl']['pendingAction'] is not None
assert 'core_open_gap' in state['agentControl']['pendingAction']['investigation']['assessment']['reasons']
assert run.currentStage=='analyzing' and ResearchUsage.objects.filter(runId=run).count()==2
""",
    )


def test_cumulative_limit_prevents_unbounded_tools_after_yield(tmp_path):
    run_script(
        tmp_path,
        r"""
run=setup('analyzing',width=1)
original=tool_loop.prepare
def bounded(*args,**kwargs):
    value=original(*args,**kwargs)
    value['agentRuntime']['maxModelTurns']=4
    return value
tool_loop.prepare=bounded
async def request(target,body,timeout,cancelled):
    calls.append(body);return reply(ask('research_state'))
model_client._request=request
advance(run)
try:advance(run)
except ResearchError as e:assert e.code=='AGENT_SESSION_TOOL_LIMIT',e.code
else:raise AssertionError('must stop at cumulative limit')
run.refresh_from_db()
assert len(calls)==4 and snapshots(run)[0]['toolCalls']==3
assert run.status=='failed' and ResearchUsage.objects.filter(runId=run).count()==4
rejected=[json.loads(row.result) for row in ResearchMemoryOperation.objects.filter(
    scope__startswith=f'research-model:v1:{run.pk}:')]
assert any(row['status']=='transport_failed' and row.get('hostRejected') is True and 'response' not in row for row in rejected)
assert not ResearchProcessedEvidenceV3.objects.filter(runId=run.pk).exists()
resume(run)
async def request(target,body,timeout,cancelled):
    req=json.loads(body);calls.append(req);return reply(final(req))
model_client._request=request
advance(run)
assert len(calls)==5 and ResearchProcessedEvidenceV3.objects.filter(runId=run.pk).count()==1
""",
    )


def test_worker_yields_before_claim_expiry_and_continues_frozen_turn(tmp_path):
    run_script(
        tmp_path,
        r"""
from datetime import timedelta
from django.utils import timezone
from asgiref.sync import sync_to_async
run=setup('analyzing',width=1)
def shorten_claim():
    AgentRunJob.objects.filter(run=run).update(claim_until=timezone.now()+timedelta(seconds=400))
async def request(target,body,timeout,cancelled):
    req=json.loads(body);calls.append(req)
    if len(calls)==1:
        await sync_to_async(shorten_claim,thread_sensitive=True)()
        return reply(ask('research_state'))
    return reply(final(req))
model_client._request=request
services.enqueue(run.projectId.userId_id,run.projectId_id,run.pk,command(run))
assert worker.run_once()
run.refresh_from_db();job=AgentRunJob.objects.get(run=run)
assert run.status=='running' and run.error is None and job.status=='queued',job.error
assert len(calls)==1 and snapshots(run)[0]['modelTurns']==2
pending=frozen(run)
assert worker.run_once()
run.refresh_from_db();job.refresh_from_db()
assert len(calls)==2 and ResearchProcessedEvidenceV3.objects.filter(runId=run.pk).count()==1
assert ResearchUsage.objects.filter(runId=run).count()==2
assert job.steps==2 and job.error is None and run.leaseToken is None
""",
    )


@pytest.mark.parametrize("source", [False, True])
def test_unknown_physical_attempt_requires_explicit_resume_of_exact_turn(
    tmp_path, source
):
    run_script(
        tmp_path,
        f"SOURCE={source!r}\n"
        + r"""
from need2code.research import ledger
run=setup('executing' if SOURCE else 'analyzing',width=1)
source_calls=[]
def collect(source,owner,spec,saved,**kwargs):
    source_calls.append(spec);return EMPTY.copy()
collection.deep.collect_page=collect
async def request(target,body,timeout,cancelled):
    req=json.loads(body);calls.append(req)
    if SOURCE:
        return reply({'finish':True} if json.loads(req['messages'][-1]['content'])['conversation'] else ask('research_collect_page'))
    return reply(ask('research_state') if len(calls)==1 else final(req))
model_client._request=request
original=ledger.finish
def crash(ticket,*args,**kwargs):
    if (SOURCE and ticket['call'].purpose=='source_page') or (not SOURCE and len(calls)==2):
        raise ResearchError('SYNTHETIC_LEDGER_CRASH')
    return original(ticket,*args,**kwargs)
ledger.finish=crash
try:advance(run)
except ResearchError as e:assert e.code=='SYNTHETIC_LEDGER_CRASH',e.code
else:raise AssertionError('expected crash')
run.refresh_from_db()
assert run.status=='failed'
unknown=ledger.pending_unknown_ids(run.projectId.userId_id,run.pk,1)
assert len(unknown)==1
before=len(calls)
try:advance(run)
except ResearchError:pass
else:raise AssertionError('explicit resume required')
assert len(calls)==before
ledger.finish=original
resume(run)
run.refresh_from_db()
assert json.loads(run.researchState)['allowedUnknownAttemptIds']==unknown
advance(run)
used=agent_policy.usage(run,json.loads(run.researchState))
if SOURCE:
    assert len(calls)==2 and len(source_calls)==2
    assert used['model_calls']==2 and used['source_pages']==2
    assert ResearchTask.objects.filter(runId=run,status='completed').count()==1
else:
    assert len(calls)==3 and calls[-1]==calls[-2]
    assert used['model_calls']==3
    assert ResearchProcessedEvidenceV3.objects.filter(runId=run.pk).count()==1
assert not json.loads(run.researchState).get('allowedUnknownAttemptIds')
""",
    )


BATCH = r"""
def batch(*items): return {'tools':[{'name':name,'arguments':args} for name,args in items]}
"""

V1_REJECTION = (
    BATCH
    + r"""
def legacy_v1():
    new_prepare=tool_loop.prepare
    def prepare(run,state,prepared,target):
        result=new_prepare(run,state,prepared,target)
        runtime=result.get('agentRuntime')
        if runtime:
            runtime['protocol']=tool_loop.PROTOCOL_V1
            runtime['instructions']=tool_loop.RETRIEVAL_INSTRUCTIONS
            del runtime['maxToolCallsPerTurn']
            runtime.pop('emptyResponseRepair',None)
            runtime.pop('responseRepair',None)
            runtime['tools']=tool_loop._registry(
                runtime['scope'],lambda:None,source=result['purpose']=='source_page',
                projection='contextProjection' in runtime,
                cursor_feedback=runtime.get('readToolErrors')==tool_loop.context_tools.CURSOR_FEEDBACK_PROTOCOL,
            ).definitions()
        return result
    tool_loop.prepare=prepare

def assert_v1_rejection(run, error_code):
    try:
        advance(run)
    except ResearchError as error:
        assert error.code == error_code, error.code
    else:
        raise AssertionError('V1 must reject multiple tool calls in one turn')
    work = frozen(run)
    assert work['agentRuntime']['protocol'] == tool_loop.PROTOCOL_V1
    assert len(calls) == 3 and calls[0] == calls[1] == calls[2]
    session, = snapshots(run)
    assert session['modelTurns'] == 1 and session['toolCalls'] == 0
    attempts = ResearchMemoryOperation.objects.filter(
        scope__startswith=f'research-model:v1:{run.pk}:'
    ).order_by('key')
    receipts = list(attempts.values_list('result', flat=True))
    records = [json.loads(raw) for raw in receipts]
    assert [record['physicalAttempt'] for record in records] == [1, 2, 3]
    for record in records:
        assert record['status'] == 'transport_failed' and record['errorCode'] == error_code
        assert record['hostRejected'] is True and 'response' not in record
        assert record['unknownOutcomePossible'] is False
    usage = ResearchUsage.objects.filter(runId=run)
    assert list(usage.values_list('status', 'totalTokens')) == [('failed', 15)] * 3
    assert {record['usageId'] for record in records} == set(usage.values_list('pk', flat=True))
    # Resume must preserve both the V1 turn and its exhausted physical budget.
    resume(run)
    try:
        advance(run)
    except ResearchError as error:
        assert error.code == 'MODEL_RECOVERY_PHYSICAL_BUDGET_EXHAUSTED', error.code
    else:
        raise AssertionError('resume must not reserve a fourth attempt')
    assert frozen(run) == work and snapshots(run)[0]['toolCalls'] == 0
    assert list(attempts.values_list('result', flat=True)) == receipts
    assert len(calls) == usage.count() == 3
    assert not ResearchProcessedEvidenceV3.objects.filter(runId=run.pk).exists()
"""
)


def test_v2_runs_independent_reads_in_one_turn(tmp_path):
    run_script(
        tmp_path,
        BATCH
        + r"""
run=setup('analyzing',width=1)
async def request(target,body,timeout,cancelled):
    req=json.loads(body);calls.append(req)
    if len(calls)==1:
        assert req['messages'][-2]['content']==(
            tool_loop.BATCH_INSTRUCTIONS+tool_loop.STRUCTURED_OUTPUT_CONTRACT
            +tool_loop.context_tools.CURSOR_FEEDBACK_INSTRUCTIONS)
        return reply(batch(('research_list_skills',{}),('research_state',{}),
            ('research_find_evidence',{'query':'lost'}),('research_find_evidence',{'query':'price'})))
    history=json.loads(req['messages'][-1]['content'])['conversation']
    calls_message=next(m for m in history if m.get('tool_calls'))
    names=['research_list_skills','research_state','research_find_evidence','research_find_evidence']
    assert [c['name'] for c in calls_message['tool_calls']]==names
    assert len({c['id'] for c in calls_message['tool_calls']})==4
    assert [m['name'] for m in history if m.get('role')=='tool']==names
    return reply(final(req))
model_client._request=request
advance(run)
assert len(calls)==2 and ResearchUsage.objects.filter(runId=run).count()==2
saved=snapshots(run)[0]
assert saved['modelTurns']==2 and saved['toolCalls']==4 and saved['completed']
first=AgentStep.objects.get(pk=saved['turns'][0]['stepId'])
assert [r['name'] for r in json.loads(first.output)['tool_receipts']]==[
    'research_list_skills','research_state','research_find_evidence','research_find_evidence']
from need2code.research import research_trace
steps=list(AgentStep.objects.filter(runId=run))
trace=research_trace.collect(run,json.loads(run.researchState)['revision'],steps,
    {row.pk:json.loads(row.input) for row in steps})
assert [t['arguments']['query'] for t in trace['tools']]==['lost','price']
assert trace['metrics']['searches']==2 and trace['metrics']['duplicate_searches']==0
assert ResearchProcessedEvidenceV3.objects.filter(runId=run.pk).count()==1
""",
    )


CAPTURED_TOOL_DOCUMENTS = """
{"tool":{"name":"research_state","arguments":{}}}

{"tool":{"name":"research_find_evidence","arguments":{"query":"read-later backlog unread saved articles guilt anxiety friction","hypothesis_id":"h1","limit":8}}}

{"tool":{"name":"research_list_skills","arguments":{}}}"""


def test_concatenated_single_tool_documents_parse_as_one_batch():
    from need2code.research import tool_loop

    calls = tool_loop.concatenated_tool_calls(CAPTURED_TOOL_DOCUMENTS, 4)
    assert [item["name"] for item in calls] == [
        "research_state",
        "research_find_evidence",
        "research_list_skills",
    ]
    assert (
        tool_loop.concatenated_tool_calls(CAPTURED_TOOL_DOCUMENTS + " trailing", 4)
        is None
    )
    assert (
        tool_loop.concatenated_tool_calls(
            '{"tool":{"name":"research_state","name":"other","arguments":{}}}\n'
            '{"tool":{"name":"research_list_skills","arguments":{}}}',
            4,
        )
        is None
    )
    assert (
        tool_loop.concatenated_tool_calls(
            '{"tool":{"name":"research_state","arguments":{}}}', 4
        )
        is None
    )
    assert tool_loop.concatenated_tool_calls(CAPTURED_TOOL_DOCUMENTS, 2) is None
    appended = (
        '{"tools":[{"name":"research_find_evidence","arguments":{"query":"read later","hypothesis_id":"h1","limit":8}}]}'
        '\n[{"tool_call_id":"call_0","name":"research_find_evidence","content":{"hits":[]}}]'
    )
    leading = tool_loop.leading_tool_value(appended)
    assert leading["tools"][0]["arguments"]["query"] == "read later"
    assert (
        tool_loop.leading_tool_value(
            '{"tool":{"name":"research_state","arguments":{}}}'
        )
        is None
    )


def test_v2_runs_concatenated_read_only_tool_documents(tmp_path):
    run_script(
        tmp_path,
        "captured = "
        + repr(CAPTURED_TOOL_DOCUMENTS)
        + r"""
def raw_reply(text):
    return 200,{},json.dumps({'choices':[{'message':{'content':text,'finish_reason':'stop'}}],
        'usage':{'prompt_tokens':10,'completion_tokens':5,'total_tokens':15}}).encode()
run=setup('analyzing',width=1)
async def request(target,body,timeout,cancelled):
    req=json.loads(body);calls.append(req)
    if len(calls)==1:return raw_reply(captured)
    history=json.loads(req['messages'][-1]['content'])['conversation']
    assert [m['name'] for m in history if m.get('role')=='tool']==[
        'research_state','research_find_evidence','research_list_skills']
    return reply(final(req))
model_client._request=request
advance(run)
assert len(calls)==2 and snapshots(run)[0]['toolCalls']==3
assert ResearchProcessedEvidenceV3.objects.filter(runId=run.pk).count()==1
""",
    )


def test_v2_rejects_concatenated_side_effect_tool(tmp_path):
    run_script(
        tmp_path,
        r"""
def raw_reply(text):
    return 200,{},json.dumps({'choices':[{'message':{'content':text,'finish_reason':'stop'}}],
        'usage':{'prompt_tokens':10,'completion_tokens':5,'total_tokens':15}}).encode()
run=setup('executing',width=1)
captured='{"tool":{"name":"research_state","arguments":{}}}\n{"tool":{"name":"research_collect_page","arguments":{}}}'
async def request(target,body,timeout,cancelled):
    calls.append(body);return raw_reply(captured)
model_client._request=request
try:advance(run)
except ResearchError as e:assert e.code=='AGENT_TOOL_BATCH_NOT_READ_ONLY',e.code
else:raise AssertionError('collection must not share a concatenated turn')
assert len(calls)==1 and snapshots(run)[0]['toolCalls']==0
""",
    )


def test_unknown_evidence_id_does_not_drop_the_real_read(tmp_path):
    run_script(
        tmp_path,
        r"""
from need2code.core.models import ResearchEvidence
run=setup('analyzing',width=1)
evidence=ResearchEvidence.objects.filter(runId=run).values_list('id',flat=True).first()
async def request(target,body,timeout,cancelled):
    req=json.loads(body);calls.append(req)
    if len(calls)==1:
        return reply({'tools':[
            {'name':'research_read_evidence','arguments':{'evidence_id':'does-not-exist'}},
            {'name':'research_read_evidence','arguments':{'evidence_id':evidence}},
        ]})
    history=json.loads(req['messages'][-1]['content'])['conversation']
    results=[m['content'] for m in history if m.get('role')=='tool']
    assert results[0]=={'error':'CONTEXT_REFERENCE_UNAVAILABLE','evidence_id':'does-not-exist'}
    assert results[1]['evidence_id']==evidence and 'text' in results[1]
    return reply(final(req))
model_client._request=request
advance(run)
assert len(calls)==2 and snapshots(run)[0]['toolCalls']==2
assert ResearchProcessedEvidenceV3.objects.filter(runId=run.pk).count()==1
""",
    )


def test_v1_rejects_concatenated_tool_documents(tmp_path):
    run_script(
        tmp_path,
        V1_REJECTION
        + "captured = "
        + repr(CAPTURED_TOOL_DOCUMENTS)
        + r"""
def raw_reply(text):
    return 200,{},json.dumps({'choices':[{'message':{'content':text,'finish_reason':'stop'}}],
        'usage':{'prompt_tokens':10,'completion_tokens':5,'total_tokens':15}}).encode()
legacy_v1()
run=setup('analyzing',width=1)
async def request(target,body,timeout,cancelled):
    calls.append(body);return raw_reply(captured)
model_client._request=request
assert_v1_rejection(run,'MODEL_INVALID_JSON')
""",
    )


def test_v2_rejects_side_effect_tools_inside_a_batch(tmp_path):
    run_script(
        tmp_path,
        BATCH
        + r"""
run=setup('analyzing',width=1)
async def request(target,body,timeout,cancelled):
    calls.append(body)
    return reply(batch(('research_state',{}),
        ('research_message_subagent',{'session_id':'x','text':'hello'})))
model_client._request=request
try:advance(run)
except ResearchError as e:assert e.code=='AGENT_TOOL_BATCH_NOT_READ_ONLY',e.code
else:raise AssertionError('side-effect tool must not share a turn')
assert len(calls)==1 and ResearchUsage.objects.filter(runId=run).count()==1
assert snapshots(run)[0]['toolCalls']==0
record=json.loads(ResearchMemoryOperation.objects.get(scope__startswith=f'research-model:v1:{run.pk}:').result)
assert record['status']=='transport_failed' and record['hostRejected'] is True and 'response' not in record
assert not AgentStep.objects.filter(runId=run,tool=session_store.MESSAGE_TOOL).exists()
resume(run)
async def request(target,body,timeout,cancelled):
    req=json.loads(body);calls.append(req);return reply(final(req))
model_client._request=request
advance(run)
assert len(calls)==2 and ResearchProcessedEvidenceV3.objects.filter(runId=run.pk).count()==1
""",
    )


def test_collection_finish_without_page_can_resume(tmp_path):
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
    if len(calls)==1:return reply({'finish':True})
    history=json.loads(req['messages'][-1]['content'])['conversation']
    return reply({'finish':True} if history else ask('research_collect_page'))
model_client._request=request
try:advance(run)
except ResearchError as e:assert e.code=='AGENT_COLLECTION_NOT_EXECUTED',e.code
else:raise AssertionError('finish without the frozen page must fail')
assert source_calls==[] and len(calls)==1
record=json.loads(ResearchMemoryOperation.objects.get(scope__startswith=f'research-model:v1:{run.pk}:').result)
assert record['status']=='transport_failed' and record['hostRejected'] is True
assert record['errorCode']=='AGENT_COLLECTION_NOT_EXECUTED' and 'response' not in record
resume(run);advance(run)
assert len(calls)==3 and len(source_calls)==1
assert ResearchTask.objects.filter(runId=run,status='completed').count()==1
""",
    )


def test_v2_rejects_batches_over_the_per_turn_cap(tmp_path):
    run_script(
        tmp_path,
        BATCH
        + r"""
run=setup('analyzing',width=1)
async def request(target,body,timeout,cancelled):
    calls.append(body);return reply(batch(*[('research_state',{})]*5))
model_client._request=request
try:advance(run)
except ResearchError as e:assert e.code=='INVALID_AGENT_TOOL_REPLY',e.code
else:raise AssertionError('oversized batch must be rejected')
assert len(calls)==1 and snapshots(run)[0]['toolCalls']==0
""",
    )


def test_v2_batch_crash_replays_paid_turn_and_saves_receipts_once(tmp_path):
    run_script(
        tmp_path,
        BATCH
        + r"""
run=setup('analyzing',width=1)
async def request(target,body,timeout,cancelled):
    req=json.loads(body);calls.append(req)
    return reply(batch(('research_state',{}),('research_list_skills',{}))
        if len(calls)==1 else final(req))
model_client._request=request
original=session_store.SessionStore.save_turn
saves=[]
def crash(*args,**kwargs):
    saves.append(kwargs.get('tool_receipts'));raise ResearchError('SYNTHETIC_CHECKPOINT_CRASH')
session_store.SessionStore.save_turn=crash
try:advance(run)
except ResearchError as e:assert e.code=='SYNTHETIC_CHECKPOINT_CRASH'
else:raise AssertionError('expected crash')
assert len(saves)==1 and [r['name'] for r in saves[0]]==['research_state','research_list_skills']
assert len(calls)==1 and snapshots(run)[0]['toolCalls']==0
session_store.SessionStore.save_turn=original
resume(run);advance(run)
assert len(calls)==2 and ResearchUsage.objects.filter(runId=run).count()==2
assert snapshots(run)[0]['toolCalls']==2
assert ResearchProcessedEvidenceV3.objects.filter(runId=run.pk).count()==1
""",
    )


def test_frozen_v1_session_keeps_single_call_protocol(tmp_path):
    run_script(
        tmp_path,
        V1_REJECTION
        + r"""
legacy_v1()
run=setup('analyzing',width=1)
async def request(target,body,timeout,cancelled):
    req=json.loads(body);calls.append(req)
    assert req['messages'][-2]['content']==tool_loop.RETRIEVAL_INSTRUCTIONS
    return reply(batch(('research_state',{}),('research_list_skills',{})))
model_client._request=request
assert_v1_rejection(run,'INVALID_ANALYSIS_OUTPUT')
""",
    )


ROUTED = r"""
def routed(fast='fast-model',deep='deep-model',effort='high'):
    return model_client.ModelTarget('https://fixture.invalid/v1','fixture','openai/fixture','synthetic',
        routes=model_client.Routes('fixture','openai/fixture',fast,deep,effort))
"""


def test_routed_fast_tier_runs_analysis_end_to_end(tmp_path):
    run_script(
        tmp_path,
        ROUTED
        + r"""
target=routed()
run=setup('analyzing',width=1)
async def request(t,body,timeout,cancelled):
    req=json.loads(body);calls.append(req)
    assert t.model=='fast-model'
    return reply(ask('research_state') if len(calls)==1 else final(req))
model_client._request=request
advance(run)
assert [c['model'] for c in calls]==['fast-model','fast-model']
assert all(c['temperature']==0.2 and 'reasoning_effort' not in c for c in calls)
assert list(ResearchUsage.objects.filter(runId=run).values_list('model',flat=True))==['openai/fast-model']*2
assert ResearchProcessedEvidenceV3.objects.filter(runId=run.pk).count()==1
""",
    )


def test_routing_change_cannot_redirect_frozen_work(tmp_path):
    run_script(
        tmp_path,
        ROUTED
        + r"""
target=routed()
run=setup('analyzing',width=1)
async def request(t,body,timeout,cancelled):
    req=json.loads(body);calls.append(req)
    return reply(ask('research_state') if len(calls)<=3 else final(req))
model_client._request=request
advance(run)
assert len(calls)==3 and frozen(run)['target']['model']=='fast-model'
assert frozen(run)['agentRuntime']['modelTarget']['model']=='fast-model'
target=routed(fast='other-fast')
try:advance(run)
except ResearchError as e:assert e.code=='MODEL_RECOVERY_REQUEST_CHANGED',e.code
else:raise AssertionError('changed tier model must not resume frozen work')
assert len(calls)==3
target=routed()
run.refresh_from_db();advance(run)
assert len(calls)==4 and calls[-1]['model']=='fast-model'
assert ResearchProcessedEvidenceV3.objects.filter(runId=run.pk).count()==1
""",
    )


def test_routed_parallel_batch_freezes_tier_for_parent_and_children(tmp_path):
    run_script(
        tmp_path,
        ROUTED
        + r"""
target=routed()
run=setup('analyzing',width=2)
async def request(t,body,timeout,cancelled):
    req=json.loads(body);calls.append(req);return reply(final(req))
model_client._request=request
advance(run)
assert len(calls)==2 and {c['model'] for c in calls}=={'fast-model'}
assert ResearchProcessedEvidenceV3.objects.filter(runId=run.pk).count()==2
steps=[json.loads(r.input) for r in AgentStep.objects.filter(runId=run) if r.input.startswith('{')]
works=[s for s in steps if isinstance(s,dict) and s.get('purpose') in ('parallel_research','research_analysis')]
assert works and all(w['target']['model']=='fast-model' for w in works)
assert {w['purpose'] for w in works}=={'parallel_research','research_analysis'}
""",
    )
