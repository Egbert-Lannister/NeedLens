import json
from urllib.parse import urlsplit

import pytest
from test_store_github_sources import site as shared_site

from need2code.sources.deep import NativeCollector
from need2code.sources.services import configured_request
from need2code.sources.transport import PublicHttp, SourceError
from need2code.sources.web import page

site = shared_site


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
