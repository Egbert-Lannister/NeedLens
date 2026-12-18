"""Durable agent decisions through local HTTP and separate SQLite connections."""

import os
import subprocess
import sys

import pytest

from need2code.research import controller
from need2code.research.persistence import ResearchError


@pytest.mark.parametrize(
    "change",
    [
        {"candidate_id": "b" * 64},
        {"owner_id": "someone-else"},
        {"gap_ids": ["unapproved"]},
        {"summary": " "},
        {"summary": 1},
    ],
)
def test_choice_rejects_arbitrary_authority_and_unbound_gaps(change):
    import json

    value = {
        "candidate_id": "a" * 64,
        "summary": "Read one approved page",
        "gap_ids": [],
    }
    context = {"observation": {"candidates": [{"id": "a" * 64, "gap_ids": []}]}}
    with pytest.raises(ResearchError, match="INVALID_AGENT_CHOICE"):
        controller.validate(json.dumps({**value, **change}), context)


@pytest.mark.django_db
def test_old_resume_replay_survives_a_later_human_input_gate():
    import json

    from test_agent_actions import create_run

    from need2code.compat import iso_milliseconds
    from need2code.research import agent_policy, foreground
    from need2code.research.identity import stringify

    run, state, _ = create_run()
    state.update(agent_policy.initial_state({"orchestration_mode": "agent"}))
    run.researchState, run.status = stringify(state), "paused"
    run.save()
    body = {
        "expectedRevision": 1,
        "expectedUpdatedAt": iso_milliseconds(run.updatedAt),
        "idempotencyKey": "resume-before-later-human-gate",
    }
    foreground.resume(run.projectId.userId_id, run.projectId_id, run.pk, body)
    run.refresh_from_db()
    state = json.loads(run.researchState)
    state["agentControl"]["wait"] = {
        "reason": "user_input",
        "message": "Need an original",
        "gap_ids": [],
    }
    run.researchState, run.status = stringify(state), "paused"
    run.save()
    foreground.resume(run.projectId.userId_id, run.projectId_id, run.pk, body)
    run.refresh_from_db()
    assert run.status == "paused"
    assert (
        json.loads(run.researchState)["agentControl"]["wait"]["reason"] == "user_input"
    )


