"""Tool-session product commands retain approvals, concurrency and form drafts."""

import json
import uuid
from datetime import timedelta
from pathlib import Path
from types import SimpleNamespace

import pytest
from django.template.loader import render_to_string
from django.test import Client
from django.utils import timezone
from playwright.sync_api import expect, sync_playwright

import need2code
from need2code.agent_runs import services
from need2code.agent_runs import status as run_status
from need2code.agent_runs.models import AgentRunJob
from need2code.compat import iso_milliseconds
from need2code.core import research_views
from need2code.core.models import AgentStep, Project, User, ValidationRun
from need2code.research import (
    agent_messages,
    agent_observation,
    agent_policy,
    context_tools,
    controller,
    reads,
    session_store,
)
from need2code.research.canvas import saved_step_metadata
from need2code.research.identity import bound_hash, stringify, text_hash
from need2code.research.persistence import ResearchError
from need2code.research.policies import FOREGROUND_PROTOCOL

pytestmark = pytest.mark.django_db


@pytest.fixture
def project(client):
    owner = User.objects.create(
        email=f"tool-product-{uuid.uuid4().hex}@example.invalid"
    )
    client.force_login(owner)
    return Project.objects.create(
        userId=owner, title="Tool research", ideaDescription="Original research"
    )


def create_body(**changes):
    return {
        "objective": "Research original evidence",
        "source_ids": ["github"],
        "orchestration_mode": "agent",
        "operation_key": uuid.uuid4().hex,
        **changes,
    }


@pytest.mark.parametrize("runtime", ["bounded", "tools"])
@pytest.mark.parametrize("mode", ["foreground", "worker"])
def test_runtime_form_preserves_execution_mode(
    project, client, monkeypatch, runtime, mode
):
    calls = []
    monkeypatch.setattr(
        research_views.services,
        "create",
        lambda *args: calls.append(args[-1]) or "created",
    )
    response = client.post(
        f"/projects/{project.pk}/research/new",
        create_body(agent_runtime=runtime, execution_mode=mode),
    )
    assert response.status_code == 302
    assert calls[0]["agent_runtime"] == runtime
    assert calls[0]["execution_mode"] == mode


def test_runtime_default_and_legacy_missing_field_do_not_change_replay_hash(
    project, client, monkeypatch
):
    calls = []
    monkeypatch.setattr(
        research_views.services,
        "create",
        lambda *args: calls.append(args[-1]) or "created",
    )
    url = f"/projects/{project.pk}/research/new"
    response = client.get(url)
    assert response.context["runtime_value"] == "tools"
    assert '<option value="tools" selected>' in response.content.decode()
    assert client.post(url, create_body()).status_code == 302
    assert "agent_runtime" not in calls[-1]
    assert (
        client.post(
            url,
            create_body(orchestration_mode="workflow", agent_runtime="invalid draft"),
        ).status_code
        == 302
    )
    assert "agent_runtime" not in calls[-1]


@pytest.mark.parametrize("runtime", ["", "unknown"])
def test_runtime_invalid_agent_value_keeps_draft(project, client, runtime):
    response = client.post(
        f"/projects/{project.pk}/research/new", create_body(agent_runtime=runtime)
    )
    assert response.status_code == 400
    assert response.context["error"] == "INVALID_AGENT_RUNTIME"
    assert response.context["runtime_value"] == runtime
    assert not ValidationRun.objects.filter(projectId=project).exists()


@pytest.mark.parametrize("mode", ["agent", "workflow"])
def test_runtime_survives_other_form_error(project, client, mode):
    response = client.post(
        f"/projects/{project.pk}/research/new",
        create_body(orchestration_mode=mode, source_ids=[], agent_runtime="tools"),
    )
    assert response.status_code == 400
    assert response.context["error"] == "SOURCE_SELECTION_REQUIRED"
    assert response.context["runtime_value"] == "tools"


def session_projection(step_id, **changes):
    return {
        "id": step_id,
        "label": f"Agent {step_id}",
        "status": "running",
        "version": 2,
        "turn_count": 2,
        "tool_count": 3,
        "pending_messages": 1,
        "skills": ["research-analysis"],
        "can_message": True,
        **changes,
    }


