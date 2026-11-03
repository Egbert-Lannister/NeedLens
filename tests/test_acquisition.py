import json

import pytest
from django.test import Client, override_settings
from test_store_github_sources import site as shared_site

from need2code.core import acquisition
from need2code.core.http import ApiError
from need2code.core.models import (
    DiscoveredSource,
    DiscoveryQuery,
    ExtractedContent,
    Project,
    PublicComment,
    ResearchMemoryOperation,
    User,
    ValidationRun,
)
from need2code.research.evidence import project_materials
from need2code.sources import configuration

site = shared_site


@pytest.mark.django_db(transaction=True)
@pytest.mark.parametrize("boundary", ["in_flight", "saved_response", "committed"])
def test_deleted_batch_cannot_be_restored_by_source_response(
    site, monkeypatch, boundary
):
    from need2code.core.discovery import remove_query
    from need2code.sources import deep

    routes, calls, collect = site
    monkeypatch.setenv("WEB_SEARCH_PROVIDER", "duckduckgo")
    monkeypatch.setenv("WEB_SCRAPE_PROVIDER", "builtin")
    monkeypatch.setattr(
        configuration,
        "collector",
        lambda owner, cancelled, source_id=None, kind=None: collect.collector_factory(
            cancelled
        ),
    )
    owner = User.objects.create(email="deleted-acquisition@example.test")
    project = Project.objects.create(userId=owner, title="Batch removal")
    routes["/html.duckduckgo.com/html/"] = (
        b'<div class="result"><a class="result__a" href="https://example.com/original">Original</a></div>',
        {},
        200,
    )
    routes["/example.com/original"] = (
        b"<article>Original private workflow example.</article>",
        {},
        200,
    )
    body = {"keywords": ["original"], "idempotencyKey": "search-once", "lang": "en"}
    found = acquisition.run(owner.pk, project.pk, "search", body)
    source_id = found["sources"][0]["id"]
    request = {
        "source_ids": [source_id],
        "idempotencyKey": "extract-once",
        "lang": "en",
    }
    original_collect, original_commit = deep.collect_page, acquisition.commit
    if boundary == "in_flight":

        def remove_before_response(*args, **kwargs):
            response = original_collect(*args, **kwargs)
            remove_query(owner.pk, project.pk, found["query_id"])
            return response

        monkeypatch.setattr(deep, "collect_page", remove_before_response)
        with pytest.raises(ApiError) as failure:
            acquisition.run(owner.pk, project.pk, "extract", request)
        assert failure.value.status == 410
    else:
        if boundary == "saved_response":

            def crash(*args):
                raise RuntimeError("after saved response before business commit")

            monkeypatch.setattr(acquisition, "commit", crash)
            with pytest.raises(RuntimeError):
                acquisition.run(owner.pk, project.pk, "extract", request)
        else:
            acquisition.run(owner.pk, project.pk, "extract", request)
            assert PublicComment.objects.filter(projectId=project).exists()
        remove_query(owner.pk, project.pk, found["query_id"])
    monkeypatch.setattr(deep, "collect_page", original_collect)
    monkeypatch.setattr(acquisition, "commit", original_commit)
    count = len(calls)
    for feature, payload in (("search", body), ("extract", request)):
        with pytest.raises(ApiError) as failure:
            acquisition.run(owner.pk, project.pk, feature, payload)
        assert failure.value.status == 410
    assert len(calls) == count
    assert not PublicComment.objects.filter(projectId=project).exists()
    assert not ExtractedContent.objects.filter(projectId=project).exists()
    assert not DiscoveryQuery.objects.filter(projectId=project).exists()
    assert not ResearchMemoryOperation.objects.filter(
        scope=f"discovery-checkpoint:{project.pk}"
    ).exists()
    for operation in ResearchMemoryOperation.objects.filter(
        scope__startswith=f"project-source:{project.pk}:"
    ):
        record = json.loads(operation.result)
        assert (
            record["status"] == "purged"
            and "responses" not in record
            and "input" not in record
        )


