import json
from urllib.parse import urlsplit

import pytest
from test_store_github_sources import site as shared_site

from need2code.sources.deep import NativeCollector
from need2code.sources.services import configured_request
from need2code.sources.transport import PublicHttp, SourceError, SourceResponse
from need2code.sources.web import page, search

site = shared_site


def test_keenable_public_search_exposes_only_scoped_leads(monkeypatch):
    from need2code.sources import configuration

    monkeypatch.setenv("WEB_SEARCH_PROVIDER", "keenable")
    assert configuration.status(None)["web_search_configured"]
    client = NativeCollector(tavily_key="not-for-this-provider")

    def request(url, *, content, headers, accepts):
        assert url == "https://api.keenable.ai/v1/search/public"
        assert accepts(url)
        assert not accepts("https://api.keenable.ai/v1/other")
        assert not accepts("https://unrelated.example/v1/search/public")
        assert set(headers) == {"Content-Type", "X-Keenable-Title"}
        payload = json.loads(content)
        assert set(payload) == {"query", "max_results"}
        assert payload["query"].startswith("交接班 site:")
        assert payload["max_results"] == 5
        results = [
            {"url": "https://unrelated.example/item", "title": "Other"},
            {
                "url": "https://v2ex.com/t/123",
                "snippet": "Search only",
                "title": "Scoped",
            },
            {"url": "https://v2ex.com/t/123", "snippet": "Duplicate"},
        ]
        return SourceResponse(url, 200, {}, json.dumps({"results": results}).encode())

    monkeypatch.setattr(client, "response", request)
    found = search(
        client,
        "v2ex",
        {"query": "交接班", "language": "zh", "hypothesisIds": ["h1"]},
        {},
    )
    assert not found.get("evidence")
    assert found["candidates"] == [
        {
            "sourceId": "v2ex",
            "url": "https://v2ex.com/t/123",
            "title": "Scoped",
            "snippet": "Search only",
            "language": "zh",
            "discoveryMethod": "keenable_search",
        }
    ]


@pytest.mark.parametrize(
    ("body", "code", "status"),
    [
        ({"results": []}, 200, "empty"),
        ({"error": "invalid"}, 200, "failed"),
        ([], 200, "failed"),
        ({"error": "limit"}, 429, "rate_limited"),
        ({}, 403, "access_denied"),
    ],
)
def test_keenable_failures_do_not_silently_change_providers(
    site, monkeypatch, body, code, status
):
    routes, calls, collect = site
    monkeypatch.setenv("WEB_SEARCH_PROVIDER", "keenable")
    path = "/api.keenable.ai/v1/search/public"
    routes[path] = (body, {}, code)
    result = collect("web", {"kind": "discover", "query": "workflow", "language": "en"})
    assert result["status"] == status
    assert not result.get("evidence")
    assert [(method, target) for method, target, _ in calls] == [("POST", path)]


def test_public_search_extract_and_feed_run_in_real_subprocesses(site, monkeypatch):
    routes, _calls, collect = site
    monkeypatch.setenv("WEB_SEARCH_PROVIDER", "duckduckgo")
    monkeypatch.setenv("WEB_SCRAPE_PROVIDER", "builtin")
    routes["/html.duckduckgo.com/html/"] = (
        b'<div class="result"><a href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fexample.com%2Foriginal%3Fx%3D%252F" class="result__a">Original &amp; notes</a><a class="result__snippet">A search excerpt</a></div>',
        {},
        200,
    )
    request = {"kind": "discover", "query": "original notes", "language": "en"}
    found = collect("web", request)
    assert found["candidates"][0]["url"] == "https://example.com/original?x=%2F"
    assert found["candidates"][0]["title"] == "Original & notes"
    assert found["candidates"][0]["snippet"] == "A search excerpt"
    assert not found.get("evidence")
    routes["/html.duckduckgo.com/html/"] = (
        b'<form class="challenge-form">captcha</form>',
        {},
        200,
    )
    assert collect("web", request)["status"] == "blocked"
    routes["/example.com/original"] = (
        b"<html><title>Notes</title><body><article>I am a researcher. I spend time locating the original evidence in my workflow.</article></body></html>",
        {},
        200,
    )
    page = collect(
        "web",
        {"kind": "extract", "url": "https://example.com/original", "language": "en"},
    )
    assert page["evidence"][0]["kind"] == "article"
    assert page["evidence"][0]["metadata"]["directFeedbackVerified"] is False
    assert page["evidence"][0]["url"] == "https://example.com/original"
    assert page["coverage"]["replies"] == "unknown"
    routes["/example.com/feed.xml"] = (
        b'<rss version="2.0"><channel><item><guid>item-1</guid><title>Original</title><link>https://example.com/original</link><description>&lt;p&gt;An original excerpt&lt;/p&gt;</description></item></channel></rss>',
        {},
        200,
    )
    feed = collect(
        "rss",
        {"kind": "extract", "url": "https://example.com/feed.xml", "language": "en"},
    )
    assert feed["evidence"][0]["text"] == "An original excerpt"
    assert feed["evidence"][0]["completeness"] == "partial"
    assert feed["evidence"][0]["canonicalUrl"] == "https://example.com/original"


