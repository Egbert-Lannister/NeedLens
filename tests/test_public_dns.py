"""Offline boundary tests for optional public source DNS and pinned requests."""

import json
import socket
import time
from types import SimpleNamespace

import httpx
import pytest

from need2code.sources import public_dns, transport
from need2code.sources.transport import PublicHttp, SourceError, resolve_public

HOST = "news.example.com"
FAKE = "198.18.0.80"
V4 = "1.1.1.1"
V6 = "2001:4860:4860::8888"


def answer(host, kind, *addresses):
    return {
        "Status": 0,
        "TC": False,
        "CD": False,
        "Question": [{"name": host + ".", "type": kind}],
        "Answer": [
            {"name": host + ".", "type": kind, "data": address} for address in addresses
        ],
    }


def reply(status=200, body=b"article", **headers):
    # Stream the original bytes to exercise the actual transport's size limits.
    return httpx.Response(status, headers=headers, stream=httpx.ByteStream(body))


@pytest.fixture(autouse=True)
def network(monkeypatch):
    """Replace both getaddrinfo and the HTTP transport, including inside DNS workers."""
    monkeypatch.setenv("NEED2CODE_SOURCE_DNS", "google-https-on-fake-ip")
    client = httpx.Client
    state = SimpleNamespace(
        addresses=[FAKE],
        lookups=[],
        queries=[],
        requests=[],
        source=lambda request: reply(),
        dns=lambda host, kind: answer(host, kind, V4 if kind == 1 else V6),
    )

    def resolve(host, port, family, socktype):
        assert family == socket.AF_UNSPEC and socktype == socket.SOCK_STREAM
        state.lookups.append((host, port))
        return [(0, 0, 0, "", (address, port)) for address in state.addresses]

    def dispatch(request):
        if request.headers["host"] != "dns.google":
            state.requests.append(request)
            return state.source(request)
        assert request.method == "GET"
        assert str(request.url).split("?")[0] == "https://8.8.8.8/resolve"
        assert request.extensions["sni_hostname"] == "dns.google"
        assert not {"cookie", "authorization", "proxy-authorization"} & set(
            request.headers
        )
        assert not request.content
        params = request.url.params
        assert sorted(params.keys()) == ["name", "type"]
        host, kind = params["name"], int(params["type"])
        state.queries.append((host, kind))
        result = state.dns(host, kind)
        if isinstance(result, httpx.Response):
            return result
        return reply(body=json.dumps(result).encode())

    def isolated_client(**options):
        assert options["trust_env"] is False
        assert options["follow_redirects"] is False
        assert options.get("verify", True) is True
        return client(**options, transport=httpx.MockTransport(dispatch))

    monkeypatch.setattr(socket, "getaddrinfo", resolve)
    monkeypatch.setattr(httpx, "Client", isolated_client)
    return state


@pytest.mark.parametrize("setting", [None, "", "true", "https://dns.example.org"])
def test_no_implicit_or_url_based_opt_in(network, monkeypatch, setting):
    if setting is None:
        monkeypatch.delenv("NEED2CODE_SOURCE_DNS")
    else:
        monkeypatch.setenv("NEED2CODE_SOURCE_DNS", setting)
    with pytest.raises(SourceError, match="non-public"):
        resolve_public(HOST, 443, 10)
    assert not network.queries and not network.requests


def test_public_system_answer_needs_no_other_resolver(network):
    network.addresses = [V4, V4]
    assert resolve_public(HOST, 443, 10) == [V4]
    assert not network.queries


@pytest.mark.parametrize(
    "addresses",
    [
        [],
        ["10.0.0.1"],
        ["127.0.0.1"],
        ["::ffff:198.18.1.2"],
        [FAKE, V4],
        [FAKE, "::1"],
        ["2001:2::1"],
        [FAKE, "2001:2::1%8"],
        [FAKE, "2001:2:1::1"],
        [FAKE, "2001:2::1", "fd00::1"],
        [FAKE, "2001:2::1", V6],
        [V4, "169.254.169.254"],
        ["198.20.0.0", FAKE],
    ],
)
def test_only_exclusively_fake_ipv4_answers_qualify(network, addresses):
    network.addresses = addresses
    with pytest.raises(SourceError, match="non-public"):
        resolve_public(HOST, 443, 10)
    assert not network.queries and not network.requests


def test_dual_stack_benchmarks_trigger_fresh_validation_and_pin_only_public(network):
    network.addresses = ["2001:2::19", FAKE]
    assert not transport.public_address(network.addresses[0])
    PublicHttp().get(f"https://{HOST}/article")
    assert network.queries == [(HOST, 1), (HOST, 28)]
    assert [str(r.url) for r in network.requests] == [f"https://{V4}/article"]


