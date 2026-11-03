import io
import json
import uuid

import pytest
from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import Client, override_settings
from django.utils import timezone

from need2code.compat import iso_milliseconds
from need2code.core.http import ApiError
from need2code.core.models import (
    AgentStep,
    ImportedResponseFile,
    Project,
    ResearchDocument,
    ResearchDocumentVersion,
    ResearchMemoryOperation,
    ResearchSnapshot,
    Survey,
    SurveyQuestion,
    SurveyResponse,
    User,
    ValidationRun,
)
from need2code.parsers.document import extract_document
from need2code.parsers.table import parse_upload, parser_slot
from need2code.research.identity import text_hash


@pytest.fixture
def owner():
    with override_settings(ALLOWED_HOSTS=["testserver"]):
        user = User.objects.create(
            email=uuid.uuid4().hex + "@example.com", password="unusable"
        )
        project = Project.objects.create(
            userId=user, title="Research", ideaDescription="Chinese 中文 😀"
        )
        client = Client()
        client.force_login(user)
        yield client, user, project


def test_project_contract_and_survey_empty_page(owner):
    client, _user, project = owner
    response = client.post(
        "/api/projects",
        {"idea_description": "  测试 idea  "},
        content_type="application/json",
    )
    assert response.status_code == 200
    assert set(response.json()) == {"id", "status"}
    saved = Project.objects.get(pk=response.json()["id"])
    assert saved.title == saved.ideaDescription == "测试 idea"
    assert client.get("/api/projects/" + saved.pk).json()["project"]["surveys"] == []
    assert client.get(f"/projects/{project.pk}/survey").status_code == 200
    assert (
        client.post(
            "/api/projects", data="[]", content_type="application/json"
        ).status_code
        == 400
    )


def test_survey_editor_preserves_answer_ids_and_exports(owner):
    client, _, project = owner
    survey = Survey.objects.create(projectId=project, title="Feedback")
    url = f"/api/surveys/{survey.pk}"
    response = client.patch(
        url,
        {
            "questions": [
                {
                    "type": "single_choice",
                    "title": "Which?",
                    "options": ["A", "B"],
                    "required": True,
                }
            ]
        },
        content_type="application/json",
    )
    question = response.json()["survey"]["questions"][0]
    publication = client.post(url + "/publish").json()
    assert publication["public_url"].endswith("/s/" + publication["public_id"])
    public = Client()
    public_url = "/api/public/surveys/" + publication["public_id"]
    assert public.get(public_url).json()["survey"]["questions"][0]["options"] == [
        "A",
        "B",
    ]
    assert (
        public.post(
            public_url + "/responses",
            {"answers": {question["id"]: "C"}},
            content_type="application/json",
        ).status_code
        == 400
    )
    assert (
        public.post("/s/" + publication["public_id"], {question["id"]: "A"}).status_code
        == 200
    )
    assert SurveyResponse.objects.filter(surveyId=survey).count() == 1
    assert (
        client.patch(
            url,
            {"questions": [{"title": "New", "type": "text"}]},
            content_type="application/json",
        ).status_code
        == 409
    )
    assert SurveyQuestion.objects.filter(pk=question["id"]).exists()
    assert "Which?" in client.get(url + "/export").content.decode()
    assert ",A" in client.get(url + "/responses/export").content.decode()
    client.post(url + "/close")
    assert public.get(public_url).json()["survey"]["status"] == "closed"
    assert public.get("/s/" + publication["public_id"]).status_code == 200


def test_real_upload_preview_confirm_is_idempotent_and_owner_scoped(owner):
    client, _user, project = owner
    survey = Survey.objects.create(projectId=project, title="Imported survey")
    file = SimpleUploadedFile("中文.csv", "Name,Need\n用户,😀 需求\n".encode())
    response = client.post(
        "/api/imports/responses",
        {"project_id": project.pk, "survey_id": survey.pk, "file": file},
    )
    assert response.status_code == 200, response.content
    record = ImportedResponseFile.objects.get(pk=response.json()["import_id"])
    assert record.surveyId == survey.pk
    url = f"/api/imports/{record.pk}"
    assert client.get(url + "/preview").json()["preview_rows"] == [
        {"Name": "用户", "Need": "😀 需求"}
    ]
    assert client.post(
        url + "/confirm", {}, content_type="application/json"
    ).json() == {"imported": 1}
    assert client.post(
        url + "/confirm", {}, content_type="application/json"
    ).json() == {"imported": 1, "already_confirmed": True}
    assert SurveyResponse.objects.filter(surveyId=survey).count() == 1
    other = User.objects.create(
        email=uuid.uuid4().hex + "@example.com", password="unusable"
    )
    client.force_login(other)
    assert client.get(url + "/preview").status_code == 404
    assert (
        client.post(url + "/confirm", {}, content_type="application/json").status_code
        == 404
    )


