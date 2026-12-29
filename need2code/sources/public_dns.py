"""Opt-in resolution for source hosts on networks returning benchmark placeholders.

The placeholder is never a connection target. DNS queries carry only the
hostname and RR type. All returned addresses must pass the transport policy.
"""

import ipaddress
import os
import re
import time
from urllib.parse import urlencode

import httpx

from .transport import PublicHttp, SourceError, public_address

_PLACEHOLDERS = ipaddress.IPv4Network("198.18.0.0/15")
_BENCHMARK_V6 = ipaddress.IPv6Network("2001:2::/48")
_BOOTSTRAP = "8.8.8.8"
_LABEL = re.compile(r"[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?")
_PRIVATE_SUFFIXES = {
    "local",
    "localhost",
    "internal",
    "lan",
    "home",
    "test",
    "invalid",
    "example",
    "onion",
    "arpa",
    "corp",
    "localdomain",
}


def _hostname(host):
    # Only public-looking DNS names. In particular never reinterpret numeric
    # inputs (including short, hexadecimal and octal address spellings).
    if not isinstance(host, str) or any(c in host for c in "%:/\\@?#[]"):
        return None
    try:
        name = (
            httpx.URL(scheme="https", host=host)
            .raw_host.decode("ascii")
            .lower()
            .removesuffix(".")
        )
    except (ValueError, UnicodeError, httpx.InvalidURL):
        return None
    labels = name.split(".")
    if (
        len(labels) < 2
        or len(name) > 253
        or not all(_LABEL.fullmatch(label) for label in labels)
        or labels[-1] in _PRIVATE_SUFFIXES
        or not re.fullmatch(r"(?:[a-z]{2,63}|xn--[a-z0-9-]+)", labels[-1])
    ):
        return None
    return name


def _bootstrap(host, port, timeout):
    # No recursive DNS use, environment proxies, or caller-selected resolvers.
    if host != "dns.google" or port != 443 or not public_address(_BOOTSTRAP):
        raise SourceError("blocked", "Invalid public resolver destination")
    return [_BOOTSTRAP]


def _answers(data, name, kind):
    if (
        not isinstance(data, dict)
        or type(data.get("Status")) is not int
        or data["Status"] != 0
        or data.get("TC") is not False
        or data.get("CD") is not False
        or not isinstance(data.get("Question"), list)
        or len(data["Question"]) != 1
    ):
        raise ValueError()
    question = data["Question"][0]
    if (
        not isinstance(question, dict)
        or _hostname(question.get("name")) != name
        or type(question.get("type")) is not int
        or question.get("type") != kind
    ):
        raise ValueError()
    records = data.get("Answer", [])
    if not isinstance(records, list) or len(records) > 128:
        raise ValueError()
    aliases: dict[str, str] = {}
    answers = []
    for record in records:
        if not isinstance(record, dict) or not isinstance(record.get("data"), str):
            raise TypeError()
        owner = _hostname(record.get("name"))
        value = record["data"]
        if not owner or type(record.get("type")) is not int:
            raise ValueError()
        if record["type"] == 5:
            alias = _hostname(value)
            if not alias or owner in aliases:
                raise ValueError()
            aliases[owner] = alias
        elif record["type"] == kind:
            address = ipaddress.ip_address(value)
            if "%" in value or address.version != (4 if kind == 1 else 6):
                raise ValueError()
            if not public_address(value):
                raise SourceError("blocked", "Source resolved to a non-public address")
            answers.append((owner, str(address)))
        else:
            raise ValueError()
    current = name
    seen: set[str] = set()
    while current in aliases:
        if current in seen or len(seen) >= 16:
            raise ValueError()
        seen.add(current)
        current = aliases[current]
    if len(seen) != len(aliases) or any(owner != current for owner, _ in answers):
        raise ValueError()
    return [ip for _, ip in answers]


def enabled():
    return os.environ.get("NEED2CODE_SOURCE_DNS") == "google-https-on-fake-ip"


def _benchmark_answers(addresses):
    # Some proxies synthesize both IANA benchmarking families. Require the
    # original IPv4 signal too. Never discard a mixed or scoped answer.
    found_v4 = False
    for address in addresses:
        ip = ipaddress.ip_address(address)
        if ip in _PLACEHOLDERS:
            found_v4 = True
        elif ip not in _BENCHMARK_V6 or "%" in address:
            return False
    return found_v4


def resolve_placeholders(host, addresses, deadline):
    if not enabled() or not addresses or not _benchmark_answers(addresses):
        return addresses
    name = _hostname(host)
    if not name:
        return addresses
    client = PublicHttp(timeout=8, max_bytes=65536, resolver=_bootstrap)
    deadline = min(deadline, time.monotonic() + 10)
    resolved = []
    # Do not accept an A-only result if AAAA failed (or vice versa). A valid
    # NOERROR answer with zero records for one family is fine.
    for kind in (1, 28):
        url = "https://dns.google/resolve?" + urlencode({"name": name, "type": kind})
        response = client.request(
            "GET",
            url,
            deadline=deadline,
            redirects="return",
            accepts=lambda target, url=url: target == url,
        )
        if response.status != 200:
            raise SourceError("failed", "Public DNS service returned an error")
        try:
            resolved.extend(_answers(response.json(), name, kind))
        except (ValueError, TypeError, RecursionError) as exc:
            raise SourceError("failed", "Public DNS answer failed validation") from exc
    if not resolved:
        raise SourceError("failed", "Public DNS returned no address")
    return list(dict.fromkeys(resolved))