def render_sessions(sessions, *, submitted=None, status="running"):
    return render_to_string(
        "research/agent_status.html",
        {
            "run": {
                "status": status,
                "updated_at": "2026-11-12T10:00:00.000Z",
                "research": {"revision": 1},
            },
            "agent": {"sessions": sessions, "limits": {}, "used": {}},
            "submitted": submitted,
            "operation_key": "session-form-operation",
        },
    )


def test_sessions_show_bounded_metadata_and_preserve_only_matching_draft():
    html = render_sessions(
        [
            session_projection("a"),
            session_projection("b", label="<script>bad</script>"),
        ],
        submitted={
            "action": "subagent-message",
            "subagent_id": "b",
            "subagent_version": "1",
            "revision": "1",
            "updated_at": "old-version",
            "message": "Keep original quotation <unchanged>",
        },
        status="paused",
    )
    assert "下一模型轮读取" in html and "暂停后仍需明确恢复" in html
    assert "research-analysis" in html
    assert "<script>bad</script>" not in html
    assert "&lt;script&gt;bad&lt;/script&gt;" in html
    assert (
        html.count("Keep original quotation &lt;unchanged&gt;") == 2
    )  # form and durable error draft
    first, second = html.split('data-agent-session="b"')
    assert "Keep original quotation" not in first
    assert 'name="subagent_version" value="1"' in second
    assert 'name="updated_at" value="old-version"' in second


def test_completed_session_has_no_message_form_but_keeps_rejected_draft():
    html = render_sessions(
        [session_projection("a", status="completed", can_message=False)],
        submitted={
            "action": "subagent-message",
            "subagent_id": "a",
            "message": "Do not lose this draft",
        },
    )
    assert "data-subagent-message" not in html
    assert "Do not lose this draft" in html


@pytest.fixture
def active_work(project, monkeypatch):
    run_id = services.create(
        project.userId_id,
        project.pk,
        {
            "idempotencyKey": uuid.uuid4().hex,
            "source_ids": ["github"],
            "orchestration_mode": "agent",
            "agent_runtime": "tools",
            "execution_mode": "worker",
        },
    )
    run = ValidationRun.objects.select_related("projectId").get(pk=run_id)
    run.currentStage, run.status = "planning", "running"
    state = json.loads(run.researchState)
    context = {"phase": "planning"}
    identity = {
        "protocol": FOREGROUND_PROTOCOL,
        "runId": run.pk,
        "revision": state["revision"],
        "stage": run.currentStage,
        "round": state.get("round"),
        "planVersion": state.get("planVersion"),
        "input": context,
    }
    request = {"messages": [{"role": "user", "content": "Synthetic research work"}]}
    target = {
        "endpoint": "https://fixture.invalid/v1",
        "model": "fixture",
        "label": "fixture",
    }
    work = {
        "protocol": FOREGROUND_PROTOCOL,
        "ownerId": project.userId_id,
        "runId": run.pk,
        "revision": state["revision"],
        "stage": run.currentStage,
        "purpose": "planning",
        "context": context,
        "identity": identity,
        "logicalTaskKey": bound_hash(identity),
        "request": request,
        "requestSha256": text_hash(stringify(request)),
        "target": {key: target[key] for key in ("endpoint", "model")},
        "targetLabel": target["label"],
        "agentRuntime": {
            "protocol": "research-tool-loop-v1",
            "scope": context_tools.freeze_scope(run, state, skill_names=[]),
            "modelTarget": target,
            "instructions": "Use approved research material.",
            "tools": [],
            "maxModelTurns": 16,
            "maxToolCalls": 16,
            "turnsPerAdvance": 3,
        },
    }
    step = AgentStep.objects.create(
        runId=run,
        sequence=1,
        stage=run.currentStage,
        status="running",
        tool="research_planning",
        input=stringify(work),
    )
    state["foregroundWork"] = {"stepId": step.pk, "workHash": bound_hash(work)}
    run.researchState = stringify(state)
    run.leaseToken, run.leaseUntil = (
        "active-research-lease",
        timezone.now() + timedelta(minutes=5),
    )
    run.save()
    job = AgentRunJob.objects.get(run=run)
    job.status, job.claim_token, job.claim_until = (
        "running",
        "active-worker-claim",
        timezone.now() + timedelta(minutes=10),
    )
    job.save()
    monkeypatch.setattr(
        controller,
        "handler_for_work",
        lambda _work: SimpleNamespace(authorize=lambda *_: None),
    )
    return run, state, step, work, job


