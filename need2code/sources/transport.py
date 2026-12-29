"""Public-source HTTP transport with DNS pinning and per-hop authorization."""

import ipaddress
import json
import socket
import threading
import time
import zlib
from concurrent.futures import ThreadPoolExecutor
from concurrent.futures import TimeoutError as FutureTimeout
from contextlib import closing
from dataclasses import dataclass
from urllib.parse import urljoin, urlsplit

import httpx

_resolver = ThreadPoolExecutor(max_workers=4, thread_name_prefix="source-dns")
_dns_slots = threading.BoundedSemaphore(4)


class SourceError(Exception):
    def __init__(self, status, message):
        super().__init__(message)
        self.status = status


class PageSizeExceeded(SourceError):
    """A direct, unauthenticated GET returned 200 but hit our local read cap.

    The ordinary failure status is intentionally unchanged. Only the caller
    that owns this exact request may narrow its own subsequent exclusion.
    """

    def __init__(self, url):
        super().__init__("blocked", "Source response exceeds the byte limit")
        self._page = url

    def matches(self, url):
        try:
            return self._page == parse_public_url(url)
        except SourceError:
            return False


def _size_error(method, page, hop, status, content, supplied):
    if (
        method == "GET"
        and hop == 0
        and status == 200
        and content is None
        and not supplied
    ):
        return PageSizeExceeded(page)
    return SourceError("blocked", "Source response exceeds the byte limit")


# These IPv6 ranges still report is_global in Python 3.12, but they are not
# public destinations: NAT64 and the deprecated compatible/translated forms
# embed an IPv4 address, and fec0::/10 is deprecated site-local space.
_NON_PUBLIC_V6 = (
    ipaddress.IPv6Network("::/96"),
    ipaddress.IPv6Network("::ffff:0:0:0/96"),
    ipaddress.IPv6Network("64:ff9b::/96"),
    ipaddress.IPv6Network("64:ff9b:1::/48"),
    ipaddress.IPv6Network("fec0::/10"),
)


def public_address(address):
    ip = ipaddress.ip_address(address)
    if isinstance(ip, ipaddress.IPv6Address) and ip.ipv4_mapped:
        ip = ip.ipv4_mapped
    elif isinstance(ip, ipaddress.IPv6Address) and any(
        ip in network for network in _NON_PUBLIC_V6
    ):
        return False
    return ip.is_global and not ip.is_multicast and not ip.is_unspecified


def pin_public_url(raw, resolve, timeout=10):
    """Resolve once and return a URL whose host is that checked address."""
    public = parse_public_url(raw)
    addresses = resolve(
        public.host,
        public.port or (443 if public.scheme == "https" else 80),
        timeout,
    )
    if (
        not isinstance(addresses, list)
        or not addresses
        or any(
            not isinstance(item, str) or not public_address(item) for item in addresses
        )
    ):
        raise SourceError("blocked", "Source resolved to a non-public address")
    address = addresses[0]
    return public, str(public.copy_with(host=address)), address


def restore_pinned_host(actual, public, address):
    """Map an echo of the pinned address back to the original public URL."""
    if not isinstance(actual, str):
        return actual
    parsed = urlsplit(actual)
    if (parsed.hostname or "").lower() != address.lower():
        return actual
    original = urlsplit(str(public))
    if parsed.scheme != original.scheme or (parsed.path, parsed.query) != (
        original.path,
        original.query,
    ):
        return actual
    return str(public)


def parse_public_url(raw):
    if (
        not isinstance(raw, str)
        or len(raw) > 8192
        or any(ord(c) < 33 for c in raw)
        or "\\" in raw
    ):
        raise SourceError("blocked", "Invalid public URL")
    try:
        url = httpx.URL(raw)
        parsed = urlsplit(raw)
        if (
            url.scheme not in ("http", "https")
            or not url.host
            or parsed.username is not None
            or parsed.password is not None
        ):
            raise ValueError()
        if parsed.port is not None and not 1 <= parsed.port <= 65535:
            raise ValueError()
    except (ValueError, httpx.InvalidURL):
        raise SourceError(
            "blocked", "Only public HTTP(S) URLs without credentials are accepted"
        ) from None
    host = url.host.rstrip(".").lower()
    if (
        host == "localhost"
        or host.endswith((".localhost", ".local", ".internal"))
        or "%" in host
    ):
        raise SourceError("blocked", "Private source address is not allowed")
    return url.copy_with(host=host, fragment=None)


