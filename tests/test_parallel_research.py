"""Concurrent child agents retain the parent's approval and recovery boundaries."""

import os
import subprocess
import sys

import pytest

COMMON = r"""
import django
django.setup()
import json, threading, uuid, time, asyncio
from django.core.management import call_command
from django.db import connection, close_old_connections, transaction
from need2code.compat import iso_milliseconds
from need2code.core.models import AgentStep, ResearchTask, ResearchUsage, ResearchMemoryOperation, ResearchProcessedEvidenceV3
from need2code.research import agent_policy, controller, collection, analysis, foreground, model_client, parallel, controls
from need2code.research.identity import stringify
from need2code.agent_runs import services, worker
from need2code.agent_runs.models import AgentRunJob
from need2code.research.persistence import ResearchError
import sys
sys.path.insert(0, 'tests')
from test_agent_actions import create_run, add_material
call_command('migrate', verbosity=0)

def setup(stage='executing', width=2, limit=100):
    run, state, plan = create_run(stage=stage)
    if stage == 'analyzing':
        with transaction.atomic(): add_material(run)
    state.update(agent_policy.initial_state({'orchestration_mode':'agent','agent_parallelism':width,
       'agent_budgets':{'actions':limit,'source_pages':limit,'model_calls':limit}}))
    choices = controller.candidates(run, state)
    state['agentControl']['pendingAction'] = {
        'candidate': choices[0], 'summary':'Read the approved original evidence.',
        'gap_ids':choices[0]['gap_ids'], 'decision_sequence':0}
    run.researchState=stringify(state);run.save()
    return run

def command(run):
    run.refresh_from_db()
    return {'expectedRevision':json.loads(run.researchState)['revision'],
            'expectedUpdatedAt':iso_milliseconds(run.updatedAt),'idempotencyKey':uuid.uuid4().hex}

def advance(run):
    foreground.advance(run.projectId.userId_id,run.projectId_id,run.pk,command(run))
    run.refresh_from_db()

def resume(run):
    foreground.resume(run.projectId.userId_id,run.projectId_id,run.pk,command(run))

collection.configuration.collector=lambda *args,**kwargs:None
EMPTY={'status':'empty','coverage':{},'evidence':[],'candidates':[],'warnings':[]}
"""


def run_script(tmp_path, script):
    result = subprocess.run(
        [sys.executable, "-c", COMMON + script],
        check=False,
        env={
            **os.environ,
            "NEED2CODE_DATABASE": str(tmp_path / "parallel.db"),
            "NEED2CODE_SECRET_KEY": "synthetic-parallel-tests",
            "DJANGO_SETTINGS_MODULE": "need2code.settings",
        },
        capture_output=True,
        text=True,
        timeout=75,
    )
    assert result.returncode == 0, result.stdout + result.stderr


@pytest.mark.parametrize("background", [False, True])
def test_source_children_overlap_and_commit_under_one_parent(tmp_path, background):
    run_script(
        tmp_path,
        f"BACKGROUND={background!r}\n"
        + r"""
run=setup()
barrier=threading.Barrier(2)
threads=set();calls=[]
def collect(source,owner,spec,saved,**kwargs):
    assert not connection.in_atomic_block
    threads.add(threading.get_ident());calls.append(spec['query'])
    barrier.wait(timeout=5)
    return EMPTY.copy()
collection.deep.collect_page=collect
if BACKGROUND:
    services.enqueue(run.projectId.userId_id,run.projectId_id,run.pk,command(run))
    assert worker.run_once()
    job=AgentRunJob.objects.get(run=run)
    assert job.error is None,job.error
    assert job.steps==1
else: advance(run)
run.refresh_from_db()
assert len(threads)==2 and sorted(calls)==['first query','second query']
assert AgentStep.objects.filter(runId=run,status='completed').count()==3
assert AgentStep.objects.filter(runId=run,tool='research_parallel').count()==1
assert ResearchTask.objects.filter(runId=run,status='completed').count()==2
assert ResearchUsage.objects.filter(runId=run).count()==2
state=json.loads(run.researchState)
assert state['agentControl']['actionsUsed']==2
assert len(state['agentControl']['lastSubagents'])==2
assert run.currentStage=='executing' and run.status=='running'
assert 'foregroundWork' not in state and run.leaseToken is None
""",
    )


