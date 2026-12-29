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
from django.template.loader import render_to_string
from playwright.sync_api import expect, sync_playwright

import need2code
from need2code.core.models import Project, PublicComment, User, ValidationRun
from need2code.sources.catalog import source_catalog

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


def test_discovery_notice_tracks_configured_services(client, project, monkeypatch):
    monkeypatch.delenv("NEED2CODE_SOURCE_DNS", raising=False)
    monkeypatch.setenv("WEB_SEARCH_PROVIDER", "duckduckgo")
    assert b"data-discovery-notice" not in client.get(url(project)).content
    monkeypatch.setenv("WEB_SEARCH_PROVIDER", "keenable")
    page = client.get(url(project)).content
    assert b"Keenable" in page and b"Google Public DNS" not in page
    monkeypatch.setenv("NEED2CODE_SOURCE_DNS", "google-https-on-fake-ip")
    assert b"Google Public DNS" in client.get(url(project)).content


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


@pytest.mark.parametrize(
    "schedule", ["early-review-v1", "early-review-v3", "early-review-v4"]
)
def test_early_review_is_opt_in_and_survives_form_errors(client, project, schedule):
    page = client.get(url(project)).content.decode()
    option = f'value="{schedule}"'
    assert option in page and f"{option} selected" not in page
    assert 'value="early-review-v2"' not in page
    submitted = body(
        agent_runtime="tools",
        agent_research="true",
        agent_delivery_policy="research-delivery-v6",
        agent_reading="adaptive-evidence-v23",
        agent_evidence_planning="competing-predictions-v1",
        agent_review_loop="reviewed-probes-v1",
        agent_body_loop="reviewed-probes-v2",
        agent_review_schedule=schedule,
        source_ids=["web"],
    )
    # Early scheduling always requires cross-source comparison.
    error = client.post(url(project), submitted)
    assert error.status_code == 400
    select = (
        error.content.decode()
        .split('name="agent_review_schedule">')[1]
        .split("</select>")[0]
    )
    assert select.count(" selected") == 1 and f"{option} selected" in select
    assert not ValidationRun.objects.filter(projectId=project).exists()
    submitted["agent_body_loop"] = "reviewed-probes-v3"
    assert client.post(url(project), submitted).status_code == 302
    state = json.loads(ValidationRun.objects.get(projectId=project).researchState)
    assert state["deliveryPolicy"]["config"]["reviewSchedule"] == schedule


def test_revisit_and_local_review_are_explicit_and_visible_at_approval(client, project):
    from need2code.research import delivery_policy
    from need2code.research.prediction_assessment import SHARED

    page = client.get(url(project)).content
    assert (
        b'value="early-review-v4"' in page
        and b'value="early-review-v4" selected' not in page
    )
    assert (
        b'value="prediction-assessment-v3"' in page
        and b'value="prediction-assessment-v3" checked' not in page
    )
    submitted = body(
        agent_runtime="tools",
        agent_research="true",
        agent_delivery_policy="research-delivery-v6",
        agent_reading="adaptive-evidence-v20",
        agent_review_loop="reviewed-probes-v1",
        agent_body_loop="reviewed-probes-v3",
        agent_review_schedule="early-review-v4",
        agent_evidence_planning="competing-predictions-v1",
        agent_proposition_review=SHARED,
        source_ids=["web"],
    )
    assert client.post(url(project), submitted).status_code == 302
    state = json.loads(ValidationRun.objects.get(projectId=project).researchState)
    projection = delivery_policy.public(state)
    assert delivery_policy.authority(state)["propositionReview"] == SHARED
    assert projection["config"]["reviewSchedule"] == "early-review-v4"
    html = render_to_string(
        "research/plan_summary.html",
        {"run": {"research": {"agent": {"delivery_policy": projection}}}, "plan": {}},
    )
    assert "data-proposition-review" in html and "data-revisit" in html
    state.pop("propositionReview")
    assert "propositionReview" not in delivery_policy.authority(state)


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
        "research-delivery-v2",
        "research-delivery-v3",
        "research-delivery-v4",
        "research-delivery-v5",
        "research-delivery-v6",
    ],
)
def test_web_delivery_selects_adaptive_reading(client, project, protocol):
    response = client.get(url(project))
    assert response.context["delivery_enabled"] is True
    submitted = body(
        agent_runtime="tools",
        agent_research="true",
        agent_delivery_policy=protocol,
    )
    assert client.post(url(project), submitted).status_code == 302
    run = ValidationRun.objects.get(projectId=project)
    state = json.loads(run.researchState)
    assert state["agentControl"]["dispatchPolicy"] == "approved-first-v1"
    assert state["deliveryPolicy"]["protocol"] == protocol
    config = state["deliveryPolicy"]["config"]
    assert config["analysisProfile"] == "adaptive-evidence-v1"
    assert "maxAnalysisUnits" not in config


