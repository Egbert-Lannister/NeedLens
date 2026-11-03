"""Public storefronts. Pagination never implies complete historical coverage."""

import json
import re
from pathlib import Path
from urllib.parse import parse_qs, urlencode, urlsplit

from need2code.parsers.table import parser_slot, run_worker

from .deep import collected, date, evidence, rows, string
from .transport import SourceError


def decode(mode, raw, **context):
    with parser_slot():
        encoded = json.dumps(
            {"mode": mode, "raw": raw.decode("utf-8"), **context}, ensure_ascii=False
        ).encode()
        if len(encoded) > 2_100_000:
            raise SourceError("blocked", "Source parser input limit exceeded")
        response = json.loads(
            run_worker(
                encoded,
                Path(__file__).parents[1] / "parsers" / "source_worker.py",
                output_limit=6_000_000,
            )
        )
        if "error" in response:
            raise SourceError(
                "blocked", "Unrecognized or resource-limited storefront response"
            )
        return response["result"]


def locale(request, fallback):
    country = request.get("region") or fallback or "us"
    if not re.fullmatch("[a-zA-Z]{2}", country):
        raise SourceError("unsupported", "A two-letter storefront region is required")
    return country.lower()


def apple_scope(url, app, country):
    parsed = urlsplit(url)
    return (
        parsed.scheme == "https"
        and parsed.netloc == "itunes.apple.com"
        and not parsed.query
        and not parsed.fragment
        and re.fullmatch(
            rf"/{country}/rss/customerreviews/(?:page=[1-9][0-9]*/)?id={app}/sortBy=mostRecent/(json|xml)",
            parsed.path,
        )
        is not None
    )


def appstore(client, request, cp):
    if request["kind"] == "discover":
        raise SourceError(
            "unsupported", "App Store deep collection requires a supplied app URL"
        )
    parsed = urlsplit(request["url"])
    match = re.search(r"/id([0-9]+)(?:/|$)", parsed.path)
    if not match:
        raise SourceError("unsupported", "Use an App Store app URL")
    app = match[1]
    country = locale(request, parsed.path.split("/")[1])
    scope = f"Public storefront {country}; RSS-visible reviews only, not all history or developer responses"
    root = f"app:{app}:{country}"
    if cp["phase"] == "body":
        data = client.json(
            f"https://itunes.apple.com/lookup?id={app}&country={country}"
        )
        records = rows(data.get("results"))
        if records and str(records[0].get("trackId")) != app:
            raise SourceError("blocked", "Apple returned a different app")
        row = records[0] if records else None
        items = (
            [
                evidence(
                    "appstore",
                    request,
                    string(row.get("description")),
                    externalId=root,
                    kind="product_description",
                    title=row.get("trackName"),
                    author=row.get("sellerName"),
                    market=country,
                    method="itunes_public_lookup",
                    metadata={
                        "marketVerified": True,
                        "storefront": country,
                        "updatedAt": date(row.get("currentVersionReleaseDate")),
                    },
                )
            ]
            if row
            else []
        )
        return collected(
            items,
            {
                "body": "complete" if row else "unavailable",
                "replies": "unknown",
                "scope": scope,
            },
            {**cp, "phase": "replies"},
        )
    target = (
        cp.get("next")
        or f"https://itunes.apple.com/{country}/rss/customerreviews/id={app}/sortBy=mostRecent/json"
    )
    if not apple_scope(target, app, country):
        raise SourceError(
            "access_denied", "Apple continuation left the selected app/storefront"
        )
    response = client.response(
        target, accepts=lambda url: apple_scope(url, app, country)
    )
    data = (
        response.json()
        if response.body.lstrip().startswith(b"{")
        else decode("apple_atom", response.body)
    )
    feed = data.get("feed")
    if not isinstance(feed, dict):
        raise SourceError("blocked", "Apple returned no recognizable review feed")
    entries = feed.get("entry", [])
    entries = rows(entries if isinstance(entries, list) else [entries])
    items = []
    for row in entries:
        rating = string(row.get("im:rating", {}).get("label"))
        if not rating:
            continue
        key = string(row.get("id", {}).get("label"))
        if not key or not re.fullmatch("[1-5]", rating):
            raise SourceError("failed", "Invalid Apple review identity/rating")
        body = "\n\n".join(
            filter(
                None,
                (
                    string(row.get("title", {}).get("label")),
                    string(row.get("content", {}).get("label")),
                ),
            )
        )
        items.append(
            evidence(
                "appstore",
                request,
                body,
                externalId=key,
                parentId=root,
                kind="review",
                author=row.get("author", {}).get("name", {}).get("label"),
                publishedAt=date(row.get("updated", {}).get("label")),
                rating=int(rating),
                market=country,
                method="apple_public_review_rss",
                metadata={
                    "storefront": country,
                    "marketVerified": True,
                    "adapterKind": "appstore_review",
                },
            )
        )
    links = feed.get("link", [])
    links = rows(links if isinstance(links, list) else [links])
    candidate = next(
        (
            string(row.get("attributes", {}).get("href"))
            for row in links
            if row.get("attributes", {}).get("rel") == "next"
        ),
        "",
    ).replace("http://", "https://", 1)
    if candidate and not apple_scope(candidate, app, country):
        raise SourceError(
            "access_denied", "Apple supplied an out-of-scope continuation"
        )
    seen = [*cp.get("seen", []), target]
    following = candidate if candidate not in seen else None
    count = cp.get("count", 0) + len(items)
    return collected(
        items,
        {
            "body": "unknown",
            "replies": "partial"
            if candidate
            else "complete_for_requested_scope"
            if count
            else "unknown",
            "scope": scope,
        },
        {**cp, "next": following, "seen": seen, "count": count} if following else None,
        ["Repeated feed link; traversal stopped without claiming completeness"]
        if candidate and not following
        else [],
    )


