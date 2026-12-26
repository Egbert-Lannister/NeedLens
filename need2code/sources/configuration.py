"""Shared source configuration for research and project discovery."""

import os
from typing import Any

from need2code.credentials import source_secret
from need2code.research.persistence import ResearchError

from . import deep, public_dns
from .catalog import source_catalog
from .transport import SourceError
from .web import search_provider


def discovery_notice():
    """Describe third-party routing without reading credentials or making requests."""
    try:
        search = search_provider()
    except SourceError:
        search = None
    return {"keenable": search == "keenable", "google_dns": public_dns.enabled()}


def collector(owner, cancelled=lambda: False, source_id=None, kind=None):
    native_search = {"github", "hackernews", "stackoverflow", "reddit", "youtube"}
    native_detail = native_search | {
        "v2ex",
        "discourse",
        "rss",
        "appstore",
        "googleplay",
        "producthunt",
        "g2",
        "capterra",
        "chromestore",
    }
    browser = {
        source["id"] for source in source_catalog() if source["auth"] == "browser"
    }
    search = kind != "extract" and kind != "replies" and source_id not in native_search
    if source_id == "zhihu" and (
        os.environ.get("ZHIHU_ACCESS_SECRET") or os.environ.get("ZHIHU_OPENAPI_SECRET")
    ):
        search = False
    scrape = kind != "discover" and source_id not in native_detail | browser
    return deep.NativeCollector(
        cancelled=cancelled,
        v2ex_token=os.environ.get("V2EX_TOKEN"),
        stackexchange_key=os.environ.get("STACKEXCHANGE_KEY"),
        reddit_access_approved=os.environ.get("REDDIT_API_ACCESS_APPROVED") == "true",
        reddit_token=os.environ.get("REDDIT_ACCESS_TOKEN"),
        reddit_user_agent=os.environ.get("REDDIT_USER_AGENT"),
        github_token=source_secret(owner, "githubToken", "GITHUB_TOKEN")
        if source_id in (None, "github")
        else None,
        tavily_key=source_secret(owner, "tavilyApiKey", "TAVILY_API_KEY")
        if search and search_provider() == "tavily"
        else None,
        firecrawl_key=source_secret(owner, "firecrawlApiKey", "FIRECRAWL_API_KEY")
        if scrape and os.environ.get("WEB_SCRAPE_PROVIDER") == "firecrawl"
        else None,
    )


def status(owner):
    def secret(field, environment):
        return (
            source_secret(owner, field, environment)
            if owner is not None
            else os.environ.get(environment)
        )

    result: dict[str, Any] = {
        "web_search_configured": False,
        "web_search_provider": None,
        "web_scrape_configured": False,
        "web_scrape_provider": None,
        "tavily_configured": False,
        "firecrawl_configured": False,
        "github_token_configured": False,
    }
    try:
        search = search_provider()
        scrape = os.environ.get("WEB_SCRAPE_PROVIDER", "auto").strip().lower()
        if scrape in ("auto", ""):
            scrape = "crawl4ai" if os.environ.get("CRAWL4AI_URL") else "builtin"
        result.update(
            web_search_provider=search,
            web_scrape_provider=scrape,
            tavily_configured=bool(secret("tavilyApiKey", "TAVILY_API_KEY")),
            firecrawl_configured=bool(secret("firecrawlApiKey", "FIRECRAWL_API_KEY")),
            github_token_configured=bool(
                secret("githubToken", "GITHUB_TOKEN") if owner is not None else False
            ),
        )
        result["web_search_configured"] = (
            search in {"duckduckgo", "keenable"}
            or search == "searxng"
            and bool(os.environ.get("SEARXNG_URL"))
            or search == "tavily"
            and result["tavily_configured"]
        )
        result["web_scrape_configured"] = (
            scrape in ("builtin", "native", "python")
            or scrape == "crawl4ai"
            and bool(os.environ.get("CRAWL4AI_URL"))
            or scrape == "firecrawl"
            and result["firecrawl_configured"]
        )
    except SourceError as exc:
        result["error"] = str(exc)
    except ResearchError as exc:
        result["error"] = exc.code
    return result
