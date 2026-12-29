"""Search windows and public page originals with explicit provider provenance."""

import ipaddress
import json
import os
import re
from urllib.parse import urlencode, urljoin, urlsplit

from need2code.compat import utf16_slice
from need2code.parsers.document import extract_document

from .catalog import accepts_url, matches_resource, source_catalog
from .deep import collected, evidence, rows, string
from .search_priority import ranked_leads
from .services import configured_request
from .stores import decode
from .transport import (
    SourceError,
    parse_public_url,
    pin_public_url,
    public_address,
    restore_pinned_host,
)


def search_provider():
    chosen = os.environ.get("WEB_SEARCH_PROVIDER", "auto").strip().lower()
    if chosen in ("auto", ""):
        return "searxng" if os.environ.get("SEARXNG_URL") else "duckduckgo"
    if chosen == "ddg":
        return "duckduckgo"
    if chosen not in ("searxng", "duckduckgo", "tavily", "keenable"):
        raise SourceError("needs_configuration", "Unknown WEB_SEARCH_PROVIDER")
    return chosen


def _extractable_lead(source_id, url):
    """Avoid spending a follow-up slot on index pages or unrelated resources."""
    parsed = urlsplit(url)
    if source_id == "v2ex":
        return bool(re.fullmatch(r"/t/[0-9]+/?", parsed.path))
    if source_id == "wechat":
        return (parsed.path == "/s" and bool(parsed.query)) or bool(
            re.fullmatch(r"/s/[\w-]+/?", parsed.path)
        )
    if source_id == "xiaohongshu":
        host = parsed.hostname or ""
        return (
            host == "xhslink.com"
            or host.endswith(".xhslink.com")
            or matches_resource(source_id, url, url)
        )
    return True


def _followup_site(source_id, request):
    if source_id == "web" and str(request.get("id", "")).startswith("derived-"):
        query = (request.get("query") or "").strip()
        match = re.match(r"site:([a-z0-9.-]+)\s", query, re.IGNORECASE)
        if match:
            return match[1].casefold().rstrip(".")
    return None


def _within_site(host, site):
    host = host.casefold().rstrip(".")
    return host == site or host.endswith("." + site)


def search(client, source_id, request, cp, *, include_lead=None):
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
    if provider == "keenable":
        # Only the approved query (including any catalog site restriction) goes
        # to discovery. Neither returned summaries nor snippets are originals.
        endpoint = "https://api.keenable.ai/v1/search/public"
        response = client.response(
            endpoint,
            content=json.dumps(
                {"query": query, "max_results": 10 if source_id == "web" else 5}
            ).encode(),
            headers={
                "Content-Type": "application/json",
                "X-Keenable-Title": "Need2Code",
            },
            accepts=lambda target: target == endpoint,
        )
        payload = response.json()
        raw = payload.get("results") if isinstance(payload, dict) else None
    elif provider == "tavily":
        if not client.tavily_key:
            raise SourceError("needs_configuration", "Tavily API key is not configured")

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
    # A provider may treat a site operator as ordinary text. Keep narrowed
    # follow-ups on the selected DNS name or one of its subdomains.
    site = _followup_site(source_id, request)
    candidates, seen = [], set()
    for row in rows(raw)[:50]:
        try:
            parsed = parse_public_url(row.get("url"))
        except SourceError:
            continue
        url = str(parsed)
        if not accepts_url(source_id, url) or url in seen:
            continue
        if site and not _within_site(parsed.host, site):
            continue
        # Keep rejected IP literals out of the batch of follow-up proposals.
        # Hostnames still require pinned public DNS checks at collection time.
        try:
            address = ipaddress.ip_address(parsed.host)
        except ValueError:
            pass
        else:
            if not public_address(str(address)):
                continue
        if not _extractable_lead(source_id, url):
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
    if source_id == "web":
        # Operator filters can only remove validated results from this receipt.
        # Filtering before truncation keeps the same provider and output budgets.
        if include_lead is not None:
            candidates = [c for c in candidates if include_lead(c)]
        candidates = ranked_leads(request, candidates)
        if provider == "keenable":
            candidates = candidates[:5]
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


_ACCESS_GATE = re.compile(
    r"正在进行安全检测[\s.。…]*(?:为保障您的访问安全|请稍候|请耐心等待)|"
    r"系统正在检测当前网络环境.{0,50}请耐心等待|"
    r"完成验证后(?:即可|方可|才能)?继续访问|请先完成(?:人机|身份)验证|请拖动滑块|"
    r"(?:请先|需要|立即)?登录后(?:方可|才可|即可|才能)(?:查看|阅读|访问)|"
    r"请先登录(?:后)?(?:查看|阅读|访问)|"
    r"(?:sign in|log in) to (?:continue|read|access|view)|checking your browser|"
    r"verify (?:that )?you(?:'re| are) (?:a )?human",
    re.IGNORECASE,
)
_SCRIPT_SHELL = re.compile(
    r"(?:enable|requires?|turn on) javascript (?:to|in order|for)|"
    r"doesn.t work properly without javascript enabled|"
    r"(?:请|需要)(?:开启|启用|打开)\s*javascript",
    re.IGNORECASE,
)
_MENU = re.compile(
    r"(?:首页|产品中心|关于我们|联系我们|合作咨询|关注我们|合作伙伴|返回顶部|"
    r"加入我们|版权所有|登录|注册|加载中|请稍候|点击进入|返回首页|"
    r"home|about us|contact us|follow us|sign in|log in|loading|please wait)"
    r"[\s|·/.\-…]*",
    re.IGNORECASE,
)


def _empty_page_reason(content):
    """Detect shells and encoding failures, without a minimum article length."""
    sample = content[:8000]
    broken = sample.count("\ufffd")
    if broken >= 3 and broken * 40 >= len(sample):
        return "Unreadable page encoding"
    if len(content) <= 1200:
        if _SCRIPT_SHELL.search(content):
            return "Script-dependent page returned no readable body"
        # Inspect stripped link labels only for detecting navigation. Originals
        # that pass are stored unchanged, including punctuation and offsets.
        labels = re.sub(r"\[([^\]\n]{1,80})\]\([^()\n]{0,400}\)", r"\1 ", content)
        if not _MENU.sub("", labels).strip():
            return "Navigation only, no original body"
    return None


def page(client, source_id, request):
    if request["kind"] == "replies":
        raise SourceError(
            "unsupported", "Generic HTML does not establish reply identities"
        )
    url = str(parse_public_url(request["url"]))
    pinned_identity = None
    site = _followup_site(source_id, request)

    def accepts(target):
        if site and not _within_site(parse_public_url(target).host, site):
            return False
        return accepts_url(source_id, target) and matches_resource(
            source_id, url, target
        )

    if site and not accepts(url):
        raise SourceError("blocked", "Page is outside the selected site")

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
    if isinstance(content, str) and len(content) <= 1600:
        gate = string(title)[:256] + "\n" + content
        if _ACCESS_GATE.search(gate) or content.strip().casefold() in {
            "请先登录",
            "登录",
            "登录后查看",
            "去验证",
            "log in",
            "sign in",
        }:
            raise SourceError("blocked", "Page requires login or verification")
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
    if source_id == "web" and (reason := _empty_page_reason(content)):
        return collected(
            [],
            {"body": "unavailable", "replies": "unknown", "scope": reason},
            warnings=[reason],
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