@pytest.mark.parametrize("asgi", [False, True])
def test_analysis_models_overlap_without_crossing_review_stage(tmp_path, asgi):
    run_script(
        tmp_path,
        f"ASGI={asgi!r}\n"
        + r"""
run=setup('analyzing')
barrier=threading.Barrier(2);calls=[]
target=model_client.ModelTarget('https://fixture.invalid/v1','fixture','fixture','synthetic')
model_client.configured_target=lambda _:target
async def request(target,body,timeout,cancelled):
    assert not connection.in_atomic_block
    payload=json.loads(json.loads(body)['messages'][1]['content'])
    calls.append(payload['hypothesis']['id'])
    await asyncio.to_thread(barrier.wait, 5)
    # Exercise the same thread-sensitive ORM cancellation callback as transport.
    from asgiref.sync import sync_to_async
    assert not await sync_to_async(cancelled,thread_sensitive=True)()
    value={'claims':[],'reviewedPassageRefs':[p['ref'] for p in payload['passages']]}
    answer={'choices':[{'message':{'content':json.dumps(value)},'finish_reason':'stop'}],
            'usage':{'prompt_tokens':10,'completion_tokens':5,'total_tokens':15}}
    return 200,{},json.dumps(answer).encode()
model_client._request=request
if ASGI:
    from asgiref.sync import sync_to_async
    async def view(): await sync_to_async(advance,thread_sensitive=True)(run)
    asyncio.run(view())
else: advance(run)
run.refresh_from_db()
assert sorted(calls)==['h1','h2']
assert ResearchProcessedEvidenceV3.objects.filter(runId=run.pk).count()==2
assert ResearchUsage.objects.filter(runId=run).count()==2
assert AgentStep.objects.filter(runId=run,status='completed').count()==3
assert run.currentStage=='analyzing' and run.status=='running'
""",
    )


def test_failed_child_waits_for_sibling_and_resume_only_retries_unknown(tmp_path):
    run_script(
        tmp_path,
        r"""
run=setup()
barrier=threading.Barrier(2);failed=threading.Event();release=threading.Event()
calls=[];errors=[]
def collect(source,owner,spec,saved,**kwargs):
    calls.append(spec['query'])
    barrier.wait(timeout=5)
    if spec['query']=='first query':
        failed.set()
        raise ResearchError('SYNTHETIC_SOURCE_FAILURE')
    assert release.wait(5)
    return EMPTY.copy()
collection.deep.collect_page=collect
def drive():
    try: advance(run)
    except Exception as error: errors.append(error)
    finally: connection.close()
parent=threading.Thread(target=drive);parent.start()
assert failed.wait(10)
run.refresh_from_db()
assert parent.is_alive() and run.leaseToken
assert not ResearchTask.objects.filter(runId=run,status='completed').exists()
release.set();parent.join(10)
assert not parent.is_alive() and len(errors)==1
assert errors[0].code=='SYNTHETIC_SOURCE_FAILURE',errors
run.refresh_from_db()
assert run.status=='failed' and run.leaseToken is None
assert not ResearchTask.objects.filter(runId=run,status='completed').exists()
assert ResearchUsage.objects.filter(runId=run).count()==1
assert AgentStep.objects.filter(runId=run,status='completed').count()==0
assert sorted(calls)==['first query','second query']
state=json.loads(run.researchState)
assert state['agentControl']['actionsUsed']==2
try: advance(run)
except ResearchError: pass
else: raise AssertionError('Failure must require explicit resume')
assert len(calls)==2
resume(run)
def retry(source,owner,spec,saved,**kwargs):
    assert spec['query']=='first query','Saved sibling response must be replayed'
    calls.append(spec['query'])
    return EMPTY.copy()
collection.deep.collect_page=retry
advance(run)
assert calls.count('first query')==2 and calls.count('second query')==1
assert ResearchUsage.objects.filter(runId=run).count()==2
assert ResearchTask.objects.filter(runId=run,status='completed').count()==2
assert AgentStep.objects.filter(runId=run,status='completed').count()==3
assert all(row.retryCount==1 for row in AgentStep.objects.filter(runId=run))
assert json.loads(run.researchState)['agentControl']['actionsUsed']==2
assert agent_policy.usage(run,json.loads(run.researchState))['source_pages']==3
""",
    )


