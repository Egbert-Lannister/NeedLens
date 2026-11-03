"""Source decoding only: no network, credentials or application state in this process."""

import json
import runpy
import sys
from datetime import UTC, datetime
from html.parser import HTMLParser
from pathlib import Path
from typing import Any
from urllib.parse import parse_qs, urljoin, urlsplit
from xml.etree import ElementTree


def parse(payload):
    mode, raw = payload["mode"], payload["raw"]
    if mode == "specialist_reviews":
        extract = runpy.run_path(str(Path(__file__).with_name("review_extract.py")))[
            "extract"
        ]
        return extract(payload["source"], raw)
    if mode == "ddg_search":
        if any(
            word in raw.lower()
            for word in (
                "anomaly.js",
                "anomaly-modal",
                "challenge-form",
                "verify you are human",
                "captcha",
            )
        ):
            raise ValueError("DuckDuckGo returned a challenge")

        class SearchParser(HTMLParser):
            def __init__(self):
                super().__init__(convert_charrefs=True)
                self.items, self.capture = [], None

            def handle_starttag(self, tag, attrs):
                attrs = dict(attrs)
                classes = (attrs.get("class") or "").split()
                if tag == "a" and "result__a" in classes:
                    href = urljoin("https://duckduckgo.com", attrs.get("href") or "")
                    parsed = urlsplit(href)
                    target = parse_qs(parsed.query).get("uddg", [href])[0]
                    if urlsplit(target).hostname not in (
                        "duckduckgo.com",
                        "html.duckduckgo.com",
                    ):
                        self.items.append({"url": target, "title": "", "content": ""})
                        self.capture = (tag, "title")
                elif self.items and "result__snippet" in classes:
                    self.capture = (tag, "content")

            def handle_data(self, value):
                if self.capture and self.items:
                    self.items[-1][self.capture[1]] += value

            def handle_endtag(self, tag):
                if self.capture and self.capture[0] == tag:
                    self.capture = None

        parser = SearchParser()
        parser.feed(raw)
        if not parser.items and not any(
            marker in raw.lower() for marker in ("no-results", "no results found")
        ):
            raise ValueError("Unrecognized DuckDuckGo result page")
        return parser.items[:20]
    if mode == "rss_feed":
        if "<!DOCTYPE" in raw.upper() or "<!ENTITY" in raw.upper():
            raise ValueError("Feed DTD/entities are unsupported")
        root = ElementTree.fromstring(raw)
        atom = "{http://www.w3.org/2005/Atom}"
        if root.tag == atom + "feed":
            items = [
                {
                    "id": row.findtext(atom + "id", ""),
                    "title": row.findtext(atom + "title", ""),
                    "url": next(
                        (
                            link.get("href", "")
                            for link in row.findall(atom + "link")
                            if link.get("rel", "alternate") == "alternate"
                        ),
                        "",
                    ),
                    "content": row.findtext(atom + "content")
                    or row.findtext(atom + "summary", ""),
                    "author": row.findtext(atom + "author/" + atom + "name"),
                    "publishedAt": row.findtext(atom + "published"),
                }
                for row in root.findall(atom + "entry")[:30]
            ]
            following = next(
                (
                    link.get("href")
                    for link in root.findall(atom + "link")
                    if link.get("rel") == "next"
                ),
                None,
            )
        elif root.tag == "rss" and root.find("channel") is not None:
            channel = root.find("channel")
            assert channel is not None
            items = [
                {
                    "id": row.findtext("guid", ""),
                    "title": row.findtext("title", ""),
                    "url": row.findtext("link", ""),
                    "content": row.findtext(
                        "{http://purl.org/rss/1.0/modules/content/}encoded"
                    )
                    or row.findtext("description", ""),
                    "author": row.findtext("author"),
                    "publishedAt": row.findtext("pubDate"),
                }
                for row in channel.findall("item")[:30]
            ]
            following = next(
                (
                    link.get("href")
                    for link in channel.findall(atom + "link")
                    if link.get("rel") == "next"
                ),
                None,
            )
        else:
            raise ValueError("Unrecognized RSS/Atom feed")
        return {"items": items, "next": following}
    if mode == "apple_atom":
        if "<!DOCTYPE" in raw.upper() or "<!ENTITY" in raw.upper():
            raise ValueError("Feed entities and DTDs are not supported")
        root = ElementTree.fromstring(raw)
        ns = {"a": "http://www.w3.org/2005/Atom", "im": "http://itunes.apple.com/rss"}
        if root.tag != "{http://www.w3.org/2005/Atom}feed":
            raise ValueError("Unrecognized Apple Atom feed")
        entries = []
        for row in root.findall("a:entry", ns):
            item: dict[str, Any] = {
                key: {"label": row.findtext(tag, "", ns)}
                for key, tag in (
                    ("id", "a:id"),
                    ("title", "a:title"),
                    ("content", "a:content"),
                    ("im:rating", "im:rating"),
                    ("updated", "a:updated"),
                )
            }
            item["author"] = {
                "name": {"label": row.findtext("a:author/a:name", "", ns)}
            }
            entries.append(item)
        return {
            "feed": {
                "entry": entries,
                "link": [
                    {"attributes": dict(row.attrib)}
                    for row in root.findall("a:link", ns)
                ],
            }
        }
    if mode == "play_detail":
        from google_play_scraper.features.app import parse_dom  # type: ignore[import-untyped]

        data = parse_dom(raw, payload["app"], payload["url"])
        if not data.get("title") or not data.get("description"):
            raise ValueError("Google Play did not return a recognizable listing")
        return {
            key: data.get(key) for key in ("title", "description", "updated", "appId")
        }
    if mode == "play_reviews":
        from google_play_scraper.constants.element import ElementSpecs  # type: ignore[import-untyped]
        from google_play_scraper.constants.regex import Regex  # type: ignore[import-untyped]

        # The public package's reviews() swallows transport/parse errors and may
        # loop. Decode exactly ONE supplied response and propagate any failure.
        envelope = json.loads(Regex.REVIEWS.findall(raw)[0])
        if envelope[0][1] != "oCPfdb":
            raise ValueError("Unexpected Google Play RPC response")
        data = json.loads(envelope[0][2])
        if not isinstance(data, list) or len(data) < 2 or not isinstance(data[0], list):
            raise ValueError("Unrecognized Google Play review page")
        token = data[-2][-1] if isinstance(data[-2], list) and data[-2] else None
        if token is not None and (not isinstance(token, str) or len(token) > 32768):
            raise ValueError("Unrecognized Google Play continuation token")
        if len(data[0]) > 50:
            raise ValueError("Google Play review page exceeds the requested window")
        result = []
        for row in data[0]:
            item = {
                key: spec.extract_content(row)
                for key, spec in ElementSpecs.Review.items()
                if key not in ("at", "repliedAt")
            }
            for key, path in (("at", (5, 0)), ("repliedAt", (7, 2, 0))):
                try:
                    value = row
                    for part in path:
                        value = value[part]
                    item[key] = (
                        datetime.fromtimestamp(value, UTC)
                        .isoformat(timespec="milliseconds")
                        .replace("+00:00", "Z")
                    )
                except (TypeError, IndexError):
                    item[key] = None
            if (
                not isinstance(item.get("reviewId"), str)
                or not item["reviewId"]
                or not isinstance(item.get("content"), str)
            ):
                raise ValueError("Google Play returned a malformed review identity")
            result.append(item)
        return {"items": result, "next": token}
    raise ValueError("Unknown source parser")


if __name__ == "__main__":
    try:
        guard = runpy.run_path(str(Path(__file__).with_name("table_worker.py")))[
            "constrain_memory"
        ]()
        raw = sys.stdin.buffer.read(2_100_001)
        if len(raw) > 2_100_000:
            raise ValueError("Source parser input limit exceeded")
        result = parse(json.loads(raw))
        output = json.dumps({"result": result}, ensure_ascii=False).encode()
        if len(output) > 6_000_000:
            raise ValueError("Source parser output limit exceeded")
        sys.stdout.buffer.write(output)
    except Exception as exc:  # noqa: BLE001 - bounded subprocess boundary
        sys.stdout.buffer.write(json.dumps({"error": str(exc)[:300]}).encode())