def envelope(run, **changes):
    return {
        "expectedRevision": 1,
        "expectedUpdatedAt": iso_milliseconds(run.updatedAt),
        "expectedSubagentVersion": 0,
        "idempotencyKey": uuid.uuid4().hex,
        "message": "Check the original quotation before summarizing.",
        **changes,
    }


def message_url(project, run, step):
    return (
        f"/api/projects/{project.pk}/agent/runs/{run.pk}/subagents/{step.pk}/messages"
    )


def test_message_api_queues_during_active_claim_without_resuming_or_editing_work(
    project, client, active_work
):
    run, state, step, work, job = active_work
    original = (
        run.researchState,
        run.updatedAt,
        run.leaseToken,
        run.leaseUntil,
        job.claim_token,
        job.claim_until,
    )
    body = envelope(run)
    url = message_url(project, run, step)
    response = client.post(url, body, content_type="application/json")
    assert response.status_code == 202, response.content
    result = response.json()["message"]
    assert result["status"] == "pending" and result["version"] == 1
    assert "quotation" not in response.content.decode()
    assert (
        client.post(url, body, content_type="application/json").json()
        == response.json()
    )
    assert (
        AgentStep.objects.filter(runId=run, tool=session_store.MESSAGE_TOOL).count()
        == 1
    )
    run.refresh_from_db()
    step.refresh_from_db()
    job.refresh_from_db()
    assert (
        run.researchState,
        run.updatedAt,
        run.leaseToken,
        run.leaseUntil,
        job.claim_token,
        job.claim_until,
    ) == original
    assert step.input == stringify(work) and step.status == "running"
    assert job.status == "running" and run.status == "running"
    status = session_store.session_status(run, state, work)
    assert status["version"] == 1 and status["pendingMessages"] == 1
    changed = {**body, "message": "Different follow-up"}
    assert (
        client.post(url, changed, content_type="application/json").json()["code"]
        == "IDEMPOTENCY_CONFLICT"
    )
    stale = {**body, "idempotencyKey": uuid.uuid4().hex}
    assert (
        client.post(url, stale, content_type="application/json").json()["code"]
        == "AGENT_SESSION_CHANGED"
    )
    current = {**stale, "expectedSubagentVersion": 1}
    assert client.post(url, current, content_type="application/json").status_code == 202


def test_messages_preserve_owner_csrf_and_both_version_boundaries(
    project, client, active_work
):
    run, _state, step, _work, _job = active_work
    url, body = message_url(project, run, step), envelope(run)
    assert client.get(url).status_code == 405
    csrf_client = Client(enforce_csrf_checks=True)
    csrf_client.force_login(project.userId)
    assert (
        csrf_client.post(url, body, content_type="application/json").status_code == 403
    )
    for changed in (
        {"expectedRevision": 2},
        {"expectedUpdatedAt": iso_milliseconds(run.updatedAt - timedelta(seconds=1))},
    ):
        response = client.post(
            url, {**body, **changed}, content_type="application/json"
        )
        assert (
            response.status_code == 409 and response.json()["code"] == "STALE_RESEARCH"
        )
    client.force_login(User.objects.create(email="other-tool-user@example.invalid"))
    assert client.post(url, body, content_type="application/json").status_code == 404
    assert not AgentStep.objects.filter(
        runId=run, tool=session_store.MESSAGE_TOOL
    ).exists()


@pytest.mark.parametrize(
    "changes",
    [
        {"message": "  "},
        {"message": "x" * 10001},
        {"message": []},
        {"expectedSubagentVersion": True},
        {"expectedSubagentVersion": -1},
        {"approved": True},
    ],
)
def test_message_rejects_invalid_input_before_queuing(
    project, client, active_work, changes
):
    run, _state, step, _work, _job = active_work
    response = client.post(
        message_url(project, run, step),
        envelope(run, **changes),
        content_type="application/json",
    )
    assert response.status_code == 400
    assert not AgentStep.objects.filter(
        runId=run, tool=session_store.MESSAGE_TOOL
    ).exists()


