"""Physical model calls: reserve, leave the transaction, request, fenced commit.

Accepts the complete frozen request. It never regenerates an old prompt, changes
its schema, retries content failures, or invents token usage for an unknown call.
"""

import asyncio
import json
import math
import os
import time
from dataclasses import dataclass, field, replace
from datetime import timedelta
from email.utils import parsedate_to_datetime
from urllib.parse import urlsplit

import httpx
from asgiref.sync import async_to_sync, sync_to_async
from cryptography.exceptions import InvalidTag
from django.db import connection
from django.utils import timezone

from need2code.compat import iso_milliseconds
from need2code.core.models import ModelRoutingSettings, User
from need2code.credentials import decrypt_secret

from . import ledger
from .http_tls import verified_context
from .identity import stringify, text_hash
from .persistence import ResearchError

FAST = "fast"
REASONING = "reasoning"
REASONING_EFFORTS = ("low", "medium", "high")
# High-volume per-item work. Everything that judges, plans or writes for the
# user uses the reasoning tier. Unlisted purposes keep the account's base model.
FAST_PURPOSES = frozenset(
    {
        "source_page",
        "research_analysis",
        "research_semantic",
        "research_fidelity",
        "memory_applicability",
    }
)
REASONING_PURPOSES = frozenset(
    {
        "research_planning",
        "agent_decision",
        "research_mission",
        "research_experiment_design",
        "research_report",
        "research_artifacts",
        "research_artifact_review",
        "research_registered_experiment_handoff",
    }
)


def tier_for(purpose):
    if purpose in FAST_PURPOSES:
        return FAST
    if purpose in REASONING_PURPOSES or (
        isinstance(purpose, str) and purpose.startswith("research_evaluation_")
    ):
        return REASONING
    return None


@dataclass(frozen=True)
class Routes:
    """Tier models resolved once from settings; the base model stays the default."""

    base_model: str
    base_label: str
    fast_model: str | None = None
    reasoning_model: str | None = None
    reasoning_effort: str | None = None


@dataclass(frozen=True)
class ModelTarget:
    endpoint: str
    model: str
    label: str
    key: str = field(repr=False)
    routes: Routes | None = None
    reasoning_effort: str | None = None


def for_purpose(target, purpose):
    """Select the tier model for a purpose on the same endpoint and credential.

    Always derived from the base model, so routing a routed target is stable.
    Non-model targets (for example native source pages) pass through unchanged.
    """
    if not isinstance(target, ModelTarget) or target.routes is None:
        return target
    routes = target.routes
    tier = tier_for(purpose)
    model = (
        routes.fast_model
        if tier == FAST
        else routes.reasoning_model
        if tier == REASONING
        else None
    ) or routes.base_model
    label = (
        routes.base_label
        if model == routes.base_model
        else routes.base_label.split("/", 1)[0] + "/" + model
    )
    return replace(
        target,
        model=model,
        label=label,
        reasoning_effort=routes.reasoning_effort if tier == REASONING else None,
    )


def _routes(owner_id, prefix, base_model, base_label):
    saved = ModelRoutingSettings.objects.filter(user_id=owner_id).first()

    def pick(name, env):
        value = getattr(saved, name, None) if saved else None
        return (value or os.environ.get(prefix + "_" + env) or "").strip() or None

    effort = pick("reasoning_effort", "REASONING_EFFORT")
    if effort is not None and effort not in REASONING_EFFORTS:
        raise ResearchError("MODEL_ROUTING_CONFIG_INVALID", 503)
    fast, reasoning = (
        pick("fast_model", "FAST_MODEL"),
        pick("reasoning_model", "REASONING_MODEL"),
    )
    if not (fast or reasoning or effort):
        return None
    return Routes(base_model, base_label, fast, reasoning, effort)


def _endpoint_identity(endpoint):
    try:
        url = urlsplit(endpoint)
        port = url.port
        if (
            url.scheme not in ("http", "https")
            or not url.hostname
            or url.username
            or url.password
            or url.query
            or url.fragment
        ):
            raise ValueError()
    except ValueError:
        raise ResearchError("MODEL_ENDPOINT_INVALID", 503) from None
    return (
        url.scheme,
        url.hostname.lower(),
        port if port is not None else 443 if url.scheme == "https" else 80,
        url.path.rstrip("/"),
    )


