"""The research controller against a real SQLite file and local model HTTP server."""

import os
import subprocess
import sys


def test_full_v3_execution_review_recovery_snapshot_and_artifacts(tmp_path):
    env = dict(
        os.environ,
        NEED2CODE_DATABASE=str(tmp_path / "full.db"),
        NEED2CODE_SECRET_KEY="synthetic-full-v3",
        DJANGO_SETTINGS_MODULE="need2code.settings",
        REDDIT_API_ACCESS_APPROVED="false",
    )
    script = r"""
import django
django.setup()
import json, threading, uuid, sys
sys.path.insert(0, 'tests')
from http.server import ThreadingHTTPServer
from fixture_model import ModelHandler
from django.core.management import call_command
from need2code.compat import iso_milliseconds
from need2code.core.models import User, Project, PublicComment, ValidationRun, ResearchSnapshot, ResearchUsage, ResearchDocument, AgentStep, ResearchClaimV3
from need2code.research import intake, foreground, approval, analysis, controls, reads, insights
from need2code.research.persistence import ResearchError
call_command('migrate', verbosity=0)
server=ThreadingHTTPServer(('127.0.0.1', 0), ModelHandler)
thread=threading.Thread(target=server.serve_forever, daemon=True); thread.start()
user=User.objects.create(email='full@example.test',llmProvider='openai',llmApiKey='synthetic-key',llmBaseUrl=f'http://127.0.0.1:{server.server_port}/v1',llmModel='fixture')
project=Project.objects.create(userId=user,title='Full flow',ideaDescription='Only English-language research on evidence workflows')
PublicComment.objects.create(projectId=project,sourceType='manual',content='I am a researcher and I spend time finding the original notes because our evidence links are often missing. 🔎')
run_id=intake.create(user.pk, project.pk, {'idempotencyKey':'full-create','source_ids':['reddit']})
def current(): return ValidationRun.objects.get(pk=run_id)
def body(**extra):
    run=current()
    return {'expectedRevision':1,'expectedUpdatedAt':iso_milliseconds(run.updatedAt),'idempotencyKey':uuid.uuid4().hex,**extra}
def advance(): foreground.advance(user.pk,project.pk,run_id,body())
advance()
assert current().status=='awaiting_plan'
approval.approve_plan(user.pk,project.pk,run_id,body(version=1))
advance() # Empty collection queue transitions without external requests.
assert current().currentStage=='analyzing'
original=analysis.commit
def crash(run,state,value):
    step=AgentStep.objects.get(pk=state['foregroundWork']['stepId'])
    if json.loads(step.input)['context']['phase']=='fidelity': raise RuntimeError('lost after fidelity response')
    return original(run,state,value)
analysis.commit=crash
advance(); advance()
try: advance()
except RuntimeError: pass
else: raise AssertionError('Expected injected interruption')
calls=len(ModelHandler.calls); usage=ResearchUsage.objects.count()
frozen=AgentStep.objects.filter(runId_id=run_id,status='running').get().input
controls.stop(user.pk,project.pk,run_id,'pause',body())
assert current().status=='paused'
analysis.commit=original
foreground.resume(user.pk,project.pk,run_id,body())
advance()
assert len(ModelHandler.calls)==calls and ResearchUsage.objects.count()==usage
assert AgentStep.objects.filter(runId_id=run_id,input=frozen,status='completed').exists()
for _ in range(15):
    if current().status!='running': break
    advance()
assert current().status=='awaiting_approval', (current().status,current().error,current().currentStage)
snapshot=ResearchSnapshot.objects.get(runId_id=run_id)
evaluation=json.loads(snapshot.evaluation)
assert evaluation['sufficiency']=='insufficient' and evaluation['opportunity']=='unknown'
from copy import deepcopy
from need2code.research import evaluation as evaluation_service
from need2code.research.identity import bound_hash
original_plan=json.loads(snapshot.plan); original_materials=json.loads(snapshot.evidence)
assert evaluation_service.verify(evaluation,original_plan,original_materials)==evaluation
# A recomputed outer hash cannot turn a changed result into a valid derivation.
corrupt=deepcopy(evaluation);corrupt['sufficiency']='sufficient'
corrupt['compileHash']=bound_hash({k:v for k,v in corrupt.items() if k!='compileHash'})
try: evaluation_service.verify(corrupt,original_plan,original_materials)
except ResearchError as exc: assert exc.code=='EVALUATION_DERIVATION_CHANGED'
else: raise AssertionError('resealed unsupported conclusion accepted')
corrupt=deepcopy(evaluation);corrupt['reviews']['scopes']=[]
corrupt['compileHash']=bound_hash({k:v for k,v in corrupt.items() if k!='compileHash'})
try: evaluation_service.verify(corrupt,original_plan,original_materials)
except ResearchError as exc: assert exc.code=='EVALUATION_SCOPE_COVERAGE'
else: raise AssertionError('missing hypothesis/market review accepted')
corrupt=deepcopy(evaluation);corrupt['inputSnapshot']['claims'][0]['data']['citations'][0]['quote']='Invented original'
corrupt['inputHash']=bound_hash(corrupt['inputSnapshot'])
corrupt['reviews']['inputHash']=corrupt['inputHash']
corrupt['compileHash']=bound_hash({k:v for k,v in corrupt.items() if k!='compileHash'})
try: evaluation_service.verify(corrupt,original_plan,original_materials)
except ResearchError as exc: assert exc.code in ('CLAIM_IDENTITY_CHANGED','CLAIM_QUOTE_BINDING_CHANGED')
else: raise AssertionError('invented original accepted')
assert '🔎' in snapshot.report and '[evidence:' in snapshot.report
assert ResearchClaimV3.objects.filter(runId=run_id).count()==1
try: approval.approve_conclusion(user.pk,project.pk,run_id,body(snapshotId=snapshot.pk,mode='mvp',approved=True))
except ResearchError as error: assert error.code=='EVIDENCE_GATE'
else: raise AssertionError('Insufficient evidence passed MVP gate')
approval.approve_conclusion(user.pk,project.pk,run_id,body(snapshotId=snapshot.pk,mode='experiment',approved=True))
assert ResearchDocument.objects.get(kind='conclusion').visibility=='private'
advance(); advance()
assert current().status=='completed'
export=reads.snapshot_export(user.pk,project.pk,run_id,snapshot.pk)
assert 'UNVALIDATED EXPERIMENT' in export['artifacts']['prd']
assert export['artifacts']['protocol']=='python-registered-experiment-handoff-v1'
assert len(export['artifacts']['registeredCards'])==4
assert export['artifactVerification']=={'decisionBrief':{'status':'verified'},'experimentHandoff':{'status':'verified'},'reportLayout':{'status':'verified'}}
from need2code.research import decision_brief
brief=export['artifacts']['decisionBrief']
corrupt=deepcopy(brief);corrupt['content']['recommendation']['headline']='Invented verified demand'
corrupt['contentHash']=bound_hash({k:v for k,v in corrupt.items() if k!='contentHash'})
try: decision_brief.verify(corrupt,original_plan,evaluation,original_materials)
except ResearchError as exc: assert exc.code=='DECISION_BRIEF_DERIVATION_CHANGED'
else: raise AssertionError('resealed decision brief accepted')
from need2code.core.models import ResearchExperimentVersionV3
ref=export['artifacts']['registeredCards'][0]
version=ResearchExperimentVersionV3.objects.get(experimentId=ref['id'],version=ref['version'])
saved_card=version.data
version.data='{broken';version.save()
damaged=reads.snapshot_export(user.pk,project.pk,run_id,snapshot.pk)
assert damaged['artifactVerification']['experimentHandoff']['status']=='unverified'
assert damaged['artifacts']==export['artifacts'] # Raw historical data remains exportable.
version.data=saved_card;version.save()
assert len(ModelHandler.calls)==8, len(ModelHandler.calls)
assert ResearchUsage.objects.count()==8
assert not current().leaseToken
original_snapshot = snapshot.report
def insight(action, **extra):
    run=current()
    return insights.mutate(user.pk,project.pk,run_id,{'action':action,'expectedRevision':json.loads(run.researchState)['revision'],'idempotencyKey':uuid.uuid4().hex,**extra})
designed=insight('draftExperiments')
assert len(designed['experimentIds'])==4
view=insights.read(user.pk,project.pk,run_id)
card=view['experiments'][0]
ready=insight('saveExperiment',experimentId=card['id'],expectedExperimentVersion=1,card=card['data'],thresholdsConfirmed=True)
assert ready['version']==2
experiment_result={'kind':'observed','observations':'I observed a researcher locate the original note during the proposed prototype session. No purchase or payment occurred.','metrics':[{'name':'Observed task completion','value':'one','sampleSize':1}],'sources':[{'label':'Private session notes'}],'limitations':['One observation only'],'attested':True}
try: insight('submitExperimentResult',experimentId=card['id'],experimentVersion=1,directObservationConfirmed=True,result=experiment_result)
except ResearchError as error: assert error.code=='EXPERIMENT_NOT_CONFIRMED'
else: raise AssertionError('Stale experiment version accepted')
submitted=insight('submitExperimentResult',experimentId=card['id'],experimentVersion=2,directObservationConfirmed=True,result=experiment_result)
assert submitted['revision']==2
from need2code.core.models import ResearchEvidence, ResearchExperimentVersionV3, ResearchExperimentResultV3, ResearchPlan
assert ResearchExperimentVersionV3.objects.filter(experimentId=card['id']).count()==2
observed=ResearchEvidence.objects.get(runId_id=run_id,revision=2,data__contains='user_submitted_experiment')
metadata=json.loads(observed.data)['metadata']
assert metadata['directFeedbackVerified'] is True and metadata['paymentVerified'] is False and metadata['marketVerified'] is False
def advance_revision():
    run=current()
    foreground.advance(user.pk,project.pk,run_id,{'expectedRevision':json.loads(run.researchState)['revision'],'expectedUpdatedAt':iso_milliseconds(run.updatedAt),'idempotencyKey':uuid.uuid4().hex})
for _ in range(30):
    if current().status!='running': break
    advance_revision()
assert current().status=='awaiting_approval'
snapshot.refresh_from_db(); assert snapshot.report==original_snapshot
draft=insight('draftCorrections',items=[{'kind':'irrelevant','hypothesisId':'h','evidenceId':observed.pk,'reason':'This session was outside the target workflow.'}])
command={'action':'applyCorrections','expectedRevision':2,'idempotencyKey':'apply-exclusion-once','draftId':draft['draftId']}
applied=insights.mutate(user.pk,project.pk,run_id,command)
assert applied['revision']==3
assert insights.mutate(user.pk,project.pk,run_id,command)==applied
assert ResearchSnapshot.objects.filter(runId_id=run_id).count()==2
visible=reads.run_detail(user.pk,project.pk,run_id)
excluded=[item for item in visible['research']['evidence'] if item.get('metadata',{}).get('excluded')]
assert len(excluded)==1 and excluded[0]['text']=='' and excluded[0]['url']==''
assert ResearchEvidence.objects.get(pk=observed.pk).data==observed.data
assert ResearchExperimentResultV3.objects.get(pk=submitted['resultId']).appliedRevision==2
# Exercise the real request ledger and retry budget. The planner may not
# substitute its own figures, even after the original report has been revised.
import fixture_model
original_answer=fixture_model.answer
bad_layouts=[]
def invalid_layout(request):
    if 'availableDatasets' in json.loads(request['messages'][1]['content']):
        bad_layouts.append(request)
        return {'sections':[{'dataset':'gaps','chart':'bars','width':'full','value':999}]}
    return original_answer(request)
fixture_model.answer=invalid_layout
for _ in range(30):
    if current().status!='running': break
    advance_revision()
assert current().status=='awaiting_approval'
assert len(bad_layouts)==3 and bad_layouts[0]==bad_layouts[1]==bad_layouts[2]
degraded=ResearchSnapshot.objects.get(runId_id=run_id,revision=3)
assert json.loads(degraded.artifacts)['reportLayout']['origin']=='adaptive'
assert reads.run_detail(user.pk,project.pk,run_id,'en')['research']['visualReport']['origin']=='adaptive'
fixture_model.answer=original_answer
prior_state=current().researchState
projection=insights.read(user.pk,project.pk,run_id)
assert projection['conclusions'] and len(projection['comparison'])==2
prior_snapshots=list(ResearchSnapshot.objects.filter(runId_id=run_id).values_list('id','report'))
replan={'expectedRevision':3,'expectedUpdatedAt':iso_milliseconds(current().updatedAt),'idempotencyKey':'supplement-replan-once','research_again':True,'supplement':'I personally observed a researcher spend twenty minutes finding the original notes.','direct_feedback_confirmed':True}
foreground.resume(user.pk,project.pk,run_id,replan)
foreground.resume(user.pk,project.pk,run_id,replan)
assert json.loads(current().researchState)['revision']==4 and current().currentStage=='planning'
assert not ResearchPlan.objects.filter(runId_id=run_id,revision=4).exists()
material=ResearchEvidence.objects.get(runId_id=run_id,revision=4,data__contains='user_supplement')
assert json.loads(material.data)['metadata']['directFeedbackVerified'] is True
assert json.loads(material.data)['metadata']['paymentVerified'] is False
assert list(ResearchSnapshot.objects.filter(runId_id=run_id).values_list('id','report'))==prior_snapshots
advance_revision()
assert current().status=='awaiting_plan'
assert ResearchPlan.objects.get(runId_id=run_id,revision=4).version==1
server.shutdown(); server.server_close(); thread.join()
print('full-v3-flow-verified')
"""
    result = subprocess.run(
        [sys.executable, "-c", script],
        env=env,
        capture_output=True,
        # Covers several complete research revisions and local HTTP requests.
        timeout=300,
        check=False,
        creationflags=subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0,
    )
    assert result.returncode == 0, result.stderr.decode(errors="replace")
    assert result.stdout.strip() == b"full-v3-flow-verified"