@pytest.mark.django_db(transaction=True)
def test_repository_import_groups_issues_and_rechecks_public_access(site, monkeypatch):
    from need2code.core.models import EvidenceSource

    routes, _calls, collect = site
    monkeypatch.setenv("WEB_SEARCH_PROVIDER", "duckduckgo")
    monkeypatch.setenv("WEB_SCRAPE_PROVIDER", "builtin")
    monkeypatch.setattr(
        configuration,
        "collector",
        lambda owner, cancelled, source_id=None, kind=None: collect.collector_factory(
            cancelled
        ),
    )
    owner = User.objects.create(email="repository-import@example.test")
    project = Project.objects.create(userId=owner, title="Issues")
    api, web = (
        "https://api.github.com/repos/owner/repo",
        "https://github.com/owner/repo",
    )
    repository = {
        "id": 12,
        "private": False,
        "visibility": "public",
        "full_name": "owner/repo",
        "url": api,
        "html_url": web,
        "description": "Marketing description",
    }
    routes["/api.github.com/repos/owner/repo"] = (repository, {}, 200)
    issues = [
        {
            "id": 100 + number,
            "number": number,
            "body": f"Issue {number} loses original notes",
            "title": f"Issue {number}",
            "html_url": web + f"/issues/{number}",
            "url": api + f"/issues/{number}",
            "repository_url": api,
            "comments": 1 if number == 1 else 0,
            "created_at": "2025-04-03T12:13:14.123Z",
        }
        for number in (1, 2)
    ]
    routes[
        "/api.github.com/repos/owner/repo/issues?state=all&sort=updated&direction=desc&per_page=30&page=1"
    ] = (issues, {}, 200)
    routes["/api.github.com/repos/owner/repo/issues/1/comments?per_page=50&page=1"] = (
        [
            {
                "id": 200,
                "body": "Comment with another example",
                "issue_url": api + "/issues/1",
                "html_url": web + "/issues/1#issuecomment-200",
            }
        ],
        {},
        200,
    )
    body = {"repo_urls": [web], "idempotencyKey": "repo-window", "lang": "en"}
    first = acquisition.run(owner.pk, project.pk, "github", body)
    assert first["issues_imported"] == 2 and first["comments_imported"] == 0
    assert first["imports"][0]["has_more"] is True
    assert not PublicComment.objects.filter(
        projectId=project, content="Marketing description"
    ).exists()
    assert (
        EvidenceSource.objects.filter(projectId=project, type="github_issue").count()
        == 1
    )
    routes["/api.github.com/repos/owner/repo"] = (
        {**repository, "private": True, "visibility": "private"},
        {},
        200,
    )
    denied = acquisition.run(
        owner.pk,
        project.pk,
        "github",
        {**body, "idempotencyKey": "repo-private", "continue": True},
    )
    assert denied["imports"][0]["status"] == "access_denied"
    assert PublicComment.objects.filter(projectId=project).count() == 2
    routes["/api.github.com/repos/owner/repo"] = (repository, {}, 200)
    second = acquisition.run(
        owner.pk,
        project.pk,
        "github",
        {**body, "idempotencyKey": "repo-comments", "continue": True},
    )
    assert second["issues_imported"] == 0 and second["comments_imported"] == 1
    assert second["imports"][0]["has_more"] is False
    assert (
        EvidenceSource.objects.filter(projectId=project, type="github_issue").count()
        == 1
    )
    assert (
        json.loads(
            PublicComment.objects.get(content="Comment with another example").metadata
        )["parentId"]
        == "issue:101"
    )
    run = ValidationRun.objects.create(projectId=project, engineVersion=3)
    materials = list(project_materials(run))
    assert len(materials) == 3
    assert all(
        item["sourceId"] == "github" and item["kind"] == "discussion"
        for item in materials
    )
    assert all(item["method"] == "existing_project_import" for item in materials)
    issue = next(item for item in materials if item["text"].startswith("Issue 1"))
    assert issue["publishedAt"] == "2025-04-03T12:13:14.123Z"
    assert issue["metadata"]["sourceMetadata"]["externalId"] == "issue:101"
    assert issue["externalId"] == PublicComment.objects.get(content=issue["text"]).pk
    comment = next(item for item in materials if item["text"].startswith("Comment"))
    assert comment["parentId"] == "issue:101"


