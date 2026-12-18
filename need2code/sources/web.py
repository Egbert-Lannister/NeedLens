"""Search windows and public page originals with explicit provider provenance."""

import os
import re
from urllib.parse import urlencode, urljoin, urlsplit

from need2code.compat import utf16_slice
from need2code.parsers.document import extract_document

from .catalog import accepts_url, matches_resource, source_catalog
from .deep import collected, evidence, rows, string
from .services import configured_request
from .stores import decode
from .transport import (
    SourceError,
    parse_public_url,
    pin_public_url,
    restore_pinned_host,
)


def search_provider():
    chosen = os.environ.get("WEB_SEARCH_PROVIDER", "auto").strip().lower()
    if chosen in ("auto", ""):
        return "searxng" if os.environ.get("SEARXNG_URL") else "duckduckgo"
    if chosen == "ddg":
        return "duckduckgo"
    if chosen not in ("searxng", "duckduckgo", "tavily"):
        raise SourceError("needs_configuration", "Unknown WEB_SEARCH_PROVIDER")
    return chosen


def search(client, source_id, request, cp):
    if cp.get("page", 1) != 1 or cp.get("next"):
        raise SourceError(
            "unsupported", "This search provider exposes one bounded result window"
        )
    query = request.get("query", "").strip()
    if not query or len(query) > 4000:
        raise SourceError("failed", "Invalid search query")
    source = next(item for item in source_catalog() if item["id"] == source_id)
    domains = source["domains"]
    if domains:
        query += " site:" + domains[0]
    provider = search_provider()
    if provider == "tavily":
        if not client.tavily_key:
            raise SourceError("needs_configuration", "Tavily API key is not configured")
        import json

        response = client.response(
            "https://api.tavily.com/search",
            content=json.dumps(
                {
                    "query": query,
                    "max_results": 20,
                    "search_depth": "basic",
                    "include_answer": False,
                    "include_raw_content": False,
                    "include_domains": domains,
                }
            ).encode(),
            headers={
                "Authorization": f"Bearer {client.tavily_key}",
                "Content-Type": "application/json",
            },
        )
        raw = response.json().get("results")
    elif provider == "searxng":
        base = os.environ.get("SEARXNG_URL")
        if not base:
            raise SourceError("needs_configuration", "SEARXNG_URL is not configured")
        response = configured_request(
            base,
            "search",
            params={
                "q": query,
                "format": "json",
                "language": request["language"],
                "safesearch": 0,
            },
            cancelled=client.cancelled,
            deadline=client.deadline,
        )
        raw = response.json().get("results")
    else:
        country = request.get("region") or (
            "cn" if request["language"] == "zh" else "us"
        )
        if not re.fullmatch("[a-zA-Z]{2}", country):
            country = "wt"
        body = urlencode(
            {"q": query, "kl": f"{country.lower()}-{request['language']}"}
        ).encode()
        response = client.response(
            "https://html.duckduckgo.com/html/",
            content=body,
            headers={"Content-Type": "application/x-www-form-urlencoded"},
        )
        raw = decode("ddg_search", response.body)
    if not isinstance(raw, list):
        raise SourceError("failed", "Search provider returned an invalid result window")
    candidates, seen = [], set()
    for row in rows(raw)[:50]:
        try:
            url = str(parse_public_url(row.get("url")))
        except SourceError:
            continue
        if not accepts_url(source_id, url) or url in seen:
            continue
        seen.add(url)
        candidates.append(
            {
                "sourceId": source_id,
                "url": url,
                "title": string(row.get("title")) or url,
                "snippet": utf16_slice(
                    string(row.get("content") or row.get("snippet")), 0, 4000
                ),
                "language": request["language"],
                "discoveryMethod": provider + "_search",
                **({"region": request["region"]} if request.get("region") else {}),
            }
        )
        if len(candidates) == 20:
            break
    return {
        "status": "available" if candidates else "empty",
        "candidates": candidates,
        "coverage": {
            "body": "unknown",
            "replies": "unknown",
            "scope": "Bounded ranked search window; snippets are discovery leads, never verified originals",
        },
        "warnings": [],
    }


