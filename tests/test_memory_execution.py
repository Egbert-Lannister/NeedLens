import os
import subprocess
import sys


def test_memory_applicability_replay_and_revocation_during_real_model_request(tmp_path):
    script = r"""
import django
django.setup()
import json, threading, sys, uuid
sys.path.insert(0, 'tests')
from fixture_model import ModelHandler
from http.server import ThreadingHTTPServer
from django.core.management import call_command
from django.db import transaction, close_old_connections
from need2code.core.models import *
from need2code.compat import iso_milliseconds
from need2code.research import memory, evidence, intake, foreground, approval, memory_query
from need2code.research.identity import stringify
from need2code.research.persistence import ResearchError
call_command('migrate', verbosity=0)
entered, proceed = threading.Event(), threading.Event()
class Handler(ModelHandler):
    hold=False
    def do_POST(self):
        if self.hold:
            entered.set()
            assert proceed.wait(20)
        super().do_POST()
server=ThreadingHTTPServer(('127.0.0.1',0),Handler)
thread=threading.Thread(target=server.serve_forever,daemon=True);thread.start()
owner=User.objects.create(email='memory-http@example.test',llmProvider='openai',llmApiKey='synthetic',llmBaseUrl=f'http://127.0.0.1:{server.server_port}/v1',llmModel='fixture')
origin=Project.objects.create(userId=owner,title='Origin')
target=Project.objects.create(userId=owner,title='Target',ideaDescription='Only English-language research on original evidence workflows')
def guard(revision=0,**values): return {'expectedRevision':revision,'idempotencyKey':uuid.uuid4().hex,**values}
group=memory.group_name(owner.pk,guard(name='Shared original research'))['id']
for project in (origin,target): memory.move(owner.pk,guard(projectId=project.pk,groupId=group))
source=ValidationRun.objects.create(projectId=origin,engineVersion=3,objective='Source',status='completed',researchState='{"revision":1}')
with transaction.atomic():
    evidence.store(source,1,[{'sourceId':'web','kind':'article','url':'https://example.com/original','text':'I am a researcher. Our original evidence workflow loses notes and requires repeated research.','language':'en','retrievedAt':'2026-10-29T00:00:00.000Z','completeness':'full'}],[])
doc=ResearchDocument.objects.get(originProjectId=origin.pk)
original_version=doc.currentVersionId
def start():
    run_id=intake.create(owner.pk,target.pk,{'idempotencyKey':uuid.uuid4().hex,'source_ids':['reddit']})
    def command(**extra):
        run=ValidationRun.objects.get(pk=run_id)
        return {'expectedRevision':1,'expectedUpdatedAt':iso_milliseconds(run.updatedAt),'idempotencyKey':uuid.uuid4().hex,**extra}
    foreground.advance(owner.pk,target.pk,run_id,command())
    approval.approve_plan(owner.pk,target.pk,run_id,command(version=1))
    assert ValidationRun.objects.get(pk=run_id).currentStage=='memory'
    return run_id,command
run_id,command=start()
original=memory_query.commit
def crash(*args): raise RuntimeError('lost after durable applicability response')
memory_query.commit=crash
try: foreground.advance(owner.pk,target.pk,run_id,command())
except RuntimeError: pass
else: raise AssertionError('Expected interruption')
calls=len(Handler.calls)
assert not ResearchEvidence.objects.filter(runId_id=run_id).exists()
memory_query.commit=original
foreground.resume(owner.pk,target.pk,run_id,command())
foreground.advance(owner.pk,target.pk,run_id,command())
assert len(Handler.calls)==calls
assert ResearchMemoryUsage.objects.filter(runId=run_id).count()==1
material=ResearchEvidence.objects.get(runId_id=run_id)
assert json.loads(material.data)['metadata']['memory']['inheritedConclusion'] is False
assert ResearchEvidenceLink.objects.get(evidenceId=material.pk).versionId_id==original_version
ValidationRun.objects.filter(pk=run_id).update(status='completed')
run2,command2=start()
Handler.hold=True
errors=[]
def advance_in_thread():
    close_old_connections()
    try: foreground.advance(owner.pk,target.pk,run2,command2())
    except BaseException as exc: errors.append(exc)
    finally: close_old_connections()
worker=threading.Thread(target=advance_in_thread);worker.start()
assert entered.wait(10)
doc.refresh_from_db()
memory.share_or_revoke(owner.pk,guard(doc.revision,action='revoke',documentId=doc.pk,groupId=group))
proceed.set();worker.join(20)
assert not worker.is_alive()
assert len(errors)==1 and isinstance(errors[0],ResearchError) and errors[0].code=='MEMORY_ACCESS_REVOKED',errors
assert not ResearchEvidence.objects.filter(runId_id=run2).exists()
assert not ResearchMemoryUsage.objects.filter(runId=run2).exists()
attempts=[json.loads(row.result) for row in ResearchMemoryOperation.objects.filter(scope__startswith=f'research-model:v1:{run2}:')]
assert any(row['status']=='response_discarded' and 'response' not in row for row in attempts)
usage=ResearchUsage.objects.filter(runId_id=run2,purpose='memory_applicability').get()
assert usage.totalTokens==50 and usage.status=='failed'
try: foreground.resume(owner.pk,target.pk,run2,command2())
except ResearchError as exc: assert exc.code=='MEMORY_ACCESS_REVOKED'
else: raise AssertionError('Revoked source resumed')
server.shutdown();server.server_close();thread.join()
print('memory-replay-and-revocation-verified')
"""
    result = subprocess.run(
        [sys.executable, "-c", script],
        check=False,
        env={
            **os.environ,
            "NEED2CODE_DATABASE": str(tmp_path / "memory-execution.db"),
            "NEED2CODE_SECRET_KEY": "synthetic-memory-execution",
            "DJANGO_SETTINGS_MODULE": "need2code.settings",
            "REDDIT_API_ACCESS_APPROVED": "false",
        },
        capture_output=True,
        timeout=70,
        creationflags=subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0,
    )
    assert result.returncode == 0, result.stderr.decode(errors="replace")
    assert result.stdout.strip() == b"memory-replay-and-revocation-verified"
