"""A continued mission reads its own sealed prior segment, with full provenance."""

import os
import subprocess
import sys


def test_mission_continuation_reads_prior_sealed_turns(tmp_path):
    script = r"""
import django
django.setup()
import json,sys,uuid
from django.core.management import call_command
from django.db import transaction
sys.path.insert(0, 'tests')
from test_question_investigation import question_run
from need2code.compat import iso_milliseconds
from need2code.core.models import AgentStep,ResearchMission,ResearchUsage
from need2code.research import missions,model_client,foreground,session_store,quality_runs
from need2code.research.identity import stringify
call_command('migrate',verbosity=0)
run,state,_=question_run(maxMissionSegments=4)
state['agentControl']['parallelism']=1
target=model_client.ModelTarget('http://127.0.0.1:9/v1','synthetic','synthetic','synthetic')
model_client.configured_target=lambda _:target
calls=[]
async def request(target,body,timeout,cancelled):
    req=json.loads(body);calls.append(req)
    payload=json.loads(req['messages'][1]['content'])
    view=json.loads(req['messages'][-1]['content'])
    assert view['unit']['mission_id']==payload['mission']['id']
    if len(calls)==1:
        value={'tool':{'name':'research_list_skills','arguments':{}}}
    elif len(calls)==3:
        assert payload['mission']['segment']==1
        assert len(view['history'])==2
        value={'tool':{'name':'research_read_history','arguments':{'turn_id':view['history'][0]['turn_id']}}}
    else:
        value={'status':'needs_followup' if len(calls)==2 else 'completed',
          'summary':'No original resolves the approved question yet','findings':[],
          'next_questions':['Check an approved original'],'stop_reason':'No verified evidence available'}
    return 200,{},json.dumps({'choices':[{'message':{'content':json.dumps(value)},'finish_reason':'stop'}],
      'usage':{'prompt_tokens':10,'completion_tokens':5,'total_tokens':15}}).encode()
model_client._request=request
def select():
    candidate=missions.candidates(run,state)[0]
    state['agentControl']['pendingAction']={'candidate':candidate,'summary':'Investigate the approved question',
      'gap_ids':candidate['gap_ids'],'decision_sequence':state['agentControl']['decisionSequence']}
    run.researchState=stringify(state);run.save()
    return candidate['ref']
def advance():
    run.refresh_from_db()
    foreground.advance(run.projectId.userId_id,run.projectId_id,run.pk,{'expectedRevision':1,
      'expectedUpdatedAt':iso_milliseconds(run.updatedAt),'idempotencyKey':uuid.uuid4().hex})
    run.refresh_from_db()
mission_id=select();advance()
assert len(calls)==2
state=json.loads(run.researchState)
row=ResearchMission.objects.get(pk=mission_id)
prior=json.loads(row.data)['history'][0]
assert len(prior['turn_refs'])==2 and AgentStep.objects.get(pk=prior['step_id']).status=='completed'
# Suspend the other question so only this mission receives the follow-up.
ResearchMission.objects.filter(inquiry__runId=run).exclude(pk=mission_id).update(status='stopped')
with transaction.atomic():
    missions.apply_updates(run,state,[{'operation':'followup','question_id':row.inquiry_id,
      'mission_id':row.pk,'role':row.role,'question':'Revisit the prior search before proceeding',
      'reason':'Preserve prior evidence and unresolved uncertainty'}])
select();advance()
assert len(calls)==4
assert ResearchUsage.objects.filter(runId=run).count()==4
assert ResearchMission.objects.get(pk=mission_id).segment==2
view=json.loads(calls[-1]['messages'][-1]['content'])
assert any(m.get('name')=='research_read_history' for m in view['conversation'])
bundle=quality_runs.read_run(run.projectId.userId_id,run.projectId_id,run.pk,1)
assert bundle['capability_trace']['metrics']['tool_calls']['research_read_history']==1
assert bundle['capability_trace']['metrics']['projected_requests']==4
"""
    result = subprocess.run(
        [sys.executable, "-c", script],
        capture_output=True,
        text=True,
        check=False,
        timeout=100,
        env={
            **os.environ,
            "DJANGO_SETTINGS_MODULE": "need2code.settings",
            "NEED2CODE_DATABASE": str(tmp_path / "mission-projection.db"),
            "NEED2CODE_SECRET_KEY": "synthetic-context-mission",
        },
    )
    assert result.returncode == 0, result.stdout + result.stderr
