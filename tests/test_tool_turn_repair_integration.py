"""Blank-response correction preserves sessions, source receipts and recovery."""

import pytest
from test_research_tool_loop import run_script

EMPTY_REPLY = r"""
def blank_reply():
    return 200,{},json.dumps({'choices':[{'message':{'content':' \n  '},'finish_reason':'stop'}],
        'usage':{'prompt_tokens':10,'completion_tokens':3,'total_tokens':13}}).encode()
"""


@pytest.mark.parametrize("crash_point", ["checkpoint", "commit"])
def test_saved_source_does_not_repeat_after_corrected_reply_and_lost_commit(
    tmp_path, crash_point
):
    run_script(
        tmp_path,
        f"CRASH_POINT={crash_point!r}\n"
        + EMPTY_REPLY
        + r"""
from need2code.research import ledger, tool_turn_repair
run=setup('executing',width=1)
source_calls=[]
def collect(source,owner,spec,saved,**kwargs):
    source_calls.append(spec);return EMPTY.copy()
collection.deep.collect_page=collect
async def request(target,body,timeout,cancelled):
    req=json.loads(body);calls.append(req)
    if len(calls)==1:return reply(ask('research_collect_page'))
    if len(calls)==2:return blank_reply()
    if len(calls)==3:return reply({'finish':True})
    raise AssertionError('Paid response should replay')
model_client._request=request
original_save=session_store.SessionStore.save_turn
original_commit=collection.commit
def crash_save(self,turn,result,**kwargs):
    if result.get('toolTurnRepairAudit'):raise ResearchError('SYNTHETIC_CORRECTED_CHECKPOINT_CRASH')
    return original_save(self,turn,result,**kwargs)
def crash_commit(*args,**kwargs):raise ResearchError('SYNTHETIC_CORRECTED_COMMIT_CRASH')
if CRASH_POINT=='checkpoint':session_store.SessionStore.save_turn=crash_save
else:collection.commit=crash_commit
try:advance(run)
except ResearchError as e:assert e.code.startswith('SYNTHETIC_CORRECTED_'),e.code
else:raise AssertionError('Expected synthetic interruption')
run.refresh_from_db()
assert len(calls)==3 and len(source_calls)==1
assert snapshots(run)[0]['toolCalls']==1
work=frozen(run)
assert work['agentRuntime']['responseRepair']==tool_loop.CONTRACT_RESPONSE_REPAIR_PROTOCOL
descriptors=foreground._recovery_calls(work,run=run,state=json.loads(run.researchState))
corrections=[d for d in descriptors if d['ordinal']==1]
assert len(corrections)==1
assert corrections[0]['request']!=calls[1] and corrections[0]['request']==calls[2]
session_store.SessionStore.save_turn=original_save
collection.commit=original_commit
resume(run);advance(run)
assert len(calls)==3 and len(source_calls)==1
assert ResearchTask.objects.filter(runId=run,status='completed').count()==1
session=snapshots(run)[0]
assert session['toolCalls']==1 and session['modelTurns']==2 and session['completed']
turn=AgentStep.objects.filter(runId=run,tool=session_store.TURN_TOOL).order_by('sequence').last()
receipt=json.loads(turn.output)['result']
assert receipt['toolTurnRepairAudit']
attempt=json.loads(ResearchMemoryOperation.objects.get(pk=receipt['attemptId']).result)
assert attempt['ordinal']==1
assert ResearchUsage.objects.filter(runId=run,purpose='research_agent_turn').count()==3
assert ResearchUsage.objects.filter(runId=run,purpose='research_agent_turn',status='failed').count()==1
""",
    )


