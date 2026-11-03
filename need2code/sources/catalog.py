import json
import re
from importlib.resources import files
from typing import Any
from urllib.parse import urlsplit


def source_catalog() -> list[dict[str, Any]]:
    return json.loads(files(__package__).joinpath("catalog.json").read_text("utf-8"))


def accepts_url(source_id, raw):
    source = next((s for s in source_catalog() if s["id"] == source_id), None)
    if not source:
        return False
    try:
        url = urlsplit(raw)
        host = (url.hostname or "").lower().rstrip(".")
        return (
            url.scheme in ("http", "https")
            and bool(host)
            and not url.username
            and not url.password
            and (
                not source["domains"]
                or any(host == d or host.endswith("." + d) for d in source["domains"])
            )
        )
    except ValueError:
        return False


def matches_resource(source_id, requested, actual):
    if not accepts_url(source_id, actual):
        return False
    before, after = urlsplit(requested), urlsplit(actual)
    if source_id in ("producthunt", "g2", "capterra", "chromestore"):
        # These pages have stable resource paths. A same-domain redirect to a
        # login page, another product or another launch is not the original.
        return (
            before.path.rstrip("/") == after.path.rstrip("/")
            and before.query == after.query
        )
    if source_id == "zhihu":
        for pattern in (r"/answer/(\d+)", r"/question/(\d+)", r"/p/(\d+)"):
            expected, resolved = (
                re.search(pattern, before.path),
                re.search(pattern, after.path),
            )
            if expected and (not resolved or expected.group(1) != resolved.group(1)):
                return False
    if source_id == "xiaohongshu":
        pattern = r"/(?:explore|discovery/item)/([a-f0-9]{24})"
        expected, resolved = (
            re.search(pattern, before.path, re.IGNORECASE),
            re.search(pattern, after.path, re.IGNORECASE),
        )
        return bool(
            resolved
            and (
                expected.group(1).lower() == resolved.group(1).lower()
                if expected
                else before.hostname == "xhslink.com"
                or (before.hostname or "").endswith(".xhslink.com")
            )
        )
    return True
