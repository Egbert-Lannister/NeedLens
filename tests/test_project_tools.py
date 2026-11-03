import os
import subprocess
import sys

import pytest
from django.test import Client, override_settings

from need2code.core import worth_score
from need2code.core.models import Project, User


@pytest.mark.django_db
def test_board_share_empty_and_owner_boundaries():
    owner = User.objects.create(email="tools-owner@example.test")
    other = User.objects.create(email="tools-other@example.test")
    project = Project.objects.create(
        userId=owner, title="研究 🧪", ideaDescription="Evidence"
    )
    client = Client()
    client.force_login(owner)
    with override_settings(ALLOWED_HOSTS=["testserver"]):
        board = client.get(f"/api/projects/{project.pk}/evidence-board").json()
        assert board["worth_score"]["score"] == 0
        assert board["worth_score"]["grade"] == "NO_GO"
        assert board["signals"][0]["evidence_count"] == 0
        assert {item["id"] for item in board["bias_warnings"]} == {
            "empty_evidence",
            "no_alternatives",
        }
        for lang in ("en", "zh"):
            for kind in ("moments", "dm", "interview"):
                result = client.get(
                    f"/api/projects/{project.pk}/share-copy",
                    {"lang": lang, "type": kind},
                )
                assert result.status_code == 200
                assert "Evidence" in result.json()["copy"]
                assert "${" not in result.json()["copy"]
        assert (
            client.get(f"/api/projects/{project.pk}/share-copy?type=bad").status_code
            == 400
        )
        for page in ("tools", "evidence-board", "share-copy"):
            assert client.get(f"/projects/{project.pk}/{page}").status_code == 200
        client.force_login(other)
        assert (
            client.get(f"/api/projects/{project.pk}/evidence-board").status_code == 404
        )
        assert client.get(f"/api/projects/{project.pk}/share-copy").status_code == 404


def test_worth_score_empty_single_repo_and_policy_caps():
    counts = dict.fromkeys((*worth_score.SIGNALS, "github_repos"), 0)
    assert worth_score.compute(counts, "high")["score"] == 0
    counts.update(github_records=100, github_repos=1)
    assert worth_score.compute(counts, "high")["decision"] == "COLLECT_MORE_EVIDENCE"
    counts.update(
        survey_responses=50,
        public_comments=50,
        search_signals=10,
        extracted_pages=10,
        alternatives=3,
        github_repos=2,
    )
    result = worth_score.compute(counts, "high")
    assert result["score"] == 100 and result["grade"] == "STRONG_GO"
    capped = worth_score.compute(counts, "high", "COLLECT_MORE_EVIDENCE")
    assert capped["score"] == 54 and capped["grade"] == "WAIT"