@pytest.mark.django_db(transaction=True)
def test_discovery_real_http_commit_replay_and_pagination(site, monkeypatch):
    routes, calls, collect = site
    monkeypatch.setenv("WEB_SEARCH_PROVIDER", "duckduckgo")
    monkeypatch.setenv("WEB_SCRAPE_PROVIDER", "builtin")
    monkeypatch.setattr(
        configuration,
        "collector",
        lambda owner, cancelled, source_id=None, kind=None: collect.collector_factory(
            cancelled
        ),
    )
    owner = User.objects.create(email="acquisition@example.test")
    project = Project.objects.create(userId=owner, title="Original notes")
    routes["/html.duckduckgo.com/html/"] = (
        b'<div class="result"><a class="result__a" href="https://example.com/original">Original notes</a><a class="result__snippet">Evidence workflow</a></div>',
        {},
        200,
    )
    body = {
        "keywords": ["original", "notes"],
        "idempotencyKey": "search-once",
        "lang": "en",
    }
    result = acquisition.run(owner.pk, project.pk, "search", body)
    assert len(result["sources"]) == 1
    assert result["sources"][0]["relevance_score"] == 100
    assert (
        acquisition.run(owner.pk, project.pk, "search", body) == result
        and len(calls) == 1
    )
    source_id = result["sources"][0]["id"]
    routes["/example.com/original"] = (
        b"<html><title>Original notes</title><body><article>I lose my research notes every week.</article></body></html>",
        {},
        200,
    )
    extract_body = {
        "source_ids": [source_id],
        "idempotencyKey": "extract-once",
        "lang": "en",
    }
    original_commit = acquisition.commit

    def crash(*args):
        raise RuntimeError("after durable source response")

    monkeypatch.setattr(acquisition, "commit", crash)
    with pytest.raises(RuntimeError):
        acquisition.run(owner.pk, project.pk, "extract", extract_body)
    assert not ExtractedContent.objects.filter(projectId=project).exists()
    assert len(calls) == 2
    monkeypatch.setattr(acquisition, "commit", original_commit)
    result = acquisition.run(owner.pk, project.pk, "extract", extract_body)
    assert result["extracted"] == 1 and len(calls) == 2
    assert result["sources"][0]["status"] == "partial"
    assert result["analysis"]["status"] == "skipped"
    assert PublicComment.objects.filter(projectId=project).count() == 1
    assert ExtractedContent.objects.filter(projectId=project).count() == 1
    run = ValidationRun.objects.create(projectId=project, engineVersion=3)
    materials = list(project_materials(run))
    assert len(materials) == 1
    assert materials[0]["sourceId"] == "web" and materials[0]["kind"] == "article"
    assert materials[0]["metadata"]["sourceMetadata"]["evidenceKind"] == "article"
    assert materials[0]["metadata"]["sourceMetadata"]["directFeedbackVerified"] is False
    # Native pagination is persisted and resumed explicitly, one page per request.
    query = (
        DiscoveryQuery.objects.get(pk=record_id)
        if (record_id := result.get("query_id"))
        else DiscoveryQuery.objects.filter(projectId=project).first()
    )
    forum = DiscoveredSource.objects.create(
        projectId=project,
        queryId=query,
        title="Forum",
        url="https://news.ycombinator.com/item?id=1",
    )
    routes["/hacker-news.firebaseio.com/v0/item/1.json"] = (
        {"id": 1, "text": "I lose notes.", "kids": [2]},
        {},
        200,
    )
    routes["/hacker-news.firebaseio.com/v0/item/2.json"] = (
        {"id": 2, "parent": 1, "text": "I do too."},
        {},
        200,
    )
    first = acquisition.run(
        owner.pk,
        project.pk,
        "extract",
        {"source_ids": [forum.pk], "idempotencyKey": "forum-one", "lang": "en"},
    )
    assert first["sources"][0]["has_more"] is True
    second = acquisition.run(
        owner.pk,
        project.pk,
        "extract",
        {
            "source_ids": [forum.pk],
            "idempotencyKey": "forum-two",
            "continue": True,
            "lang": "en",
        },
    )
    assert second["sources"][0]["has_more"] is False
    checkpoint = ResearchMemoryOperation.objects.get(
        scope="discovery-checkpoint:" + project.pk, key=forum.pk
    )
    assert json.loads(checkpoint.result)["pages"] == 2
    assert PublicComment.objects.filter(projectId=project).count() == 3
    # Reusing a key with changed inputs cannot advance or collect a different URL.
    with pytest.raises(ApiError, match="Idempotency"):
        acquisition.run(
            owner.pk, project.pk, "extract", {**extract_body, "continue": True}
        )
    other = User.objects.create(email="acquisition-other@example.test")
    with pytest.raises(ApiError, match="Project not found"):
        acquisition.run(other.pk, project.pk, "search", body)
    client = Client()
    client.force_login(owner)
    with override_settings(ALLOWED_HOSTS=["testserver"]):
        assert client.get(f"/projects/{project.pk}/discovery").status_code == 200
        assert (
            client.post(
                f"/api/projects/{project.pk}/discovery/search",
                body,
                content_type="application/json",
            ).status_code
            == 200
        )
