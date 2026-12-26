"""Real product entry routes reach the canvas for the owner's saved research.

The database and credentials are synthetic. Creating a queued worker run does
not execute a worker, call a model, or contact an external source.
"""

import json
import uuid
from datetime import timedelta
from html.parser import HTMLParser

import pytest
from django.utils import timezone

from need2code.agent_runs.models import AgentRunJob
from need2code.core.models import (
    DiscoveredSource,
    ExtractedContent,
    Project,
    PublicComment,
    Survey,
    SurveyResponse,
    User,
    ValidationRun,
)

pytestmark = pytest.mark.django_db


class Markup(HTMLParser):
    def __init__(self, content):
        super().__init__(convert_charrefs=True)
        self.tags = []
        self.canvas = []
        self._in_canvas = False
        self.feed(content.decode())

    def handle_starttag(self, tag, attrs):
        attributes = dict(attrs)
        self.tags.append((tag, attributes))
        if attributes.get("id") == "research-canvas-data":
            self._in_canvas = True

    def handle_endtag(self, tag):
        if tag == "div":
            self._in_canvas = False

    def handle_data(self, data):
        if self._in_canvas:
            self.canvas.append(data)

    def links(self):
        return [attributes for tag, attributes in self.tags if tag == "a"]


@pytest.fixture
def owner(client):
    user = User.objects.create(email=f"entry-{uuid.uuid4().hex}@example.invalid")
    user.set_password("Local-entry-password-47")
    user.save(update_fields=["password"])
    client.force_login(user)
    return user


def project_for(owner, title="Entry project"):
    return Project.objects.create(
        userId=owner, title=title, ideaDescription="A real saved project idea"
    )


def primary_links(markup, project):
    return [
        link
        for link in markup.links()
        if "data-project-open" in link and link.get("data-project-id") == project.pk
    ]


def assert_app_stylesheet(markup):
    assert any(
        tag == "link"
        and attributes.get("rel") == "stylesheet"
        and attributes.get("href", "").split("?")[0] == "/static/app.css"
        for tag, attributes in markup.tags
    )


def test_login_dashboard_opens_latest_owned_research_canvas(client, owner):
    project = project_for(owner)
    now = timezone.now()
    older = ValidationRun.objects.create(
        projectId=project,
        objective="Older saved research",
        status="completed",
        engineVersion=2,
        createdAt=now - timedelta(days=3),
        updatedAt=now,
    )
    latest = ValidationRun.objects.create(
        projectId=project,
        objective="Latest saved research",
        status="completed",
        engineVersion=2,
        createdAt=now,
        updatedAt=now - timedelta(days=1),
    )
    other = User.objects.create(email=f"other-{uuid.uuid4().hex}@example.invalid")
    foreign_project = project_for(other, "Private foreign project")
    foreign_run = ValidationRun.objects.create(
        projectId=foreign_project, objective="Foreign objective", status="completed"
    )

    client.logout()
    response = client.post(
        "/login", {"email": owner.email, "password": "Local-entry-password-47"}
    )
    assert response.status_code == 302 and response["Location"] == "/dashboard"
    response = client.get(response["Location"])
    assert response.status_code == 200
    markup = Markup(response.content)
    primary = primary_links(markup, project)
    assert primary
    assert {link["href"] for link in primary} == {
        f"/projects/{project.pk}/research/{latest.pk}"
    }
    assert f"/research/{older.pk}" not in response.content.decode()
    assert foreign_project.pk not in response.content.decode()
    assert foreign_run.pk not in response.content.decode()
    assert any(link.get("href") == f"/projects/{project.pk}" for link in markup.links())
    assert_app_stylesheet(markup)


def test_dashboard_without_saved_run_opens_research_configuration(client, owner):
    project = project_for(owner)
    response = client.get("/dashboard")
    assert response.status_code == 200
    markup = Markup(response.content)
    primary = primary_links(markup, project)
    assert primary
    assert {link["href"] for link in primary} == {
        f"/projects/{project.pk}/research/new"
    }
    assert not ValidationRun.objects.filter(projectId=project).exists()


@pytest.mark.parametrize("has_run", [False, True])
def test_project_workspace_reaches_canvas_and_preserves_material_tools(
    client, owner, has_run
):
    project = project_for(owner)
    run = (
        ValidationRun.objects.create(
            projectId=project, objective="Saved research", status="completed"
        )
        if has_run
        else None
    )
    response = client.get(f"/projects/{project.pk}")
    assert response.status_code == 200
    markup = Markup(response.content)
    primary = primary_links(markup, project)
    assert primary
    assert {link["href"] for link in primary} == {
        f"/projects/{project.pk}/research/{run.pk if run else 'new'}"
    }
    destinations = {link.get("href") for link in markup.links()}
    for suffix in (
        "survey",
        "imports",
        "memory",
        "public-signals",
        "discovery",
        "evidence-board",
        "share-copy",
        "tools",
        "research/new",
    ):
        assert f"/projects/{project.pk}/{suffix}" in destinations
    assert_app_stylesheet(markup)