@pytest.mark.parametrize(
    "status", ["completed", "cancelled", "awaiting_plan", "awaiting_approval"]
)
def test_message_never_bypasses_human_gates(project, client, active_work, status):
    run, _state, step, _work, _job = active_work
    run.status = status
    run.save(update_fields=["status"])
    response = client.post(
        message_url(project, run, step), envelope(run), content_type="application/json"
    )
    assert response.status_code == 409 and response.json()["code"] == "INVALID_STATE"
    assert not AgentStep.objects.filter(
        runId=run, tool=session_store.MESSAGE_TOOL
    ).exists()


def test_paused_message_does_not_resume_worker(project, client, active_work):
    run, _state, step, _work, job = active_work
    run.status, job.status = "paused", "paused"
    run.save(update_fields=["status"])
    job.save(update_fields=["status"])
    assert (
        client.post(
            message_url(project, run, step),
            envelope(run),
            content_type="application/json",
        ).status_code
        == 202
    )
    run.refresh_from_db()
    job.refresh_from_db()
    assert run.status == job.status == "paused"


def test_message_page_uses_same_inbox_and_retains_rejected_target_draft(
    project, client, active_work, monkeypatch
):
    run, _state, step, _work, _job = active_work
    url = f"/projects/{project.pk}/research/{run.pk}"
    body = {
        "action": "subagent-message",
        "revision": 1,
        "updated_at": iso_milliseconds(run.updatedAt),
        "operation_key": uuid.uuid4().hex,
        "subagent_id": step.pk,
        "subagent_version": "0",
        "message": "Inspect the quotation with its original context.",
    }
    assert client.post(url, body).status_code == 302
    assert (
        AgentStep.objects.filter(runId=run, tool=session_store.MESSAGE_TOOL).count()
        == 1
    )
    detail = {
        "id": run.pk,
        "status": "running",
        "current_stage": "planning",
        "engine_version": 3,
        "updated_at": iso_milliseconds(run.updatedAt),
        "objective": run.objective,
        "research": {
            "revision": 1,
            "agent": {
                "sessions": [session_projection(step.pk, version=1)],
                "limits": {},
                "used": {},
            },
        },
    }
    monkeypatch.setattr(research_views.reads, "run_detail", lambda *_: detail)
    monkeypatch.setattr(
        research_views.services,
        "execution",
        lambda *_: {"mode": "worker", "status": "running"},
    )
    monkeypatch.setattr(research_views.run_status, "read", lambda *_, **__: None)
    rejected = {
        **body,
        "operation_key": uuid.uuid4().hex,
        "message": "Keep <this> rejected draft",
    }
    response = client.post(url, rejected)
    assert response.status_code == 409
    assert response.context["error"] == "AGENT_SESSION_CHANGED"
    assert response.context["submitted"]["message"] == rejected["message"]
    html = response.content.decode()
    assert f'data-submitted-subagent-id="{step.pk}"' in html
    assert 'name="subagent_version" value="0"' in html
    assert "Keep &lt;this&gt; rejected draft" in html
    assert "助手会话已变化" in html
    assert (
        AgentStep.objects.filter(runId=run, tool=session_store.MESSAGE_TOOL).count()
        == 1
    )


@pytest.mark.parametrize("language", ["zh", "en"])
def test_runtime_error_explains_limits_without_overriding_report_approval(language):
    row = {"status": "failed", "engineVersion": 3, "error": "AGENT_SESSION_TURN_LIMIT"}
    state = dict.fromkeys(run_status.STATE_PATHS)
    health = {"availability": "online"}
    failed = run_status.display_for(
        row, state, None, health, timezone.now(), language=language
    )
    assert ("model-turn limit" if language == "en" else "模型轮次上限") in failed[
        "message"
    ]
    assert failed["diagnostic"] == "AGENT_SESSION_TURN_LIMIT"
    row["status"] = "awaiting_approval"
    approval = run_status.display_for(
        row, state, None, health, timezone.now(), language=language
    )
    assert ("evidence and report" if language == "en" else "证据和报告") in approval[
        "message"
    ]
    assert approval["code"] == "awaiting_approval"


