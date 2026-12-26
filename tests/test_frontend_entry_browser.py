"""Follow the real product entry through HTTP into a genuinely saved run.

Uses a disposable SQLite database and an account without model credentials.
The selected worker execution mode is queued only: no worker is started.
"""

import json
import os
import re
import shutil
import socket
import subprocess
import sys
import time
from pathlib import Path

import httpx
import pytest
from playwright.sync_api import expect, sync_playwright


def assert_fits_mobile(page):
    assert page.evaluate("document.documentElement.scrollWidth <= innerWidth + 1")


@pytest.mark.browser
def test_real_entry_project_creation_and_configuration_reach_saved_canvas(tmp_path):
    repository = Path(__file__).resolve().parents[1]
    screenshots = repository / ".tmp"
    screenshots.mkdir(exist_ok=True)
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        port = sock.getsockname()[1]
    base = f"http://127.0.0.1:{port}"
    flags = subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0
    env = dict(
        os.environ,
        NEED2CODE_DATABASE=str(tmp_path / "frontend-entry.db"),
        NEED2CODE_DATA_DIR=str(tmp_path),
        NEED2CODE_SECRET_KEY="synthetic-frontend-entry-secret",
        NEED2CODE_ALLOWED_HOSTS="127.0.0.1,localhost",
        NEED2CODE_HTTPS="0",
        AI_PROVIDER="custom",
        DJANGO_SETTINGS_MODULE="need2code.settings",
    )
    seed = """
import django
django.setup()
from django.core.management import call_command
from need2code.core.models import User
call_command('migrate',verbosity=0)
user=User.objects.create(email='frontend-entry@example.invalid')
user.set_password('Synthetic-entry-password-47')
user.save()
"""
    subprocess.run(
        [sys.executable, "-c", seed],
        env=env,
        cwd=repository,
        capture_output=True,
        timeout=60,
        check=True,
        creationflags=flags,
    )
    log_path = tmp_path / "server.log"
    with log_path.open("wb") as log:
        server = subprocess.Popen(
            [sys.executable, "-m", "need2code.cli", "serve", "--port", str(port)],
            cwd=repository,
            env=env,
            stdout=log,
            stderr=subprocess.STDOUT,
            creationflags=flags,
        )
        try:
            for _ in range(100):
                if server.poll() is not None:
                    raise AssertionError(log_path.read_text("utf-8", errors="replace"))
                try:
                    if (
                        httpx.get(
                            base + "/health", timeout=0.3, trust_env=False
                        ).status_code
                        == 200
                    ):
                        break
                except httpx.HTTPError:
                    time.sleep(0.1)
            else:
                raise AssertionError(log_path.read_text("utf-8", errors="replace"))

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
                    context = browser.new_context(
                        viewport={"width": 1440, "height": 1000}
                    )
                    page = context.new_page()
                    errors = []
                    page.on("pageerror", lambda error: errors.append(str(error)))
                    page.goto(base + "/login")
                    page.locator('[name="email"]').fill(
                        "frontend-entry@example.invalid"
                    )
                    page.locator('[name="password"]').fill(
                        "Synthetic-entry-password-47"
                    )
                    page.get_by_role("button", name="登录", exact=True).click()
                    expect(page).to_have_url(base + "/dashboard")
                    expect(page.locator('[data-app-page="dashboard"]')).to_be_visible()
                    expect(page.locator('link[href^="/static/app.css"]')).to_have_count(
                        1
                    )
                    page.screenshot(
                        path=str(tmp_path / "empty-dashboard.png"),
                        full_page=True,
                        animations="disabled",
                    )

                    page.locator('a[href="/projects/new"]').first.click()
                    expect(page).to_have_url(base + "/projects/new")
                    project_title = "自由职业者的记账助手"
                    objective = "研究自由职业者如何整理月底账单和核对付款。"
                    page.locator('[name="title"]').fill(project_title)
                    page.locator('[name="ideaDescription"]').fill(objective)
                    page.locator("form").filter(
                        has=page.locator('[name="title"]')
                    ).locator("button").click()
                    expect(page).to_have_url(
                        re.compile(re.escape(base) + r"/projects/[^/]+$")
                    )
                    project_url = page.url
                    project_id = project_url.rsplit("/", 1)[1]
                    expect(page.locator('[data-app-page="project"]')).to_be_visible()
                    page.locator("[data-paste-material]").click()
                    paste = page.locator("#paste-material")
                    expect(paste).to_be_in_viewport()
                    paste.locator('[name="source_name"]').fill("授权记录")
                    paste.locator('[name="text"]').fill("合成反馈一。\n\n合成反馈二。")
                    paste.get_by_role("button", name="保存反馈").click()
                    expect(page.locator("[data-material-count] strong")).to_have_text(
                        "2"
                    )
                    page.goto(project_url)
                    expect(page.locator("[data-project-open]")).to_have_attribute(
                        "href", f"/projects/{project_id}/research/new"
                    )
                    page.locator("[data-project-open]").click()
                    setup_url = page.url
                    expect(page.locator("[data-research-create]")).to_be_visible()
                    expect(page.locator("[data-material-count] strong")).to_have_text(
                        "2"
                    )
                    expect(page.locator("[name=agent_research]")).to_be_enabled()
                    expect(page.locator("[name=agent_research]")).to_be_checked()
                    expect(page.locator('[name="objective"]')).to_have_value(objective)
                    page.locator('[name="execution_mode"]').select_option("worker")
                    page.get_by_role("button", name="清空").click()
                    page.locator('[name="source_ids"][value="github"]').check()
                    page.evaluate("window.scrollTo(0, 0)")
                    setup_image = tmp_path / "research-setup.png"
                    page.screenshot(
                        path=str(setup_image), full_page=True, animations="disabled"
                    )
                    shutil.copyfile(
                        setup_image, screenshots / "frontend-entry-setup.png"
                    )
                    page.locator("[data-research-create] button[type=submit]").click()
                    expect(page).to_have_url(
                        re.compile(
                            re.escape(base)
                            + rf"/projects/{project_id}/research/(?!new$)[^/]+$"
                        )
                    )
                    run_url = page.url
                    run_id = run_url.rsplit("/", 1)[1]
                    expect(page.locator("#idea-live-engine")).to_be_visible()
                    expect(page.locator('[data-kind="idea"]')).to_contain_text(
                        objective
                    )
                    graph = json.loads(
                        page.locator("#research-canvas-data").text_content()
                    )
                    assert graph["runId"] == run_id
                    assert graph["nodes"][0]["label"] == objective
                    assert not any(
                        node["kind"] == "evidence" for node in graph["nodes"]
                    )
                    detail_response = context.request.get(
                        base + f"/api/projects/{project_id}/agent/runs/{run_id}"
                    )
                    assert detail_response.ok
                    detail = detail_response.json()
                    assert detail["run"]["id"] == run_id
                    agent = detail["run"]["research"]["agent"]
                    assert agent["runtime"] == "tools"
                    assert agent["research_protocol"] == "research-inquiries-v1"
                    assert (
                        agent["delivery_policy"]["protocol"] == "research-delivery-v1"
                    )
                    assert detail["execution"]["mode"] == "worker"
                    assert detail["execution"]["status"] == "queued"
                    assert detail["run"]["research"]["usage"]["modelCalls"] == 0
                    # No worker was launched. The run itself is "running", but
                    # its planning step cannot be processing until a claim.
                    expect(page.locator("[data-run-label]")).to_have_text(
                        "已排队，等待后台服务"
                    )
                    expect(page.locator("[data-active-count]")).to_have_text("0")
                    expect(
                        page.locator('.ie-node[data-status="running"]')
                    ).to_have_count(0)
                    expect(page.locator("#idea-live-engine")).to_have_attribute(
                        "data-execution", "offline"
                    )
                    page.screenshot(
                        path=str(tmp_path / "actual-canvas.png"),
                        full_page=True,
                        animations="disabled",
                    )

                    page.goto(base + "/dashboard")
                    primary = page.locator(
                        f'[data-project-open][data-project-id="{project_id}"]'
                    )
                    expect(primary).to_have_attribute(
                        "href", f"/projects/{project_id}/research/{run_id}"
                    )
                    dashboard_image = tmp_path / "dashboard.png"
                    page.screenshot(
                        path=str(dashboard_image), full_page=True, animations="disabled"
                    )
                    shutil.copyfile(
                        dashboard_image, screenshots / "frontend-entry-dashboard.png"
                    )
                    primary.click()
                    expect(page).to_have_url(run_url)
                    expect(page.locator('[data-kind="idea"]')).to_contain_text(
                        objective
                    )

                    page.set_viewport_size({"width": 390, "height": 844})
                    for path in (base + "/dashboard", project_url, setup_url, run_url):
                        page.goto(path)
                        assert_fits_mobile(page)
                        if path in (project_url, setup_url):
                            expect(
                                page.locator("[data-active-research]")
                            ).to_be_visible()
                            expect(
                                page.locator("[data-research-create]")
                            ).to_have_count(0)
                            expect(
                                page.locator(
                                    f'a[href="{run_url.removeprefix(base)}#research-progress"]'
                                )
                            ).to_be_visible()
                    expect(page.locator("#idea-live-engine")).to_be_visible()
                    page.screenshot(
                        path=str(tmp_path / "mobile-canvas.png"),
                        full_page=True,
                        animations="disabled",
                    )
                    assert not errors, errors
                finally:
                    browser.close()
        finally:
            server.terminate()
            try:
                server.wait(timeout=10)
            except subprocess.TimeoutExpired:
                server.kill()
                server.wait(timeout=5)
