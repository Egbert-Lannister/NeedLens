"""Self-hosted /embeddings calls with the existing fenced physical-call ledger."""

import asyncio
import math
import time

import httpx
from asgiref.sync import async_to_sync, sync_to_async
from django.db import connection

from . import ledger, model_client
from .embedding_config import configured_target
from .http_tls import verified_context
from .identity import stringify, text_hash
from .persistence import ResearchError

MAX_DIMENSIONS = 8192
MAX_RESPONSE_BYTES = 16 * 1024 * 1024


async def _request(target, body, timeout, cancelled):
    async def send():
        headers = {"Content-Type": "application/json", "Accept-Encoding": "identity"}
        if target.key:
            headers["Authorization"] = "Bearer " + target.key
        async with (
            httpx.AsyncClient(
                trust_env=False,
                follow_redirects=False,
                timeout=timeout,
                verify=verified_context(),
            ) as client,
            client.stream(
                "POST",
                target.endpoint.rstrip("/") + "/embeddings",
                headers=headers,
                content=body,
            ) as response,
        ):
            if (
                response.headers.get("content-encoding", "identity").lower()
                != "identity"
            ):
                raise ResearchError("EMBEDDING_UNSUPPORTED_COMPRESSION", 502)
            chunks, size = [], 0
            async for chunk in response.aiter_raw():
                size += len(chunk)
                if size > MAX_RESPONSE_BYTES:
                    raise ResearchError("EMBEDDING_RESPONSE_LIMIT", 413)
                chunks.append(chunk)
            return response.status_code, dict(response.headers), b"".join(chunks)

    async with asyncio.timeout(timeout):
        task = asyncio.create_task(send())
        try:
            while not task.done():
                if await sync_to_async(cancelled, thread_sensitive=True)():
                    raise ResearchError("EMBEDDING_REQUEST_CANCELLED")
                await asyncio.wait({task}, timeout=0.1)
            return await task
        finally:
            if not task.done():
                task.cancel()
            await asyncio.gather(task, return_exceptions=True)


def vectors(envelope, count, dimensions=None):
    if (
        not isinstance(envelope, dict)
        or not isinstance(envelope.get("data"), list)
        or len(envelope["data"]) != count
    ):
        raise ResearchError("EMBEDDING_RESPONSE_INVALID", 422)
    result = {}
    for item in envelope["data"]:
        if (
            not isinstance(item, dict)
            or type(item.get("index")) is not int
            or not 0 <= item["index"] < count
            or item["index"] in result
        ):
            raise ResearchError("EMBEDDING_RESPONSE_INVALID", 422)
        value = item.get("embedding")
        if (
            not isinstance(value, list)
            or not 1 <= len(value) <= MAX_DIMENSIONS
            or any(
                type(x) not in (int, float) or not math.isfinite(x) or abs(x) > 1e30
                for x in value
            )
            or not any(value)
        ):
            raise ResearchError("EMBEDDING_VECTOR_INVALID", 422)
        dimensions = dimensions or len(value)
        if len(value) != dimensions:
            raise ResearchError("EMBEDDING_DIMENSIONS_CHANGED", 422)
        result[item["index"]] = value
    return [result[index] for index in range(count)]


def execute(call, request, *, target_identity, authorize, cancelled=lambda: False):
    if connection.in_atomic_block:
        raise ResearchError("EMBEDDING_NETWORK_INSIDE_TRANSACTION", 500)
    target = configured_target(call.owner_id)
    if target.identity() != target_identity or request.get("model") != target.model:
        raise ResearchError("EMBEDDING_TARGET_CHANGED", 409)
    inputs = request.get("input")
    if (
        not isinstance(inputs, list)
        or not 1 <= len(inputs) <= 32
        or any(
            not isinstance(value, str) or not value or len(value) > 2000
            for value in inputs
        )
    ):
        raise ResearchError("EMBEDDING_REQUEST_INVALID", 400)

    def authorized():
        authorize()
        if configured_target(call.owner_id).identity() != target_identity:
            raise ResearchError("EMBEDDING_TARGET_CHANGED", 409)

    if cancelled():
        raise ResearchError("EMBEDDING_REQUEST_CANCELLED")
    body = stringify(request)
    ticket = ledger.begin(call, text_hash(body), target_identity, authorized)
    persisted = ticket.get("replay")
    started, failure, code, headers, value = time.monotonic(), None, None, {}, None
    try:
        if persisted is None:
            code, headers, raw = async_to_sync(_request)(
                target, body.encode("utf-8"), 120, cancelled
            )
            if not 200 <= code < 300:
                raise ResearchError("EMBEDDING_HTTP_" + str(code), 502)
            envelope = model_client.strict_json(raw)
            usage = envelope.get("usage") if isinstance(envelope, dict) else None
            usage = (
                {
                    key: value
                    for key, value in (usage or {}).items()
                    if key in ("prompt_tokens", "total_tokens")
                    and type(value) is int
                    and 0 <= value <= 2**53 - 1
                }
                if isinstance(usage, dict)
                else {}
            )
            persisted = {
                "content": stringify(envelope),
                "usage": usage,
                "embeddingProtocol": "research-embedding-response-v1",
            }
        value = vectors(model_client.strict_json(persisted["content"]), len(inputs))
    except (httpx.HTTPError, TimeoutError) as error:
        failure = ResearchError(
            "EMBEDDING_TIMEOUT"
            if isinstance(error, (TimeoutError, httpx.TimeoutException))
            else "EMBEDDING_CONNECTION_FAILED",
            502,
        )
    except ResearchError as error:
        failure = error
    except (ValueError, TypeError, KeyError):
        failure = ResearchError("EMBEDDING_RESPONSE_INVALID", 422)
    observed = persisted.get("usage", {}) if persisted else {}
    usage = {
        "purpose": call.purpose,
        "model": target.label,
        "inputTokens": observed.get("prompt_tokens"),
        "outputTokens": None,
        "totalTokens": observed.get("total_tokens"),
        "durationMs": round((time.monotonic() - started) * 1000),
        "estimatedCostUsd": None,
        "status": "failed" if failure else "success",
    }
    if persisted is not None:
        result = {"response": persisted}
    else:
        retryable = (
            code in (408, 409, 429, 500, 502, 503, 504)
            or failure
            and failure.code in ("EMBEDDING_TIMEOUT", "EMBEDDING_CONNECTION_FAILED")
        )
        deadline = (
            model_client.retry_deadline(
                headers, ticket["attempt"]["physicalAttempt"], 120
            )
            if retryable
            else None
        )
        result = {
            "retryable": deadline is not None,
            "errorCode": failure.code if failure else "EMBEDDING_UNKNOWN_FAILURE",
        }
        if deadline:
            result["retryNotBefore"] = deadline
        if code is not None:
            result["httpStatus"] = code
    ledger.finish(ticket, result, usage, authorized)
    if failure:
        raise failure
    return {
        "value": value,
        "replayed": "replay" in ticket,
        "attemptId": ticket["row"].pk,
    }
