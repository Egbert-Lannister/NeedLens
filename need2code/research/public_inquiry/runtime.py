"""A local, append-only run directory for opt-in public research.

Transport uses the application's server target, CA validation, pinned public DNS,
parser sandbox and source rules. No project credentials, memory or production DB.
A request without a matching receipt is never retried implicitly.
"""

import asyncio
import hashlib
import json
import os
import time
from pathlib import Path
from urllib.parse import urlsplit

import httpx

from need2code.core.http import ApiError
from need2code.sources import web
from need2code.sources.deep import NativeCollector
from need2code.sources.transport import PageSizeExceeded, SourceError

from .. import model_client
from . import access, reasoning
from .isolation import disclosure

KINDS = {"model": "model_calls", "search": "searches", "page": "fetches"}


def encoded(value):
    return json.dumps(
        value,
        sort_keys=True,
        ensure_ascii=False,
        allow_nan=False,
        separators=(",", ":"),
    ).encode()


def digest(value):
    return hashlib.sha256(encoded(value)).hexdigest()


def save(path, value):
    """Exclusive creation. Interrupted files fail closed on resume."""
    with path.open("xb") as f:
        f.write(encoded(value))
        f.flush()
        os.fsync(f.fileno())


def read(path):
    return model_client.strict_json(path.read_bytes())


def blocked(url, domains):
    try:
        parts = urlsplit(url)
        host = (parts.hostname or "").casefold().rstrip(".")
        return (
            not host
            or parts.scheme not in ("http", "https")
            or parts.username is not None
            or any(host == d or host.endswith("." + d) for d in domains)
        )
    except ValueError:
        return True


class Collector(NativeCollector):
    """Deny excluded publishers even when a redirect stays on the same site."""

    def __init__(self, domains, unavailable=()):
        super().__init__(timeout=25)
        self.domains = domains
        self.unavailable = unavailable
        self.size = None

    def response(self, url, headers=None, *, accepts=None, content=None):
        if not accepts:
            raise SourceError("blocked", "Missing origin policy")

        destination = None

        def permitted(link):
            nonlocal destination
            allowed = (
                accepts(link)
                and not blocked(link, self.domains)
                and (
                    not self.unavailable or access.address(link) not in self.unavailable
                )
            )

            if allowed:
                destination = (urlsplit(link).hostname or "").casefold().rstrip(".")
            return allowed

        try:
            response = super().response(
                url, headers=headers, accepts=permitted, content=content
            )
        except SourceError as exc:
            if destination and exc.status in ("access_denied", "rate_limited"):
                self.denied_host = destination
            raise
        self.size = len(response.body)
        return response


def source(kind, request, domains, *, unavailable=(), history=None):
    client = Collector(domains, unavailable)
    if kind == "search":
        removed = {"publisher_exclusions": 0, "verdict_exclusions": 0}
        prior = 0

        def allow(c):
            nonlocal prior
            if blocked(c["url"], domains):
                removed["publisher_exclusions"] += 1
            elif disclosure(c["url"], c["title"], c["snippet"]):
                removed["verdict_exclusions"] += 1
            elif history and (c["url"] in history.seen or history.reason(c["url"])):
                prior += 1
            else:
                return True
            return False

        result = web.search(client, "web", request, {}, include_lead=allow)
        return {
            "leads": result["candidates"],
            "excluded": sum(removed.values()),
            **({"history_exclusions": prior} if history else {}),
            **removed,
            "bytes": client.size,
        }
    if blocked(request["url"], domains) or (
        unavailable and access.address(request["url"]) in unavailable
    ):
        raise ValueError("Disallowed fetch")
    try:
        data = web.page(client, "web", request)
    except SourceError as exc:
        if history is not None and (denied := getattr(client, "denied_host", None)):
            return {"error": "SourceError", "status": exc.status, "deniedHost": denied}
        raise
    if any(disclosure(p["url"], p["title"], p["text"]) for p in data["evidence"]):
        return {
            "pages": [],
            "bytes": client.size,
            "status": "quarantined",
            "receipt": digest(data["evidence"]),
        }
    return {"pages": data["evidence"], "bytes": client.size, "status": data["status"]}


def request(target, instruction, payload, budget):
    body = {
        "model": target.model,
        "messages": [
            {"role": "system", "content": reasoning.RULES + "\n" + instruction},
            {"role": "user", "content": encoded(payload).decode()},
        ],
        "temperature": 0,
        "max_tokens": budget["completion_tokens"],
        "response_format": {"type": "json_object"},
    }
    if target.model.startswith("deepseek"):
        body["thinking"] = {"type": "disabled"}
    if len(encoded(body)) > budget["context_bytes"]:
        raise ValueError("Request exceeds context budget")
    return body


