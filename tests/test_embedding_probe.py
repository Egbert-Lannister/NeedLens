"""Explicit connection checks use owner receipts without synthetic research runs."""

import json
import uuid

import httpx
import pytest
from django.db import connection
from django.test import Client

from need2code.core import models as m
from need2code.core.settings_service import update_settings
from need2code.research import embedding_client, embedding_probe
from need2code.research.persistence import ResearchError

pytestmark = pytest.mark.django_db(transaction=True)


def owner():
    user = m.User.objects.create(
        email=uuid.uuid4().hex + "@example.invalid", password="unusable"
    )
    update_settings(
        user.pk,
        {
            "embedding_base_url": "http://localhost:8123/v1",
            "embedding_model": "synthetic",
            "embedding_query_prefix": "query: ",
        },
    )
    return user


def test_explicit_probe_records_real_metadata_once_without_research_run(monkeypatch):
    user = owner()
    seen = []

    async def request(target, body, timeout, cancelled):
        assert not connection.in_atomic_block and not target.key
        value = json.loads(body)
        assert value["input"] == ["query: " + embedding_probe.TEXT]
        seen.append(value)
        return (
            200,
            {},
            json.dumps(
                {
                    "data": [{"index": 0, "embedding": [1.0, 2.0]}],
                    "usage": {"prompt_tokens": 7, "total_tokens": 7},
                }
            ).encode(),
        )

    monkeypatch.setattr(embedding_client, "_request", request)
    first = embedding_probe.execute(user.pk, "synthetic-key-1")
    second = embedding_probe.execute(user.pk, "synthetic-key-1")
    assert first["status"] == "response" and first["dimensions"] == 2
    assert first["usage"] == {"prompt_tokens": 7, "total_tokens": 7}
    assert first["estimated_cost_usd"] is None and first["duration_ms"] >= 0
    assert second == {**first, "replayed": True} and len(seen) == 1
    receipt = m.ResearchMemoryOperation.objects.get(
        userId=user.pk, scope=embedding_probe.SCOPE
    )
    assert 'embedding":' not in receipt.result and '"api_key"' not in receipt.result
    assert not m.ValidationRun.objects.exists() and not m.ResearchUsage.objects.exists()


def test_unknown_probe_never_retries_and_missing_usage_stays_unknown(monkeypatch):
    user = owner()
    seen = []

    async def request(*args):
        seen.append(True)
        raise httpx.ReadTimeout("synthetic")

    monkeypatch.setattr(embedding_client, "_request", request)
    first = embedding_probe.execute(user.pk, "unknown-probe-1")
    repeated = embedding_probe.execute(user.pk, "unknown-probe-1")
    assert first["status"] == repeated["status"] == "unknown"
    assert first["usage"] is None and first["estimated_cost_usd"] is None
    assert repeated["replayed"] and len(seen) == 1


def test_crashed_started_probe_is_unknown_and_changed_config_does_not_reuse_key(
    monkeypatch,
):
    user = owner()
    seen = []

    async def crash(*args):
        seen.append(True)
        raise RuntimeError("synthetic-process-crash")

    monkeypatch.setattr(embedding_client, "_request", crash)
    with pytest.raises(RuntimeError):
        embedding_probe.execute(user.pk, "crashed-probe-1")
    replay = embedding_probe.execute(user.pk, "crashed-probe-1")
    assert (
        replay["status"] == "unknown"
        and replay["duration_ms"] is None
        and len(seen) == 1
    )
    update_settings(user.pk, {"embedding_version": "new"})
    with pytest.raises(ResearchError, match="EMBEDDING_PROBE_REQUEST_CHANGED"):
        embedding_probe.execute(user.pk, "crashed-probe-1")
    assert len(seen) == 1


def test_probe_route_requires_login_csrf_and_explicit_post(monkeypatch):
    user = owner()
    seen = []
    monkeypatch.setattr(
        embedding_probe,
        "execute",
        lambda *args: seen.append(args) or {"status": "response", "dimensions": 2},
    )
    client = Client(enforce_csrf_checks=True)
    endpoint = "/api/settings/embedding-probe"
    assert client.get(endpoint).status_code == 401
    client.force_login(user)
    assert client.get(endpoint).status_code == 405
    assert (
        client.post(
            endpoint,
            {"idempotencyKey": "probe-csrf-key"},
            content_type="application/json",
        ).status_code
        == 403
    )
    client.cookies["csrftoken"] = "a" * 32
    response = client.post(
        endpoint,
        {"idempotencyKey": "probe-csrf-key"},
        content_type="application/json",
        HTTP_X_CSRFTOKEN="a" * 32,
    )
    assert response.status_code == 200 and seen == [(user.pk, "probe-csrf-key")]