def googleplay(client, request, cp):
    if request["kind"] == "discover":
        raise SourceError(
            "unsupported", "Google Play deep collection requires a supplied app URL"
        )
    params = parse_qs(urlsplit(request["url"]).query)
    app = params.get("id", [""])[0]
    if not re.fullmatch(r"[A-Za-z0-9_.]+", app):
        raise SourceError("unsupported", "Use a Google Play URL with an app id")
    country, language = (
        locale(request, params.get("gl", ["us"])[0]),
        request["language"],
    )
    root = f"app:{app}:{country}"
    listing = "https://play.google.com/store/apps/details?" + urlencode(
        {"id": app, "hl": language, "gl": country}
    )
    scope = f"Public Google Play {country}/{language}; no locale substitution or completeness claim beyond returned pages"
    metadata = {"marketVerified": True, "lang": language, "country": country}
    if cp["phase"] == "body":
        data = decode(
            "play_detail", client.response(listing).body, app=app, url=listing
        )
        return collected(
            [
                evidence(
                    "googleplay",
                    request,
                    data["description"],
                    externalId=root,
                    kind="product_description",
                    title=data["title"],
                    market=country,
                    method="public_googleplay_scraper_python",
                    metadata={**metadata, "updatedAt": date(data.get("updated"))},
                )
            ],
            {"body": "complete", "replies": "unknown", "scope": scope},
            {**cp, "phase": "replies"},
        )
    token = cp.get("next")
    if token is not None and (not isinstance(token, str) or len(token) > 32768):
        raise SourceError("failed", "Invalid Google Play continuation")
    # Exact RPC shape used by the pinned Python parser, with JSON/form escaping
    # rather than interpolating an opaque pagination token into encoded JSON.
    args = [
        None,
        [
            2,
            2,
            [50] if token is None else [50, None, token],
            None,
            [None, None, None, None, None, None, None, None, None],
        ],
        [app, 7],
    ]
    body = urlencode(
        {
            "f.req": json.dumps(
                [
                    [
                        [
                            "oCPfdb",
                            json.dumps(args, separators=(",", ":")),
                            None,
                            "generic",
                        ]
                    ]
                ],
                separators=(",", ":"),
            )
            + "\n"
        }
    ).encode()
    target = "https://play.google.com/_/PlayStoreUi/data/batchexecute?" + urlencode(
        {"hl": language, "gl": country}
    )
    raw = client.response(
        target,
        content=body,
        headers={"Content-Type": "application/x-www-form-urlencoded"},
    ).body
    data = decode("play_reviews", raw)
    items = []
    for row in data["items"]:
        url = listing + "&" + urlencode({"reviewId": row["reviewId"]})
        items.append(
            evidence(
                "googleplay",
                request,
                row["content"],
                externalId=row["reviewId"],
                parentId=root,
                kind="review",
                url=url,
                author=row.get("userName"),
                publishedAt=row.get("at"),
                rating=row.get("score"),
                votes=row.get("thumbsUpCount"),
                market=country,
                method="public_googleplay_scraper_python",
                metadata={**metadata, "adapterKind": "googleplay_review"},
            )
        )
        if row.get("replyContent"):
            items.append(
                evidence(
                    "googleplay",
                    request,
                    row["replyContent"],
                    externalId=row["reviewId"] + ":developer",
                    parentId=row["reviewId"],
                    url=url,
                    author="App developer",
                    publishedAt=row.get("repliedAt"),
                    market=country,
                    method="public_googleplay_scraper_python",
                    metadata={**metadata, "speakerRole": "developer"},
                )
            )
    candidate = data["next"]
    seen = [*cp.get("seen", []), token]
    following = candidate if candidate and candidate not in seen else None
    count = cp.get("count", 0) + len(data["items"])
    return collected(
        items,
        {
            "body": "unknown",
            "replies": "partial"
            if candidate
            else "complete_for_requested_scope"
            if count
            else "unknown",
            "scope": scope,
        },
        {**cp, "next": following, "count": count, "seen": seen} if following else None,
        ["Repeated review token; traversal stopped"]
        if candidate and not following
        else [],
    )