def test_target_must_be_current_frozen_tools_work(project, active_work):
    run, state, step, work, _job = active_work
    with pytest.raises(ResearchError, match="SUBAGENT_NOT_ACTIVE"):
        agent_messages.enqueue(
            project.userId_id, project.pk, run.pk, "different-step", envelope(run)
        )
    work.pop("agentRuntime")
    step.input = stringify(work)
    step.save(update_fields=["input"])
    state["foregroundWork"]["workHash"] = bound_hash(work)
    run.researchState = stringify(state)
    run.save(update_fields=["researchState"])
    with pytest.raises(ResearchError, match="SUBAGENT_MESSAGES_UNAVAILABLE"):
        agent_messages.enqueue(
            project.userId_id, project.pk, run.pk, step.pk, envelope(run)
        )
    assert not AgentStep.objects.filter(
        runId=run, tool=session_store.MESSAGE_TOOL
    ).exists()


@pytest.mark.parametrize("engine", [1, 3])
def test_internal_session_rows_are_not_public_research_steps(
    active_work, monkeypatch, engine
):
    run, state, step, work, _job = active_work
    internal = []
    for index, tool in enumerate(
        (
            session_store.SESSION_TOOL,
            session_store.TURN_TOOL,
            session_store.MESSAGE_TOOL,
        ),
        2,
    ):
        internal.append(
            AgentStep.objects.create(
                runId=run,
                sequence=index,
                stage=run.currentStage,
                tool=tool,
                input=stringify(work),
                status="completed",
            )
        )
    projected = saved_step_metadata([step, *internal], state["revision"], set(), set())
    assert [item["id"] for item in projected] == [step.pk]
    monkeypatch.setattr(agent_policy, "public_state", lambda *_: None)
    run.engineVersion = engine
    run.save(update_fields=["engineVersion"])
    detail = reads.run_detail(run.projectId.userId_id, run.projectId_id, run.pk)
    rows = detail["steps"] if engine == 1 else detail["research"]["canvasSteps"]
    assert [item["id"] for item in rows] == [step.pk]


def test_internal_session_history_does_not_crowd_out_agent_observation(active_work):
    run, state, _step, work, _job = active_work
    AgentStep.objects.bulk_create(
        [
            AgentStep(
                runId=run,
                sequence=index + 2,
                stage=run.currentStage,
                tool=session_store.TURN_TOOL,
                input=stringify(work),
                status="completed",
                completedAt=timezone.now(),
            )
            for index in range(agent_observation.MAX_STEP_SCAN + 1)
        ]
    )
    reasons = []
    assert agent_observation._recent(run, state, None, {}, reasons) == []
    assert reasons == []


@pytest.mark.parametrize("stage", ["executing", "analyzing"])
def test_message_reaches_only_selected_real_parallel_child(client, monkeypatch, stage):
    from test_parallel_contracts import TARGET, freeze, research

    from need2code.research import model_client, parallel

    run, state, action = research(stage)
    state["agentControl"]["runtime"] = "tools"
    monkeypatch.setattr(model_client, "configured_target", lambda *_: TARGET)
    work = freeze(run, state, action)
    children = parallel.children(work)
    assert all(
        item["work"]["agentRuntime"]["protocol"] == "research-tool-loop-v2"
        for item in children
    )
    client.force_login(run.projectId.userId)
    selected = AgentStep.objects.get(pk=children[1]["stepId"])
    response = client.post(
        message_url(run.projectId, run, selected),
        envelope(run),
        content_type="application/json",
    )
    assert response.status_code == 202, response.content
    assert (
        session_store.session_status(run, state, children[0]["work"])["pendingMessages"]
        == 0
    )
    assert (
        session_store.session_status(run, state, children[1]["work"])["pendingMessages"]
        == 1
    )
    selected.status = "completed"
    selected.save(update_fields=["status"])
    response = client.post(
        message_url(run.projectId, run, selected),
        envelope(run, expectedSubagentVersion=1),
        content_type="application/json",
    )
    assert (
        response.status_code == 409 and response.json()["code"] == "SUBAGENT_NOT_ACTIVE"
    )


