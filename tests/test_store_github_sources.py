import json
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlsplit

import pytest

from need2code.sources.deep import NativeCollector, collect_page
from need2code.sources.transport import PublicHttp, SourceResponse


@pytest.fixture
def site():
    routes, calls = {}, []

    class Handler(BaseHTTPRequestHandler):
        def log_message(self, *_):
            pass

        def do_POST(self):
            self.do_GET()

        def do_GET(self):
            body = self.rfile.read(int(self.headers.get("Content-Length", "0")))
            calls.append((self.command, self.path, body))
            value, headers, code = routes.get(self.path, ({}, {}, 404))
            if callable(value):
                value = value(body)
            raw = value if isinstance(value, bytes) else json.dumps(value).encode()
            self.send_response(code)
            for key, value in headers.items():
                self.send_header(key, value)
            self.send_header("Content-Length", str(len(raw)))
            self.end_headers()
            self.wfile.write(raw)

    server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()

    class Gateway:
        resolve = staticmethod(lambda *_: ["127.0.0.1"])

        def get(self, raw, **kwargs):
            return self.request("GET", raw, **kwargs)

        def post(self, raw, **kwargs):
            return self.request("POST", raw, **kwargs)

        def request(self, method, raw, **kwargs):
            parsed = urlsplit(raw)
            assert kwargs["accepts"](raw)
            accepts = kwargs.pop("accepts")
            # Route public hostnames through a test-only local gateway. The
            # production transport still checks every redirect and byte limit.
            local = f"http://fixture.example:{server.server_port}/{parsed.netloc}{parsed.path}"
            if parsed.query:
                local += "?" + parsed.query

            def allowed(url):
                parts = urlsplit(url)
                return accepts(
                    "https://"
                    + parts.path.lstrip("/")
                    + ("?" + parts.query if parts.query else "")
                )

            response = PublicHttp(resolver=lambda *_: ["127.0.0.1"]).request(
                method, local, accepts=allowed, **kwargs
            )
            returned = urlsplit(response.url)
            return SourceResponse(
                "https://"
                + returned.path.lstrip("/")
                + ("?" + returned.query if returned.query else ""),
                response.status,
                response.headers,
                response.body,
            )

    def collect(source, request, cp=None):
        return collect_page(
            source,
            "fixture-owner",
            request,
            cp,
            collector=NativeCollector(http=Gateway(), timeout=90),
        )

    collect.collector_factory = lambda cancelled=lambda: False: NativeCollector(
        http=Gateway(), timeout=90, cancelled=cancelled
    )

    try:
        yield routes, calls, collect
    finally:
        server.shutdown()
        server.server_close()
        thread.join()


def test_apple_json_to_atom_scope_empty_and_entities(site):
    routes, calls, collect = site
    request = {
        "kind": "extract",
        "url": "https://apps.apple.com/us/app/fixture/id123",
        "language": "en",
        "region": "us",
    }
    routes["/itunes.apple.com/lookup?id=123&country=us"] = (
        {
            "results": [
                {
                    "trackId": 123,
                    "trackName": "Fixture",
                    "description": "An app description",
                }
            ]
        },
        {},
        200,
    )
    root = "/itunes.apple.com/us/rss/customerreviews/id=123/sortBy=mostRecent/json"
    next_url = "https://itunes.apple.com/us/rss/customerreviews/page=2/id=123/sortBy=mostRecent/xml"
    routes[root] = (
        {
            "feed": {
                "entry": [
                    {
                        "id": {"label": "r1"},
                        "title": {"label": "Useful"},
                        "content": {"label": "I need this tool"},
                        "im:rating": {"label": "4"},
                    }
                ],
                "link": {"attributes": {"rel": "next", "href": next_url}},
            }
        },
        {},
        200,
    )
    atom_path = "/" + next_url.removeprefix("https://")
    routes[atom_path] = (
        b'<feed xmlns="http://www.w3.org/2005/Atom" xmlns:im="http://itunes.apple.com/rss"><entry><id>r2</id><title>Good</title><content>Another user &amp; feedback</content><im:rating>5</im:rating><author><name>User</name></author></entry></feed>',
        {},
        200,
    )
    body = collect("appstore", request)
    assert body["evidence"][0]["externalId"] == "app:123:us"
    first = collect("appstore", request, body["continuation"])
    assert first["continuation"]["next"] == next_url
    second = collect("appstore", request, first["continuation"])
    assert second["evidence"][0]["text"] == "Good\n\nAnother user & feedback"
    assert second["coverage"]["replies"] == "complete_for_requested_scope"
    cp = {**first["continuation"], "next": next_url.replace("id=123", "id=456")}
    denied = collect("appstore", request, cp)
    assert denied["status"] == "access_denied" and len(calls) == 3
    routes[atom_path] = (
        b'<!DOCTYPE feed [<!ENTITY x "unsafe">]><feed xmlns="http://www.w3.org/2005/Atom">&x;</feed>',
        {},
        200,
    )
    assert collect("appstore", request, first["continuation"])["status"] == "blocked"
    routes[root] = ({"feed": {}}, {}, 200)
    empty = collect("appstore", request, body["continuation"])
    assert empty["status"] == "empty" and empty["coverage"]["replies"] == "unknown"