@pytest.mark.parametrize(
    "protocol,requested,profile",
    [
        ("research-delivery-v6", "adaptive-evidence-v2", "adaptive-evidence-v2"),
        ("research-delivery-v6", "adaptive-evidence-v3", "adaptive-evidence-v3"),
        ("research-delivery-v6", "adaptive-evidence-v4", "adaptive-evidence-v4"),
        ("research-delivery-v6", "adaptive-evidence-v5", "adaptive-evidence-v5"),
        ("research-delivery-v6", "adaptive-evidence-v6", "adaptive-evidence-v6"),
        ("research-delivery-v6", "adaptive-evidence-v7", "adaptive-evidence-v7"),
        ("research-delivery-v6", "adaptive-evidence-v8", "adaptive-evidence-v8"),
        ("research-delivery-v6", "adaptive-evidence-v9", "adaptive-evidence-v9"),
        ("research-delivery-v6", "adaptive-evidence-v10", "adaptive-evidence-v10"),
        ("research-delivery-v6", "adaptive-evidence-v11", "adaptive-evidence-v11"),
        ("research-delivery-v6", "adaptive-evidence-v12", "adaptive-evidence-v12"),
        ("research-delivery-v6", "adaptive-evidence-v13", "adaptive-evidence-v13"),
        ("research-delivery-v6", "adaptive-evidence-v14", "adaptive-evidence-v14"),
        ("research-delivery-v6", "adaptive-evidence-v15", "adaptive-evidence-v15"),
        ("research-delivery-v6", "adaptive-evidence-v16", "adaptive-evidence-v16"),
        ("research-delivery-v6", "adaptive-evidence-v17", "adaptive-evidence-v17"),
        ("research-delivery-v6", "adaptive-evidence-v18", "adaptive-evidence-v18"),
        ("research-delivery-v6", "adaptive-evidence-v19", "adaptive-evidence-v19"),
        ("research-delivery-v6", "adaptive-evidence-v20", "adaptive-evidence-v20"),
        ("research-delivery-v6", "adaptive-evidence-v21", "adaptive-evidence-v21"),
        ("research-delivery-v6", "adaptive-evidence-v22", "adaptive-evidence-v22"),
        ("research-delivery-v6", "adaptive-evidence-v23", "adaptive-evidence-v23"),
        ("research-delivery-v5", "adaptive-evidence-v22", "adaptive-evidence-v1"),
        ("research-delivery-v5", "adaptive-evidence-v23", "adaptive-evidence-v1"),
        ("research-delivery-v5", "adaptive-evidence-v11", "adaptive-evidence-v1"),
        ("research-delivery-v5", "adaptive-evidence-v10", "adaptive-evidence-v1"),
        ("research-delivery-v5", "adaptive-evidence-v9", "adaptive-evidence-v1"),
        ("research-delivery-v5", "adaptive-evidence-v8", "adaptive-evidence-v1"),
        ("research-delivery-v5", "adaptive-evidence-v7", "adaptive-evidence-v1"),
        ("research-delivery-v5", "adaptive-evidence-v6", "adaptive-evidence-v1"),
    ],
)
def test_new_form_activates_focused_reading_only_for_v6(
    client, project, protocol, requested, profile
):
    page = client.get(url(project)).content
    assert b'name="agent_reading" value="adaptive-evidence-v23"' in page
    submitted = body(
        agent_runtime="tools",
        agent_research="true",
        agent_delivery_policy=protocol,
        agent_reading=requested,
    )
    assert client.post(url(project), submitted).status_code == 302
    run = ValidationRun.objects.get(projectId=project)
    policy = json.loads(run.researchState)["deliveryPolicy"]
    assert policy["protocol"] == protocol
    assert policy["config"]["analysisProfile"] == profile
    assert "maxAnalysisUnits" not in policy["config"]
    agent = {"delivery_policy": policy}
    context = {"agent": agent, "run": {"research": {"agent": agent}}}
    for view in ("approval_scope", "agent_status"):
        html = render_to_string(f"research/{view}.html", context)
        assert "最多分析" not in html
        assert ("跳过无关或重复内容" in html) == (profile != "adaptive-evidence-v1")


