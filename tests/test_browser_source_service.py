import os
import subprocess
import sys
from types import SimpleNamespace
from unittest.mock import Mock

import pytest


@pytest.mark.parametrize(
    ("error", "installed", "retry"),
    [
        ("Chromium sandboxing failed!", True, True),
        ("No usable sandbox!", True, True),
        ("No usable sandbox!", False, False),
        ("Browser closed", True, False),
    ],
)
def test_linux_browser_sandbox_fallback(monkeypatch, error, installed, retry):
    from need2code.sources import browser

    monkeypatch.setattr(browser, "sys", SimpleNamespace(platform="linux"))
    path = Mock()
    path.return_value.is_file.return_value = installed
    monkeypatch.setattr(browser, "Path", path)
    chromium = Mock()
    launched = object()
    chromium.launch.side_effect = [browser.PlaywrightError(error), launched]
    if retry:
        assert browser._launch_browser(chromium, True) is launched
        path.assert_called_once_with("/opt/google/chrome/chrome")
    else:
        with pytest.raises(browser.PlaywrightError, match=error):
            browser._launch_browser(chromium, True)
    calls = [call.kwargs for call in chromium.launch.call_args_list]
    assert [c["channel"] for c in calls] == ([None, "chrome"] if retry else [None])
    for options in calls:
        assert options["chromium_sandbox"] is True
        assert "--no-sandbox" not in options["args"]


@pytest.mark.browser
def test_browser_source_session_isolation_visible_ids_and_ssrf(tmp_path):
    script = r"""
import django
django.setup()
import json,threading
from http.server import BaseHTTPRequestHandler,ThreadingHTTPServer
from urllib.parse import urlsplit
from django.core.management import call_command
from need2code.core.models import User,ResearchMemoryOperation
from need2code.sources.browser import BrowserService,saved_state
from need2code.sources.transport import PublicHttp,SourceError
call_command('migrate',verbosity=0)
owner=User.objects.create(email='browser-owner@example.test')
other=User.objects.create(email='browser-other@example.test')
calls=[]
class Handler(BaseHTTPRequestHandler):
    def log_message(self,*args): pass
    def do_GET(self):
        calls.append((self.path,self.headers.get('Cookie')))
        if self.path.startswith('/www.zhihu.com/question/12/answer/34'):
            body=b"<html><head><title>Original answer</title></head><body><div class='AppHeader-profile'>My account</div><div class='AnswerItem'><div class='RichContent-inner'>I am a researcher and I need the original notes for my workflow.</div></div><div class='Comments-container' style='height:300px;overflow:auto'><div class='CommentItem' data-id='original-comment-1'><span class='UserLink-link'>Reader</span><div class='CommentItem-content'>I also need the original research records.</div></div></div><img src='http://127.0.0.1/private'></body></html>"
        else:
            body=b"<html><body><div class='AppHeader-profile'>Signed in fixture</div></body></html>"
        self.send_response(200)
        self.send_header('Content-Type','text/html')
        self.send_header('Set-Cookie','fixture_session=private-cookie; Secure; HttpOnly; Path=/; SameSite=Lax')
        self.send_header('Content-Length',str(len(body)));self.end_headers();self.wfile.write(body)
server=ThreadingHTTPServer(('127.0.0.1',0),Handler)
thread=threading.Thread(target=server.serve_forever,daemon=True);thread.start()
class Gateway:
    def __init__(self,**kwargs): pass
    def request(self,method,url,**kwargs):
        p=urlsplit(url)
        assert p.hostname=='www.zhihu.com',url
        local=f'http://fixture.example:{server.server_port}/{p.hostname}{p.path}'
        if p.query:local+='?'+p.query
        return PublicHttp(resolver=lambda *_:['127.0.0.1']).request(method,local,**kwargs)
service=BrowserService(headless=True,http_factory=Gateway)
try:
    empty=service.request(other.pk,'zhihu','status')
    assert empty['session']=='needs_login' and not calls
    login=service.request(owner.pk,'zhihu','login')
    assert login['session']=='authenticated'
    row=ResearchMemoryOperation.objects.get(userId=owner.pk,scope='browser-session:python-v1')
    assert row.result.startswith('enc:v1:') and 'private-cookie' not in row.result
    assert saved_state(owner.pk,'zhihu')['cookies'][0]['value']=='private-cookie'
    request={'kind':'extract','url':'https://www.zhihu.com/question/12/answer/34','language':'en'}
    body=service.request(owner.pk,'zhihu','collect',request=request,checkpoint={'phase':'body'})
    assert body['evidence'][0]['externalId']=='body:34'
    assert body['evidence'][0]['text'].startswith('I am a researcher')
    replies=service.request(owner.pk,'zhihu','collect',request=request,checkpoint=body['continuation'])
    assert replies['evidence'][0]['externalId']=='comment:original-comment-1'
    assert replies['evidence'][0]['parentId']=='body:34'
    assert replies['coverage']['replies']=='partial'
    assert len(calls)==3 and calls[-1][1]=='fixture_session=private-cookie',calls
    try:service.request(other.pk,'zhihu','collect',request=request,checkpoint={'phase':'body'})
    except SourceError as exc:assert exc.status=='needs_login'
    else:raise AssertionError('Another owner reused the session')
    assert len(calls)==3
    try:service.request(owner.pk,'zhihu','collect',request=request,checkpoint={'phase':'body'},cancelled=lambda:True)
    except SourceError as exc:assert exc.status=='cancelled'
    else:raise AssertionError('Cancelled browser request ran')
    assert service.request(owner.pk,'zhihu','logout')['session']=='needs_login'
    assert not ResearchMemoryOperation.objects.filter(userId=owner.pk,scope='browser-session:python-v1').exists()
finally:
    service.close();server.shutdown();server.server_close();thread.join()
print('browser-source-session-isolation-and-dom-verified')
"""
    result = subprocess.run(
        [sys.executable, "-c", script],
        check=False,
        capture_output=True,
        timeout=110,
        env={
            **os.environ,
            "NEED2CODE_DATABASE": str(tmp_path / "browser-sources.db"),
            "NEED2CODE_SECRET_KEY": "synthetic-browser-source",
            "CREDENTIALS_ENCRYPTION_KEY": "synthetic-browser-encryption",
            "DJANGO_SETTINGS_MODULE": "need2code.settings",
        },
        creationflags=subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0,
    )
    assert result.returncode == 0, result.stderr.decode(errors="replace")
    assert result.stdout.strip() == b"browser-source-session-isolation-and-dom-verified"
