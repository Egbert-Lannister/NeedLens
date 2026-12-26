"""Real browser agent flow with an isolated DB and deterministic local model."""

import json
import os
import socket
import subprocess
import sys
import threading
import time
from datetime import UTC, datetime, timedelta
from http.server import ThreadingHTTPServer
from pathlib import Path
from typing import ClassVar

import fixture_model
import httpx
import pytest
from fixture_model import ModelHandler
from playwright.sync_api import expect, sync_playwright

import need2code

pytestmark = pytest.mark.browser


def browser_channel():
    return (
        "msedge"
        if os.name == "nt"
        and Path(
            r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe"
        ).exists()
        else None
    )


@pytest.mark.parametrize("runtime", ["bounded", "tools"])
def test_agent_choice_receipt_and_hidden_foreground_dispatch(
    tmp_path, runtime, monkeypatch
):
    from test_question_investigation import path_choice

    fixture_answer = fixture_model.answer

    def answer(request):
        payload = json.loads(request["messages"][1]["content"])
        if "mission" in payload and "approved_question" in payload:
            return {
                "status": "completed",
                "summary": "The supplied material contains no direct user interview.",
                "findings": [],
                "next_questions": [],
                "stop_reason": "A new first-hand record is required.",
            }
        scope = payload.get("path_planning")
        if not scope:
            return fixture_answer(request)
        selected = next(
            candidate["id"]
            for candidate in payload["candidates"]
            if candidate["kind"] == "request_input"
            and candidate["id"] in scope["eligible_ids"]
        )
        return path_choice(
            {"context": {"observation": payload, "pathPlanning": scope}},
            selected=selected,
        )

    monkeypatch.setattr(fixture_model, "answer", answer)

    class AgentModel(ModelHandler):
        calls: ClassVar[list] = []

    model = ThreadingHTTPServer(("127.0.0.1", 0), AgentModel)
    model_thread = threading.Thread(target=model.serve_forever, daemon=True)
    model_thread.start()
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        port = sock.getsockname()[1]
    base = f"http://127.0.0.1:{port}"
    flags = subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0
    env = dict(
        os.environ,
        NEED2CODE_DATABASE=str(tmp_path / "agent-strategy.db"),
        NEED2CODE_DATA_DIR=str(tmp_path),
        NEED2CODE_SECRET_KEY="synthetic-agent-browser",
        REDDIT_API_ACCESS_APPROVED="false",
        DJANGO_SETTINGS_MODULE="need2code.settings",
        FIXTURE_MODEL_URL=f"http://127.0.0.1:{model.server_port}/v1",
    )
    seed = """
import django, os
django.setup()
from django.core.management import call_command
from need2code.core.models import User, Project, PublicComment
call_command('migrate', verbosity=0)
owner = User.objects.create(email='agent-browser@example.invalid', llmProvider='openai',
    llmApiKey='synthetic-key', llmBaseUrl=os.environ['FIXTURE_MODEL_URL'], llmModel='fixture')
owner.set_password('Synthetic-agent-browser-pass-47'); owner.save()
project = Project.objects.create(userId=owner, title='Agent browser flow',
    ideaDescription='Only English-language research on original evidence workflows')
PublicComment.objects.create(projectId=project, sourceType='manual',
    content='I am a researcher and I lose original notes during our research workflow.')
print(project.pk)
"""
    process = None
    try:
        seeded = subprocess.run(
            [sys.executable, "-c", seed],
            check=True,
            capture_output=True,
            env=env,
            timeout=60,
            creationflags=flags,
        )
        project_id = seeded.stdout.decode().strip()
        with (tmp_path / "server.log").open("wb") as log:
            process = subprocess.Popen(
                [sys.executable, "-m", "need2code.cli", "serve", "--port", str(port)],
                env=env,
                stdout=log,
                stderr=subprocess.STDOUT,
                creationflags=flags,
            )
            for _ in range(100):
                if process.poll() is not None:
                    raise AssertionError(
                        (tmp_path / "server.log").read_text(errors="replace")
                    )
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
                raise AssertionError("The isolated research server did not start")
            with sync_playwright() as playwright:
                browser = playwright.chromium.launch(
                    headless=True, channel=browser_channel()
                )
                try:
                    context = browser.new_context()
                    # Drive the browser visibility event explicitly; headless tabs
                    # do not consistently become hidden when another tab is active.
                    context.add_init_script("""
                        window.testDocumentHidden = false;
                        Object.defineProperty(document, 'hidden', {
                            get: () => window.testDocumentHidden
                        });
                    """)
                    page = context.new_page()
                    errors = []
                    posts = []
                    page.on("pageerror", lambda error: errors.append(str(error)))
                    page.on(
                        "request",
                        lambda request: (
                            posts.append(request.url)
                            if request.method == "POST"
                            else None
                        ),
                    )
                    page.goto(base + "/login")
                    page.locator("[name=email]").fill("agent-browser@example.invalid")
                    page.locator("[name=password]").fill(
                        "Synthetic-agent-browser-pass-47"
                    )
                    page.get_by_role("button", name="登录", exact=True).click()
                    page.get_by_role("button", name="English", exact=True).click()
                    page.goto(base + f"/projects/{project_id}/research/new")
                    page.locator("[name=orchestration_mode]").select_option("agent")
                    page.locator("select[name=agent_runtime]").select_option(runtime)
                    if runtime == "tools":
                        # Exercise a human handoff. A reserved delivery budget
                        # closes exploration when the fixture has no ready tasks.
                        expect(page.locator("[name=agent_research]")).to_be_checked()
                        page.locator("[name=agent_delivery_policy]").select_option("")
                    page.locator("[name=execution_mode]").select_option("foreground")
                    page.locator("[name=source_ids][value=hackernews]").uncheck()
                    page.locator("[name=source_ids][value=stackoverflow]").uncheck()
                    page.locator("[name=source_ids][value=reddit]").check()
                    page.get_by_role("button", name="Create and start research").click()
                    expect(
                        page.get_by_role("button", name="Approve plan and continue")
                    ).to_be_visible(timeout=90000)
                    expect(page.locator("[data-agent-status]")).to_contain_text(
                        "Agent research strategy"
                    )
                    page.get_by_role("button", name="Approve plan and continue").click()
                    expect(page.locator("[data-agent-status]")).to_contain_text(
                        "Dispatching a required or sole authorized action.",
                        timeout=90000,
                    )
                    page.evaluate(
                        "window.testDocumentHidden = true; document.dispatchEvent(new Event('visibilitychange'))"
                    )
                    page.wait_for_timeout(1500)
                    calls_when_hidden = len(AgentModel.calls)
                    posts_when_hidden = len(posts)
                    page.wait_for_timeout(1500)
                    assert len(AgentModel.calls) == calls_when_hidden
                    assert len(posts) == posts_when_hidden
                    page.evaluate(
                        "window.testDocumentHidden = false; document.dispatchEvent(new Event('visibilitychange'))"
                    )
                    expect(
                        page.get_by_role(
                            "button", name="Confirm and create a new research revision"
                        )
                    ).to_be_visible(timeout=90000)
                    # The cycle has already reviewed the imported original. Its
                    # required direct-feedback gap now triggers a human handoff
                    # before evaluation; it must not invent a report approval.
                    expect(page.locator("[data-agent-status]")).to_contain_text(
                        "Your original material is needed"
                    )
                    expect(
                        page.get_by_role("button", name="Confirm conclusion")
                    ).to_have_count(0)
                    expect(page.locator("[data-agent-status]")).to_contain_text(
                        "Last action result"
                    )
                    expect(page.locator("[data-agent-status]")).to_contain_text(
                        "Request missing source material from the user · Completed"
                    )
                    assert any(
                        json.loads(call["messages"][1]["content"]).get("protocol")
                        == "research-agent-v1"
                        for call in AgentModel.calls
                    )
                    run_id = page.url.rsplit("/", 1)[1]
                    detail = context.request.get(
                        base + f"/api/projects/{project_id}/agent/runs/{run_id}"
                    ).json()
                    agent = detail["run"]["research"]["agent"]
                    assert agent["runtime"] == runtime
                    assert agent["research_protocol"] == (
                        "research-inquiries-v1" if runtime == "tools" else None
                    )
                    assert agent["cycle"] == "research-investigation-cycle-v1"
                    assert agent["wait"]["reason"] == "user_input"
                    assert detail["run"]["status"] == "paused"
                    expect(page.locator("[data-run-label]")).to_have_text(
                        "Waiting for original material"
                    )
                    expect(page.locator("[data-active-count]")).to_have_text("0")
                    expect(page.locator('[data-id="agent:wait"]')).to_be_visible()
                    if runtime == "tools":
                        saved = detail["run"]["research"]["canvasSteps"]
                        turns = [
                            (step["id"], turn)
                            for step in saved
                            for turn in step.get("session", {}).get("turns", [])
                        ]
                        assert turns
                        expect(
                            page.locator('.ie-node[data-id^="turn:"]')
                        ).to_have_count(len(turns))
                        for step_id, turn in turns:
                            key = f"turn:{step_id}:{turn['number']}"
                            card = page.locator(f'[data-id="{key}"]')
                            expect(card).to_contain_text(f"Model turn {turn['number']}")
                            expect(card).to_contain_text(
                                f"Tool calls {turn['tool_count']}"
                            )
                    assert agent["used"]["model_calls"] == len(AgentModel.calls)
                    assert agent["used"]["actions"] > 0
                    assert agent["last_receipt"]["status"] == "completed"
                    assert not errors, errors
                    page.screenshot(
                        path=str(tmp_path / "agent-handoff.png"), full_page=True
                    )
                finally:
                    browser.close()
    finally:
        if process is not None:
            process.terminate()
            try:
                process.wait(timeout=10)
            except subprocess.TimeoutExpired:
                process.kill()
                process.wait(timeout=5)
        model.shutdown()
        model.server_close()
        model_thread.join(timeout=5)