def test_new_project_form_retains_validation_and_persists_the_real_project(
    client, owner
):
    body = {
        "title": "",
        "ideaDescription": "Preserve this idea <with notes>",
        "targetUsers": "Independent creators",
        "keyQuestions": "Does this solve a repeated problem?",
    }
    response = client.post("/projects/new", body)
    assert response.status_code == 200
    assert response.context["form"].errors["title"]
    assert (
        response.context["form"]["ideaDescription"].value() == body["ideaDescription"]
    )
    assert not Project.objects.filter(userId=owner).exists()
    assert_app_stylesheet(Markup(response.content))

    response = client.post("/projects/new", {**body, "title": "Saved idea"})
    project = Project.objects.get(userId=owner)
    assert response.status_code == 302
    assert response["Location"] == f"/projects/{project.pk}"
    assert project.title == "Saved idea"
    assert project.ideaDescription == body["ideaDescription"]
    assert project.targetUsers == body["targetUsers"]
    assert not ValidationRun.objects.filter(projectId=project).exists()


def test_material_inventory_and_paste_entry_are_project_scoped(client, owner):
    project = project_for(owner)
    base = f"/projects/{project.pk}"
    other = project_for(owner, "Another project")
    PublicComment.objects.create(
        projectId=other, sourceType="manual", content="Elsewhere"
    )
    source = DiscoveredSource.objects.create(
        projectId=project, url="https://example.invalid", title="Guide"
    )
    ExtractedContent.objects.create(
        projectId=project,
        discoveredSourceId=source,
        url=source.url,
        content="Original page",
    )
    survey = Survey.objects.create(projectId=project, title="Follow-up")
    SurveyResponse.objects.create(surveyId=survey, answers='{"q":"Yes"}')
    response = client.post(
        base + "/public-signals",
        {
            "action": "paste",
            "source_name": "Notes",
            "source_type": "other",
            "text": "First note\n\nSecond note",
        },
    )
    assert response.status_code == 302
    for path in ("", "/research/new", "/imports", "/public-signals"):
        response = client.get(base + path)
        assert response.context["materials"] == {
            "total": 4,
            "comments": 2,
            "pages": 1,
            "responses": 1,
        }
        html = response.content.decode()
        assert "确认研究计划时" in html
        assert "data-material-count" in html
        if path == "/public-signals":
            assert 'id="paste-material"' in html
        else:
            assert base + "/public-signals#paste-material" in html
            assert "导入问卷回复" in html
            assert "First note" not in html
    assert not ValidationRun.objects.filter(projectId=project).exists()


def test_unfinished_research_is_visible_before_editing_even_outside_recent_history(
    client, owner
):
    project = project_for(owner)
    base = f"/projects/{project.pk}"
    entry = base + "/research/new"
    response = client.post(
        entry, {"operation_key": uuid.uuid4().hex, "source_ids": ["github"]}
    )
    assert response.status_code == 302
    active = ValidationRun.objects.get(projectId=project)
    active.status = "paused"
    active.save(update_fields=["status"])
    ValidationRun.objects.bulk_create(
        [
            ValidationRun(
                projectId=project, objective=f"Other run {i}", status="completed"
            )
            for i in range(10)
        ]
    )
    for path in (base, entry):
        response = client.get(path)
        html = response.content.decode()
        assert "data-active-research" in html
        assert response.context["active_research"]["id"] == active.pk
        assert f"{base}/research/{active.pk}#research-progress" in html
        assert "data-research-create" not in html
    active.refresh_from_db()
    assert active.status == "paused"
    active.error = "MODEL_RECOVERY_TERMINAL_FAILURE"
    active.save(update_fields=["error"])
    for path in (base, entry):
        html = client.get(path).content.decode()
        assert "先取消当前研究" in html
        assert "继续或取消研究" not in html
        assert "恢复或取消已有任务" not in html
    active.status = "cancelled"
    active.save(update_fields=["status"])
    assert "data-research-create" in client.get(entry).content.decode()


def test_research_configuration_creates_real_queued_run_and_opens_its_canvas(
    client, owner
):
    project = project_for(owner)
    entry = f"/projects/{project.pk}/research/new"
    response = client.get(entry)
    assert response.status_code == 200
    assert_app_stylesheet(Markup(response.content))
    body = {
        "objective": "Investigate the owner's saved idea <accurately>",
        "input_kind": "idea",
        "execution_mode": "worker",
        "orchestration_mode": "workflow",
        "source_ids": ["github"],
        "operation_key": uuid.uuid4().hex,
    }
    response = client.post(entry, body)
    run = ValidationRun.objects.get(projectId=project)
    assert response.status_code == 302
    assert response["Location"] == f"/projects/{project.pk}/research/{run.pk}"
    assert run.objective == body["objective"]
    assert run.projectId.userId_id == owner.pk
    assert AgentRunJob.objects.get(run=run).status == "queued"

    response = client.get(response["Location"])
    assert response.status_code == 200
    markup = Markup(response.content)
    graph = json.loads("".join(markup.canvas))
    assert graph["runId"] == run.pk
    assert graph["nodes"][0]["label"] == body["objective"]
    assert not any(node["kind"] == "evidence" for node in graph["nodes"])
    assert graph["result"] is None
    assert any(
        attributes.get("id") == "idea-live-engine" for _, attributes in markup.tags
    )
    assert_app_stylesheet(markup)


def test_project_entry_routes_keep_owner_boundary(client, owner):
    other = User.objects.create(email=f"foreign-{uuid.uuid4().hex}@example.invalid")
    project = project_for(other, "Foreign private project")
    run = ValidationRun.objects.create(
        projectId=project, objective="Private research objective", status="completed"
    )
    for path in (
        f"/projects/{project.pk}",
        f"/projects/{project.pk}/research/new",
        f"/projects/{project.pk}/research/{run.pk}",
    ):
        response = client.get(path)
        assert response.status_code == 404
        assert project.title not in response.content.decode()
        assert run.objective not in response.content.decode()
