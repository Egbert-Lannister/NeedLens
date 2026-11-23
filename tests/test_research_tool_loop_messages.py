"""Messages cross real persisted model turns without rewriting paid requests."""

import pytest
from test_research_tool_loop import run_script


def test_final_inflight_message_yields_then_consumes_without_rewriting_request(
    tmp_path,
):
    run_script(
        tmp_path,
        r"""
run=setup('analyzing',width=1)
entered=threading.Event();release=threading.Event();errors=[]
async def request(target,body,timeout,cancelled):
    req=json.loads(body);calls.append(req)
    if len(calls)==1:
        entered.set()
        assert await asyncio.to_thread(release.wait,8)
    else:
        assert len(calls)==2
        history=json.loads(req['messages'][-1]['content'])['conversation']
        received=[m for m in history if m.get('role')=='user' and isinstance(m.get('content'),dict)]
        assert len(received)==1,received
        assert received[0]['content']['messages'][0]['text']=='Recheck this approved passage before finishing.'
    return reply(final(req))
model_client._request=request
def drive():
    close_old_connections()
    try:advance(run)
    except Exception as error:errors.append(error)
    finally:connection.close()
thread=threading.Thread(target=drive);thread.start()
assert entered.wait(12)
work=frozen(run);state=json.loads(run.researchState)
parent=AgentStep.objects.get(pk=state['foregroundWork']['stepId'])
parent_input=parent.input
snapshot=session_store.read_session(run,state,work)
turn=snapshot['pendingTurn'];turn_input=AgentStep.objects.get(pk=turn['stepId']).input
lease=(run.leaseToken,run.leaseUntil)
body={**command(run),'expectedSubagentVersion':snapshot['version'],'message':'Recheck this approved passage before finishing.'}
message=agent_messages.enqueue(run.projectId.userId_id,run.projectId_id,run.pk,parent.pk,body)
run.refresh_from_db()
assert (run.leaseToken,run.leaseUntil)==lease
assert AgentStep.objects.get(pk=parent.pk).input==parent_input
assert AgentStep.objects.get(pk=turn['stepId']).input==turn_input
release.set();thread.join(20)
assert not thread.is_alive() and not errors,errors
run.refresh_from_db();state=json.loads(run.researchState)
assert run.status=='running' and run.error is None and 'foregroundWork' in state
assert len(calls)==1 and ResearchUsage.objects.filter(runId=run).count()==1
assert not ResearchProcessedEvidenceV3.objects.filter(runId=run.pk).exists()
snapshot=session_store.read_session(run,state,work)
assert snapshot['completed'] is None and snapshot['inbox'][0]['id']==message['id']
assert snapshot['turns'][0]['result']['attemptId']
assert AgentStep.objects.get(pk=turn['stepId']).input==turn_input
advance(run)
assert len(calls)==2 and ResearchUsage.objects.filter(runId=run).count()==2
assert ResearchProcessedEvidenceV3.objects.filter(runId=run.pk).count()==1
assert AgentStep.objects.get(pk=message['id']).status=='completed'
assert AgentStep.objects.get(pk=parent.pk).input==parent_input
assert AgentStep.objects.get(pk=turn['stepId']).input==turn_input
assert agent_messages.enqueue(run.projectId.userId_id,run.projectId_id,run.pk,parent.pk,body)==message
""",
    )


def test_completed_peer_is_a_soft_tool_receipt_and_batch_can_finish(tmp_path):
    run_script(
        tmp_path,
        r"""
run=setup('analyzing',width=2)
finished=threading.Event();counts={'h1':0,'h2':0}
original_complete=session_store.SessionStore.complete
def complete(self,*args,**kwargs):
    result=original_complete(self,*args,**kwargs)
    if self.work['context']['work']['hypothesis']['id']=='h1':finished.set()
    return result
session_store.SessionStore.complete=complete
async def request(target,body,timeout,cancelled):
    req=json.loads(body);calls.append(req)
    hypothesis=json.loads(req['messages'][1]['content'])['hypothesis']['id']
    counts[hypothesis]+=1
    if hypothesis=='h1':return reply(final(req))
    history=json.loads(req['messages'][-1]['content'])['conversation']
    if counts[hypothesis]==1:return reply(ask('research_list_subagents'))
    if counts[hypothesis]==2:
        assert await asyncio.to_thread(finished.wait,10)
        listed=next(m['content'] for m in history if m.get('name')=='research_list_subagents')
        assert len(listed)==1
        return reply(ask('research_message_subagent',session_id=listed[0]['session_id'],text='A late suggestion within this approved task.'))
    assert counts[hypothesis]==3
    result=next(m['content'] for m in history if m.get('name')=='research_message_subagent')
    assert result=={'delivered':False,'reason':'AGENT_SESSION_COMPLETED'},result
    return reply(final(req))
model_client._request=request
advance(run)
assert run.status=='running' and run.error is None
assert counts=={'h1':1,'h2':3},counts
assert ResearchUsage.objects.filter(runId=run).count()==4
assert ResearchProcessedEvidenceV3.objects.filter(runId=run.pk).count()==2
assert not AgentStep.objects.filter(runId=run,tool=session_store.MESSAGE_TOOL).exists()
assert all(item['completed'] for item in snapshots(run))
""",
    )