def configured_target(owner_id, purpose=None):
    user = User.objects.get(pk=owner_id)
    try:
        personal = decrypt_secret(user.llmApiKey)
    except (ValueError, InvalidTag):
        raise ResearchError("CREDENTIAL_DECRYPTION_FAILED", 503) from None
    choice = user.llmProvider or os.environ.get("AI_PROVIDER", "auto")
    if choice == "auto":
        choice = (
            "deepseek" if personal or os.environ.get("DEEPSEEK_API_KEY") else "openai"
        )
    prefix = "DEEPSEEK" if choice == "deepseek" else "OPENAI"
    key = personal or os.environ.get(prefix + "_API_KEY")
    if not key:
        raise ResearchError("MODEL_NOT_CONFIGURED", 503)
    server_endpoint = os.environ.get(prefix + "_BASE_URL") or (
        "https://api.deepseek.com"
        if choice == "deepseek"
        else "https://api.openai.com/v1"
    )
    endpoint = user.llmBaseUrl or server_endpoint
    identity = _endpoint_identity(endpoint)
    # An account can choose its own endpoint, but cannot redirect credentials
    # inherited from the server to that endpoint (including a different path).
    if (
        not personal
        and user.llmBaseUrl
        and identity != _endpoint_identity(server_endpoint)
    ):
        raise ResearchError("MODEL_ENDPOINT_REQUIRES_PERSONAL_KEY", 503)
    model = (
        user.llmModel
        or os.environ.get(prefix + "_MODEL")
        or ("deepseek-chat" if choice == "deepseek" else "gpt-4o-mini")
    )
    label = choice + "/" + model
    target = ModelTarget(
        endpoint, model, label, key, routes=_routes(owner_id, prefix, model, label)
    )
    return for_purpose(target, purpose)


def strict_json(text):
    def pairs(items):
        result = {}
        for key, value in items:
            if key in result:
                raise ResearchError("MODEL_DUPLICATE_JSON_KEYS", 422)
            result[key] = value
        return result

    def invalid_constant(value):
        raise ResearchError("MODEL_INVALID_JSON", 422)

    try:
        return json.loads(
            text, object_pairs_hook=pairs, parse_constant=invalid_constant
        )
    except (ValueError, RecursionError):
        raise ResearchError("MODEL_INVALID_JSON", 422) from None


async def _request(target, body, timeout, cancelled):
    async def send():
        async with (
            httpx.AsyncClient(
                trust_env=False,
                follow_redirects=False,
                timeout=timeout,
                verify=verified_context(),
            ) as client,
            client.stream(
                "POST",
                target.endpoint.rstrip("/") + "/chat/completions",
                headers={
                    "Authorization": "Bearer " + target.key,
                    "Content-Type": "application/json",
                    "Accept-Encoding": "identity",
                },
                content=body,
            ) as response,
        ):
            if (
                response.headers.get("content-encoding", "identity").lower()
                != "identity"
            ):
                raise ResearchError("MODEL_UNSUPPORTED_COMPRESSION", 502)
            chunks = []
            count = 0
            async for chunk in response.aiter_raw():
                count += len(chunk)
                if count > 2_000_000:
                    raise ResearchError("MODEL_RESPONSE_LIMIT", 413)
                chunks.append(chunk)
            return response.status_code, dict(response.headers), b"".join(chunks)

    async with asyncio.timeout(timeout):
        task = asyncio.create_task(send())
        try:
            while not task.done():
                if await sync_to_async(cancelled, thread_sensitive=True)():
                    raise ResearchError("MODEL_REQUEST_CANCELLED")
                await asyncio.wait({task}, timeout=0.1)
            return await task
        finally:
            if not task.done():
                task.cancel()
            await asyncio.gather(task, return_exceptions=True)


def retry_deadline(headers, physical, timeout):
    if physical >= 3 or headers.get("x-should-retry") == "false":
        return None
    delay = 2 ** (physical - 1)
    try:
        if "retry-after-ms" in headers:
            delay = float(headers["retry-after-ms"]) / 1000
        elif "retry-after" in headers:
            raw = headers["retry-after"]
            try:
                delay = float(raw)
            except ValueError:
                delay = (parsedate_to_datetime(raw) - timezone.now()).total_seconds()
    except (ValueError, TypeError, OverflowError):
        delay = 2 ** (physical - 1)
    if not math.isfinite(delay) or delay > min(60, timeout):
        return None
    return iso_milliseconds(timezone.now() + timedelta(seconds=max(delay, 0)))


def estimate_cost(model, input_tokens, output_tokens):
    if input_tokens is None or output_tokens is None:
        return None
    try:
        rates = json.loads(os.environ.get("RESEARCH_MODEL_PRICES_JSON", "{}"))
        rate = rates.get(model) if isinstance(rates, dict) else None
        if not isinstance(rate, dict) or any(
            type(rate.get(key)) not in (int, float)
            or not math.isfinite(rate[key])
            or rate[key] < 0
            for key in ("input", "output")
        ):
            return None
        cost = (
            input_tokens * rate["input"] + output_tokens * rate["output"]
        ) / 1_000_000
        return cost if math.isfinite(cost) else None
    except (ValueError, TypeError, OverflowError):
        return None