def _lookup_public(host, port, deadline):
    from .public_dns import resolve_placeholders

    addresses = list(
        dict.fromkeys(
            item[4][0]
            for item in socket.getaddrinfo(
                host, port, socket.AF_UNSPEC, socket.SOCK_STREAM
            )
        )
    )
    if addresses and not all(public_address(address) for address in addresses):
        addresses = resolve_placeholders(host, addresses, deadline)
    if not addresses or not all(public_address(address) for address in addresses):
        raise SourceError("blocked", "Source resolved to a non-public address")
    return addresses


def resolve_public(host, port, timeout):
    if not _dns_slots.acquire(blocking=False):
        raise SourceError("overloaded", "DNS resolver capacity is exhausted")
    try:
        deadline = time.monotonic() + timeout
        future = _resolver.submit(_lookup_public, host, port, deadline)
    except BaseException:
        _dns_slots.release()
        raise
    future.add_done_callback(lambda _: _dns_slots.release())
    try:
        return future.result(timeout=max(0, deadline - time.monotonic()))
    except (OSError, FutureTimeout):
        raise SourceError(
            "failed", "Source hostname resolution failed or timed out"
        ) from None


@dataclass(frozen=True)
class SourceResponse:
    url: str
    status: int
    headers: dict
    body: bytes

    def json(self):
        try:
            return json.loads(self.body)
        except (ValueError, UnicodeDecodeError):
            raise SourceError("failed", "Source returned invalid JSON") from None