def test_no_delivery_preserves_unbounded_research(client, project):
    submitted = body(
        agent_runtime="tools",
        agent_research="true",
        agent_delivery_policy="",
    )
    assert client.post(url(project), submitted).status_code == 302
    run = ValidationRun.objects.get(projectId=project)
    assert "deliveryPolicy" not in json.loads(run.researchState)


def test_deepseek_new_agent_form_defaults_to_guided_evidence_review(
    monkeypatch, client, project
):
    monkeypatch.setenv("AI_PROVIDER", "deepseek")
    page = client.get(url(project))
    assert 'value="research-delivery-v6" selected' in page.content.decode()
    assert 'value="research-delivery-v1" selected' not in page.content.decode()


def test_custom_review_preset_never_overrides_explicit_selection(
    monkeypatch, client, project
):
    monkeypatch.setenv("AI_PROVIDER", "custom")
    monkeypatch.delenv("CUSTOM_GROUNDED_REVIEW", raising=False)
    assert b'value="research-delivery-v1" selected' in client.get(url(project)).content
    monkeypatch.setenv("CUSTOM_GROUNDED_REVIEW", "1")
    assert b'value="research-delivery-v6" selected' in client.get(url(project)).content
    submitted = body(
        agent_runtime="tools",
        agent_research="true",
        agent_delivery_policy="research-delivery-v1",
    )
    assert client.post(url(project), submitted).status_code == 302
    run = ValidationRun.objects.get(projectId=project)
    assert json.loads(run.researchState)["deliveryPolicy"]["protocol"] == (
        "research-delivery-v1"
    )


def test_custom_review_preset_does_not_apply_to_personal_endpoints(
    monkeypatch, client, project
):
    monkeypatch.setenv("AI_PROVIDER", "custom")
    monkeypatch.setenv("CUSTOM_GROUNDED_REVIEW", "1")
    owner = project.userId
    owner.llmBaseUrl = "https://personal.example"
    owner.save(update_fields=["llmBaseUrl"])
    assert b'value="research-delivery-v1" selected' in client.get(url(project)).content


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


def test_materials_only_without_records_preserves_selection_and_offers_paste(
    client, project
):
    response = client.post(url(project), body(project_materials_only="true"))
    assert response.status_code == 400
    assert response.context["error"] == "PROJECT_MATERIALS_REQUIRED"
    assert response.context["form_values"]["source_ids"] == []
    assert response.context["form_values"]["project_materials_only"] is True
    assert "项目中还没有可用材料" in response.content.decode()
    assert (
        f"/projects/{project.pk}/public-signals#paste-material"
        in response.content.decode()
    )
    assert not ValidationRun.objects.filter(projectId=project).exists()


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
    page.locator("[data-research-create] button[type=submit]").click()
    expect(page.locator("body")).to_have_text("Submitted locally")
    assert len(posts) == 1
    return posts[0]


@pytest.mark.browser
@pytest.mark.parametrize(
    "provider,protocol,profile",
    [
        ("custom", "research-delivery-v1", "adaptive-evidence-v1"),
        ("deepseek", "research-delivery-v6", "adaptive-evidence-v23"),
    ],
)
def test_browser_submits_agent_settings_without_budget_fields(
    client, project, browser, monkeypatch, provider, protocol, profile
):
    monkeypatch.setenv("AI_PROVIDER", provider)
    monkeypatch.delenv("CUSTOM_GROUNDED_REVIEW", raising=False)
    html = client.get(url(project)).content.decode()
    with browser() as instance:
        page = instance.new_page()
        posts = mount(page, html, url(project))
        form = page.locator("[data-research-create]")
        limits = page.locator("[data-agent-limits]")
        strategy = form.locator('[name="orchestration_mode"]')
        expect(strategy).to_have_value("agent")
        expect(limits).to_be_visible()
        research = form.locator('[name="agent_research"]')
        runtime = form.locator('select[name="agent_runtime"]')
        delivery = form.locator('select[name="agent_delivery_policy"]')
        expect(runtime).to_have_value("tools")
        expect(research).to_be_enabled()
        expect(research).to_be_checked()
        expect(delivery).to_have_value(protocol)
        runtime.select_option("bounded")
        expect(research).to_be_disabled()
        expect(delivery).to_be_disabled()
        runtime.select_option("tools")
        expect(research).to_be_enabled()
        research.uncheck()
        expect(delivery).to_be_disabled()
        research.check()
        expect(limits.locator('input[name^="agent_budget_"]')).to_have_count(0)
        strategy.select_option("workflow")
        expect(limits).to_be_hidden()
        strategy.select_option("agent")
        expect(limits).to_be_visible()
        submitted = submit(page, posts)
        assert submitted["agent_runtime"] == ["tools"]
        assert submitted["agent_research"] == ["true"]
        assert submitted["agent_delivery_policy"] == [protocol]
        assert submitted["agent_reading"] == ["adaptive-evidence-v23"]
        assert "project_materials_only" not in submitted
        assert not any(key.startswith("agent_budget_") for key in submitted)
    assert client.post(url(project), submitted).status_code == 302
    state = json.loads(ValidationRun.objects.get(projectId=project).researchState)
    assert state["inquiryProtocol"] == "research-inquiries-v1"
    assert state["deliveryPolicy"]["protocol"] == protocol
    assert state["deliveryPolicy"]["config"]["analysisProfile"] == profile
    assert state["agentControl"]["dispatchPolicy"] == "approved-first-v1"
    assert "projectMaterialsOnly" not in state