def execute(
    call,
    request,
    *,
    target=None,
    authorize=lambda: None,
    validate=None,
    response_validate=None,
    cancelled=lambda: False,
):
    if connection.in_atomic_block:
        raise ResearchError("MODEL_NETWORK_INSIDE_TRANSACTION", 500)
    target = target or configured_target(call.owner_id)
    if request.get("model") != target.model:
        raise ResearchError("MODEL_RECOVERY_REQUEST_CHANGED")
    try:
        timeout_ms = int(os.environ.get("RESEARCH_MODEL_TIMEOUT_MS", "120000"))
        if not 1000 <= timeout_ms <= 600000:
            raise ValueError()
    except ValueError:
        raise ResearchError("MODEL_TIMEOUT_CONFIG_INVALID", 503) from None
    if cancelled():
        raise ResearchError("MODEL_REQUEST_CANCELLED")
    body = stringify(request)
    ticket = ledger.begin(
        call,
        text_hash(body),
        {"endpoint": target.endpoint, "model": target.model},
        authorize,
    )
    started = time.monotonic()
    persisted = ticket.get("replay")
    failure = None
    result = {}
    headers = {}
    code = None
    values = None
    try:
        if persisted is None:
            # Preserve ASGI's thread-sensitive executor. asyncio.run here would
            # nest a new loop inside Django's synchronous view thread and make
            # the cancellation ORM callback deadlock against that same thread.
            code, headers, raw = async_to_sync(_request)(
                target, body.encode("utf-8"), timeout_ms / 1000, cancelled
            )
            if not 200 <= code < 300:
                raise ResearchError("MODEL_HTTP_" + str(code), 502)
            envelope = strict_json(raw)
            if not isinstance(envelope, dict):
                raise ResearchError("MODEL_RESPONSE_STRUCTURE", 422)
            choices = envelope.get("choices")
            if (
                not isinstance(choices, list)
                or not choices
                or not isinstance(choices[0], dict)
            ):
                raise ResearchError("MODEL_RESPONSE_STRUCTURE", 422)
            message = choices[0].get("message")
            if not isinstance(message, dict) or not isinstance(
                message.get("content"), str
            ):
                raise ResearchError("MODEL_RESPONSE_STRUCTURE", 422)
            observed = envelope.get("usage")
            token_usage = (
                {
                    k: v
                    for k, v in observed.items()
                    if k in ("prompt_tokens", "completion_tokens", "total_tokens")
                    and type(v) is int
                    and 0 <= v <= 2**53 - 1
                }
                if isinstance(observed, dict)
                else None
            )
            persisted = {
                "content": message["content"],
                "finishReason": choices[0].get("finish_reason") or None,
                "usage": token_usage,
            }
        if response_validate is not None:
            values = response_validate(persisted)
        elif not persisted["content"].strip():
            raise ResearchError("MODEL_EMPTY_RESPONSE", 422)
        elif persisted["finishReason"] not in (None, "stop"):
            raise ResearchError(
                "MODEL_OUTPUT_TRUNCATED"
                if persisted["finishReason"] == "length"
                else "MODEL_INVALID_FINISH",
                422,
            )
        elif response_validate is None:
            values = (
                validate(persisted["content"]) if validate else persisted["content"]
            )
    except (httpx.HTTPError, TimeoutError) as exc:
        failure = ResearchError(
            "MODEL_TIMEOUT"
            if isinstance(exc, (TimeoutError, httpx.TimeoutException))
            else "MODEL_CONNECTION_FAILED",
            502,
        )
    except ResearchError as exc:
        failure = exc
    except (ValueError, TypeError):
        failure = ResearchError("MODEL_INVALID_OUTPUT", 422)
    observed = persisted.get("usage") or {} if persisted else {}
    usage = {
        "purpose": call.purpose,
        "model": target.label,
        "inputTokens": observed.get("prompt_tokens"),
        "outputTokens": observed.get("completion_tokens"),
        "totalTokens": observed.get("total_tokens"),
        "durationMs": round((time.monotonic() - started) * 1000),
        "estimatedCostUsd": estimate_cost(
            target.label,
            observed.get("prompt_tokens"),
            observed.get("completion_tokens"),
        ),
        "status": "failed" if failure else "success",
    }
    if persisted is not None:
        result["response"] = persisted
    else:
        retryable = (
            code in (408, 409, 429, 500, 502, 503, 504)
            or failure
            and failure.code in ("MODEL_TIMEOUT", "MODEL_CONNECTION_FAILED")
        )
        deadline = (
            retry_deadline(
                headers, ticket["attempt"]["physicalAttempt"], timeout_ms / 1000
            )
            if retryable
            else None
        )
        result.update(
            retryable=deadline is not None,
            errorCode=failure.code if failure else "MODEL_UNKNOWN_FAILURE",
        )
        if code is not None:
            result["httpStatus"] = code
        if deadline:
            result["retryNotBefore"] = deadline
    ledger.finish(ticket, result, usage, authorize)
    if failure:
        raise failure
    return {
        "value": values,
        "response": persisted,
        "replayed": "replay" in ticket,
        "attemptId": ticket["row"].pk,
    }