@pytest.mark.parametrize("after_checkpoint", [False, True])
def test_sibling_messages_survive_crash_and_explicit_resume_exactly_once(
    tmp_path, after_checkpoint
):
    run_script(
        tmp_path,
        f"AFTER_CHECKPOINT={after_checkpoint!r}\n"
        + r"""
run=setup('analyzing',width=2)
ready=threading.Barrier(2);sent=threading.Barrier(2);counts={'h1':0,'h2':0};seen_messages={}
original_send=tool_loop.PersistentAdapter.send
def synchronized_send(self,args,context):
    result=original_send(self,args,context)
    sent.wait(10)
    return result
tool_loop.PersistentAdapter.send=synchronized_send
original_save=session_store.SessionStore.save_turn
def lose_checkpoint(self,turn,result,**kwargs):
    tools=kwargs.get('tool_receipts') or []
    if tools and tools[-1]['name']=='research_message_subagent':
        if AFTER_CHECKPOINT:original_save(self,turn,result,**kwargs)
        raise ResearchError('SYNTHETIC_MESSAGE_CHECKPOINT_CRASH')
    return original_save(self,turn,result,**kwargs)
session_store.SessionStore.save_turn=lose_checkpoint
async def request(target,body,timeout,cancelled):
    req=json.loads(body);calls.append(req)
    hypothesis=json.loads(req['messages'][1]['content'])['hypothesis']['id']
    counts[hypothesis]+=1
    history=json.loads(req['messages'][-1]['content'])['conversation']
    if counts[hypothesis]==1:return reply(ask('research_list_subagents'))
    if counts[hypothesis]==2:
        await asyncio.to_thread(ready.wait,10)
        listed=next(m['content'] for m in history if m.get('name')=='research_list_subagents')
        assert len(listed)==1
        return reply(ask('research_message_subagent',session_id=listed[0]['session_id'],text='Suggestion from '+hypothesis))
    assert counts[hypothesis]==3,counts
    received=[item for message in history if message.get('role')=='user' and isinstance(message.get('content'),dict) for item in message['content'].get('messages',[])]
    peer='h2' if hypothesis=='h1' else 'h1'
    assert len(received)==1 and received[0]['text']=='Suggestion from '+peer,received
    assert received[0]['sender'].startswith('agent:')
    seen_messages[hypothesis]=received[0]['id']
    return reply(final(req))
model_client._request=request
try:advance(run)
except ResearchError as error:assert error.code=='SYNTHETIC_MESSAGE_CHECKPOINT_CRASH',error.code
else:raise AssertionError('expected simulated checkpoint failure')
run.refresh_from_db()
assert run.status=='failed'
assert counts=={'h1':2,'h2':2},counts
assert ResearchUsage.objects.filter(runId=run).count()==4
messages=list(AgentStep.objects.filter(runId=run,tool=session_store.MESSAGE_TOOL))
assert len(messages)==2 and all(item.status=='pending' for item in messages)
assert not ResearchProcessedEvidenceV3.objects.filter(runId=run.pk).exists()
frozen_inputs=dict(AgentStep.objects.filter(runId=run,tool=session_store.TURN_TOOL).values_list('pk','input'))
assert all(s['toolCalls']==(2 if AFTER_CHECKPOINT else 1) for s in snapshots(run))
session_store.SessionStore.save_turn=original_save
tool_loop.PersistentAdapter.send=original_send
resume(run);advance(run)
assert run.status=='running' and run.error is None
assert counts=={'h1':3,'h2':3},counts
assert ResearchUsage.objects.filter(runId=run).count()==6
assert ResearchProcessedEvidenceV3.objects.filter(runId=run.pk).count()==2
assert set(seen_messages.values())=={item.pk for item in messages}
assert AgentStep.objects.filter(runId=run,tool=session_store.MESSAGE_TOOL).count()==2
assert not AgentStep.objects.filter(runId=run,tool=session_store.MESSAGE_TOOL,status='pending').exists()
assert all(item.input==frozen_inputs[item.pk] for item in AgentStep.objects.filter(pk__in=frozen_inputs))
assert all(s['completed'] and s['modelTurns']==3 and s['toolCalls']==2 for s in snapshots(run))
assert not json.loads(run.researchState).get('allowedUnknownAttemptIds')
""",
    )