def test_planning_checkpoint_replay_after_lost_commit(tmp_path):
    env = dict(
        os.environ,
        NEED2CODE_DATABASE=str(tmp_path / "research.db"),
        NEED2CODE_SECRET_KEY="synthetic-foreground-key",
        DJANGO_SETTINGS_MODULE="need2code.settings",
    )
    script = r"""
import django
django.setup()
import json, threading, uuid
from datetime import timedelta
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from django.core.management import call_command
from django.utils import timezone
from need2code.compat import iso_milliseconds
from need2code.core.models import User, Project, ValidationRun, AgentStep, ResearchPlan, ResearchUsage, ResearchMemoryOperation
from need2code.research import intake, foreground, planning, controls
from need2code.research.identity import stringify
from need2code.research.persistence import ResearchError
call_command('migrate', verbosity=0)
requests = []
plan = {'objective':'Only English-language market research', 'targetUsers':'Developers',
    'markets':[{'language':'en','priority':1}],
    'hypotheses':[{'id':'h1','question':'Does this workflow cause pain?', 'importance':'core','requiresDirectFeedback':True}],
    'sourceIds':['hackernews'], 'tasks':[{'id':'t1','kind':'discover','sourceId':'hackernews','query':'evidence workflow','language':'en','hypothesisIds':['h1'],'rationale':'Understand actual accounts','intent':'context','expectedInformation':'Original observations'}],
    'assumptions':['Audience remains provisional'],
    'decisionFrame':{'protocol':'decision-frame-v1','question':'Investigate user workflow?', 'stage':'explore','scope':'Public evidence', 'investmentLimit':'To be agreed',
        'options':[{'id':'research','label':'Research','action':'public_research'},{'id':'hold','label':'Defer','action':'hold'}]}}
draft = {key:value for key,value in plan.items() if key not in ('objective','markets','sourceIds','autonomy')}
draft['tasks'] = [{**{key:value for key,value in task.items() if key not in ('language','region')}, 'marketId':'market-1'} for task in plan['tasks']]
class Handler(BaseHTTPRequestHandler):
    def log_message(self, *args): pass
    def do_POST(self):
        body = self.rfile.read(int(self.headers['Content-Length']))
        requests.append(body)
        payload = json.dumps({'choices':[{'message':{'content':json.dumps({'questions':[], 'plan':draft})},'finish_reason':'stop'}], 'usage':{'prompt_tokens':20,'completion_tokens':30,'total_tokens':50}}).encode()
        self.send_response(200); self.send_header('Content-Length', str(len(payload))); self.end_headers(); self.wfile.write(payload)
server = ThreadingHTTPServer(('127.0.0.1',0), Handler)
thread = threading.Thread(target=server.serve_forever, daemon=True); thread.start()
owner = User.objects.create(email='fixture@example.com',llmProvider='openai',llmApiKey='synthetic-key',llmBaseUrl=f'http://127.0.0.1:{server.server_port}/v1',llmModel='fixture-model')
project = Project.objects.create(userId=owner,title='Fixture',ideaDescription=plan['objective'])
body = {'objective':plan['objective'],'source_ids':['hackernews'],'idempotencyKey':'create-once-key'}
run_id = intake.create(owner.pk, project.pk, body)
assert intake.create(owner.pk, project.pk, body) == run_id
assert ValidationRun.objects.count() == 1
def envelope():
    run = ValidationRun.objects.get(pk=run_id)
    return {'expectedRevision':1,'expectedUpdatedAt':iso_milliseconds(run.updatedAt),'idempotencyKey':uuid.uuid4().hex}
original = planning.commit
def lost_commit(*args): raise RuntimeError('synthetic process lost after response journal')
planning.commit = lost_commit
advance_request = envelope()
try:
    foreground.advance(owner.pk, project.pk, run_id, advance_request)
except RuntimeError: pass
else: raise AssertionError('Expected interruption')
assert len(requests) == 1 and ResearchUsage.objects.count() == 1
assert ResearchPlan.objects.count() == 0
step = AgentStep.objects.get(runId_id=run_id)
frozen = step.input
assert step.status == 'running'
# Replaying an accepted request never starts another step or physical call.
foreground.advance(owner.pk, project.pk, run_id, advance_request)
assert len(requests) == 1
try:
    foreground.advance(owner.pk, project.pk, run_id, envelope())
except ResearchError as error: assert error.code == 'MODEL_RECOVERY_RESUME_REQUIRED'
else: raise AssertionError('Implicit crash recovery is forbidden')
planning.commit = original
foreground.resume(owner.pk, project.pk, run_id, envelope())
assert AgentStep.objects.get(pk=step.pk).input == frozen
foreground.advance(owner.pk, project.pk, run_id, envelope())
assert len(requests) == 1 and ResearchUsage.objects.count() == 1
run = ValidationRun.objects.get(pk=run_id)
assert run.status == 'awaiting_plan' and not run.leaseToken
assert ResearchPlan.objects.get(runId=run).version == 1
assert AgentStep.objects.get(pk=step.pk).status == 'completed'
assert json.loads(AgentStep.objects.get(pk=step.pk).output)['replayed'] is True
assert len(requests) == 1
# No key or authentication header is persisted in frozen work.
assert 'synthetic-key' not in frozen
# Never mutate/upgrade an imported checkpoint merely to make it executable.
old = ValidationRun.objects.create(projectId=project,engineVersion=3,objective='Old',status='paused',researchState='{"revision":1}')
before = old.researchState
try:
    foreground.resume(owner.pk, project.pk, old.pk, {'expectedRevision':1,'expectedUpdatedAt':iso_milliseconds(old.updatedAt),'idempotencyKey':'old-resume-request'})
except ResearchError as error: assert error.code == 'LEGACY_CHECKPOINT_EXECUTOR_NOT_VERIFIED'
else: raise AssertionError('Unverified old checkpoint accepted')
old.refresh_from_db(); assert old.researchState == before
server.shutdown(); server.server_close(); thread.join()
print('foreground-replay-preserves-request-and-one-charge')
"""
    result = subprocess.run(
        [sys.executable, "-c", script],
        env=env,
        capture_output=True,
        check=False,
        timeout=60,
        creationflags=subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0,
    )
    assert result.returncode == 0, result.stderr.decode(errors="replace")
    assert (
        result.stdout.strip() == b"foreground-replay-preserves-request-and-one-charge"
    )