def page(client, source_id, request):
    if request["kind"] == "replies":
        raise SourceError(
            "unsupported", "Generic HTML does not establish reply identities"
        )
    url = str(parse_public_url(request["url"]))
    pinned_identity = None

    def accepts(target):
        return accepts_url(source_id, target) and matches_resource(
            source_id, url, target
        )

    provider = os.environ.get("WEB_SCRAPE_PROVIDER", "auto").strip().lower()
    if provider in ("auto", ""):
        provider = "crawl4ai" if os.environ.get("CRAWL4AI_URL") else "builtin"
    if provider in ("builtin", "native", "python"):
        response = client.response(url, accepts=accepts)
        data = extract_document(response.body)
        actual, title, content = response.url, data["title"], data["content"]
    elif provider == "firecrawl":
        if not client.firecrawl_key:
            raise SourceError(
                "needs_configuration", "Firecrawl API key is not configured"
            )
        import json

        # Hand the crawler the address we already checked. A later lookup of the
        # original hostname could rebind to a private target.
        public, pinned, address = pin_public_url(url, client.http.resolve)
        pinned_identity = (public, address)
        data = client.response(
            "https://api.firecrawl.dev/v2/scrape",
            content=json.dumps(
                {
                    "url": pinned,
                    "formats": ["markdown"],
                    "onlyMainContent": True,
                    "proxy": "basic",
                    "headers": {"Host": public.netloc.decode("ascii")},
                }
            ).encode(),
            headers={
                "Authorization": f"Bearer {client.firecrawl_key}",
                "Content-Type": "application/json",
            },
        ).json()
        if data.get("success") is not True or not isinstance(data.get("data"), dict):
            raise SourceError(
                "failed", "Firecrawl did not return a successful extraction"
            )
        extracted = data["data"]
        metadata = extracted.get("metadata") or {}
        actual, title, content = (
            metadata.get("sourceURL") or url,
            metadata.get("title", ""),
            extracted.get("markdown", ""),
        )
        if metadata.get("statusCode", 200) not in range(200, 300):
            raise SourceError("blocked", "Firecrawl target was unavailable")
    elif provider == "crawl4ai":
        base = os.environ.get("CRAWL4AI_URL")
        if not base:
            raise SourceError("needs_configuration", "CRAWL4AI_URL is not configured")
        public, pinned, address = pin_public_url(url, client.http.resolve)
        pinned_identity = (public, address)
        data = configured_request(
            base,
            "crawl",
            method="POST",
            payload={
                "urls": [pinned],
                "crawler_config": {
                    "type": "CrawlerRunConfig",
                    "params": {"word_count_threshold": 10},
                },
            },
            token=os.environ.get("CRAWL4AI_API_TOKEN"),
            cancelled=client.cancelled,
            deadline=client.deadline,
        ).json()
        extracted = rows(data.get("results"))
        if not extracted or extracted[0].get("success") is not True:
            raise SourceError(
                "failed", "Crawl4AI did not return successful original content"
            )
        row = extracted[0]
        markdown = row.get("markdown")
        content = (
            markdown
            if isinstance(markdown, str)
            else (markdown or {}).get("raw_markdown", "")
        )
        actual, title = (
            row.get("url") or url,
            (row.get("metadata") or {}).get("title", ""),
        )
    else:
        raise SourceError("needs_configuration", "Unknown WEB_SCRAPE_PROVIDER")
    if pinned_identity is not None:
        actual = restore_pinned_host(actual, *pinned_identity)
    if not accepts(actual):
        raise SourceError(
            "blocked", "Extracted content belongs to a different resource"
        )
    if (
        not isinstance(content, str)
        or not content.strip()
        or re.search(
            r"captcha|verify you are human|access denied|安全验证|访问受限|异常请求",
            (string(title) + "\n" + content[:1000]),
            re.IGNORECASE,
        )
    ):
        raise SourceError(
            "blocked", "Source returned empty, restricted or challenge content"
        )
    kind = (
        "product_description"
        if source_id in ("producthunt", "g2", "capterra", "chromestore")
        else "article"
    )
    item = evidence(
        source_id,
        {**request, "url": actual},
        content,
        title=title,
        kind=kind,
        method="python_public_page:" + provider,
        completeness="partial",
        metadata={
            "requestedUrl": url,
            "bodyCoverage": "partial",
            "repliesCoverage": "unknown",
            "directFeedbackVerified": False,
        },
    )
    return collected(
        [item],
        {
            "body": "partial",
            "replies": "unknown",
            "scope": "Returned page text only; no inferred reviewers, reply relationships, payment or geographic attribution",
        },
    )


def feed(client, request, cp):
    if request["kind"] == "discover":
        raise SourceError("needs_configuration", "Supply the RSS/Atom feed URL")
    original = request["url"]
    target = cp.get("next") or original

    def accepts(url):
        return (
            urlsplit(url).netloc == urlsplit(original).netloc
            and urlsplit(url).scheme == urlsplit(original).scheme
        )

    if not accepts(target):
        raise SourceError("access_denied", "Feed continuation left its origin")
    response = client.response(target, accepts=accepts)
    data = decode("rss_feed", response.body)
    items = []
    for row in data["items"]:
        raw_url = urljoin(response.url, row.get("url", ""))
        try:
            raw_url = str(parse_public_url(raw_url))
        except SourceError:
            continue
        item = evidence(
            "rss",
            request,
            extract_document(row["content"])["content"],
            url=raw_url,
            canonicalUrl=raw_url,
            externalId=row.get("id") or raw_url,
            title=row.get("title"),
            author=row.get("author"),
            publishedAt=row.get("publishedAt"),
            kind="article",
            completeness="partial",
            method="python_public_feed",
        )
        items.append(item)
    candidate = urljoin(response.url, data["next"]) if data["next"] else None
    if candidate and not accepts(candidate):
        raise SourceError("access_denied", "Feed continuation left its origin")
    seen = [*cp.get("seen", []), target]
    following = candidate if candidate not in seen else None
    return collected(
        items,
        {
            "body": "partial",
            "replies": "unknown",
            "scope": "Published feed entries; may be excerpts, never complete historical coverage",
        },
        {**cp, "next": following, "seen": seen} if following else None,
        ["Repeated feed cursor"] if candidate and not following else [],
    )