def test_saved_decisions_real_choices_recovery_quotas_and_handoffs(tmp_path):
    env = dict(
        os.environ,
        NEED2CODE_DATABASE=str(tmp_path / "controller.db"),
        NEED2CODE_SECRET_KEY="synthetic-agent-controller",
        DJANGO_SETTINGS_MODULE="need2code.settings",
    )
    script = r"""
import django
django.setup()
import json, threading, uuid, sys, subprocess, os
from datetime import timedelta
from concurrent.futures import ThreadPoolExecutor
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from django.core.management import call_command
from django.db import close_old_connections, connection
from django.utils import timezone
from need2code.compat import iso_milliseconds
from need2code.core.models import AgentStep, AgentDecision, ResearchTask, ResearchUsage, ValidationRun
from need2code.research import agent_policy, foreground, controller, controls, collection
from need2code.research.identity import stringify
from need2code.research.persistence import ResearchError
sys.path.insert(0, 'tests')
from test_agent_actions import create_run
call_command('migrate', verbosity=0)
class Handler(BaseHTTPRequestHandler):
    calls=[]
    choose=-1
    kind=None
    def log_message(self, *args): pass
    def do_POST(self):
        request=json.loads(self.rfile.read(int(self.headers['Content-Length'])))
        observation=json.loads(request['messages'][1]['content'])
        self.calls.append(request)
        choices=observation['candidates']
        candidate=next(c for c in choices if c['kind']==self.kind) if self.kind else choices[self.choose]
        content={'candidate_id':candidate['id'],'summary':'Inspect this approved evidence gap next.','gap_ids':candidate['gap_ids']}
        payload=json.dumps({'choices':[{'message':{'content':json.dumps(content)},'finish_reason':'stop'}],
                            'usage':{'prompt_tokens':10,'completion_tokens':5,'total_tokens':15}}).encode()
        self.send_response(200);self.send_header('Content-Type','application/json');self.end_headers();self.wfile.write(payload)
server=ThreadingHTTPServer(('127.0.0.1',0),Handler)
threading.Thread(target=server.serve_forever,daemon=True).start()
requests=[]
def source(source_id,owner,spec,saved,**kwargs):
    assert not connection.in_atomic_block
    requests.append(spec['query'])
    return {'status':'empty','coverage':{},'evidence':[],'candidates':[],'warnings':[]}
collection.deep.collect_page=source
collection.configuration.collector=lambda *a,**kw: None
def setup(**kwargs):
    run,state,plan=create_run(**kwargs)
    user=run.projectId.userId
    user.llmProvider='openai';user.llmApiKey='synthetic-personal';user.llmBaseUrl=f'http://127.0.0.1:{server.server_port}/v1';user.llmModel='fixture';user.save()
    state.update(agent_policy.initial_state({'orchestration_mode':'agent'}))
    run.researchState=stringify(state);run.save()
    return run
def body(run,**extra):
    run.refresh_from_db()
    return {'expectedRevision':json.loads(run.researchState)['revision'],'expectedUpdatedAt':iso_milliseconds(run.updatedAt),'idempotencyKey':uuid.uuid4().hex,**extra}
def advance(run, command=None):
    foreground.advance(run.projectId.userId_id,run.projectId_id,run.pk,command or body(run))
    run.refresh_from_db()
def resume(run,**extra): foreground.resume(run.projectId.userId_id,run.projectId_id,run.pk,body(run,**extra))

# The model's selection controls which real source request runs, even after
# another request/connection and a changed model preference.
run=setup(); advance(run)
assert len(Handler.calls)==1 and not requests
state=json.loads(run.researchState); selected=state['agentControl']['pendingAction']
assert selected['candidate']['ref']==ResearchTask.objects.get(runId=run,spec__contains='second query').pk
Handler.choose=0;close_old_connections();advance(run)
assert requests==['second query'] and len(Handler.calls)==1
assert json.loads(run.researchState)['agentControl']['lastReceipt']['status']=='completed'
assert AgentStep.objects.filter(runId=run,tool='research_collect_page',status='completed').count()==1
other=setup();advance(other);advance(other)
assert requests[-1]=='first query'

# Lose execution after the physical decision response is journalled. Explicit
# resume replays that response without calling the model or selecting again.
crashed=setup(); original=controller.commit
def fail(*a): raise RuntimeError('synthetic loss before decision commit')
controller.commit=fail
count=len(Handler.calls)
try: advance(crashed)
except RuntimeError: pass
else: raise AssertionError('expected crash')
assert len(Handler.calls)==count+1
frozen=AgentStep.objects.get(runId=crashed,status='running').input
controller.commit=original;resume(crashed);advance(crashed)
assert len(Handler.calls)==count+1
assert AgentStep.objects.get(runId=crashed,status='completed').input==frozen
assert AgentDecision.objects.filter(runId=crashed,decision='agent_action_selected').count()==1

# Lose action commit after its source response. Neither source calls nor the
# durable action counter are charged again on response replay.
original_source_commit=collection.commit
collection.commit=fail
before=len(requests)
try: advance(crashed)
except RuntimeError: pass
else: raise AssertionError('expected action crash')
crashed.refresh_from_db();used=json.loads(crashed.researchState)['agentControl']['actionsUsed']
assert len(requests)==before+1
collection.commit=original_source_commit;resume(crashed);advance(crashed)
assert len(requests)==before+1 and json.loads(crashed.researchState)['agentControl']['actionsUsed']==used

# Competing callers sharing one idempotency key get one durable decision.
race=setup(); command=body(race);before=len(Handler.calls)
def simultaneous(_):
    close_old_connections()
    try: advance(race,command)
    finally: close_old_connections()
with ThreadPoolExecutor(max_workers=2) as pool: list(pool.map(simultaneous,range(2)))
assert len(Handler.calls)==before+1 and AgentStep.objects.filter(runId=race).count()==1

# Cancellation invalidates the selected action before its source request.
before=len(requests)
controls.stop(race.projectId.userId_id,race.projectId_id,race.pk,'cancel',body(race))
try: advance(race)
except ResearchError as exc: assert exc.code=='INVALID_STATE'
else: raise AssertionError('cancelled action ran')
assert len(requests)==before

# A run already paused for the retired action quota can resume without raising it.
quota=setup();state=json.loads(quota.researchState)
state['agentControl']['limits']['actions']=1
state['agentControl']['actionsUsed']=1
state['agentControl']['wait']={'reason':'budget_exhausted','message':'Extend the integer action or call quota to continue.','gap_ids':[]}
quota.status='paused';quota.error='AGENT_BUDGET_EXHAUSTED'
quota.researchState=stringify(state);quota.save()
resume(quota);quota.refresh_from_db()
assert quota.status=='running' and json.loads(quota.researchState)['agentControl']['wait'] is None

# No sources is an explicit choice to stop for materials. It cannot silently
# reopen collection or bypass human plan approval.
handoff=setup(tasks=False);Handler.kind='request_input';advance(handoff);advance(handoff)
assert handoff.status=='paused' and handoff.currentStage=='executing'
assert json.loads(handoff.researchState)['agentControl']['wait']['reason']=='user_input'
try: resume(handoff,research_again=True)
except ResearchError as exc: assert exc.code=='AGENT_SUPPLEMENT_REQUIRED'
else: raise AssertionError('empty material request resumed')
resume(handoff,research_again=True,supplement='Synthetic additional original observation')
handoff.refresh_from_db();state=json.loads(handoff.researchState)
assert state['revision']==2 and handoff.currentStage=='planning' and state['agentControl']['pendingAction'] is None
assert state['agentControl']['actionsUsed']==1

# A separate process exits after reserving a decision's physical attempt and
# before returning any response. Explicit resume preserves the unknown debit.
Handler.kind=None
lost=setup()
command=body(lost)
child='''
import django
django.setup()
import json,os,sys
from need2code.research import foreground,model_client
async def die(*a,**kw): os._exit(19)
model_client._request=die
foreground.advance(sys.argv[1],sys.argv[2],sys.argv[3],json.loads(sys.argv[4]))
'''
result=subprocess.run([sys.executable,'-c',child,lost.projectId.userId_id,lost.projectId_id,lost.pk,json.dumps(command)],
    check=False,capture_output=True,timeout=30,creationflags=subprocess.CREATE_NO_WINDOW if os.name=='nt' else 0)
assert result.returncode==19,result.stderr
lost.refresh_from_db();state=json.loads(lost.researchState)
assert agent_policy.usage(lost,state)['model_calls']==1
assert ResearchUsage.objects.filter(runId=lost).count()==0
ValidationRun.objects.filter(pk=lost.pk).update(leaseUntil=timezone.now()-timedelta(seconds=1))
controls.stop(lost.projectId.userId_id,lost.projectId_id,lost.pk,'pause',body(lost))
resume(lost);advance(lost)
state=json.loads(lost.researchState)
assert agent_policy.usage(lost,state)['model_calls']==2
assert ResearchUsage.objects.filter(runId=lost).count()==1
assert state['agentControl']['pendingAction'] is not None
server.shutdown();server.server_close()
print('agent-controller-ok')
"""
    result = subprocess.run(
        [sys.executable, "-c", script],
        env=env,
        capture_output=True,
        check=False,
        timeout=120,
        creationflags=subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0,
    )
    assert result.returncode == 0, result.stderr.decode(errors="replace")
    assert b"agent-controller-ok" in result.stdout
