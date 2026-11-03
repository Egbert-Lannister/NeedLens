import uuid

import pytest
from django.test import Client, override_settings

from need2code.core.models import (
    DiscoveredSource,
    DiscoveryQuery,
    ExtractedContent,
    Project,
    User,
    ValidationInsight,
)


@pytest.fixture
def owner():
    with override_settings(ALLOWED_HOSTS=["testserver"]):
        user = User.objects.create(
            email=uuid.uuid4().hex + "@example.com", password="unused"
        )
        project = Project.objects.create(
            userId=user, title="Discovery", ideaDescription="Sources"
        )
        client = Client()
        client.force_login(user)
        yield client, project


def test_discovery_history_selection_and_batch_delete(owner):
    client, project = owner
    query = DiscoveryQuery.objects.create(
        projectId=project,
        query="evidence workflow",
        provider="duckduckgo",
        status="completed",
    )
    source = DiscoveredSource.objects.create(
        projectId=project,
        queryId=query,
        title="Saved source",
        url="https://example.com/source",
        relevanceScore=0.7,
        extracted=True,
    )
    ExtractedContent.objects.create(
        projectId=project,
        discoveredSourceId=source,
        url=source.url,
        content="Original page",
    )
    standalone = DiscoveredSource.objects.create(
        projectId=project,
        title="Keep this",
        url="https://example.com/keep",
        relevanceScore=0.9,
    )
    ValidationInsight.objects.create(
        projectId=project,
        type="search_demand_analysis",
        content='{"summary":"Saved analysis","search_demand_signals":[]}',
    )
    url = f"/api/projects/{project.pk}/discovery"
    history = client.get(url).json()
    assert history["queries"][0]["source_count"] == 1
    assert history["analysis"]["summary"] == "Saved analysis"
    assert history["extracted_count"] == 1
    assert history["sources"][0]["id"] == standalone.pk
    assert (
        client.get(url + "/sources", {"query_id": query.pk}).json()["sources"][0]["id"]
        == source.pk
    )
    selection = url + f"/sources/{source.pk}"
    assert (
        client.patch(
            selection, {"selected": "true"}, content_type="application/json"
        ).status_code
        == 400
    )
    assert (
        client.patch(
            selection, {"selected": True}, content_type="application/json"
        ).json()["source"]["selected"]
        is True
    )
    assert client.get(f"/projects/{project.pk}/discovery").status_code == 200
    result = client.delete(url + f"/queries/{query.pk}")
    assert result.json() == {"query_id": query.pk, "deleted_source_count": 1}
    assert not ExtractedContent.objects.filter(discoveredSourceId=source).exists()
    assert DiscoveredSource.objects.filter(pk=standalone.pk).exists()
    assert client.delete(url + f"/queries/{query.pk}").status_code == 404


def test_discovery_ids_cannot_cross_projects(owner):
    client, project = owner
    other_user = User.objects.create(
        email=uuid.uuid4().hex + "@example.com", password="unused"
    )
    other = Project.objects.create(
        userId=other_user, title="Private", ideaDescription="Private"
    )
    query = DiscoveryQuery.objects.create(projectId=other, query="private")
    source = DiscoveredSource.objects.create(
        projectId=other, queryId=query, title="private", url="https://example.com"
    )
    url = f"/api/projects/{project.pk}/discovery"
    assert (
        client.patch(
            url + f"/sources/{source.pk}",
            {"selected": True},
            content_type="application/json",
        ).status_code
        == 404
    )
    assert client.delete(url + f"/queries/{query.pk}").status_code == 404
    assert client.get(f"/api/projects/{other.pk}/discovery").status_code == 404
    assert client.get(url + "/sources", {"query_id": query.pk}).json() == {
        "sources": []
    }
    source.refresh_from_db()
    assert not source.selected
