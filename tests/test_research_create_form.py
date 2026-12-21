"""Creation form regressions using an isolated DB and intercepted browser POSTs.

No worker, source fetch, or model call is run. Browser responses use the actual
Django template and packaged assets, under a CSP without inline/eval scripts.
"""

import json
import os
import uuid
from contextlib import contextmanager
from pathlib import Path
from urllib.parse import parse_qs, urlparse

import pytest
from playwright.sync_api import expect, sync_playwright

import need2code
from need2code.core.models import Project, User, ValidationRun

pytestmark = pytest.mark.django_db
FIELDS = ("actions", "model_calls", "source_pages")


@pytest.fixture
def project(client):
    owner = User.objects.create(email=f"create-form-{uuid.uuid4().hex}@example.invalid")
    client.force_login(owner)
    return Project.objects.create(
        userId=owner, title="Local form test", ideaDescription="Saved objective"
    )


def url(project):
    return f"/projects/{project.pk}/research/new"


def body(**changes):
    return {
        "objective": "Keep the entered objective <and notes>",
        "input_kind": "question",
        "source_ids": ["github", "hackernews"],
        "execution_mode": "worker",
        "orchestration_mode": "agent",
        "operation_key": uuid.uuid4().hex,
        "agent_budget_actions": "12",
        "agent_budget_model_calls": "34",
        "agent_budget_source_pages": "56",
        **changes,
    }


@pytest.mark.parametrize("bad", ["", "0", "-1", "10001", "1.5", "1e2", "text"])
def test_server_ignores_posted_limits(client, project, bad):
    submitted = body(**{f"agent_budget_{field}": bad for field in FIELDS})
    assert client.post(url(project), submitted).status_code == 302
    run = ValidationRun.objects.get(projectId=project)
    assert json.loads(run.researchState)["agentControl"]["limits"] == {
        key: 100 for key in FIELDS
    }


@pytest.mark.parametrize(
    "protocol",
    [
        "research-delivery-v1",
        "research-delivery-v3",
        "research-delivery-v4",
        "research-delivery-v5",
    ],
)
def test_bounded_delivery_is_explicit_in_new_research_form(client, project, protocol):
    response = client.get(url(project))
    assert response.context["delivery_enabled"] is True
    submitted = body(
        agent_runtime="tools",
        agent_research="true",
        agent_delivery_policy=protocol,
    )
    assert client.post(url(project), submitted).status_code == 302
    run = ValidationRun.objects.get(projectId=project)
    assert json.loads(run.researchState)["deliveryPolicy"]["protocol"] == protocol


def test_deepseek_new_agent_form_defaults_to_guided_evidence_review(
    monkeypatch, client, project
):
    monkeypatch.setenv("AI_PROVIDER", "deepseek")
    page = client.get(url(project))
    assert 'value="research-delivery-v6" selected' in page.content.decode()
    assert 'value="research-delivery-v1" selected' not in page.content.decode()


def test_workflow_ignores_invalid_drafts_but_retains_them_on_error(client, project):
    submitted = body(
        orchestration_mode="workflow",
        source_ids=[],
        agent_budget_actions="",
        agent_budget_model_calls="1.5",
        agent_budget_source_pages="10001",
    )
    response = client.post(url(project), submitted)
    assert response.status_code == 400
    assert response.context["error"] == "SOURCE_SELECTION_REQUIRED"
    assert response.context["strategy_values"] == {"orchestration_mode": "workflow"}
    submitted["source_ids"] = ["github"]
    assert client.post(url(project), submitted).status_code == 302
    run = ValidationRun.objects.get(projectId=project)
    assert "agentControl" not in json.loads(run.researchState)


@pytest.fixture
def browser(db):
    # Playwright's sync API runs an event loop in this thread. Keep its lifetime
    # strictly inside browser interactions, after rendering and before ORM work.
    @contextmanager
    def launch():
        with sync_playwright() as playwright:
            channel = (
                "msedge"
                if os.name == "nt"
                and Path(
                    r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe"
                ).exists()
                else None
            )
            instance = playwright.chromium.launch(headless=True, channel=channel)
            try:
                yield instance
            finally:
                instance.close()

    return launch


def mount(page, html, path):
    """Serve real markup/assets; capture POSTs without starting research work."""
    static = Path(need2code.__file__).resolve().parent / "core" / "static"
    posts = []

    def respond(route):
        request = route.request
        parsed = urlparse(request.url)
        assert parsed.netloc == "create.test", (
            f"Unexpected external request: {request.url}"
        )
        if parsed.path.startswith("/static/"):
            asset = static / parsed.path.removeprefix("/static/")
            assert asset.is_file()
            route.fulfill(path=asset, content_type="text/javascript")
        elif request.method == "POST":
            if request.headers.get("content-type", "").startswith(
                "multipart/form-data"
            ):
                from io import BytesIO

                from django.core.files.uploadhandler import MemoryFileUploadHandler
                from django.http.multipartparser import MultiPartParser

                raw = request.post_data_buffer or b""
                fields, files = MultiPartParser(
                    {
                        "CONTENT_TYPE": request.headers["content-type"],
                        "CONTENT_LENGTH": str(len(raw)),
                    },
                    BytesIO(raw),
                    [MemoryFileUploadHandler()],
                ).parse()
                posts.append({**dict(fields.lists()), **dict(files.items())})
            else:
                posts.append(parse_qs(request.post_data or "", keep_blank_values=True))
            route.fulfill(content_type="text/html", body="<p>Submitted locally</p>")
        else:
            route.fulfill(
                content_type="text/html",
                body=html,
                headers={
                    "Content-Security-Policy": "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'"
                },
            )

    page.unroute("**/*")
    page.route("**/*", respond)
    page.goto("http://create.test" + path)
    return posts