@pytest.mark.parametrize("bad", ["2001:2::19", "fd00::1", "::1"])
def test_dual_stack_benchmarks_never_trust_a_nonpublic_doh_answer(network, bad):
    network.addresses = [FAKE, "2001:2::19"]
    network.dns = lambda host, kind: answer(host, kind, V4 if kind == 1 else bad)
    with pytest.raises(SourceError, match="non-public"):
        PublicHttp().get(f"https://{HOST}/article")
    assert not network.requests


@pytest.mark.parametrize(
    "host",
    [
        FAKE,
        "127.1",
        "0x7f000001",
        "0177.0.0.1",
        "2001:4860::1%eth0",
        "printer",
        "foo.local.",
        "vault.corp",
        "intranet.internal",
        "x.onion",
        "example.com?session=test",
        "foo..com",
        "x.arpa",
        "tenant@example.com",
    ],
)
def test_no_query_for_private_numeric_or_malformed_host(network, host):
    with pytest.raises(SourceError, match="non-public"):
        resolve_public(host, 443, 10)
    assert not network.queries


def test_both_families_validated_and_source_pinned_with_original_identity(network):
    network.addresses = ["198.18.0.0", FAKE, "198.19.255.255"]
    url = f"https://{HOST}:8443/article?private=hidden"
    result = PublicHttp().get(
        url,
        headers={"Authorization": "Bearer test", "Cookie": "test=secret"},
    )
    assert result.url == url and result.body == b"article"
    assert network.lookups == [(HOST, 8443)]
    assert network.queries == [(HOST, 1), (HOST, 28)]
    (request,) = network.requests
    assert str(request.url) == f"https://{V4}:8443/article?private=hidden"
    assert request.headers["host"] == f"{HOST}:8443"
    assert request.extensions["sni_hostname"] == HOST


@pytest.mark.parametrize("kind", [1, 28])
def test_idna_alias_chain_dedup_and_empty_other_family(network, kind):
    def dns(host, rr):
        assert host == "xn--bcher-kva.example.com"
        if rr != kind:
            return answer(host, rr)
        address = V4 if rr == 1 else V6
        result = answer(host, rr)
        result["Answer"] = [
            {"name": host, "type": 5, "data": "CDN.Example.com."},
            *answer("cdn.example.com", rr, address, address)["Answer"],
        ]
        return result

    network.dns = dns
    assert resolve_public("bücher.example.com", 443, 10) == [V4 if kind == 1 else V6]
    assert len(network.queries) == 2


@pytest.mark.parametrize(
    "private",
    [
        "127.0.0.1",
        "10.1.2.3",
        "169.254.169.254",
        "100.64.1.2",
        FAKE,
        "::1",
        "::ffff:127.0.0.1",
        "64:ff9b::7f00:1",
        "fec0::1",
        "ff02::1",
    ],
)
def test_one_private_address_blocks_entire_response(network, private):
    def dns(host, kind):
        valid = V4 if kind == 1 else V6
        if (kind == 28) == (":" in private):
            return answer(host, kind, valid, private)
        return answer(host, kind, valid)

    network.dns = dns
    with pytest.raises(SourceError, match="non-public"):
        PublicHttp().get(f"https://{HOST}/")
    assert not network.requests


@pytest.mark.parametrize(
    "bad",
    [
        {"Status": 3},
        {"TC": True},
        {"CD": True},
        {"Question": []},
        {"Question": [{"type": 28, "name": "other.example.com"}]},
        {"Question": [{"type": 1, "name": HOST}]},
        {"Answer": [{"type": 28, "name": "other.example.com", "data": V6}]},
        {"Answer": [{"type": 28, "name": HOST, "data": V4}]},
        {"Answer": [{"type": 28, "name": HOST, "data": V6 + "%5"}]},
        {"Answer": [{"type": 5, "name": HOST, "data": HOST}]},
        {"Answer": [{"type": 5, "name": HOST, "data": "x.local"}]},
        {"Answer": [{"type": 5, "name": "x.example.com", "data": HOST}]},
        {"Answer": [{"type": 28, "name": HOST, "data": V6}] * 129},
    ],
)
def test_invalid_aaaa_never_downgrades_to_good_a(network, bad):
    network.dns = lambda host, kind: (
        answer(host, 1, V4) if kind == 1 else {**answer(host, 28, V6), **bad}
    )
    with pytest.raises(SourceError, match="validation"):
        PublicHttp().get(f"https://{HOST}/")
    assert not network.requests