@pytest.mark.browser
def test_reuse_is_explicit_and_recommended_sources_are_additive(
    client, project, browser
):
    project.targetUsers = "Android and iOS app developers"
    project.save(update_fields=["targetUsers"])
    objective = 'Check "<switching costs>" for this app'
    ValidationRun.objects.create(
        projectId=project,
        status="completed",
        engineVersion=3,
        objective=objective,
        researchState=json.dumps({"sourceIds": ["web", "no-longer-in-catalog"]}),
    )
    response = client.get(url(project))
    suggested = response.context["recommended_sources"]
    assert {"appstore", "googleplay", "github"} <= set(suggested)
    assert not {"reddit", "youtube", "rss"}.intersection(suggested)
    with browser() as instance:
        page = instance.new_page()
        posts = mount(page, response.content.decode(), url(project))
        form = page.locator("[data-research-create]")
        expect(form.locator("[name=objective]")).to_have_value(project.ideaDescription)
        web = form.locator("[name=source_ids][value=web]")
        expect(web).not_to_be_checked()
        expect(form.locator("[name=source_ids]:checked")).to_have_count(2)
        form.locator("[data-reuse-research]").click()
        expect(form.locator("[name=objective]")).to_have_value(objective)
        expect(web).to_be_checked()
        expect(form.locator("[name=source_ids]:checked")).to_have_count(1)
        form.locator('[data-source-select="recommended"]').click()
        expect(web).to_be_checked()
        submitted = submit(page, posts)
        assert set(submitted["source_ids"]) == {"web", *suggested}
    assert client.post(url(project), submitted).status_code == 302
    state = json.loads(
        ValidationRun.objects.get(projectId=project, status="running").researchState
    )
    assert set(state["sourceIds"]) == {"web", *suggested}


@pytest.mark.browser
@pytest.mark.parametrize("scripts", [True, False])
def test_browser_can_use_only_project_materials(client, project, browser, scripts):
    PublicComment.objects.create(
        projectId=project, sourceType="manual", content="授权反馈"
    )
    html = client.get(url(project)).content.decode()
    count = len(source_catalog())
    with browser() as instance:
        page = instance.new_page(java_script_enabled=scripts)
        posts = mount(page, html, url(project))
        form = page.locator("[data-research-create]")
        counter = form.locator("[data-source-count]")
        expect(counter).to_have_text(f"已选 2 / {count}")
        expect(form.locator("[data-material-count] strong")).to_have_text("1")
        if scripts:
            form.get_by_role("button", name="全选").click()
            expect(form.locator("[name=source_ids]:checked")).to_have_count(count)
            expect(counter).to_have_text(f"已选 {count} / {count}")
            form.get_by_role("button", name="清空").click()
            expect(form.locator("[name=source_ids]:checked")).to_have_count(0)
            expect(form.locator("[data-source-required]")).to_be_visible()
            form.locator("[name=source_ids][value=github]").check()
            expect(counter).to_have_text(f"已选 1 / {count}")
        form.get_by_role("checkbox", name="仅用项目材料").check()
        if scripts:
            expect(form.locator("[name=source_ids]:checked")).to_have_count(0)
            expect(form.locator("[name=source_ids]").first).to_be_disabled()
            expect(form.locator("[data-source-required]")).to_be_hidden()
            expect(counter).to_have_text(f"已选 0 / {count}")
        submitted = submit(page, posts)
        assert submitted["project_materials_only"] == ["true"]
        if scripts:
            assert "source_ids" not in submitted
        else:
            assert set(submitted["source_ids"]) == {"hackernews", "stackoverflow"}
    assert client.post(url(project), submitted).status_code == 302
    state = json.loads(ValidationRun.objects.get(projectId=project).researchState)
    assert state["projectMaterialsOnly"] is True
    assert state["sourceIds"] == []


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