@pytest.mark.browser
@pytest.mark.parametrize("submitted", [False, True])
def test_polling_keeps_each_subagent_draft_with_its_target(submitted):
    from test_agent_strategy_browser import browser_channel

    static = Path(need2code.__file__).resolve().parent / "core" / "static"
    draft = (
        {
            "action": "subagent-message",
            "subagent_id": "b",
            "subagent_version": "1",
            "revision": "1",
            "updated_at": "old-version",
            "message": "Saved error draft",
        }
        if submitted
        else None
    )
    first = render_sessions(
        [session_projection("a"), session_projection("b")], submitted=draft
    )
    second = render_sessions(
        [session_projection("b", version=3), session_projection("a", version=3)]
    )
    marker = (
        'data-submitted-action="subagent-message" data-submitted-subagent-id="b"'
        if submitted
        else ""
    )

    def section(content, version, extra=""):
        return f'<section id="research-progress" data-status-url="/status" data-access-version="access" data-content-version="{version}" {extra}>{content}<button data-research-refresh>Refresh</button></section>'

    current = {"version": "one"}

    def respond(route):
        request = route.request
        if request.url.endswith("/research.js"):
            route.fulfill(path=static / "research.js", content_type="text/javascript")
        elif request.url.endswith("/status"):
            route.fulfill(
                json={
                    "content_version": current["version"],
                    "access_version": "access",
                    "poll_ms": 60000,
                }
            )
        elif request.headers.get("hx-request") == "true":
            route.fulfill(content_type="text/html", body=section(second, "two"))
        else:
            route.fulfill(
                content_type="text/html",
                body='<!doctype html><script defer src="/research.js"></script>'
                + section(first, "one", marker),
            )

    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(headless=True, channel=browser_channel())
        try:
            page = browser.new_page()
            page.route("http://session.test/**", respond)
            page.goto("http://session.test/research")
            for step_id in ("a", "b"):
                page.locator(f'[data-agent-session="{step_id}"] > summary').click()
            if not submitted:
                page.locator('[data-agent-session="a"] textarea').fill(
                    "First task draft"
                )
                page.locator('[data-agent-session="b"] textarea').fill(
                    "Second task draft"
                )
            current["version"] = "two"
            page.get_by_role("button", name="Refresh", exact=True).click()
            expect(page.locator("#research-progress")).to_have_attribute(
                "data-content-version", "two"
            )
            expect(page.locator('[data-agent-session="a"] textarea')).to_have_value(
                "" if submitted else "First task draft"
            )
            expect(page.locator('[data-agent-session="b"] textarea')).to_have_value(
                "Saved error draft" if submitted else "Second task draft"
            )
            expect(
                page.locator('[data-agent-session="a"] [name="subagent_version"]')
            ).to_have_value("3" if submitted else "2")
        finally:
            browser.close()


@pytest.mark.browser
def test_runtime_select_draft_survives_workflow_submission_error(project, client):
    from test_agent_strategy_browser import browser_channel
    from test_research_create_form import mount, submit

    url = f"/projects/{project.pk}/research/new"
    html = client.get(url).content.decode()
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(headless=True, channel=browser_channel())
        try:
            page = browser.new_page()
            posts = mount(page, html, url)
            form = page.locator("[data-research-create]")
            strategy = form.locator('[name="orchestration_mode"]')
            runtime = form.locator('select[name="agent_runtime"]')
            strategy.select_option("workflow")
            expect(runtime).to_be_disabled()
            strategy.select_option("agent")
            expect(runtime).to_have_value("tools")
            runtime.select_option("bounded")
            strategy.select_option("workflow")
            expect(runtime).to_be_disabled()
            for source in form.locator('[name="source_ids"]').all():
                source.uncheck()
            posted = submit(page, posts)
            assert posted["agent_runtime"] == ["bounded"]
        finally:
            browser.close()
    response = client.post(url, posted)
    assert response.status_code == 400
    assert response.context["runtime_value"] == "bounded"