def submit(page, posts):
    page.locator("[data-research-create] button").click()
    expect(page.locator("body")).to_have_text("Submitted locally")
    assert len(posts) == 1
    return posts[0]


@pytest.mark.browser
def test_browser_submits_agent_settings_without_budget_fields(client, project, browser):
    html = client.get(url(project)).content.decode()
    with browser() as instance:
        page = instance.new_page()
        posts = mount(page, html, url(project))
        form = page.locator("[data-research-create]")
        limits = page.locator("[data-agent-limits]")
        strategy = form.locator('[name="orchestration_mode"]')
        expect(strategy).to_have_value("agent")
        expect(limits).to_be_visible()
        expect(limits.locator('input[name^="agent_budget_"]')).to_have_count(0)
        strategy.select_option("workflow")
        expect(limits).to_be_hidden()
        strategy.select_option("agent")
        expect(limits).to_be_visible()
        submitted = submit(page, posts)
        assert not any(key.startswith("agent_budget_") for key in submitted)
    assert client.post(url(project), submitted).status_code == 302


@pytest.mark.browser
def test_browser_uploads_profile_for_new_research(client, project, browser):
    from need2code.research.investigation_calibration import normalize_profile

    profile = {"profile_id": "browser-selected", "stopping": {"max_rounds": 2}}
    html = client.get(url(project)).content.decode()
    with browser() as instance:
        page = instance.new_page()
        posts = mount(page, html, url(project))
        page.locator('[name="orchestration_mode"]').select_option("agent")
        page.locator('[name="agent_policy_profile"]').set_input_files(
            {
                "name": "profile.json",
                "mimeType": "application/json",
                "buffer": json.dumps(profile).encode(),
            }
        )
        submitted = submit(page, posts)
    response = client.post(url(project), submitted)
    assert response.status_code == 302, response.content
    run = ValidationRun.objects.get(projectId=project)
    assert json.loads(run.researchState)["agentControl"]["policyProfile"] == (
        normalize_profile(profile)
    )
    assert run.currentStage == "planning"


@pytest.mark.browser
@pytest.mark.parametrize("strategy", ["workflow", "agent"])
def test_browser_failed_post_restores_complete_draft(
    client, project, browser, strategy
):
    html = client.get(url(project)).content.decode()
    with browser() as instance:
        page = instance.new_page()
        posts = mount(page, html, url(project))
        form = page.locator("[data-research-create]")
        form.locator('[name="objective"]').fill("Draft objective <retained>")
        form.locator('[name="input_kind"]').select_option("question")
        form.locator('[name="execution_mode"]').select_option("worker")
        form.locator('[name="orchestration_mode"]').select_option(strategy)
        for checkbox in form.locator('[name="source_ids"]').all():
            checkbox.uncheck()
        submitted = submit(page, posts)
    response = client.post(url(project), submitted)
    assert response.status_code == 400
    with browser() as instance:
        page = instance.new_page()
        mount(page, response.content.decode(), url(project))
        form = page.locator("[data-research-create]")
        expect(form.locator('[name="objective"]')).to_have_value(
            "Draft objective <retained>"
        )
        expect(form.locator('[name="input_kind"]')).to_have_value("question")
        expect(form.locator('[name="execution_mode"]')).to_have_value("worker")
        expect(form.locator('[name="orchestration_mode"]')).to_have_value(strategy)
        expect(form.locator('[name="source_ids"]:checked')).to_have_count(0)
        expect(form.locator('[name="operation_key"]')).to_have_value(
            submitted["operation_key"][0]
        )
        expect(
            form.locator('[data-agent-limits] input[name^="agent_budget_"]')
        ).to_have_count(0)
    assert not ValidationRun.objects.filter(projectId=project).exists()


@pytest.mark.browser
@pytest.mark.parametrize("strategy", ["workflow", "agent"])
def test_no_script_submits_without_budget_fields(client, project, browser, strategy):
    html = client.get(url(project)).content.decode()
    with browser() as instance:
        page = instance.new_page(java_script_enabled=False)
        posts = mount(page, html, url(project))
        form = page.locator("[data-research-create]")
        expect(page.locator("noscript")).to_be_visible()
        form.locator('[name="orchestration_mode"]').select_option(strategy)
        submitted = submit(page, posts)
    response = client.post(url(project), submitted)
    assert response.status_code == 302
    assert ValidationRun.objects.filter(projectId=project).count() == 1


@pytest.mark.browser
def test_htmx_reinitialization_and_restored_strategy(client, project, browser):
    html = client.get(url(project)).content.decode()
    with browser() as instance:
        page = instance.new_page()
        mount(page, html, url(project))
        form = page.locator("[data-research-create]")
        page.evaluate("""() => {
            const original = document.querySelector('[data-research-create]');
            const replacement = original.cloneNode(true);
            original.replaceWith(replacement);
            document.dispatchEvent(new Event('htmx:load'));
            document.dispatchEvent(new Event('htmx:load'));
            replacement.elements.orchestration_mode.value = 'workflow';
            window.dispatchEvent(new PageTransitionEvent('pageshow', {persisted: true}));
        }""")
        expect(form.locator("[data-agent-limits]")).to_be_hidden()
        expect(form.locator('input[name^="agent_budget_"]')).to_have_count(0)
        assert page.evaluate("htmx.config.allowEval") is False
        assert page.evaluate("htmx.config.allowScriptTags") is False
        form.evaluate("form => form.reset()")
        expect(form.locator("[data-agent-limits]")).to_be_visible()
