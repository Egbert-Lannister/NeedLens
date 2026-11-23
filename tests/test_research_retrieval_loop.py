"""Corpus retrieval and traceable memory survive the real session/ledger path."""

import pytest
from test_research_tool_loop import run_script

CORPUS = r"""
from need2code.core import models as m
from need2code.research import evidence, context_tools
run=setup('analyzing',width=1)
with transaction.atomic():
    ids=evidence.store(run,1,[{
        'sourceId':'manual','kind':'manual','url':f'manual://corpus/{index}',
        'title':f'Original {index}',
        'text':('Critical late counterevidence: existing tools already solve this need.'
                if index==80 else f'Ordinary source material number {index}.'),
        'language':'en','method':'existing_project_import','completeness':'full',
        'metadata':{},
    } for index in range(1,105)],['h1','h2'])
late_id=ids[79]
assert m.ResearchEvidence.objects.filter(runId=run).count()==105
state=json.loads(run.researchState)
choice=controller.candidates(run,state)[0]
state['agentControl']['pendingAction']={
    'candidate':choice,'summary':'Read the approved original evidence.',
    'gap_ids':choice['gap_ids'],'decision_sequence':0}
run.researchState=stringify(state);run.save()
"""


@pytest.mark.parametrize("invalidate", [False, True])
def test_late_original_and_memory_resume_without_repeated_reads_or_billing(
    tmp_path, invalidate
):
    run_script(
        tmp_path,
        f"INVALIDATE={invalidate!r}\n"
        + CORPUS
        + r"""
async def request(target,body,timeout,cancelled):
    req=json.loads(body);calls.append(req)
    history=json.loads(req['messages'][-1]['content'])['conversation']
    if len(calls)==1:
        return reply(ask('research_find_evidence',query='Critical late counterevidence'))
    if len(calls)==2:
        found=next(m['content'] for m in history if m.get('name')=='research_find_evidence')
        assert late_id in stringify(found) and 'Critical late counterevidence' in stringify(found)
        return reply(ask('research_read_evidence',evidence_id=late_id))
    if len(calls)==3:
        original=next(m['content'] for m in history if m.get('name')=='research_read_evidence')
        assert 'existing tools already solve this need' in stringify(original)
        return reply(ask('research_read_working_memory'))
    assert len(calls)==4
    assert any(m.get('name')=='research_read_working_memory' for m in history)
    return reply(final(req))
model_client._request=request
advance(run)
assert len(calls)==3 and ResearchUsage.objects.filter(runId=run).count()==3
assert run.status=='running' and run.error is None
saved=frozen(run)
assert saved['agentRuntime']['scope']['protocol']=='research-context-v2'
step_id=json.loads(run.researchState)['foregroundWork']['stepId']
original_input=AgentStep.objects.get(pk=step_id).input
assert snapshots(run)[0]['toolCalls']==3
original_registry=context_tools.registry
def guarded_registry(*args,**kwargs):
    registry=original_registry(*args,**kwargs)
    def unexpected(*args,**kwargs):raise AssertionError('saved read must not execute again')
    registry.execute=unexpected
    return registry
context_tools.registry=guarded_registry
if INVALIDATE:
    version=m.ResearchEvidenceLink.objects.select_related('versionId').get(evidenceId=late_id).versionId
    version.data=stringify({**json.loads(version.data),'text':'A changed original version.'})
    version.save(update_fields=['data'])
    try:advance(run)
    except ResearchError as error:
        assert error.code in {'CONTEXT_EVIDENCE_CHANGED','WORKING_MEMORY_CHANGED'},error.code
    else:raise AssertionError('history must not send withdrawn evidence to another model turn')
    assert len(calls)==3 and ResearchUsage.objects.filter(runId=run).count()==3
    assert not ResearchProcessedEvidenceV3.objects.filter(runId=run.pk).exists()
else:
    advance(run)
    assert len(calls)==4 and ResearchUsage.objects.filter(runId=run).count()==4
    assert ResearchProcessedEvidenceV3.objects.filter(runId=run.pk).count()==1
    assert snapshots(run)[0]['toolCalls']==3
assert AgentStep.objects.get(pk=step_id).input==original_input
""",
    )


def test_frozen_v1_context_finishes_without_repreparing_or_adding_memory_tools(
    tmp_path,
):
    run_script(
        tmp_path,
        r"""
from need2code.research import context_tools
run=setup('analyzing',width=1)
new_prepare=tool_loop.prepare
def legacy_prepare(run,state,prepared,target):
    result=new_prepare(run,state,prepared,target)
    scope=context_tools.freeze_scope(run,state)
    result['agentRuntime']['scope']=scope
    result['agentRuntime']['instructions']=tool_loop.INSTRUCTIONS
    result['agentRuntime']['tools']=tool_loop._registry(scope,lambda:None).definitions()
    return result
tool_loop.prepare=legacy_prepare
async def request(target,body,timeout,cancelled):
    req=json.loads(body);calls.append(req)
    tools=json.loads(req['messages'][-1]['content'])['available_tools']
    assert 'research_read_working_memory' not in stringify(tools)
    assert req['messages'][-2]['content']==tool_loop.INSTRUCTIONS
    return reply(ask('research_state') if len(calls)<4 else final(req))
model_client._request=request
advance(run)
saved=frozen(run)
assert saved['agentRuntime']['scope']['protocol']=='research-context-v1'
step_id=json.loads(run.researchState)['foregroundWork']['stepId']
raw=AgentStep.objects.get(pk=step_id).input
def forbidden(*args,**kwargs):raise AssertionError('must reuse frozen work')
tool_loop.prepare=forbidden
context_tools.freeze_full_scope=forbidden
advance(run)
assert len(calls)==4 and ResearchUsage.objects.filter(runId=run).count()==4
assert AgentStep.objects.get(pk=step_id).input==raw
assert ResearchProcessedEvidenceV3.objects.filter(runId=run.pk).count()==1
""",
    )
