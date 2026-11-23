"""Hybrid retrieval exercised through the real durable foreground adapter."""

import pytest
from test_research_tool_loop import run_script


@pytest.mark.parametrize("checkpoint_crash", [False, True])
def test_foreground_embeds_tool_query_and_quality_binds_real_physical_attempts(
    tmp_path,
    checkpoint_crash,
):
    run_script(
        tmp_path,
        f"CRASH={checkpoint_crash!r}\n"
        + r"""
from need2code.core import models as m
from need2code.core.settings_service import update_settings
from need2code.core.embedding_models import ResearchEmbeddingChunk, ResearchEmbeddingBatch
from need2code.research import inquiries, embedding_client, embedding_index, quality_runs
run=setup('analyzing',width=1)
state=json.loads(run.researchState)
action=state['agentControl']['pendingAction']
state.update(agent_policy.initial_state({
    'orchestration_mode':'agent','agent_runtime':'tools','agent_research':True,
    'agent_profiles':{'contextProfile':'full-v1','planningProfile':'rules-v1','collaborationProfile':'batches-v1'}}))
state['agentControl']['pendingAction']=action
planrow=m.ResearchPlan.objects.get(runId=run)
plan=json.loads(planrow.data)
plan['autonomy']={'protocol':'research-autonomy-v1','maxDerivedQueries':12,'maxMissionSegments':8,'maxEmbeddingCalls':10}
planrow.data=stringify(plan);planrow.save()
with transaction.atomic(): inquiries.approve(run,state,planrow)
choices=controller.candidates(run,state)
state['agentControl']['pendingAction']={**action,'candidate':choices[0],'gap_ids':choices[0]['gap_ids']}
run.researchState=stringify(state);run.save()
update_settings(run.projectId.userId_id,{'embedding_base_url':'http://127.0.0.1:8011/v1','embedding_model':'synthetic-local'})
embeddings=[]
async def embed(target,body,timeout,cancelled):
    request=json.loads(body);embeddings.append(request)
    return 200,{},json.dumps({'data':[{'index':i,'embedding':[1.,0.]} for i,_ in enumerate(request['input'])],
        'usage':{'prompt_tokens':3,'total_tokens':3}}).encode()
embedding_client._request=embed
async def request(target,body,timeout,cancelled):
    req=json.loads(body);calls.append(req)
    if len(calls)==1: return reply(ask('research_find_evidence',query='lost'))
    history=json.loads(req['messages'][-1]['content'])['conversation']
    assert any(m.get('name')=='research_find_evidence' and 'hybrid' in str(m) for m in history)
    return reply(final(req))
model_client._request=request
if CRASH:
    original=session_store.SessionStore.save_turn
    def crash(*args,**kwargs):raise ResearchError('SYNTHETIC_EMBEDDING_CHECKPOINT_CRASH')
    session_store.SessionStore.save_turn=crash
    try:advance(run)
    except ResearchError as error:assert error.code=='SYNTHETIC_EMBEDDING_CHECKPOINT_CRASH',error.code
    else:raise AssertionError('checkpoint must fail')
    assert len(calls)==1 and len(embeddings)==2
    saved=frozen(run)
    assert len(foreground._recovery_calls(saved,run=run,state=json.loads(run.researchState)))==3
    session_store.SessionStore.save_turn=original
    resume(run)
advance(run)
assert run.status=='running' and run.error is None,(run.status,run.error)
assert len(calls)==2 and len(embeddings)==2,(len(calls),len(embeddings))
assert ResearchEmbeddingBatch.objects.filter(run=run).count()==2
assert ResearchEmbeddingChunk.objects.filter(run=run).exists()
assert ResearchProcessedEvidenceV3.objects.filter(runId=run.pk).count()==1
state=json.loads(run.researchState)
assert agent_policy.usage(run,state)['model_calls']==4
assert agent_policy.usage(run,state)['embedding_calls']==2
bundle=quality_runs.read_run(run.projectId.userId_id,run.projectId_id,run.pk,1)
assert len(bundle['calls']['attempts'])==4
emb=[item for item in bundle['calls']['attempts'] if item['purpose'].startswith('embedding_')]
assert len(emb)==2 and all(item['bound_step_ids'] and item['raw_content_withheld'] for item in emb),emb
assert '"embedding":[' not in stringify(bundle)
""",
    )


def test_unsupported_rewrite_is_durable_feedback_then_model_can_correct(tmp_path):
    run_script(
        tmp_path,
        r"""
from need2code.core import models as m
from need2code.core.settings_service import update_settings
from need2code.research import inquiries, embedding_client
run=setup('analyzing',width=1)
state=json.loads(run.researchState)
action=state['agentControl']['pendingAction']
state.update(agent_policy.initial_state({
    'orchestration_mode':'agent','agent_runtime':'tools','agent_research':True,
    'agent_profiles':{'contextProfile':'full-v1','planningProfile':'rules-v1','collaborationProfile':'batches-v1'}}))
state['agentControl']['pendingAction']=action
row=m.ResearchPlan.objects.get(runId=run)
plan=json.loads(row.data)
plan['autonomy']={'protocol':'research-autonomy-v1','maxDerivedQueries':12,'maxMissionSegments':8,'maxEmbeddingCalls':10}
row.data=stringify(plan);row.save()
with transaction.atomic(): inquiries.approve(run,state,row)
choices=controller.candidates(run,state)
state['agentControl']['pendingAction']={**action,'candidate':choices[0],'gap_ids':choices[0]['gap_ids']}
run.researchState=stringify(state);run.save()
update_settings(run.projectId.userId_id,{'embedding_base_url':'http://127.0.0.1:8011/v1','embedding_model':'synthetic-local'})
embeddings=[]
async def embed(target,body,timeout,cancelled):
    request=json.loads(body);embeddings.append(request)
    return 200,{},json.dumps({'data':[{'index':i,'embedding':[1.,0.]} for i,_ in enumerate(request['input'])],
        'usage':{'prompt_tokens':3,'total_tokens':3}}).encode()
embedding_client._request=embed
async def request(target,body,timeout,cancelled):
    req=json.loads(body);calls.append(req)
    if len(calls)==1:
        return reply(ask('research_find_evidence',query='lost',query_variants=['missing'],rewrite_trigger='no_hits'))
    history=json.loads(req['messages'][-1]['content'])['conversation']
    assert 'request_rejected' in stringify(history) and 'CONTEXT_REWRITE_TRIGGER_UNSUPPORTED' in stringify(history)
    if len(calls)==2:
        assert len(embeddings)==0
        return reply(ask('research_find_evidence',query='lost'))
    return reply(final(req))
model_client._request=request
advance(run)
assert run.status=='running' and run.error is None,(run.status,run.error)
assert len(calls)==3 and len(embeddings)==2,(len(calls),len(embeddings))
assert ResearchProcessedEvidenceV3.objects.filter(runId=run.pk).count()==1
assert agent_policy.usage(run,json.loads(run.researchState))['model_calls']==5
""",
    )