def test_commit_failure_rolls_back_every_child_then_replays_saved_responses(tmp_path):
    run_script(
        tmp_path,
        r"""
run=setup()
approval=run.approvalStatus
collection.deep.collect_page=lambda *args,**kwargs:EMPTY.copy()
original=collection.commit
committed=[]
def failing(run,state,value,*,work=None):
    original(run,state,value,work=work)
    committed.append(work['logicalTaskKey'])
    if len(committed)==2: raise ResearchError('SYNTHETIC_COMMIT_FAILURE')
collection.commit=failing
try: advance(run)
except ResearchError as error: assert error.code=='SYNTHETIC_COMMIT_FAILURE'
else: raise AssertionError('Expected commit failure')
run.refresh_from_db()
assert len(committed)==2
assert ResearchUsage.objects.filter(runId=run).count()==2
assert not ResearchTask.objects.filter(runId=run,status='completed').exists()
assert AgentStep.objects.filter(runId=run,status='completed').count()==0
assert run.currentStage=='executing' and run.approvalStatus==approval
resume(run)
collection.commit=original
def forbidden(*args,**kwargs): raise AssertionError('Durable responses must be replayed')
collection.deep.collect_page=forbidden
advance(run)
assert ResearchTask.objects.filter(runId=run,status='completed').count()==2
assert ResearchUsage.objects.filter(runId=run).count()==2
assert AgentStep.objects.filter(runId=run,status='completed').count()==3
assert all(json.loads(row.output)['replayed'] for row in AgentStep.objects.filter(runId=run))
assert json.loads(run.researchState)['agentControl']['actionsUsed']==2
assert run.currentStage=='executing' and run.approvalStatus==approval
""",
    )


@pytest.mark.parametrize("action", ["pause", "cancel"])
def test_stop_revokes_all_children_before_any_domain_commit(tmp_path, action):
    run_script(
        tmp_path,
        f"ACTION={action!r}\n"
        + r"""
run=setup()
ready=threading.Barrier(3);release=threading.Event();errors=[];calls=[]
def collect(source,owner,spec,saved,**kwargs):
    calls.append(spec['query'])
    ready.wait(timeout=5)
    assert release.wait(10)
    return EMPTY.copy()
collection.deep.collect_page=collect
def drive():
    try: advance(run)
    except Exception as error: errors.append(error)
    finally: connection.close()
parent=threading.Thread(target=drive);parent.start()
ready.wait(timeout=10)
controls.stop(run.projectId.userId_id,run.projectId_id,run.pk,ACTION,command(run))
release.set();parent.join(10)
assert not parent.is_alive() and len(errors)==1,errors
run.refresh_from_db()
assert run.status==('paused' if ACTION=='pause' else 'cancelled')
assert run.leaseToken is None
assert len(calls)==2
assert ResearchUsage.objects.filter(runId=run).count()==0
assert not ResearchTask.objects.filter(runId=run,status='completed').exists()
assert AgentStep.objects.filter(runId=run,status='interrupted').count()==3
if ACTION=='pause':
    resume(run)
    collection.deep.collect_page=lambda *args,**kwargs:EMPTY.copy()
    advance(run)
    assert ResearchTask.objects.filter(runId=run,status='completed').count()==2
    assert AgentStep.objects.filter(runId=run,status='completed').count()==3
    assert agent_policy.usage(run,json.loads(run.researchState))['source_pages']==4
else:
    try: resume(run)
    except ResearchError: pass
    else: raise AssertionError('Cancelled runs cannot resume this batch')
""",
    )