class PublicHttp:
    def __init__(self, *, timeout=30, max_bytes=2_000_000, resolver=resolve_public):
        self.timeout = timeout
        self.max_bytes = max_bytes
        # Injectable only in Python tests; never supplied by an HTTP caller.
        self.resolve = resolver

    def get(
        self, raw, *, headers=None, accepts=None, cancelled=lambda: False, deadline=None
    ):
        return self.request(
            "GET",
            raw,
            headers=headers,
            accepts=accepts,
            cancelled=cancelled,
            deadline=deadline,
        )

    def post(
        self,
        raw,
        *,
        content,
        headers=None,
        accepts=None,
        cancelled=lambda: False,
        deadline=None,
    ):
        return self.request(
            "POST",
            raw,
            content=content,
            headers=headers,
            accepts=accepts,
            cancelled=cancelled,
            deadline=deadline,
        )

    def request(
        self,
        method,
        raw,
        *,
        content=None,
        headers=None,
        accepts=None,
        cancelled=lambda: False,
        deadline=None,
        redirects="follow",
    ):
        if method not in ("GET", "POST") or (
            content is not None and len(content) > self.max_bytes
        ):
            raise SourceError("blocked", "Unsupported or oversized source request")
        current = parse_public_url(raw)
        original = current
        deadline = (
            min(deadline, time.monotonic() + self.timeout)
            if deadline is not None
            else time.monotonic() + self.timeout
        )
        supplied = dict(headers or {})
        # Disable environment proxies and cookies; each public request is isolated.
        with httpx.Client(trust_env=False, follow_redirects=False) as client:
            for hop in range(6):
                if cancelled():
                    raise SourceError("cancelled", "Source operation was cancelled")
                if accepts and not accepts(str(current)):
                    raise SourceError(
                        "blocked", "Redirect left the permitted source scope"
                    )
                remaining = deadline - time.monotonic()
                if remaining <= 0:
                    raise SourceError("failed", "Source request timed out")
                addresses = self.resolve(
                    current.host,
                    current.port or (443 if current.scheme == "https" else 80),
                    remaining,
                )
                if cancelled():
                    raise SourceError("cancelled", "Source operation was cancelled")
                if time.monotonic() >= deadline:
                    raise SourceError("failed", "Source request timed out")
                # Connect to the validated numeric address, while preserving Host
                # and TLS SNI/certificate checks for the original hostname.
                pinned = current.copy_with(host=addresses[0])
                outgoing = {
                    "User-Agent": "Need2Code/0.8 (local research)",
                    "Accept-Encoding": "identity",
                    **supplied,
                    "Host": current.netloc.decode("ascii"),
                }
                try:
                    request = client.build_request(
                        method,
                        pinned,
                        content=content,
                        headers=outgoing,
                        timeout=max(0.01, deadline - time.monotonic()),
                        extensions={"sni_hostname": current.host},
                    )
                    with closing(client.send(request, stream=True)) as response:
                        if response.status_code in (301, 302, 303, 307, 308):
                            location = response.headers.get("location")
                            if not location or hop == 5:
                                raise SourceError(
                                    "blocked", "Invalid or excessive source redirects"
                                )
                            target = parse_public_url(urljoin(str(current), location))
                            if redirects == "return":
                                return SourceResponse(
                                    str(current),
                                    response.status_code,
                                    {
                                        **dict(response.headers),
                                        "location": str(target),
                                        "set-cookie": "\n".join(
                                            response.headers.get_list("set-cookie")
                                        ),
                                    },
                                    b"",
                                )
                            if method == "POST" and (
                                response.status_code not in (307, 308)
                                or (target.scheme, target.host, target.port)
                                != (original.scheme, original.host, original.port)
                            ):
                                raise SourceError(
                                    "blocked",
                                    "POST redirect would change the request scope or method",
                                )
                            if (target.scheme, target.host, target.port) != (
                                original.scheme,
                                original.host,
                                original.port,
                            ):
                                supplied = {
                                    k: v
                                    for k, v in supplied.items()
                                    if k.lower()
                                    not in (
                                        "authorization",
                                        "cookie",
                                        "proxy-authorization",
                                    )
                                }
                            current = target
                            continue
                        size = 0
                        wire_size = 0
                        parts = []
                        encoding = response.headers.get(
                            "content-encoding", "identity"
                        ).lower()
                        if encoding not in ("identity", "gzip", "deflate"):
                            raise SourceError(
                                "blocked", "Unsupported response compression"
                            )
                        decoder = (
                            zlib.decompressobj(31 if encoding == "gzip" else 15)
                            if encoding != "identity"
                            else None
                        )
                        for chunk in response.iter_raw(chunk_size=65536):
                            if cancelled():
                                raise SourceError(
                                    "cancelled", "Source operation was cancelled"
                                )
                            if time.monotonic() >= deadline:
                                raise SourceError("failed", "Source request timed out")
                            wire_size += len(chunk)
                            if wire_size > self.max_bytes:
                                raise _size_error(
                                    method,
                                    current,
                                    hop,
                                    response.status_code,
                                    content,
                                    supplied,
                                )
                            if decoder:
                                chunk = decoder.decompress(
                                    chunk, self.max_bytes - size + 1
                                )
                            size += len(chunk)
                            if size > self.max_bytes:
                                raise _size_error(
                                    method,
                                    current,
                                    hop,
                                    response.status_code,
                                    content,
                                    supplied,
                                )
                            parts.append(chunk)
                        if decoder and (not decoder.eof or decoder.unused_data):
                            raise SourceError("blocked", "Invalid compressed response")
                        return SourceResponse(
                            str(current),
                            response.status_code,
                            {
                                **dict(response.headers),
                                **(
                                    {
                                        "set-cookie": "\n".join(
                                            response.headers.get_list("set-cookie")
                                        )
                                    }
                                    if response.headers.get_list("set-cookie")
                                    else {}
                                ),
                            },
                            b"".join(parts),
                        )
                except (httpx.HTTPError, zlib.error) as exc:
                    raise SourceError("failed", "Source connection failed") from exc
        raise SourceError("blocked", "Source redirect limit exceeded")
