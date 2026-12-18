import os
import subprocess
import sys


def test_isolated_quote_failure_retries_in_explicit_new_revision(tmp_path):
    script = r"""
import django
django.setup()
import json, sys, threading, uuid
sys.path.insert(0,'tests')
import fixture_model
from fixture_model import ModelHandler
from http.server import ThreadingHTTPServer
from django.core.management import call_command
from need2code.core.models import User,Project,PublicComment,ValidationRun,ResearchSnapshot,ResearchClaimV3,ResearchUsage,ResearchMemoryOperation
from need2code.research import intake,foreground,approval,insights
from need2code.compat import iso_milliseconds
call_command('migrate',verbosity=0)
original=fixture_model.answer
failed=[]
def sometimes_invalid(request):
    # Reject every attempt for one frozen quote check, leaving other claims intact.
    system=request['messages'][0]['content']
    if 'citationIndex' in system and 'quoteSpans' in system and (not failed or request==failed[0]):
        failed.append(request)
        return {'citations':[]}
    return original(request)
fixture_model.answer=sometimes_invalid
server=ThreadingHTTPServer(('127.0.0.1',0),ModelHandler)
thread=threading.Thread(target=server.serve_forever,daemon=True);thread.start()
owner=User.objects.create(email='checks@example.test',llmProvider='openai',llmApiKey='synthetic',llmBaseUrl=f'http://127.0.0.1:{server.server_port}/v1',llmModel='fixture')
project=Project.objects.create(userId=owner,title='Reviews',ideaDescription='Only English-language research on original notes')
for text in ('I am a researcher and I lose original evidence notes during the workflow.','I work on research and our original records are difficult to retrieve when we need them.'):
    PublicComment.objects.create(projectId=project,sourceType='manual',content=text)
run_id=intake.create(owner.pk,project.pk,{'idempotencyKey':'isolated-create','source_ids':['reddit']})
def current(): return ValidationRun.objects.get(pk=run_id)
def body(**extra):
    run=current()
    return {'expectedRevision':json.loads(run.researchState)['revision'],'expectedUpdatedAt':iso_milliseconds(run.updatedAt),'idempotencyKey':uuid.uuid4().hex,**extra}
def advance(): foreground.advance(owner.pk,project.pk,run_id,body())
advance();approval.approve_plan(owner.pk,project.pk,run_id,body(version=1))
for _ in range(35):
    if current().status!='running': break
    advance()
assert current().status=='awaiting_approval',(current().status,current().error)
assert len(failed)==3
snapshot=ResearchSnapshot.objects.get(runId_id=run_id,revision=1)
saved=(snapshot.evaluation,snapshot.report)
evaluation=json.loads(snapshot.evaluation)
assert len(evaluation['technicalReviewFailures'])==1
assert 'Quote review failed technically' in snapshot.report
claim=ResearchClaimV3.objects.get(runId=run_id,revision=1,data__contains='technical_failed')
failure=json.loads(claim.data)['quoteFidelity']
assert failure['status']=='technical_failed' and failure['retryRequiresNewRevision'] is True
assert len(failure['attemptIds'])==3
attempts=ResearchMemoryOperation.objects.filter(pk__in=failure['attemptIds']).order_by('key')
receipts=list(attempts.values_list('result',flat=True))
records=[json.loads(raw) for raw in receipts]
assert [record['physicalAttempt'] for record in records]==[1,2,3]
assert all(record['errorCode']=='INVALID_ANALYSIS_OUTPUT' and 'response' not in record for record in records)
usage=ResearchUsage.objects.filter(runId_id=run_id,purpose='research_fidelity')
assert {record['usageId'] for record in records}==set(usage.filter(revision=1,status='failed').values_list('pk',flat=True))
assert usage.filter(revision=1,status='success').count()==1
fixture_model.answer=original
request=body(action='retryQuoteChecks')
result=insights.mutate(owner.pk,project.pk,run_id,request)
assert result['revision']==2
assert insights.mutate(owner.pk,project.pk,run_id,request)==result
for _ in range(35):
    if current().status!='running': break
    advance()
assert current().status=='awaiting_approval'
rechecked=ResearchSnapshot.objects.get(runId_id=run_id,revision=2)
assert json.loads(rechecked.evaluation)['technicalReviewFailures']==[]
assert usage.filter(revision=2,status='success').exists()
assert ResearchUsage.objects.filter(runId_id=run_id,status='failed').count()==3
assert list(attempts.values_list('result',flat=True))==receipts
snapshot.refresh_from_db();assert (snapshot.evaluation,snapshot.report)==saved
assert ResearchMemoryOperation.objects.filter(scope__startswith=f'research-model:v1:{run_id}:1:').exists()
assert ResearchMemoryOperation.objects.filter(scope__startswith=f'research-model:v1:{run_id}:2:').exists()
server.shutdown();server.server_close();thread.join()
print('isolated-failure-new-revision-retry-verified')
"""
    result = subprocess.run(
        [sys.executable, "-c", script],
        check=False,
        capture_output=True,
        timeout=80,
        env={
            **os.environ,
            "NEED2CODE_DATABASE": str(tmp_path / "checks.db"),
            "NEED2CODE_SECRET_KEY": "synthetic-review-checks",
            "DJANGO_SETTINGS_MODULE": "need2code.settings",
            "REDDIT_API_ACCESS_APPROVED": "false",
        },
        creationflags=subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0,
    )
    assert result.returncode == 0, result.stderr.decode(errors="replace")
    assert result.stdout.strip() == b"isolated-failure-new-revision-retry-verified"
