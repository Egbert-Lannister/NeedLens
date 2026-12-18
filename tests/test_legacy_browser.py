"""Original v3 snapshots through the template UI and real foreground HTTP steps."""

import json
import os
import socket
import subprocess
import sys
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import httpx
import pytest
from playwright.sync_api import expect, sync_playwright
from test_legacy_evaluation_execution import output


@pytest.mark.browser
def test_original_revision_browser_correction_resume_report(tmp_path):
    calls = []
    entered, release = threading.Event(), threading.Event()

    class Model(BaseHTTPRequestHandler):
        def log_message(self, *_):
            pass

        def do_POST(self):
            request = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
            payload = json.loads(request["messages"][1]["content"])
            payload = payload.get("originalInput", payload)
            if "outputLimits" in payload:
                entered.set()
                release.wait(30)
                value = {
                    "claims": [],
                    "scopeCoverage": payload["outputLimits"]["requiredScopeCoverage"],
                }
            else:
                value = output(payload)
            calls.append(payload)
            raw = json.dumps(
                {
                    "choices": [
                        {
                            "message": {"content": json.dumps(value)},
                            "finish_reason": "stop",
                        }
                    ],
                    "usage": {
                        "prompt_tokens": 30,
                        "completion_tokens": 20,
                        "total_tokens": 50,
                    },
                }
            ).encode()
            self.send_response(200)
            self.send_header("Content-Length", str(len(raw)))
            self.end_headers()
            self.wfile.write(raw)

    model = ThreadingHTTPServer(("127.0.0.1", 0), Model)
    thread = threading.Thread(target=model.serve_forever, daemon=True)
    thread.start()
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        port = sock.getsockname()[1]
    base = f"http://127.0.0.1:{port}"
    flags = subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0
    env = dict(
        os.environ,
        NEED2CODE_DATABASE=str(tmp_path / "legacy.db"),
        NEED2CODE_DATA_DIR=str(tmp_path),
        NEED2CODE_SECRET_KEY="synthetic-legacy-browser",
        DJANGO_SETTINGS_MODULE="need2code.settings",
        FIXTURE_MODEL_URL=f"http://127.0.0.1:{model.server_port}/v1",
    )
    seed = """
import sys,os,django
sys.path.insert(0,'tests')
django.setup()
from django.core.management import call_command
from need2code.core.models import User
from test_legacy_revision_execution import terminal
call_command('migrate',verbosity=0)
owner=User.objects.create(id='reuse-owner',email='legacy-browser@example.test',llmProvider='openai',llmApiKey='synthetic-key',llmBaseUrl=os.environ['FIXTURE_MODEL_URL'],llmModel='fixture')
owner.set_password('Synthetic-browser-pass-47');owner.save()
project,run,snapshot=terminal(owner)
print('/projects/'+project.pk+'/research/'+run.pk)
"""
    seeded = subprocess.run(
        [sys.executable, "-c", seed],
        env=env,
        capture_output=True,
        timeout=60,
        check=True,
        creationflags=flags,
    )
    run_url = base + seeded.stdout.decode().strip()
    with (tmp_path / "server.log").open("wb") as log:
        process = subprocess.Popen(
            [sys.executable, "-m", "need2code.cli", "serve", "--port", str(port)],
            env=env,
            stdout=log,
            stderr=subprocess.STDOUT,
            creationflags=flags,
        )
        try:
            for _ in range(100):
                try:
                    if (
                        httpx.get(
                            base + "/health", timeout=0.2, trust_env=False
                        ).status_code
                        == 200
                    ):
                        break
                except httpx.HTTPError:
                    time.sleep(0.1)
            else:
                raise AssertionError(
                    (tmp_path / "server.log").read_text("utf-8", errors="replace")
                )
            with sync_playwright() as playwright:
                channel = (
                    "msedge"
                    if os.name == "nt"
                    and Path(
                        r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe"
                    ).exists()
                    else None
                )
                browser = playwright.chromium.launch(headless=True, channel=channel)
                context = browser.new_context()
                page = context.new_page()
                errors = []
                page.on("pageerror", lambda error: errors.append(str(error)))
                page.goto(base + "/login")
                page.locator("[name=email]").fill("legacy-browser@example.test")
                page.locator("[name=password]").fill("Synthetic-browser-pass-47")
                page.get_by_role("button", name="登录", exact=True).click()
                page.get_by_role("button", name="English", exact=True).click()
                page.goto(run_url)
                expect(
                    page.get_by_role(
                        "heading", name="Reviewed judgments and research gaps"
                    )
                ).to_be_visible()
                correction = (
                    page.locator("details")
                    .filter(
                        has=page.locator("summary", has_text="Correct interpretation")
                    )
                    .first
                )
                correction.locator("summary").click()
                correction.locator("[name=hypothesis_id]").select_option("h1")
                correction.locator("[name=reason]").fill(
                    "Reassess only this interpretation; retain the original historical snapshot."
                )
                correction.get_by_role("button", name="Save correction draft").click()
                page.get_by_role("button", name="Apply correction and reassess").click()
                assert entered.wait(15)
                page.close()
                release.set()
                for _ in range(100):
                    if calls:
                        break
                    time.sleep(0.1)
                time.sleep(1.5)
                assert len(calls) == 1, (
                    "Closed pages must not schedule another original protocol step"
                )
                page = context.new_page()
                page.on("pageerror", lambda error: errors.append(str(error)))
                page.goto(run_url)
                if page.get_by_role(
                    "button", name="Verify and resume historical work"
                ).is_visible():
                    page.get_by_role(
                        "button", name="Verify and resume historical work"
                    ).click()
                expect(
                    page.get_by_role(
                        "button", name="Confirm and save historical report"
                    )
                ).to_be_visible(timeout=60000)
                expect(
                    page.get_by_text("Revision comparison", exact=False).first
                ).to_be_visible()
                page.locator("[name=mode]").select_option("report")
                page.get_by_role(
                    "button", name="Confirm and save historical report"
                ).click()
                expect(page.locator("[data-run-status-title]")).to_have_text(
                    "Research complete", timeout=30000
                )
                exports = page.get_by_role("link", name="Export full snapshot")
                assert exports.count() == 2
                for href in exports.evaluate_all(
                    "(links) => links.map(link => link.href)"
                ):
                    response = context.request.get(href)
                    assert response.ok
                    assert response.headers["content-type"].startswith(
                        "application/json"
                    )
                page.screenshot(
                    path=str(tmp_path / "original-v3-revision.png"), full_page=True
                )
                assert not errors, errors
                browser.close()
        finally:
            release.set()
            process.terminate()
            try:
                process.wait(timeout=10)
            except subprocess.TimeoutExpired:
                process.kill()
                process.wait(timeout=5)
            model.shutdown()
            model.server_close()
            thread.join()