def test_project_model_real_http_replay_unknown_budget_and_immutable_survey(tmp_path):
    script = r"""
import django
django.setup()
import json, threading, uuid
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from django.core.management import call_command
from django.test import Client, override_settings
from need2code.core.models import *
from need2code.core import business_ai, business_calls
from need2code.core.http import ApiError
from need2code.research.identity import stringify
call_command('migrate',verbosity=0)
class Handler(BaseHTTPRequestHandler):
    calls=[]
    invalid=False
    def log_message(self,*args): pass
    def do_POST(self):
        request=json.loads(self.rfile.read(int(self.headers['Content-Length'])))
        self.calls.append(request)
        system=request['messages'][0]['content']
        if 'need2code-live-probe-v1' in system:
            value={'marker':'need2code-live-probe-v1','ok':True}
        elif 'falsifiable hypotheses' in system:
            value={'hypotheses':[{'hypothesis':'Users lose notes','why_it_matters':'Unverified workflow cost','validation_method':'Ask about recent examples','risk_level':'high','related_questions':['What happened last time?']}]}
        elif 'mobile-friendly survey' in system:
            value={'title':'Workflow survey','description':'Recent examples','questions':[{'type':'text','title':'What happened last time?','description':'Describe an example','required':True,'options':[],'validation_goal':'Actual behavior','analysis_hint':'Retain uncertainty'}]}
        elif 'original comments' in system:
            payload=json.loads(request['messages'][1]['content']); original=payload['originals'][0]
            value={key:[] for key in ('pain_points','feature_requests','switching_signals','pricing_objections','mvp_opportunities','low_priority_noise')}
            value.update(pain_points=[{'theme':'Losing notes','source_id':original['id'],'quote':'fabrication' if self.invalid else 'I lose notes'}],summary='One self-report',confidence='low',next_steps=['Check other users'])
        else: raise AssertionError(system[:200])
        body=json.dumps({'choices':[{'message':{'content':json.dumps(value)},'finish_reason':'stop'}],'usage':{'prompt_tokens':31,'completion_tokens':19,'total_tokens':50}}).encode()
        self.send_response(200);self.send_header('Content-Length',str(len(body)));self.end_headers();self.wfile.write(body)
server=ThreadingHTTPServer(('127.0.0.1',0),Handler)
worker=threading.Thread(target=server.serve_forever,daemon=True);worker.start()
owner=User.objects.create(email='business@example.test',llmProvider='openai',llmApiKey='synthetic',llmBaseUrl=f'http://127.0.0.1:{server.server_port}/v1',llmModel='fixture')
project=Project.objects.create(userId=owner,title='Notes',ideaDescription='Prevent loss of original notes')
body={'idempotencyKey':'hypotheses-once'}
original_commit=business_ai.commit
def crash(*args): raise RuntimeError('after durable response')
business_ai.commit=crash
try: business_ai.run(owner.pk,project.pk,'generate-hypotheses',body)
except RuntimeError: pass
else: raise AssertionError('crash not injected')
assert len(Handler.calls)==1 and not Hypothesis.objects.exists()
journal=ResearchMemoryOperation.objects.get(scope__contains='project-model:')
saved=json.loads(journal.result)
assert saved['attempts'][0]['usage']['total_tokens']==50
business_ai.commit=original_commit
result=business_ai.run(owner.pk,project.pk,'generate-hypotheses',body)
assert len(Handler.calls)==1 and Hypothesis.objects.count()==1
assert business_ai.run(owner.pk,project.pk,'generate-hypotheses',body)==result
assert len(Handler.calls)==1 and AiOutput.objects.filter(type='hypotheses').count()==1
try: business_ai.run(owner.pk,project.pk,'generate-hypotheses',{**body,'lang':'en'})
except ApiError as exc: assert exc.code=='IDEMPOTENCY_CONFLICT'
else: raise AssertionError('request identity changed')
old=Survey.objects.create(projectId=project,title='Published',status='published',publicId='original-public')
question=SurveyQuestion.objects.create(surveyId=old,type='text',title='Original question')
answer=SurveyResponse.objects.create(surveyId=old,answers=json.dumps({question.pk:'Original answer'}))
new=business_ai.run(owner.pk,project.pk,'generate-survey',{'idempotencyKey':'new-survey'})
assert new['survey']['id']!=old.pk
assert SurveyQuestion.objects.get(pk=question.pk).title=='Original question'
assert SurveyResponse.objects.get(pk=answer.pk).answers==answer.answers
assert Survey.objects.get(pk=old.pk).status=='published'
source=EvidenceSource.objects.create(projectId=project,type='public_comment',name='Private import')
comment=PublicComment.objects.create(projectId=project,sourceId=source,sourceType='public_comment',sourceName='Private import',content='I lose notes every week.')
Handler.invalid=True
bad={'idempotencyKey':'invalid-quote'}
for _ in range(2):
    try: business_ai.run(owner.pk,project.pk,'public-signals',bad)
    except ApiError as exc: assert exc.code=='PROJECT_QUOTE_MISMATCH'
    else: raise AssertionError('invalid quote accepted')
assert len(Handler.calls)==3 and not ValidationInsight.objects.exists()
Handler.invalid=False
good=business_ai.run(owner.pk,project.pk,'public-signals',{'idempotencyKey':'valid-quote'})
assert good['source_id']==source.pk and ValidationInsight.objects.count()==1
# Expired pending attempts remain unknown and never become zero-cost failures.
unknown=ResearchMemoryOperation.objects.get(scope__endswith='generate-hypotheses')
record=json.loads(unknown.result)
record['status']='running';record.pop('result',None)
record['attempts'][0].update(status='in_flight',response=None,usage=None,leaseUntil='2000-01-01T00:00:00.000Z')
unknown.result=stringify(record);unknown.save(update_fields=['result'])
before=len(Handler.calls)
try: business_ai.run(owner.pk,project.pk,'generate-hypotheses',body)
except ApiError as exc: assert exc.code=='MODEL_USAGE_UNKNOWN'
else: raise AssertionError('unknown attempt silently retried')
assert len(Handler.calls)==before
business_ai.run(owner.pk,project.pk,'generate-hypotheses',{**body,'retryUnknown':True})
unknown.refresh_from_db(); record=json.loads(unknown.result)
assert len(record['attempts'])==2 and record['attempts'][0]['usage'] is None
assert record['attempts'][0]['status']=='unknown'
client=Client();client.force_login(owner)
with override_settings(ALLOWED_HOSTS=['testserver']):
    response=client.post('/api/ai/generate-hypotheses',{'project_id':project.pk,'idempotencyKey':'api-hypotheses'},content_type='application/json')
    assert response.status_code==200,response.content
    assert client.get('/api/ai/status').json()['configured'] is True
    assert client.post('/api/ai/generate-prd',{'project_id':project.pk},content_type='application/json').status_code==409
    status=client.get('/api/ai/status').json()
    assert status['tavily_configured']==status['web_search_configured']
    assert status['firecrawl_configured']==status['web_scrape_configured']
    assert client.get('/api/cron/agent-advance').status_code==410
from need2code.verification import model_probe
before=len(Handler.calls)
probe=model_probe(owner.pk,project.pk,'synthetic-live-probe')
assert probe['probeSuccessful'] is True and probe['attempts'][0]['usage']['total_tokens']==50
assert model_probe(owner.pk,project.pk,'synthetic-live-probe')==probe
assert len(Handler.calls)==before+1
from django.db import transaction
from need2code.research.memory_deletion import purge_project_operations
with transaction.atomic(): purge_project_operations(owner.pk,[project.pk])
for row in ResearchMemoryOperation.objects.filter(scope__startswith='project-model:'):
    receipt=json.loads(row.result)
    assert receipt['status']=='purged'
    assert 'prepared' not in receipt and 'request' not in receipt and 'result' not in receipt
    assert all('response' not in attempt for attempt in receipt['attempts'])
    assert receipt['attempts'][-1]['usage']['total_tokens']==50
try: business_ai.run(owner.pk,project.pk,'generate-hypotheses',body)
except ApiError as exc: assert exc.code=='SOURCE_PURGED'
else: raise AssertionError('Purged model response was replayed')
server.shutdown();server.server_close();worker.join()
print('project-tools-http-replay-verified')
"""
    result = subprocess.run(
        [sys.executable, "-c", script],
        check=False,
        env={
            **os.environ,
            "NEED2CODE_DATABASE": str(tmp_path / "business.db"),
            "NEED2CODE_SECRET_KEY": "synthetic-business",
            "DJANGO_SETTINGS_MODULE": "need2code.settings",
        },
        capture_output=True,
        text=True,
        timeout=65,
        creationflags=subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0,
    )
    assert result.returncode == 0, result.stdout + result.stderr
    assert "project-tools-http-replay-verified" in result.stdout
