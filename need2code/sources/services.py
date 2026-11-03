"""Explicit operator-configured Python HTTP services, separate from public URLs."""

import json
import time
from urllib.parse import urlsplit

import httpx

from .transport import SourceError, SourceResponse


def configured_request(
    base,
    path,
    *,
    method="GET",
    params=None,
    payload=None,
    token=None,
    headers=None,
    cancelled=lambda: False,
    deadline=None,
):
    parsed = urlsplit(base)
    if (
        parsed.scheme not in ("http", "https")
        or not parsed.hostname
        or parsed.username
        or parsed.password
        or parsed.query
        or parsed.fragment
    ):
        raise SourceError("needs_configuration", "Invalid configured service endpoint")
    # The base comes only from operator configuration; callers cannot substitute
    # a URL, override Host, redirect, or inherit environment proxies/cookies.
    target = base.rstrip("/") + "/" + path.lstrip("/")
    deadline = min(deadline or time.monotonic() + 30, time.monotonic() + 30)
    if cancelled():
        raise SourceError("cancelled", "Service operation cancelled")
    headers = {
        **(headers or {}),
        "Accept-Encoding": "identity",
        **({"Authorization": f"Bearer {token}"} if token else {}),
    }
    body = json.dumps(payload).encode() if payload is not None else None
    if body is not None:
        if len(body) > 2_000_000:
            raise SourceError("blocked", "Service request limit exceeded")
        headers["Content-Type"] = "application/json"
    try:
        with (
            httpx.Client(
                trust_env=False,
                follow_redirects=False,
                timeout=max(0.01, deadline - time.monotonic()),
            ) as client,
            client.stream(
                method, target, params=params, content=body, headers=headers
            ) as response,
        ):
            if (
                response.status_code in (301, 302, 303, 307, 308)
                or response.headers.get("content-encoding", "identity") != "identity"
            ):
                raise SourceError(
                    "blocked",
                    "Configured service redirects/compression are not accepted",
                )
            if response.status_code in (401, 403):
                raise SourceError("access_denied", "Configured service denied access")
            if response.status_code == 429:
                raise SourceError("rate_limited", "Configured service rate limit")
            if not 200 <= response.status_code < 300:
                raise SourceError(
                    "failed",
                    f"Configured service returned HTTP {response.status_code}",
                )
            chunks, size = [], 0
            for chunk in response.iter_raw(chunk_size=65536):
                if cancelled() or time.monotonic() >= deadline:
                    raise SourceError(
                        "cancelled", "Service operation cancelled or timed out"
                    )
                size += len(chunk)
                if size > 2_000_000:
                    raise SourceError(
                        "blocked", "Configured service response limit exceeded"
                    )
                chunks.append(chunk)
            return SourceResponse(
                str(response.url),
                response.status_code,
                dict(response.headers),
                b"".join(chunks),
            )
    except httpx.HTTPError:
        raise SourceError("failed", "Configured service connection failed") from None
