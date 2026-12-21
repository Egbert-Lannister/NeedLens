"""Native transport through actual mission runtime, parallel freeze and export."""

import os
import subprocess
import sys

import pytest


@pytest.mark.parametrize("width", [1, 2])
def test_native_mission_tools_reach_original_commit_and_full_ledger_export(
    tmp_path, width
):
    script = r"""
import django
django.setup()
import json,sys,uuid
from django.core.management import call_command
from django.db import transaction
sys.path.insert(0, 'tests')
from test_agent_actions import create_run,add_material
from need2code.compat import iso_milliseconds
from need2code.core.models import AgentStep,ResearchMission,ResearchUsage,ResearchPlan
from need2code.research import agent_policy,delivery_policy,missions,model_client,foreground,session_store,quality_runs,inquiries,native_reply,tool_loop,controller
from need2code.research.identity import stringify
from need2code.research.plans import ResearchAutonomy,parse_plan
call_command('migrate',verbosity=0)
run,state,plan=create_run()
state.update(agent_policy.initial_state({'orchestration_mode':'agent','agent_runtime':'tools','agent_research':True,'agent_parallelism':WIDTH,'agent_delivery_policy':'research-delivery-v2','agent_profiles':{'retrievalProfile':'lexical-v1'}}))
plan=parse_plan({**plan,'autonomy':ResearchAutonomy(maxMissionSegments=4).model_dump()})
row=ResearchPlan.objects.get(runId=run);row.data=stringify(plan);row.save()
with transaction.atomic():
    inquiries.approve(run,state,row)
    add_material(run)
    run.researchState=stringify(state);run.save()
target=model_client.ModelTarget('https://fixture.invalid/v1','synthetic','synthetic','synthetic')
model_client.configured_target=lambda _:target
# Freeze a real coordinator schema too; it keeps all final domain fields and
# tool envelopes, while its domain request still uses the original mode.
coordinator=controller.prepare(run,state,target)
coordinator=tool_loop.prepare(run,state,coordinator,target)
coordinator=native_reply.prepare(run,state,coordinator,target)
wire=native_reply.request_for_turn(coordinator,coordinator['request'])
assert wire['tools'][0]['function']['parameters']['$defs']['final']['type']=='object'
assert 'native' not in coordinator['context']
calls=[]
async def request(target,body,timeout,cancelled):
    req=json.loads(body);calls.append(req)
    assert native_reply.is_request(req)
    assert req['thinking']=={'type':'disabled'} and 'reasoning_effort' not in req
    assert 'response_format' not in req and len(req['tools'])==1
    schema=req['tools'][0]['function']['parameters']
    assert 'MissionResult' in json.dumps(schema)
    payload=json.loads(req['messages'][1]['content'])
    history=json.loads(req['messages'][-1]['content'])['conversation']
    value=({'tool':{'name':'research_read_working_memory','arguments':{}}} if not history else
      {'status':'completed','summary':'No original resolves the approved question yet','findings':[],
       'next_questions':['Check additional original evidence'],'stop_reason':'The admitted original does not resolve this question'})
    return 200,{},json.dumps({'choices':[{'message':{'role':'assistant','content':'','tool_calls':[{'id':'call-'+uuid.uuid4().hex,'type':'function','function':{'name':'submit_research_reply','arguments':json.dumps(value)}}]},'finish_reason':'tool_calls'}],
      'usage':{'prompt_tokens':10,'completion_tokens':5,'total_tokens':15}}).encode()
model_client._request=request
candidate=missions.candidates(run,state)[0]
state['agentControl']['pendingAction']={'candidate':candidate,'summary':'Investigate approved originals',
  'gap_ids':candidate['gap_ids'],'decision_sequence':state['agentControl']['decisionSequence']}
run.researchState=stringify(state);run.save()
foreground.advance(run.projectId.userId_id,run.projectId_id,run.pk,{'expectedRevision':1,
  'expectedUpdatedAt':iso_milliseconds(run.updatedAt),'idempotencyKey':uuid.uuid4().hex})
run.refresh_from_db()
assert run.status=='running',(run.status,run.error)
# v2 intentionally serializes exploratory missions even when parallelism is 2.
assert len(calls)==2,len(calls)
assert ResearchUsage.objects.filter(runId=run).count()==2
assert ResearchMission.objects.filter(inquiry__runId=run,status='completed').count()==1
sessions=list(AgentStep.objects.filter(runId=run,tool=session_store.SESSION_TOOL))
assert len(sessions)==1
for row in sessions:
    header=json.loads(row.input);work=header['work']
    assert work['agentRuntime']['replyTransport']['protocol']==native_reply.PROTOCOL
    native_reply.authorize_work(run,json.loads(run.researchState),work)
    stored=session_store.read_session(run,json.loads(run.researchState),work)
    assert stored['modelTurns']==2 and stored['toolCalls']==1
    assert all(turn['request']['thinking']=={'type':'disabled'} for turn in stored['turns'])
bundle=quality_runs.read_run(run.projectId.userId_id,run.projectId_id,run.pk,1)
assert bundle['capability_trace']['metrics']['tool_calls']['research_read_working_memory']==1
assert bundle['capability_trace']['metrics']['projected_requests']==2
assert len(bundle['calls']['attempts'])==2
assert all(item['bound_step_ids'] and item['response_sha256'] for item in bundle['calls']['attempts'])
for item in bundle['calls']['attempts']:
    packet=item['native_reply_packet']
    assert packet['protocol']==native_reply.PROTOCOL
    choice=packet['envelope']['choices'][0]
    assert choice['finish_reason']=='tool_calls'
    assert choice['message']['tool_calls'][0]['function']['arguments']==item['raw_model_content']
"""
    result = subprocess.run(
        [sys.executable, "-c", f"WIDTH={width}\n" + script],
        capture_output=True,
        text=True,
        check=False,
        timeout=90,
        env={
            **os.environ,
            "DJANGO_SETTINGS_MODULE": "need2code.settings",
            "NEED2CODE_DATABASE": str(tmp_path / "native-mission.db"),
            "NEED2CODE_SECRET_KEY": "synthetic-native-mission",
        },
    )
    assert result.returncode == 0, result.stdout + result.stderr