def test_parser_excel_document_and_capacity(monkeypatch):
    import openpyxl

    book = openpyxl.Workbook()
    book.active.append(["Need", "Count"])
    book.active.append(["真实子进程 😀", 2])
    buffer = io.BytesIO()
    book.save(buffer)
    table = parse_upload(SimpleUploadedFile("test.xlsx", buffer.getvalue()))
    assert table["rows"] == [{"Need": "真实子进程 😀", "Count": 2}]
    html = (
        "<html><title>Real</title><nav><article>"
        + ("HIDDEN " * 10)
        + "</article></nav><main>"
        + ("Visible evidence with a link. " * 10)
        + '<a href="/original">source</a></main></html>'
    )
    document = extract_document(html)
    assert (
        "Visible evidence" in document["content"]
        and "HIDDEN" not in document["content"]
    )
    monkeypatch.setenv("TABLE_IMPORT_MAX_PROCESSES", "1")

    class Unread:
        name = "test.csv"
        size = 1

        def read(self, size):
            raise AssertionError("Must not read at capacity")

    with parser_slot(), pytest.raises(ApiError) as caught:
        parse_upload(Unread())
    assert caught.value.status == 503


def test_history_access_revocation_purge_and_summary_query(owner):
    client, user, project = owner
    run = ValidationRun.objects.create(
        projectId=project,
        objective="Stored research",
        engineVersion=3,
        researchState='{"revision":1}',
    )
    document = ResearchDocument.objects.create(
        userId=user.pk,
        originProjectId=project.pk,
        originKey=uuid.uuid4().hex,
        sourceUrl="https://example.com",
    )
    version = ResearchDocumentVersion.objects.create(
        documentId=document, contentHash="a" * 64, data="{}"
    )
    evidence = {
        "id": "old-evidence-" + uuid.uuid4().hex,
        "text": "Original private body",
        "metadata": {"memory": {"versionId": version.pk}},
    }
    snapshot = ResearchSnapshot.objects.create(
        runId=run,
        revision=1,
        plan="{}",
        evidence=json.dumps([evidence]),
        evaluation="{}",
        report="Original report",
    )
    url = f"/api/projects/{project.pk}/agent/runs/{run.pk}/snapshots/{snapshot.pk}"
    result = client.get(url)
    assert (
        result.status_code == 200
        and result.json()["evidence"][0]["text"] == "Original private body"
    )
    assert "no-store" in result.headers["Cache-Control"]
    document.deletedAt = timezone.now()
    document.save()
    assert client.get(url).status_code == 403
    run.researchState = '{"revision":1,"purged":true}'
    run.save()
    assert client.get(url).status_code == 410
    listed = client.get(f"/api/projects/{project.pk}/agent/runs").json()["runs"][0]
    assert "researchState" not in listed and "research" not in listed


def test_stop_revokes_lease_and_guards_revision_idempotency(owner):
    client, user, project = owner
    run = ValidationRun.objects.create(
        projectId=project,
        objective="Work",
        engineVersion=3,
        status="running",
        leaseToken="active",
        researchState='{"revision":7}',
    )
    step = AgentStep.objects.create(
        runId=run, sequence=1, stage="planning", tool="model", status="running"
    )
    body = {
        "expectedRevision": 7,
        "expectedUpdatedAt": iso_milliseconds(run.createdAt),
        "idempotencyKey": "pause-operation",
    }
    url = f"/api/projects/{project.pk}/agent/runs/{run.pk}/pause"
    assert client.post(url, body, content_type="application/json").status_code == 200
    run.refresh_from_db()
    step.refresh_from_db()
    assert (
        run.status == "paused"
        and run.leaseToken is None
        and step.status == "interrupted"
    )
    assert client.post(url, body, content_type="application/json").status_code == 200
    assert (
        ResearchMemoryOperation.objects.filter(
            userId=user.pk, scope__startswith="research-run:"
        ).count()
        == 1
    )
    body["expectedRevision"] = 8
    assert (
        client.post(url, body, content_type="application/json").json()["code"]
        == "IDEMPOTENCY_CONFLICT"
    )
    body["idempotencyKey"] = "different-pause"
    assert (
        client.post(url, body, content_type="application/json").json()["code"]
        == "STALE_RESEARCH"
    )


def test_surrogate_pair_hash_matches_scalar():
    assert text_hash("\ud83d\ude00") == text_hash("😀")