def complete(target, body):
    status, _, raw = asyncio.run(
        model_client._request(target, encoded(body), 120, lambda: False)
    )
    if not 200 <= status < 300:
        return {"error": f"HTTP_{status}"}
    envelope = model_client.strict_json(raw)
    usage = envelope.get("usage") or {}

    def number(value):
        return value if type(value) is int and value >= 0 else None

    tokens = {
        k: number(usage.get(k))
        for k in ("prompt_tokens", "completion_tokens", "total_tokens")
    }
    tokens["cached_tokens"] = number(
        (usage.get("prompt_tokens_details") or {}).get("cached_tokens")
    )
    tokens["reasoning_tokens"] = number(
        (usage.get("completion_tokens_details") or {}).get("reasoning_tokens")
    )
    cost = model_client.estimate_cost(
        target.label, tokens["prompt_tokens"], tokens["completion_tokens"]
    )
    result = {
        "usage": tokens,
        "estimated_usd": cost,
        "reported_usd": usage.get("cost_usd")
        if type(usage.get("cost_usd")) in (int, float)
        else None,
        "model": envelope.get("model"),
        "request_bytes": len(encoded(body)),
        "response_bytes": len(raw),
    }
    choices = envelope.get("choices")
    if not choices or choices[0].get("finish_reason") != "stop":
        return dict(result, error="unfinished_response")
    # Do not copy internal reasoning, request headers or provider credentials.
    try:
        value = model_client.strict_json(choices[0]["message"]["content"])
    except (model_client.ResearchError, TypeError, KeyError):
        return dict(result, error="invalid_response")
    return dict(result, value=value)


def remaining(budget, rows):
    left = {
        k: budget[k]
        for k in ("actions", "windows", "searches", "fetches", "model_calls")
    }
    for r in rows:
        kind = r["kind"]
        if kind == "window":
            left["windows"] -= 1
        if kind in KINDS:
            left[KINDS[kind]] -= 1
            left["actions"] -= 1
    return left


def validate_chain(rows, seed):
    for i, row in enumerate(rows):
        envelope = {k: v for k, v in row.items() if k != "seal"}
        if (
            row["index"] != i
            or row["parent"] != seed
            or digest(envelope) != row["seal"]
        ):
            raise ValueError("Receipt sequence changed")
        seed = row["seal"]
    return seed


class Runtime:
    def __init__(
        self, path: Path, settings, target, seed, prefix=(), *, read_only=False
    ):
        self.read_only = read_only
        self.protocol = settings.get("protocol")
        self.path, self.target = path, target
        self.domains = frozenset(settings["blocked"])
        self.budget = settings["budget"]
        self.rows = list(prefix)
        self.parent = validate_chain(prefix, seed)
        self.first = len(prefix)
        self.started = time.monotonic()
        self.path.mkdir(exist_ok=True, parents=True)

    def left(self):
        return remaining(self.budget, self.rows)

    def event(self, kind, stage, payload):
        """Reserve before dispatch. Reuse only the exact same request on this path."""
        index = len(self.rows)
        ticket = {
            "index": index,
            "parent": self.parent,
            "kind": kind,
            "stage": stage,
            "request": payload,
        }
        pending = self.path / f"{index:03d}.request"
        sealed = self.path / f"{index:03d}.json"
        if sealed.exists():
            row = read(sealed)
            if (
                read(pending) != digest(ticket)
                or any(row[k] != v for k, v in ticket.items())
                or row["seal"] != digest({k: v for k, v in row.items() if k != "seal"})
            ):
                raise ValueError("Local research history changed")
        else:
            if self.read_only:
                raise RuntimeError("Missing frozen receipt")
            balance = remaining(self.budget, [*self.rows, ticket])
            if min(balance.values()) < 0:
                raise ValueError("Research allowance exhausted")
            if pending.exists():
                raise RuntimeError(
                    "Unresolved physical attempt, refusing duplicate dispatch"
                )
            save(pending, digest(ticket))
            started = time.monotonic()
            result = {}
            policy = None
            try:
                if kind == "model":
                    result = complete(self.target, payload)
                elif kind in ("search", "page"):
                    from . import contrast

                    domains = self.domains
                    if contrast.active(self):
                        policy = access.previous(self.rows)
                    if policy:
                        if kind == "search":
                            # Apply only to returned leads, never to the provider.
                            result = source(kind, payload, domains, history=policy)
                        else:
                            result = source(
                                kind,
                                payload,
                                domains.union(policy.restricted),
                                unavailable=policy.unusable,
                                history=policy,
                            )
                    else:
                        result = source(kind, payload, domains)
            except (
                SourceError,
                ApiError,
                TimeoutError,
                httpx.HTTPError,
                model_client.ResearchError,
            ) as exc:
                # Never serialize URLs from transport exceptions or credentials.
                result = {
                    "error": "SourceError"
                    if isinstance(exc, PageSizeExceeded)
                    else type(exc).__name__,
                    "status": getattr(exc, "status", None),
                }
                # A provider cannot label a genuine block as a local size error.
                if (
                    policy is not None
                    and kind == "page"
                    and type(exc) is PageSizeExceeded
                    and exc.matches(payload["url"])
                ):
                    result["localPageSizeLimit"] = True
            row = dict(
                ticket,
                result=result,
                elapsed_ms=round((time.monotonic() - started) * 1000),
                at_ms=round((time.monotonic() - self.started) * 1000),
            )
            row["seal"] = digest(row)
            save(sealed, row)
        self.rows.append(row)
        self.parent = row["seal"]
        return row["result"]

    def model(self, stage, instruction, data):
        body = request(self.target, instruction, data, self.budget)
        result = self.event("model", stage, body)
        if result.get("error") in ("HTTP_401", "HTTP_402", "HTTP_403", "HTTP_429"):
            raise RuntimeError("Provider rejected request, stop the experiment")
        return result.get("value")

    def note(self, stage, value):
        self.event("trace", stage, value)