def test_source_delay_reads_progress_before_advancing():
    static = Path(need2code.__file__).resolve().parent / "core" / "static"
    start = datetime(2026, 11, 6, 12, tzinfo=UTC)
    wake_at = (start + timedelta(seconds=10)).isoformat()
    requests = []

    def respond(route):
        request = route.request
        if request.url.endswith("/research.js"):
            route.fulfill(path=static / "research.js", content_type="text/javascript")
        elif request.headers.get("hx-request") == "true":
            requests.append(request.method)
            progress = (
                '<section id="research-progress"><form data-advance-form hidden method="post">'
                '<input name="action" value="advance"></form></section>'
                if request.method == "GET"
                else '<section id="research-progress">Completed</section>'
            )
            route.fulfill(content_type="text/html", body=progress)
        else:
            route.fulfill(
                content_type="text/html",
                body=f'<!doctype html><script src="/research.js" defer></script><section id="research-progress" data-research-wake-at="{wake_at}">Waiting</section>',
            )

    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(headless=True, channel=browser_channel())
        try:
            page = browser.new_page()
            page.clock.install(time=start)
            page.route("http://research.test/**", respond)
            page.goto("http://research.test/research")
            page.clock.run_for(9000)
            assert requests == []
            page.clock.run_for(1200)
            expect(page.locator("[data-advance-form]")).to_have_count(1)
            assert requests == ["GET"]
            page.clock.run_for(1000)
            expect(page.locator("#research-progress")).to_have_text("Completed")
            assert requests == ["GET", "POST"]
        finally:
            browser.close()
