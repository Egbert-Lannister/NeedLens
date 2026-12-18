import asyncio
import gzip
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import pytest

from need2code.sources.catalog import matches_resource, source_catalog
from need2code.sources.transport import (
    PublicHttp,
    SourceError,
    parse_public_url,
    pin_public_url,
    public_address,
    restore_pinned_host,
)
from need2code.upload_gate import LIMIT, UploadGate


@pytest.fixture
def site():
    class Handler(BaseHTTPRequestHandler):
        def log_message(self, *args):
            pass

        def do_GET(self):
            if self.path == "/redirect":
                self.send_response(302)
                self.send_header("Location", "http://localhost/private")
                self.end_headers()
                return
            content = (
                gzip.compress(b"x" * 5000) if self.path == "/bomb" else b'{"ok":true}'
            )
            self.send_response(200)
            if self.path == "/bomb":
                self.send_header("Content-Encoding", "gzip")
            self.send_header("Content-Length", str(len(content)))
            self.end_headers()
            self.wfile.write(content)

    server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    yield f"http://fixture.example:{server.server_port}"
    server.shutdown()
    server.server_close()
    thread.join()


def test_real_http_pinning_redirect_and_expansion_limits(site):
    resolved = []

    def local_test_resolver(host, port, timeout):
        resolved.append(host)
        return ["127.0.0.1"]

    # Cold CA loading from a mounted workspace can take several seconds. This
    # test checks pinning and byte bounds, not machine-specific startup latency.
    client = PublicHttp(resolver=local_test_resolver, max_bytes=1000, timeout=15)
    response = client.get(site + "/json")
    assert response.url == site + "/json" and response.json() == {"ok": True}
    assert resolved == ["fixture.example"]
    with pytest.raises(SourceError, match="Private"):
        client.get(site + "/redirect")
    with pytest.raises(SourceError, match="byte limit"):
        client.get(site + "/bomb")
    with pytest.raises(SourceError, match="cancelled"):
        client.get(site + "/json", cancelled=lambda: True)
    before = len(resolved)
    with pytest.raises(SourceError, match="timed out"):
        client.get(site + "/json", deadline=time.monotonic() - 1)
    assert len(resolved) == before


def test_private_and_resource_identity_guards():
    for address in (
        "127.0.0.1",
        "10.0.0.1",
        "169.254.169.254",
        "::1",
        "::ffff:127.0.0.1",
        "224.0.0.1",
        "100.64.0.1",
        "64:ff9b::7f00:1",
        "64:ff9b::a00:1",
        "64:ff9b::a9fe:a9fe",
        "64:ff9b:1::7f00:1",
        "::127.0.0.1",
        "::ffff:0:127.0.0.1",
        "::ffff:0:8.8.8.8",
        "fec0::1",
    ):
        assert not public_address(address)
    assert public_address("8.8.8.8")
    assert public_address("::ffff:8.8.8.8")
    assert public_address("2001:4860:4860::8888")
    public, pinned, address = pin_public_url(
        "https://example.com/original", lambda host, port, timeout: ["8.8.8.8"]
    )
    assert address == "8.8.8.8" and pinned == "https://8.8.8.8/original"
    assert (
        restore_pinned_host(pinned, public, address) == "https://example.com/original"
    )
    with pytest.raises(SourceError, match="non-public"):
        pin_public_url(
            "https://example.com/original", lambda host, port, timeout: ["10.0.0.1"]
        )
    for url in (
        "file:///tmp/file",
        "http://user:pass@example.com",
        "http://example.com\\@127.0.0.1",
        "http://localhost",
    ):
        with pytest.raises(SourceError):
            parse_public_url(url)
    assert len(source_catalog()) == 27
    assert not matches_resource(
        "zhihu",
        "https://www.zhihu.com/question/1/answer/2",
        "https://www.zhihu.com/question/1/answer/3",
    )
    assert not matches_resource(
        "xiaohongshu", "https://xhslink.com/a", "https://www.xiaohongshu.com/"
    )


def test_upload_gate_no_body_read_when_overloaded_or_oversized(monkeypatch):
    async def scenario():
        calls = []
        responses = []

        async def app(scope, receive, send):
            calls.append(True)

        async def receive():
            raise AssertionError("Body must not be read")

        async def send(message):
            responses.append(message)

        gate = UploadGate(app)
        scope = {
            "type": "http",
            "method": "POST",
            "path": "/api/imports/responses",
            "headers": [(b"content-length", str(LIMIT + 1).encode())],
        }
        await gate(scope, receive, send)
        assert responses[0]["status"] == 413 and not calls
        responses.clear()
        scope["headers"] = []
        gate.active = 1
        await gate(scope, receive, send)
        assert responses[0]["status"] == 503 and gate.active == 1 and not calls

    monkeypatch.setenv("TABLE_IMPORT_MAX_UPLOADS", "1")
    asyncio.run(scenario())