def play_response(items, token):
    return (
        ")]}\x27\n\n"
        + json.dumps([["wrb.fr", "oCPfdb", json.dumps([items, [token], None])]])
    ).encode()


def test_googleplay_one_page_token_safe_encoding_reply_utc_and_errors(site):
    routes, calls, collect = site
    request = {
        "kind": "replies",
        "url": "https://play.google.com/store/apps/details?id=org.fixture",
        "language": "en",
        "region": "gb",
    }
    path = "/play.google.com/_/PlayStoreUi/data/batchexecute?hl=en&gl=gb"
    token = 'opaque%+&"\\token'
    row = [
        "review-1",
        ["User"],
        4,
        None,
        "I need this workflow",
        [1700000000],
        3,
        [None, "We are investigating", [1700000001]],
    ]
    routes[path] = (play_response([row], token), {}, 200)
    first = collect("googleplay", request)
    assert first["continuation"]["next"] == token
    assert first["evidence"][0]["publishedAt"] == "2023-11-14T22:13:20.000Z"
    assert first["evidence"][1]["parentId"] == "review-1"
    assert first["evidence"][1]["metadata"]["speakerRole"] == "developer"
    assert first["evidence"][0]["market"] == "gb"

    def second_body(body):
        rpc = json.loads(parse_qs(body.decode())["f.req"][0])
        args = json.loads(rpc[0][0][1])
        assert args[1][2][2] == token
        return play_response([], token)

    routes[path] = (second_body, {}, 200)
    second = collect("googleplay", request, first["continuation"])
    assert "continuation" not in second and second["coverage"]["replies"] == "partial"
    assert second["warnings"] and len(calls) == 2
    routes[path] = (b"Please log in / challenge page", {}, 200)
    assert collect("googleplay", request, first["continuation"])["status"] == "blocked"
    routes[path] = (play_response([], None), {}, 200)
    empty = collect("googleplay", request)
    assert empty["coverage"]["replies"] == "unknown"
    denied = collect("googleplay", {**request, "region": "us"}, first["continuation"])
    assert denied["status"] == "access_denied" and len(calls) == 4


def test_github_public_check_each_page_identity_and_scoped_cursor(site):
    routes, calls, collect = site
    api, web = (
        "https://api.github.com/repos/owner/repo",
        "https://github.com/owner/repo",
    )
    repo = {
        "id": 7,
        "private": False,
        "visibility": "public",
        "full_name": "owner/repo",
        "url": api,
        "html_url": web,
    }
    routes["/api.github.com/repos/owner/repo"] = (repo, {}, 200)
    routes["/api.github.com/repos/owner/repo/issues/9"] = (
        {
            "id": 99,
            "url": api + "/issues/9",
            "html_url": web + "/issues/9",
            "repository_url": api,
            "body": "Original public issue",
            "comments": 2,
        },
        {},
        200,
    )
    comment = {
        "id": 1,
        "issue_url": api + "/issues/9",
        "html_url": web + "/issues/9#issuecomment-1",
        "body": "An original reply",
    }
    comment_path = (
        "/api.github.com/repos/owner/repo/issues/9/comments?per_page=50&page=1"
    )
    next_url = api + "/issues/9/comments?per_page=50&page=2"
    routes[comment_path] = ([comment], {"Link": "<" + next_url + '>; rel="next"'}, 200)
    routes["/api.github.com/repos/owner/repo/issues/9/comments?per_page=50&page=2"] = (
        [],
        {},
        200,
    )
    request = {"kind": "extract", "url": web + "/issues/9", "language": "en"}
    body = collect("github", request)
    first = collect("github", request, body["continuation"])
    assert first["evidence"][0]["parentId"] == "issue:99"
    assert len(calls) == 4
    routes["/api.github.com/repos/owner/repo"] = (
        {**repo, "private": True, "visibility": "private"},
        {},
        200,
    )
    denied = collect("github", request, first["continuation"])
    assert denied["status"] == "access_denied" and len(calls) == 5
    routes["/api.github.com/repos/owner/repo"] = (repo, {}, 200)
    denied = collect(
        "github",
        request,
        {**first["continuation"], "next": next_url.replace("issues/9", "issues/10")},
    )
    assert denied["status"] == "access_denied" and len(calls) == 6
    routes[comment_path] = ([{**comment, "issue_url": api + "/issues/8"}], {}, 200)
    assert collect("github", request, body["continuation"])["status"] == "access_denied"
    # Redirects cannot rebind a public repository check to a different target.
    routes["/api.github.com/repos/owner/repo"] = (
        {},
        {"Location": "http://fixture.example:1/api.github.com/repos/owner/other"},
        302,
    )
    assert collect("github", request)["status"] == "blocked"
