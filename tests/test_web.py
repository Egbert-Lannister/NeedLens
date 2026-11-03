"""Integration tests against an isolated in-memory migrated database."""

import os

os.environ.setdefault("NEED2CODE_SECRET_KEY", "test-only-secret-not-for-deployment")
os.environ.setdefault("DJANGO_SETTINGS_MODULE", "need2code.settings")
os.environ["NEED2CODE_DATABASE"] = ":memory:"
import django

django.setup()
import bcrypt
import pytest
from django.core.management import call_command
from django.test import Client
from django.test.utils import override_settings

from need2code.core.models import Project, Survey, SurveyQuestion, User, ValidationRun
from need2code.credentials import decrypt_secret, encrypt_secret


@pytest.fixture(scope="module", autouse=True)
def database():
    call_command("migrate", verbosity=0)


def test_signup_login_and_project_ownership():
    with override_settings(ALLOWED_HOSTS=["testserver"]):
        client = Client()
        assert client.get("/api/projects").status_code == 401
        assert (
            client.post(
                "/api/auth/signup",
                data={"email": "one@example.com", "password": "a-long-pass"},
                content_type="application/json",
            ).status_code
            == 201
        )
        assert (
            client.post(
                "/login", {"email": "one@example.com", "password": "a-long-pass"}
            ).status_code
            == 302
        )
        result = client.post(
            "/api/projects",
            data={"title": "Test", "ideaDescription": "Evidence needed"},
            content_type="application/json",
        )
        assert result.status_code == 200
        project_id = result.json()["id"]
        other = User(email="other@example.com")
        other.set_password("other-pass")
        other.save()
        client.force_login(other)
        assert client.get("/projects/" + project_id).status_code == 404
        assert client.get("/api/projects").json()["projects"] == []


def test_legacy_password_upgrade_and_history():
    with override_settings(ALLOWED_HOSTS=["testserver"]):
        user = User.objects.create(
            email="legacy@example.com",
            password=bcrypt.hashpw(
                b"legacy-password", bcrypt.gensalt(rounds=4)
            ).decode(),
        )
        project = Project.objects.create(
            userId=user, title="Legacy", ideaDescription="old data"
        )
        run = ValidationRun.objects.create(
            projectId=project, objective="old objective", engineVersion=2
        )
        client = Client()
        assert (
            client.post(
                "/login", {"email": user.email, "password": "legacy-password"}
            ).status_code
            == 302
        )
        user.refresh_from_db()
        assert user.password.startswith("pbkdf2_")
        response = client.get(f"/api/projects/{project.id}/agent/runs")
        assert response.json()["runs"][0]["id"] == run.id
        assert "researchState" not in response.json()["runs"][0]


def test_csrf_required():
    with override_settings(ALLOWED_HOSTS=["testserver"]):
        assert (
            Client(enforce_csrf_checks=True)
            .post("/api/auth/signup", data={})
            .status_code
            == 403
        )


def test_encrypted_credential_roundtrip_and_wrong_key(monkeypatch):
    monkeypatch.setenv("CREDENTIALS_ENCRYPTION_KEY", "ab" * 32)
    encrypted = encrypt_secret("synthetic-secret")
    assert decrypt_secret(encrypted) == "synthetic-secret"
    monkeypatch.setenv("CREDENTIALS_ENCRYPTION_KEY", "cd" * 32)
    from cryptography.exceptions import InvalidTag

    with pytest.raises(InvalidTag):
        decrypt_secret(encrypted)


def test_survey_publication_response_throttle_and_close():
    with override_settings(ALLOWED_HOSTS=["testserver"]):
        owner = User.objects.create(email="survey@example.com", password="unusable")
        project = Project.objects.create(
            userId=owner, title="Survey", ideaDescription="Question"
        )
        survey = Survey.objects.create(projectId=project, title="Feedback")
        question = SurveyQuestion.objects.create(
            surveyId=survey, title="Why?", type="text", required=True
        )
        client = Client()
        client.force_login(owner)
        result = client.post(f"/api/surveys/{survey.id}/publish")
        public_id = result.json()["public_id"]
        anonymous = Client()
        url = f"/api/public/surveys/{public_id}/responses"
        assert (
            anonymous.post(
                url, data={"answers": {}}, content_type="application/json"
            ).status_code
            == 400
        )
        body = {"answers": {question.id: "Need evidence"}}
        assert (
            anonymous.post(url, data=body, content_type="application/json").json()["ok"]
            is True
        )
        assert (
            anonymous.post(url, data=body, content_type="application/json").status_code
            == 429
        )
        client.post(f"/api/surveys/{survey.id}/close")
        assert (
            anonymous.post(url, data=body, content_type="application/json").status_code
            == 403
        )
