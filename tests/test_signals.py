import json
import uuid

import pytest
from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import Client, override_settings

from need2code.compat import iso_milliseconds
from need2code.core.models import (
    EvidenceSource,
    Project,
    PublicComment,
    SignalImportDraft,
    User,
)
from need2code.core.signals import normalize_text, published_at


@pytest.fixture
def owner():
    with override_settings(ALLOWED_HOSTS=["testserver"]):
        user = User.objects.create(
            email=uuid.uuid4().hex + "@example.com", password="unused"
        )
        project = Project.objects.create(
            userId=user, title="Review project", ideaDescription="Feedback"
        )
        client = Client()
        client.force_login(user)
        yield client, project


def test_paste_comments_contract_and_owner_scope(owner):
    client, project = owner
    url = f"/api/projects/{project.pk}/public-signals"
    response = client.post(
        url,
        {
            "source_name": "  Forum  ",
            "source_type": "community",
            "text": "  First\t pain\n\n第二个 😀\n- Third",
            "comments": [
                {
                    "review": "Fourth",
                    "rating": "4.5",
                    "published_at": "2026-10-29T12:34:56.789Z",
                    "url": "https://example.com",
                }
            ],
        },
        content_type="application/json",
    )
    assert response.status_code == 200, response.content
    result = response.json()
    assert result["imported"] == 4
    comments = list(
        PublicComment.objects.filter(sourceId_id=result["source_id"]).order_by(
            "createdAt"
        )
    )
    assert [row.content for row in comments] == [
        "First pain",
        "第二个 😀",
        "Third",
        "Fourth",
    ]
    assert comments[-1].publishedAt.microsecond == 789000
    assert comments[-1].rating == 4.5
    assert json.loads(comments[-1].metadata)["review"] == "Fourth"
    saved = client.get(url).json()["sources"]
    assert saved[0]["_count"]["publicComments"] == 4
    assert saved[0]["validationInsights"] == []
    stranger = Client()
    stranger.force_login(
        User.objects.create(email=uuid.uuid4().hex + "@example.com", password="unused")
    )
    assert stranger.get(url).status_code == 404
    assert stranger.post(url, {}, content_type="application/json").status_code == 404
    assert client.get(f"/projects/{project.pk}/public-signals").status_code == 200
    assert (
        client.post(
            url, {"source_name": "Empty"}, content_type="application/json"
        ).status_code
        == 400
    )
    assert EvidenceSource.objects.filter(projectId=project).count() == 1
    assert normalize_text("a" * 3999 + "😀") == "a" * 3999 + "\ufffd"
    assert normalize_text("\ufeffhello\ufeff") == "hello"
    assert (
        client.post(
            url, '{"source_name":"bad","rating":NaN}', content_type="application/json"
        ).status_code
        == 400
    )


def test_file_preview_mapping_atomic_confirmation(owner):
    client, project = owner
    url = f"/api/projects/{project.pk}/public-signals/import"
    file = SimpleUploadedFile(
        "中文.csv",
        "评论,作者,评分,日期,产品\n很难用,甲,3,2026-10-29,工具\n,乙,2,,\n".encode(),
    )
    response = client.post(
        url + "/preview",
        {"file": file, "source_name": "Reviews", "source_type": "competitor_review"},
    )
    assert response.status_code == 200, response.content
    preview = response.json()
    assert preview["total_rows"] == 2
    assert preview["guessed_mapping"]["content"] == "评论"
    body = {"draft_id": preview["draft_id"], "mapping": preview["guessed_mapping"]}
    bad = {**body, "mapping": {"content": "missing"}}
    assert (
        client.post(url + "/confirm", bad, content_type="application/json").status_code
        == 400
    )
    assert SignalImportDraft.objects.get(pk=body["draft_id"]).status == "preview"
    response = client.post(url + "/confirm", body, content_type="application/json")
    assert response.status_code == 200, response.content
    assert response.json()["imported"] == 1
    comment = PublicComment.objects.get(sourceId_id=response.json()["source_id"])
    assert comment.author == "甲" and comment.rating == 3
    assert json.loads(comment.metadata)["competitorName"] == "工具"
    assert (
        client.post(url + "/confirm", body, content_type="application/json").status_code
        == 404
    )
    assert PublicComment.objects.filter(projectId=project).count() == 1
    response = client.post(
        url,
        {
            "file": SimpleUploadedFile(
                "mixed.csv", b"content,review\nFirst,\n,Second\n"
            ),
            "source_name": "Direct",
        },
    )
    assert response.json()["imported"] == 2


def test_feedback_render_escapes_source_material(owner):
    client, project = owner
    url = f"/projects/{project.pk}/public-signals"
    response = client.post(
        url,
        {
            "action": "paste",
            "source_name": "<script>bad()</script>",
            "text": "<img src=x onerror=alert(1)>",
        },
    )
    assert response.status_code == 302
    page = client.get(url).content.decode()
    assert "&lt;script&gt;bad()&lt;/script&gt;" in page
    assert "<img src=x" not in page


def test_comment_date_inputs_keep_millisecond_precision():
    expected = "2026-10-29T00:00:00.000Z"
    for raw in (
        "2026-10-29",
        "10/29/2026",
        "10/29/26",
        "Thu, 29 Oct 2026 00:00:00 GMT",
    ):
        assert iso_milliseconds(published_at(raw)) == expected
    assert iso_milliseconds(published_at("2026-02-30")) == "2026-03-02T00:00:00.000Z"
    assert published_at("2026-01-32") is None
    assert published_at("2026-10-29T00:00:00.123456Z").microsecond == 123000
