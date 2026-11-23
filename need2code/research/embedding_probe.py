"""Explicit settings-only connection checks, with independent physical receipts."""

import json
import re
import time
from typing import Any

import httpx
from asgiref.sync import async_to_sync
from django.db import connection, transaction
from django.utils import timezone

from need2code.compat import iso_milliseconds
from need2code.core.models import ResearchMemoryOperation, User

from . import embedding_client, model_client
from .embedding_config import configured_target
from .identity import bound_hash, stringify, text_hash
from .persistence import ResearchError

PROTOCOL = "research-embedding-probe-v1"
SCOPE = "embedding-probe:v1"
TEXT = "Need2Code embedding connection test."


def _public(value, *, replayed):
    return {
        "status": "unknown" if value["status"] == "started" else value["status"],
        "dimensions": value.get("dimensions"),
        "usage": value.get("usage"),
        "duration_ms": value.get("duration_ms"),
        "estimated_cost_usd": None,
        "error_code": "EMBEDDING_PROBE_OUTCOME_UNKNOWN"
        if value["status"] == "started"
        else value.get("error_code"),
        "replayed": replayed,
    }


def execute(owner_id, idempotency_key):
    if connection.in_atomic_block:
        raise ResearchError("EMBEDDING_NETWORK_INSIDE_TRANSACTION", 500)
    if not isinstance(idempotency_key, str) or not re.fullmatch(
        r"[a-zA-Z0-9_-]{8,128}", idempotency_key
    ):
        raise ResearchError("INVALID_IDEMPOTENCY_KEY", 400)
    if not User.objects.filter(pk=owner_id).exists():
        raise ResearchError("UNAUTHORIZED", 401)
    target = configured_target(owner_id)
    request = {
        "model": target.model,
        "input": [target.query_prefix + TEXT],
        "encoding_format": "float",
    }
    identity = {
        "target": target.identity(),
        "configuration": target.configuration(),
        "request": request,
    }
    digest = bound_hash(identity)
    value: dict[str, Any] = {
        "protocol": PROTOCOL,
        "owner_id": owner_id,
        **identity,
        "request_sha256": text_hash(stringify(request)),
        "status": "started",
        "started_at": iso_milliseconds(timezone.now()),
        "usage": None,
        "duration_ms": None,
        "estimated_cost_usd": None,
    }
    with transaction.atomic():
        row, created = ResearchMemoryOperation.objects.get_or_create(
            userId=owner_id,
            scope=SCOPE,
            key=idempotency_key,
            defaults={"requestHash": digest, "result": stringify(value)},
        )
        if not created:
            stored = json.loads(row.result)
            if (
                row.requestHash != digest
                or stored.get("protocol") != PROTOCOL
                or stored.get("owner_id") != owner_id
                or stored.get("request_sha256") != value["request_sha256"]
                or any(stored.get(key) != item for key, item in identity.items())
            ):
                raise ResearchError("EMBEDDING_PROBE_REQUEST_CHANGED", 409)
            if stored["status"] != "started" and stored.get(
                "receipt_sha256"
            ) != bound_hash(
                {key: value for key, value in stored.items() if key != "receipt_sha256"}
            ):
                raise ResearchError("EMBEDDING_PROBE_RECEIPT_CHANGED", 409)
            return _public(stored, replayed=True)
    started = time.monotonic()
    try:
        code, _, raw = async_to_sync(embedding_client._request)(
            target, stringify(request).encode("utf-8"), 120, lambda: False
        )
        value["http_status"] = code
        if not 200 <= code < 300:
            raise ResearchError("EMBEDDING_HTTP_" + str(code), 502)
        envelope = model_client.strict_json(raw)
        observed = envelope.get("usage") if isinstance(envelope, dict) else None
        if isinstance(observed, dict):
            value["usage"] = {
                key: observed[key]
                for key in ("prompt_tokens", "total_tokens")
                if type(observed.get(key)) is int and 0 <= observed[key] <= 2**53 - 1
            }
        result = embedding_client.vectors(envelope, 1)
        current = configured_target(owner_id)
        if (
            current.identity() != target.identity()
            or current.configuration() != target.configuration()
        ):
            raise ResearchError("EMBEDDING_TARGET_CHANGED", 409)
        value.update(status="response", dimensions=len(result[0]))
    except (httpx.HTTPError, TimeoutError):
        value.update(status="unknown", error_code="EMBEDDING_PROBE_OUTCOME_UNKNOWN")
    except ResearchError as error:
        value.update(status="failed", error_code=error.code)
    except (ValueError, TypeError, KeyError):
        value.update(status="failed", error_code="EMBEDDING_RESPONSE_INVALID")
    value.update(
        duration_ms=round((time.monotonic() - started) * 1000),
        finished_at=iso_milliseconds(timezone.now()),
    )
    value["receipt_sha256"] = bound_hash(value)
    with transaction.atomic():
        if (
            ResearchMemoryOperation.objects.filter(
                pk=row.pk, requestHash=digest, result=row.result
            ).update(result=stringify(value))
            != 1
        ):
            raise ResearchError("EMBEDDING_PROBE_RECEIPT_CHANGED", 409)
    return _public(value, replayed=False)