def test_search_scope_and_private_targets_are_not_accepted(site, monkeypatch):
    routes, calls, collect = site
    monkeypatch.setenv("WEB_SEARCH_PROVIDER", "duckduckgo")
    routes["/html.duckduckgo.com/html/"] = (
        b'<a class="result__a" href="http://localhost/private">Private</a><a class="result__a" href="https://other.example/resource">Different platform</a>',
        {},
        200,
    )
    response = collect("g2", {"kind": "discover", "query": "reviews", "language": "en"})
    assert response["candidates"] == []
    denied = collect(
        "web", {"kind": "extract", "url": "http://localhost/private", "language": "en"}
    )
    assert denied["status"] == "blocked" and len(calls) == 1


@pytest.mark.parametrize(
    ("source", "rejected", "accepted"),
    [
        (
            "web",
            [
                "http://127.0.0.1/private",
                "https://10.0.0.1/notes",
                "https://198.18.0.80/fake",
                "https://[::1]/",
                "https://[::ffff:192.168.0.1]/",
                "http://[fe80::1]/",
            ],
            ["https://example.com/notes", "https://8.8.8.8/public"],
        ),
        (
            "v2ex",
            [
                "https://v2ex.com/",
                "https://v2ex.com/go/python",
                "https://v2ex.com/member/user",
                "https://v2ex.com/t/not-a-topic",
                "https://v2ex.com/t/41not-a-topic",
                "https://v2ex.com/search?q=/t/91",
                "https://other.example/t/42",
            ],
            ["https://www.v2ex.com/t/42?p=3", "https://v2ex.com/t/73"],
        ),
        (
            "wechat",
            [
                "https://mp.weixin.qq.com/mp/homepage?hid=2",
                "https://mp.weixin.qq.com/wiki?id=xyz",
                "https://mp.weixin.qq.com/mp/wappoc_appmsgcaptcha",
            ],
            [
                "https://mp.weixin.qq.com/s/article-1",
                "https://mp.weixin.qq.com/s?__biz=abc&mid=123",
            ],
        ),
        (
            "xiaohongshu",
            [
                "https://open.xiaohongshu.com/help/list/27",
                "https://www.xiaohongshu.com/home",
            ],
            [
                "https://www.xiaohongshu.com/explore/1234567890abcdef12345678",
                "https://xhslink.com/a/example",
            ],
        ),
    ],
)
def test_search_filters_unusable_leads_before_followup_window(
    source, rejected, accepted, monkeypatch
):
    monkeypatch.setenv("WEB_SEARCH_PROVIDER", "tavily")
    client = NativeCollector(tavily_key="fixture")
    results = [
        {"url": url, "content": "Discovery lead only"}
        for url in [*rejected, *accepted, accepted[0]]
    ]

    def reply(url, **kwargs):
        assert url == "https://api.tavily.com/search"
        return SourceResponse(url, 200, {}, json.dumps({"results": results}).encode())

    monkeypatch.setattr(client, "response", reply)
    response = search(client, source, {"query": "交接班", "language": "zh"}, {})
    assert response["status"] == "available"
    assert [row["url"] for row in response["candidates"]] == accepted
    assert not response.get("evidence")


def test_remote_scrapers_fetch_the_checked_address(monkeypatch):
    def resolve(host, port, timeout):
        assert host == "example.com"
        return ["8.8.8.8"]

    client = NativeCollector(
        http=PublicHttp(resolver=resolve), firecrawl_key="test-key"
    )
    body = {}

    def response(url, headers=None, *, accepts=None, content=None):
        body.update(json.loads(content))

        class Reply:
            def json(self):
                return {
                    "success": True,
                    "data": {
                        "markdown": "Researchers keep the original notes in the workflow.",
                        "metadata": {
                            "title": "Notes",
                            "sourceURL": "https://8.8.8.8/original",
                            "statusCode": 200,
                        },
                    },
                }

        return Reply()

    client.response = response
    monkeypatch.setenv("WEB_SCRAPE_PROVIDER", "firecrawl")
    request = {
        "kind": "extract",
        "url": "https://example.com/original",
        "language": "en",
    }
    result = page(client, "web", request)
    assert urlsplit(body["url"]).hostname == "8.8.8.8"
    assert body["headers"]["Host"] == "example.com"
    assert result["evidence"][0]["url"] == "https://example.com/original"

    seen = {}

    def crawl(base, path, **kwargs):
        seen["payload"] = kwargs["payload"]

        class Reply:
            def json(self):
                return {
                    "results": [
                        {
                            "success": True,
                            "markdown": "Researchers keep the original notes in the workflow.",
                            "url": "https://8.8.8.8/original",
                            "metadata": {"title": "Notes"},
                        }
                    ]
                }

        return Reply()

    monkeypatch.setattr("need2code.sources.web.configured_request", crawl)
    monkeypatch.setenv("WEB_SCRAPE_PROVIDER", "crawl4ai")
    monkeypatch.setenv("CRAWL4AI_URL", "http://127.0.0.1:11235")
    result = page(client, "web", request)
    assert urlsplit(seen["payload"]["urls"][0]).hostname == "8.8.8.8"
    assert result["evidence"][0]["url"] == "https://example.com/original"
    client.http.resolve = lambda host, port, timeout: ["10.0.0.1"]
    with pytest.raises(SourceError, match="non-public"):
        page(client, "web", request)


def test_configured_endpoint_rejects_userinfo_and_cancellation():
    with pytest.raises(SourceError, match="Invalid configured service"):
        configured_request("http://username:password@example.test", "search")
    with pytest.raises(SourceError, match="cancelled"):
        configured_request("http://127.0.0.1:1", "search", cancelled=lambda: True)
