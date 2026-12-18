"""Real browser smoke test against a separate disposable ASGI process/database."""

import os
import socket
import subprocess
import sys
import time
from pathlib import Path

import httpx
import pytest
from playwright.sync_api import expect, sync_playwright


@pytest.mark.browser
def test_registration_project_survey_import_mobile_and_language(tmp_path):
    with socket.socket() as port_socket:
        port_socket.bind(("127.0.0.1", 0))
        port = port_socket.getsockname()[1]
    env = dict(
        os.environ,
        NEED2CODE_DATABASE=str(tmp_path / "browser.db"),
        NEED2CODE_DATA_DIR=str(tmp_path),
        NEED2CODE_SECRET_KEY="isolated-browser-test-secret",
    )
    flags = subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0
    subprocess.run(
        [sys.executable, "-m", "need2code.cli", "init-db"],
        env=env,
        check=True,
        capture_output=True,
        timeout=60,
        creationflags=flags,
    )
    with (tmp_path / "server.log").open("wb") as log:
        process = subprocess.Popen(
            [sys.executable, "-m", "need2code.cli", "serve", "--port", str(port)],
            env=env,
            stdout=log,
            stderr=subprocess.STDOUT,
            creationflags=flags,
        )
        base = f"http://127.0.0.1:{port}"
        try:
            with httpx.Client(trust_env=False) as client:
                for _ in range(100):
                    if process.poll() is not None:
                        raise AssertionError(
                            (tmp_path / "server.log").read_text(
                                "utf-8", errors="replace"
                            )
                        )
                    try:
                        if client.get(base + "/health", timeout=0.2).status_code == 200:
                            break
                    except httpx.HTTPError:
                        time.sleep(0.1)
                else:
                    raise AssertionError("ASGI process did not start")
                assert (
                    client.get(base + "/static/vendor/htmx-2.0.11.min.js").status_code
                    == 200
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
                page.goto(base + "/signup")
                page.locator("[name=email]").fill("browser@example.com")
                page.locator("[name=password]").fill("Synthetic-browser-pass-47")
                page.locator("[name=confirm_password]").fill(
                    "Synthetic-browser-pass-47"
                )
                page.get_by_role("button", name="注册 / Sign up").click()
                expect(page).to_have_url(base + "/dashboard")
                page.goto(base + "/projects/new")
                page.locator("[name=title]").fill("Browser project")
                page.locator("[name=ideaDescription]").fill(
                    "需要可验证的研究 evidence 😀"
                )
                page.get_by_role("button", name="创建项目 / Create project").click()
                expect(page).to_have_url(
                    __import__("re").compile(r"/projects/[a-f0-9]+$")
                )
                project_url = page.url
                page.goto(project_url + "/survey")
                expect(
                    page.get_by_text("还没有问卷。创建后添加问题，再发布收集反馈。")
                ).to_be_visible()
                page.get_by_role("button", name="创建问卷", exact=True).click()
                page.locator("[name=question_title]").fill("What is difficult?")
                page.locator("[name=required]").check()
                page.get_by_role("button", name="添加问题", exact=True).click()
                page.get_by_role("button", name="发布问卷", exact=True).click()
                public_url = page.get_by_role(
                    "link", name="打开公开问卷"
                ).get_attribute("href")
                mobile = browser.new_context(viewport={"width": 375, "height": 812})
                survey = mobile.new_page()
                survey.goto(base + public_url)
                survey.get_by_role("textbox", name="What is difficult?").fill(
                    "Repeated evidence collection."
                )
                survey.get_by_role("button", name="提交反馈").click()
                expect(
                    survey.get_by_role("status")
                ).to_be_visible() if survey.get_by_role("status").count() else expect(
                    survey.get_by_text("Thank you for your feedback!")
                ).to_be_visible()
                survey.screenshot(
                    path=str(tmp_path / "mobile-survey.png"), full_page=True
                )
                mobile.close()
                page.reload()
                expect(page.get_by_text("1 条回复", exact=False)).to_be_visible()
                page.goto(project_url + "/imports")
                page.locator("input[type=file]").set_input_files(
                    {
                        "name": "feedback.csv",
                        "mimeType": "text/csv",
                        "buffer": b"What is difficult?\nManual spreadsheets\n",
                    }
                )
                page.get_by_role("button", name="上传并预览").click()
                page.get_by_role("button", name="确认列映射并导入").click()
                expect(page.get_by_text("1 行 · confirmed")).to_be_visible()
                page.get_by_role("button", name="English", exact=True).click()
                expect(
                    page.get_by_role("heading", name="Import survey responses")
                ).to_be_visible()
                assert not errors
                page.screenshot(path=str(tmp_path / "imports.png"), full_page=True)
                page.goto(project_url + "/public-signals")
                page.get_by_label("Source name", exact=True).fill("Community feedback")
                page.get_by_label("Original comments (separate with blank lines)").fill(
                    "Manual copying takes time.\n\nNeed evidence provenance."
                )
                page.get_by_role("button", name="Save feedback", exact=True).click()
                expect(
                    page.get_by_text("Manual copying takes time.", exact=True)
                ).to_be_visible()
                page.get_by_label("File source name", exact=True).fill("Review file")
                page.get_by_label("Table file", exact=True).set_input_files(
                    {
                        "name": "reviews.csv",
                        "mimeType": "text/csv",
                        "buffer": b"content,rating\nExport is confusing,2\n",
                    }
                )
                page.get_by_role(
                    "button", name="Preview review file", exact=True
                ).click()
                page.get_by_role(
                    "button", name="Confirm mapping and import reviews", exact=True
                ).click()
                expect(
                    page.get_by_text("Export is confusing", exact=True)
                ).to_be_visible()
                expect(
                    page.get_by_role("heading", name="Original comments (3)")
                ).to_be_visible()
                page.screenshot(path=str(tmp_path / "signals.png"), full_page=True)
                # Seed saved checkpoints, then exercise their actual browser
                # controls. This does not stand in for model-driven execution.
                seed = """
import django, json, sys
django.setup()
from need2code.core.models import Project, ValidationRun, ResearchPlan, DiscoveryQuery, DiscoveredSource
project = Project.objects.get(pk=sys.argv[1])
plan = {'objective':'Saved question','targetUsers':'Developers','markets':[{'language':'en','priority':1}],
        'hypotheses':[{'id':'h1','question':'What is painful?','importance':'core','requiresDirectFeedback':True}],
        'sourceIds':['github'],'tasks':[],'assumptions':['Unverified audience']}
state = {'revision':1,'planVersion':1,'answers':{},'messages':[],'questions':[]}
run = ValidationRun.objects.create(id='browser-plan',projectId=project,engineVersion=3,objective=plan['objective'],status='awaiting_plan',researchState=json.dumps(state))
ResearchPlan.objects.create(runId=run,revision=1,version=1,data=json.dumps(plan))
state.update(planVersion=0,questions=[{'id':'audience','question':'Who needs this?'}])
ValidationRun.objects.create(id='browser-clarify',projectId=project,engineVersion=3,objective='Clarify audience',status='clarifying',researchState=json.dumps(state))
query = DiscoveryQuery.objects.create(projectId=project,query='Saved discovery query',status='completed')
DiscoveredSource.objects.create(projectId=project,queryId=query,title='Saved source',url='https://example.com/source')
"""
                subprocess.run(
                    [sys.executable, "-c", seed, project_url.rsplit("/", 1)[-1]],
                    env=env,
                    check=True,
                    capture_output=True,
                    timeout=30,
                    creationflags=flags,
                )
                page.goto(project_url + "/research/browser-plan")
                page.get_by_text(
                    "Advanced: edit the complete plan JSON", exact=True
                ).click()
                editor = page.get_by_label("Edit plan JSON", exact=True)
                editor.fill(
                    editor.input_value().replace(
                        "Saved question", "Updated saved question"
                    )
                )
                page.get_by_role(
                    "button", name="Save a new plan version", exact=True
                ).click()
                expect(
                    page.get_by_role("heading", name="Research plan · 2")
                ).to_be_visible()
                page.goto(project_url + "/research/browser-clarify")
                page.get_by_label("Who needs this?", exact=True).fill(
                    "Unknown; retain this uncertainty."
                )
                page.get_by_role(
                    "button", name="Save clarification answers", exact=True
                ).click()
                expect(page.locator("[data-run-status-title]")).to_have_text(
                    "Advancing in this page"
                )
                page.screenshot(
                    path=str(tmp_path / "research-controls.png"), full_page=True
                )
                page.goto(project_url + "/discovery")
                page.get_by_role("button", name="Select source", exact=True).click()
                expect(
                    page.get_by_role("button", name="Deselect source", exact=True)
                ).to_be_visible()
                page.get_by_text("Delete this batch", exact=True).click()
                page.get_by_label(
                    "Also delete this batch’s sources and extracted content", exact=True
                ).check()
                page.get_by_role(
                    "button", name="Confirm query deletion", exact=True
                ).click()
                expect(page.get_by_text("No queries yet", exact=True)).to_be_visible()
                page.goto(project_url + "/memory")
                page.get_by_label("New group name").fill("Shared research")
                page.get_by_role("button", name="Create group", exact=True).click()
                page.locator("form").filter(
                    has=page.get_by_role("button", name="Preview sharing changes")
                ).locator("select").select_option(label="Shared research")
                page.get_by_role("button", name="Preview sharing changes").click()
                expect(
                    page.get_by_role("heading", name="Review affected materials")
                ).to_be_visible()
                page.get_by_role("button", name="Confirm group change").click()
                page.locator("textarea[name=text]").fill(
                    "Use public evidence; keep uncertainty visible."
                )
                page.get_by_label("Confirm this preference", exact=True).check()
                page.get_by_role("button", name="Save preference").click()
                expect(
                    page.get_by_text(
                        "research_preference · Use public evidence; keep uncertainty visible.",
                        exact=False,
                    )
                ).to_be_visible()
                page.get_by_role("button", name="Revoke preference", exact=True).click()
                expect(page.get_by_text("Revoked", exact=False)).to_be_visible()
                page.get_by_role(
                    "button", name="Index saved research materials"
                ).click()
                page.get_by_role("button", name="Preview project deletion").click()
                expect(
                    page.get_by_role("button", name="Confirm project deletion")
                ).to_be_visible()
                page.screenshot(path=str(tmp_path / "memory.png"), full_page=True)
                page.get_by_role("button", name="Confirm project deletion").click()
                expect(page).to_have_url(base + "/dashboard")
                expect(
                    page.get_by_role("heading", name="Browser project", exact=True)
                ).to_have_count(0)
                assert not errors
                browser.close()
        finally:
            process.terminate()
            try:
                process.wait(timeout=10)
            except subprocess.TimeoutExpired:
                process.kill()
                process.wait(timeout=5)