@pytest.mark.parametrize("value", [True, 1.0])
def test_rr_type_requires_exact_integer(network, value):
    network.dns = lambda host, kind: (
        {**answer(host, 1, V4), "Question": [{"name": host, "type": value}]}
        if kind == 1
        else answer(host, 28)
    )
    with pytest.raises(SourceError, match="validation"):
        resolve_public(HOST, 443, 10)


@pytest.mark.parametrize(
    "failure", ["empty", "status", "redirect", "oversized", "invalid", "timeout"]
)
def test_dns_failure_has_no_source_or_untrusted_resolver_fallback(network, failure):
    def dns(host, kind):
        if failure == "empty":
            return answer(host, kind)
        if failure == "timeout":
            raise httpx.ReadTimeout("upstream timeout")
        if failure == "redirect":
            return reply(302, location="https://other.example.com/resolve")
        if failure == "oversized":
            return reply(
                body=b" " * 65537 + json.dumps(answer(host, kind, V4)).encode()
            )
        return reply(503 if failure == "status" else 200, b"not json")

    network.dns = dns
    with pytest.raises(SourceError):
        PublicHttp().get(f"https://{HOST}/")
    assert network.lookups == [(HOST, 443)]
    assert not network.requests


def test_redirect_checks_scope_before_resolving_and_pins_every_allowed_hop(network):
    target = "cdn.example.com"
    network.source = lambda req: (
        reply(302, location=f"https://{target}/story")
        if req.headers["host"] == HOST
        else reply()
    )
    network.dns = lambda host, kind: (
        answer(host, 1, V4 if host == HOST else "9.9.9.9")
        if kind == 1
        else answer(host, 28)
    )
    url = f"https://{HOST}/"
    with pytest.raises(SourceError, match="scope"):
        PublicHttp().get(url, accepts=lambda link: link == url)
    assert network.lookups == [(HOST, 443)]
    assert len(network.requests) == 1
    checked = []

    def accepts(link):
        checked.append(link)
        return link in (url, f"https://{target}/story")

    result = PublicHttp().get(url, accepts=accepts, headers={"Authorization": "test"})
    assert checked == [url, f"https://{target}/story"] and result.url == checked[-1]
    assert network.queries[-2:] == [(target, 1), (target, 28)]
    last = network.requests[-1]
    assert last.url.host == "9.9.9.9" and last.headers["host"] == target
    assert (
        last.extensions["sni_hostname"] == target
        and "authorization" not in last.headers
    )


def test_even_identical_resolver_redirect_is_rejected_immediately(network):
    network.dns = lambda host, kind: reply(
        302, location=f"https://dns.google/resolve?name={host}&type={kind}"
    )
    with pytest.raises(SourceError, match="DNS service"):
        resolve_public(HOST, 443, 10)
    assert network.queries == [(HOST, 1)]
    assert not network.requests


def test_redirect_to_same_host_must_reject_changed_private_resolution(network):
    def change_resolution(_request):
        network.addresses = ["127.0.0.1"]
        return reply(302, location="/another")

    network.source = change_resolution
    with pytest.raises(SourceError, match="non-public"):
        PublicHttp().get(f"https://{HOST}/")
    assert network.lookups == [(HOST, 443), (HOST, 443)]
    assert network.queries == [(HOST, 1), (HOST, 28)]
    assert len(network.requests) == 1


def test_both_families_share_the_callers_remaining_time(network, monkeypatch):
    now = time.monotonic()
    clock = SimpleNamespace(monotonic=lambda: now)
    monkeypatch.setattr(transport, "time", clock)
    monkeypatch.setattr(public_dns, "time", clock)

    def dns(host, kind):
        nonlocal now
        now += 2
        return answer(host, kind, V4)

    network.dns = dns
    with pytest.raises(SourceError, match="timed out"):
        PublicHttp().get(f"https://{HOST}/", deadline=now + 1)
    assert network.queries == [(HOST, 1)]
    assert not network.requests


@pytest.mark.parametrize("expired", [False, True])
def test_cancellation_or_deadline_during_lookup_prevents_send(
    network, monkeypatch, expired
):
    now = time.monotonic()
    monkeypatch.setattr(transport, "time", SimpleNamespace(monotonic=lambda: now))
    cancelled = False

    def resolve(host, port, budget):
        nonlocal now, cancelled
        if expired:
            now += budget + 1
        else:
            cancelled = True
        return [V4]

    with pytest.raises(SourceError, match="timed out" if expired else "cancelled"):
        PublicHttp(resolver=resolve).get(
            f"https://{HOST}/", cancelled=lambda: cancelled
        )
    assert not network.requests


def test_bootstrap_is_not_a_general_resolver():
    for host, port in (("other.example.com", 443), ("dns.google", 80)):
        with pytest.raises(SourceError, match="resolver destination"):
            public_dns._bootstrap(host, port, 10)
