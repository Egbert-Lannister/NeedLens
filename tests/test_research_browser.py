"""Real browser, ASGI, SQLite and a local deterministic model; no seeded run."""

import os
import socket
import subprocess
import sys
import threading
import time
from http.server import ThreadingHTTPServer
from pathlib import Path

import httpx
import pytest
from fixture_model import ModelHandler
from playwright.sync_api import expect, sync_playwright


def open_saved_documents(page):
    detail = page.locator('[data-research-detail-key="report"]')
    expect(detail).to_be_visible(timeout=90000)
    if not detail.evaluate("node => node.open"):
        detail.locator("summary").click()


@pytest.mark.browser
@pytest.mark.parametrize("stop_event", [None, "submit", "pagehide"])
def test_worker_polling_recovers_only_after_successful_manual_refresh(stop_event):
    import need2code

    static = Path(need2code.__file__).resolve().parent / "core" / "static"
    progress = (
        '<section id="research-progress" data-worker-active="true">'
        '<button data-research-refresh hx-get="/research" '
        'hx-target="#research-progress" hx-swap="outerHTML">Refresh progress</button>'
        '<form method="post"><button>Pause</button></form></section>'
    )
    completed = '<section id="research-progress">Completed</section>'
    requests = []

    def respond(route):
        request = route.request
        if request.url.endswith("/research.js"):
            route.fulfill(path=static / "research.js", content_type="text/javascript")
        elif request.url.endswith("/htmx.js"):
            route.fulfill(
                path=static / "vendor" / "htmx-2.0.11.min.js",
                content_type="text/javascript",
            )
        elif request.headers.get("hx-request") == "true":
            requests.append(request.method)
            if len(requests) == 1:
                route.abort("failed")
            else:
                route.fulfill(
                    status=503 if len(requests) == 2 else 200,
                    content_type="text/html",
                    body=completed if len(requests) > 3 else progress,
                )
        else:
            route.fulfill(
                content_type="text/html",
                body=(
                    '<!doctype html><script src="/htmx.js" defer></script>'
                    '<script src="/research.js" defer></script>' + progress
                ),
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
        try:
            page = browser.new_page()
            page.clock.install()
            page.route("http://research.test/**", respond)
            page.goto("http://research.test/research")
            page.clock.run_for(2100)
            expect(page.get_by_role("alert")).to_be_visible()
            page.clock.run_for(6000)
            assert requests == ["GET"]

            # An unsuccessful manual refresh must not restart polling.
            with page.expect_response(lambda response: response.status == 503):
                page.get_by_role("button", name="Refresh progress").click()
            page.clock.run_for(6000)
            assert requests == ["GET", "GET"]

            if stop_event == "submit":
                page.locator("form").evaluate(
                    "form => form.dispatchEvent(new Event('submit', {bubbles: true}))"
                )
            elif stop_event == "pagehide":
                page.evaluate("window.dispatchEvent(new Event('pagehide'))")
            with page.expect_response(lambda response: response.status == 200):
                page.get_by_role("button", name="Refresh progress").click()
            expect(page.get_by_role("alert")).to_have_count(0)
            page.clock.run_for(6000)
            if stop_event:
                # A refresh cannot undo a user submission or leaving the page.
                assert requests == ["GET"] * 3
            else:
                expect(page.locator("#research-progress")).to_have_text("Completed")
                assert requests == ["GET"] * 4
        finally:
            browser.close()


@pytest.mark.browser
@pytest.mark.parametrize("execution_mode", ["foreground", "worker"])
def test_research_close_resume_corrections_and_experiments(tmp_path, execution_mode):
    reached = threading.Event()
    release = threading.Event()

    class SlowModel(ModelHandler):
        def do_POST(self):
            if len(self.calls) == 1 and not release.is_set():
                reached.set()
                release.wait(30)
            super().do_POST()

    SlowModel.calls = []
    model = ThreadingHTTPServer(("127.0.0.1", 0), SlowModel)
    thread = threading.Thread(target=model.serve_forever, daemon=True)
    thread.start()
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        port = sock.getsockname()[1]
    base = f"http://127.0.0.1:{port}"
    flags = subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0
    env = dict(
        os.environ,
        NEED2CODE_DATABASE=str(tmp_path / "research-browser.db"),
        NEED2CODE_DATA_DIR=str(tmp_path),
        NEED2CODE_SECRET_KEY="synthetic-research-browser",
        REDDIT_API_ACCESS_APPROVED="false",
        DJANGO_SETTINGS_MODULE="need2code.settings",
        FIXTURE_MODEL_URL=f"http://127.0.0.1:{model.server_port}/v1",
    )
    seed = """
import django,os
django.setup()
from django.core.management import call_command
from need2code.core.models import User,Project,PublicComment
call_command('migrate',verbosity=0)
user=User.objects.create(email='research-browser@example.test',llmProvider='openai',llmApiKey='synthetic-key',llmBaseUrl=os.environ['FIXTURE_MODEL_URL'],llmModel='fixture')
user.set_password('Synthetic-browser-pass-47');user.save()
project=Project.objects.create(userId=user,title='Browser research',ideaDescription='Only English-language research on evidence workflows')
PublicComment.objects.create(projectId=project,sourceType='manual',content='I am a researcher and I need to keep the original evidence because our workflow loses the source notes. 🔎')
print(project.pk)
"""
    seeded = subprocess.run(
        [sys.executable, "-c", seed],
        env=env,
        capture_output=True,
        timeout=60,
        check=True,
        creationflags=flags,
    )
    project_id = seeded.stdout.decode().strip()
    worker_process = None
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
                if process.poll() is not None:
                    raise AssertionError(
                        (tmp_path / "server.log").read_text("utf-8", errors="replace")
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
                raise AssertionError(
                    (tmp_path / "server.log").read_text("utf-8", errors="replace")
                )
            if execution_mode == "worker":
                worker_process = subprocess.Popen(
                    [
                        sys.executable,
                        "-m",
                        "django",
                        "run_agent_worker",
                        "--poll-interval",
                        "0.1",
                    ],
                    env=env,
                    stdout=log,
                    stderr=subprocess.STDOUT,
                    creationflags=flags,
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
                page.locator("[name=email]").fill("research-browser@example.test")
                page.locator("[name=password]").fill("Synthetic-browser-pass-47")
                page.get_by_role("button", name="登录", exact=True).click()
                page.get_by_role("button", name="English", exact=True).click()
                page.goto(base + f"/projects/{project_id}/research/new")
                # The fixture models the fixed workflow in both execution modes.
                page.locator("[name=orchestration_mode]").select_option("workflow")
                page.locator("[name=execution_mode]").select_option(execution_mode)
                page.locator("[name=source_ids][value=hackernews]").uncheck()
                page.locator("[name=source_ids][value=stackoverflow]").uncheck()
                page.locator("[name=source_ids][value=reddit]").check()
                page.get_by_role("button", name="Create and start research").click()
                expect(
                    page.get_by_role("button", name="Approve plan and continue")
                ).to_be_visible(timeout=90000)
                run_url = page.url
                if execution_mode == "worker":
                    assert page.locator("[data-advance-form]").count() == 0
                page.get_by_role("button", name="Pause", exact=True).click()
                page.get_by_role("button", name="Verify checkpoint and resume").click()
                expect(
                    page.get_by_role("button", name="Approve plan and continue")
                ).to_be_visible()
                assert len(SlowModel.calls) == 1
                page.get_by_role("button", name="Approve plan and continue").click()
                assert reached.wait(15), "The first analysis call was not issued"
                if execution_mode == "foreground":
                    # Status reads continue while the model holds the advance POST.
                    with page.expect_response(
                        lambda response: (
                            response.url.endswith("/status")
                            and response.request.method == "GET"
                        ),
                        timeout=10000,
                    ):
                        page.wait_for_timeout(250)
                    expect(page.locator('[data-kind="evidence"]')).to_have_count(1)
                    assert not release.is_set()
                page.close()
                if execution_mode == "foreground":
                    # Keep the model response in flight past page teardown. An
                    # aborted POST would leave an unknown call requiring approval.
                    time.sleep(1)
                release.set()
                # Only explicitly queued jobs continue after closing the page.
                expected_calls = 2 if execution_mode == "foreground" else 7
                for _ in range(900):
                    if len(SlowModel.calls) == expected_calls:
                        break
                    time.sleep(0.1)
                time.sleep(1.5)
                assert len(SlowModel.calls) == expected_calls
                page = context.new_page()
                page.on("pageerror", lambda error: errors.append(str(error)))
                page.goto(run_url)
                # If the previous business commit still holds its lease, wait
                # for its saved result via refresh instead of assuming a crash.
                if page.get_by_role(
                    "button", name="Verify checkpoint and resume"
                ).is_visible():
                    page.wait_for_timeout(1000)
                    page.reload()
                expect(
                    page.get_by_role("button", name="Confirm conclusion")
                ).to_be_visible(timeout=90000)
                expect(
                    page.get_by_role("heading", name="Saved report", exact=True)
                ).to_have_count(0)
                open_saved_documents(page)
                expect(
                    page.get_by_role("heading", name="Saved report", exact=True)
                ).to_be_visible()
                expect(
                    page.locator('[data-visual-report][data-origin="agent"]')
                ).to_have_count(1)
                assert len(SlowModel.calls) == 7
                page.get_by_role("button", name="Pause", exact=True).click()
                page.get_by_role("button", name="Verify checkpoint and resume").click()
                expect(
                    page.get_by_role("button", name="Confirm conclusion")
                ).to_be_visible()
                assert len(SlowModel.calls) == 7
                open_saved_documents(page)
                page.screenshot(
                    path=str(tmp_path / "research-report.png"), full_page=True
                )
                page.locator("[name=mode]").select_option("experiment")
                page.get_by_role("button", name="Confirm conclusion").click()
                open_saved_documents(page)
                expect(
                    page.get_by_role("heading", name="PRD", exact=True)
                ).to_be_visible(timeout=90000)
                assert len(SlowModel.calls) == 8
                expect(
                    page.get_by_text("UNVALIDATED EXPERIMENT", exact=False).first
                ).to_be_visible()
                page.get_by_role(
                    "button", name="Draft four validation experiments"
                ).click()
                if execution_mode == "worker":
                    expect(page.locator("#research-progress")).not_to_have_attribute(
                        "data-worker-active", "true", timeout=90000
                    )
                card = (
                    page.locator("details")
                    .filter(has=page.locator("summary", has_text="Proposed interview"))
                    .first
                )
                card.locator("summary").click()
                card.locator("[name=thresholds_confirmed]").check()
                card.get_by_role(
                    "button", name="Save experiment version", exact=True
                ).click()
                card = (
                    page.locator("details")
                    .filter(has=page.locator("summary", has_text="Proposed interview"))
                    .first
                )
                card.locator("summary").click()
                card.locator("[name=result_kind]").select_option("observed")
                card.locator("[name=observations]").fill(
                    "I observed a researcher find the original note during the trial. This observation does not establish a payment or a broad market need."
                )
                card.locator("[name=direct_observation]").check()
                card.locator("[name=attested]").check()
                card.get_by_role(
                    "button", name="Save results and start a new revision"
                ).click()
                expect(
                    page.get_by_role("button", name="Confirm conclusion")
                ).to_be_visible(timeout=90000)
                open_saved_documents(page)
                expect(
                    page.get_by_role("heading", name="Saved report", exact=True)
                ).to_be_visible()
                correction = (
                    page.locator("details")
                    .filter(
                        has=page.locator("summary", has_text="Correct interpretation")
                    )
                    .first
                )
                correction.locator("summary").click()
                correction.locator("[name=reason]").fill(
                    "Retain the small sample limitation and do not generalize the observation."
                )
                correction.get_by_role("button", name="Save correction draft").click()
                page.get_by_role("button", name="Apply correction and reassess").click()
                expect(
                    page.get_by_role("button", name="Confirm conclusion")
                ).to_be_visible(timeout=90000)
                open_saved_documents(page)
                expect(
                    page.get_by_role("heading", name="Saved report", exact=True)
                ).to_be_visible()
                page.locator("[name=mode]").select_option("report")
                page.get_by_role("button", name="Confirm conclusion").click()
                expect(page.locator("[data-run-status-title]")).to_have_text(
                    "Research complete", timeout=90000
                )
                detail = context.request.get(
                    base
                    + f"/api/projects/{project_id}/agent/runs/{run_url.rsplit('/', 1)[1]}"
                ).json()
                assert detail["run"]["status"] == "completed"
                assert detail["run"]["research"]["revision"] == 3
                coverage = detail["run"]["research"]["evidenceCoverage"]
                expect(page.locator("[data-score]")).to_have_text(
                    f"{coverage['score']:g}%"
                )
                expect(page.locator("[data-score-label]")).to_contain_text(
                    str(coverage["answered"])
                )
                assert (
                    page.get_by_role("link", name="Export full snapshot").count() == 3
                )
                page.screenshot(
                    path=str(tmp_path / "research-revisions.png"), full_page=True
                )
                assert not errors, errors
                browser.close()
        finally:
            release.set()
            if worker_process is not None:
                worker_process.terminate()
                try:
                    worker_process.wait(timeout=10)
                except subprocess.TimeoutExpired:
                    worker_process.kill()
                    worker_process.wait(timeout=5)
            process.terminate()
            try:
                process.wait(timeout=10)
            except subprocess.TimeoutExpired:
                process.kill()
                process.wait(timeout=5)
            model.shutdown()
            model.server_close()
            thread.join()