def test_unknown_correction_attempt_requires_resume_and_reuses_exact_request(tmp_path):
    run_script(
        tmp_path,
        EMPTY_REPLY
        + r"""
from need2code.research import ledger
run=setup('executing',width=1)
source_calls=[]
def collect(source,owner,spec,saved,**kwargs):
    source_calls.append(spec);return EMPTY.copy()
collection.deep.collect_page=collect
async def request(target,body,timeout,cancelled):
    req=json.loads(body);calls.append(req)
    if len(calls)==1:return reply(ask('research_collect_page'))
    if len(calls)==2:return blank_reply()
    return reply({'finish':True})
model_client._request=request
original=ledger.finish
def crash(ticket,*args,**kwargs):
    if ticket['call'].ordinal==1:raise ResearchError('SYNTHETIC_CORRECTION_LEDGER_CRASH')
    return original(ticket,*args,**kwargs)
ledger.finish=crash
try:advance(run)
except ResearchError as e:assert e.code=='SYNTHETIC_CORRECTION_LEDGER_CRASH',e.code
else:raise AssertionError('Expected unknown correction outcome')
run.refresh_from_db()
unknown=ledger.pending_unknown_ids(run.projectId.userId_id,run.pk,1)
assert len(unknown)==1 and len(calls)==3 and len(source_calls)==1
assert json.loads(ResearchMemoryOperation.objects.get(pk=unknown[0]).result)['ordinal']==1
try:advance(run)
except ResearchError:pass
else:raise AssertionError('Explicit resume must remain required')
assert len(calls)==3
ledger.finish=original
resume(run)
run.refresh_from_db()
assert json.loads(run.researchState)['allowedUnknownAttemptIds']==unknown
advance(run)
assert len(calls)==4 and calls[2]==calls[3] and len(source_calls)==1
assert snapshots(run)[0]['toolCalls']==1
assert ResearchTask.objects.filter(runId=run,status='completed').count()==1
""",
    )


def test_old_frozen_runtime_does_not_gain_blank_response_repair(tmp_path):
    run_script(
        tmp_path,
        EMPTY_REPLY
        + r"""
run=setup('analyzing',width=1)
original_prepare=tool_loop.prepare
def old_prepare(*args,**kwargs):
    prepared=original_prepare(*args,**kwargs)
    prepared['agentRuntime'].pop('emptyResponseRepair',None)
    prepared['agentRuntime'].pop('responseRepair',None)
    runtime=prepared['agentRuntime']
    runtime['tools']=tool_loop._registry(
        runtime['scope'],lambda:None,source=prepared['purpose']=='source_page',
        projection='contextProjection' in runtime,
        cursor_feedback=runtime.get('readToolErrors')==tool_loop.context_tools.CURSOR_FEEDBACK_PROTOCOL,
    ).definitions()
    return prepared
tool_loop.prepare=old_prepare
async def request(target,body,timeout,cancelled):
    calls.append(json.loads(body));return blank_reply()
model_client._request=request
try:advance(run)
except ResearchError as e:assert e.code=='MODEL_EMPTY_RESPONSE',e.code
else:raise AssertionError('Old runtime must retain old behavior')
assert len(calls)==3 and calls[0]==calls[1]==calls[2]
work=frozen(run)
assert 'emptyResponseRepair' not in work['agentRuntime'] and 'responseRepair' not in work['agentRuntime']
tool_loop.prepare=original_prepare
resume(run)
try:advance(run)
except ResearchError as e:assert e.code=='MODEL_RECOVERY_PHYSICAL_BUDGET_EXHAUSTED',e.code
else:raise AssertionError('Resume cannot silently upgrade a frozen runtime')
assert len(calls)==ResearchUsage.objects.filter(runId=run).count()==3
assert not ResearchProcessedEvidenceV3.objects.filter(runId=run.pk).exists()
""",
    )


def test_correction_stops_after_one_billed_repair_past_legacy_limit(tmp_path):
    run_script(
        tmp_path,
        EMPTY_REPLY
        + r"""
run=setup('analyzing',width=1,limit=1)
async def request(target,body,timeout,cancelled):
    calls.append(json.loads(body));return blank_reply()
model_client._request=request
try:advance(run)
except ResearchError as e:assert e.code=='MODEL_EMPTY_RESPONSE',e.code
else:raise AssertionError('The invalid correction must stop the turn')
run.refresh_from_db()
assert run.status=='failed' and run.error=='MODEL_EMPTY_RESPONSE'
assert len(calls)==2 and calls[0]!=calls[1]
assert ResearchUsage.objects.filter(runId=run).count()==2
assert not ResearchProcessedEvidenceV3.objects.filter(runId=run.pk).exists()
""",
    )
