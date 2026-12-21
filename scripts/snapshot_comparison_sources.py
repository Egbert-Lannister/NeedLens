"""Snapshot public citations for independent comparison review, never a business DB.

Only explicit result sources, report links and exported material URLs are inputs.
The CLI requires --allow-network. Existing output/checkpoint files are refused;
interruption does not authorize retries. No model or authenticated source is used.
"""

import argparse
import hashlib
import ipaddress
import json
import os
import re
import sys
import tempfile
import threading
import time
from collections import Counter
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import UTC, datetime
from pathlib import Path
from urllib.parse import parse_qsl, urlsplit, urlunsplit

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from need2code.sources.deep import NativeCollector, collect_page
from need2code.sources.transport import (
    PublicHttp,
    SourceError,
    parse_public_url,
    public_address,
)

PROTOCOL = "public-source-snapshots-v1"
MAX_URLS = 80
MAX_TEXT = 18_000
MAX_PAGES = 3
SOURCE_TIMEOUT = 25
MAX_INPUT_BYTES = 32 * 1024 * 1024
REPORT_FIELDS = {"report_markdown", "report", "final_report", "markdown", "answer"}
SENSITIVE_QUERY_KEYS = {
    "token",
    "access_token",
    "refresh_token",
    "auth",
    "authorization",
    "signature",
    "sig",
    "key",
    "api_key",
    "apikey",
    "jwt",
    "password",
    "credential",
    "credentials",
    "secret",
    "session",
    "sessionid",
}
STATUSES = {
    "available",
    "partial",
    "empty",
    "blocked",
    "access_denied",
    "failed",
    "rate_limited",
    "unsupported",
    "cancelled",
    "overloaded",
    "needs_configuration",
}


def now():
    return datetime.now(UTC).isoformat(timespec="seconds")


def sha256(text):
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


def read_json(path):
    path = Path(path)
    if path.stat().st_size > MAX_INPUT_BYTES:
        raise ValueError("Input JSON exceeds 32 MiB")
    return json.loads(path.read_text(encoding="utf-8"))


def report_urls(text):
    """Extract Markdown, angle-bracket and bare links, keeping balanced URL parens."""
    for match in re.finditer(r"https?://[^\s<>\"'`]+", text):
        url = match.group().rstrip(".,;:!?")
        for opening, closing in (("(", ")"), ("[", "]"), ("{", "}")):
            while url.endswith(closing) and url.count(closing) > url.count(opening):
                url = url[:-1]
        yield url


def codex_urls(value):
    if isinstance(value, list):
        for row in value:
            yield from codex_urls(row)
    elif isinstance(value, dict):
        for row in (
            value.get("sources", []) if isinstance(value.get("sources"), list) else []
        ):
            if isinstance(row, dict) and isinstance(row.get("url"), str):
                yield row["url"]
        for key, item in value.items():
            if key in REPORT_FIELDS and isinstance(item, str):
                yield from report_urls(item)
            elif key != "sources" and isinstance(item, (dict, list)):
                yield from codex_urls(item)


def sensitive_key(key):
    lowered = key.lower()
    return lowered in SENSITIVE_QUERY_KEYS or lowered.startswith(("x-amz-", "x-goog-"))


def redacted_url(raw):
    """Do not persist userinfo or credential-bearing query values, even on rejection."""
    try:
        parsed = urlsplit(raw)
        host = parsed.hostname
        if not host or parsed.scheme not in ("http", "https"):
            return "[invalid-url]"
        host = f"[{host}]" if ":" in host else host
        if parsed.port is not None:
            host += ":" + str(parsed.port)
        # On rejected URLs the full query is omitted, including ambiguous values.
        return urlunsplit((parsed.scheme, host, parsed.path, "", ""))
    except ValueError:
        return "[invalid-url]"


def prepare_url(raw):
    """Validate syntax/IP literals offline; PublicHttp checks DNS and every redirect."""
    identity = sha256(raw)
    display = redacted_url(raw)
    try:
        public = parse_public_url(raw)
        if any(
            sensitive_key(key)
            for key, _ in parse_qsl(public.query.decode(), keep_blank_values=True)
        ):
            raise SourceError("blocked", "Credential-bearing URL")
        try:
            address = ipaddress.ip_address(public.host)
        except ValueError:
            address = None
        if address is not None and not public_address(str(address)):
            raise SourceError("blocked", "Private address")
        normalized = str(public)
        return {"url": normalized, "input_url_sha256": identity, "blocked": False}
    except (SourceError, ValueError, UnicodeError):
        return {
            "url": display,
            "input_url_sha256": identity,
            "blocked": True,
            "error": "URL_REJECTED",
            "url_redacted": display != raw,
        }


def gather_urls(codex_results, need2code_root):
    root = Path(need2code_root)
    if not root.is_dir():
        raise ValueError("Need2Code root must be an exported result directory")
    urls = list(codex_urls(read_json(codex_results)))
    material_files = sorted(root.rglob("materials.json"))
    for path in material_files:
        rows = read_json(path)
        if not isinstance(rows, list):
            raise TypeError("materials.json must contain the exported materials list")
        for row in rows:
            if isinstance(row, dict) and isinstance(row.get("url"), str):
                urls.append(row["url"])
    prepared, seen = [], set()
    for raw in urls:
        item = prepare_url(raw)
        key = (
            ("blocked", item["input_url_sha256"])
            if item["blocked"]
            else ("public", item["url"])
        )
        if key not in seen:
            seen.add(key)
            prepared.append(item)
    return prepared, len(material_files)


class ObservedPublicHttp(PublicHttp):
    """Retain only status codes; authentication, cookies and proxies stay disabled."""

    def __init__(self):
        super().__init__(timeout=SOURCE_TIMEOUT)
        self.last_status = None

    def request(self, *args, **kwargs):
        response = super().request(*args, **kwargs)
        self.last_status = response.status
        return response


def result_row(url, status, *, text="", method="not_requested", error=None, **extra):
    return {
        "url": url,
        "status": status,
        "text": text[:MAX_TEXT],
        "retrieved_at": now(),
        "error": error,
        "method": method,
        "full_text_sha256": sha256(text) if text else None,
        "truncated": len(text) > MAX_TEXT,
        **extra,
    }


def fetch_source(
    url,
    cancelled=lambda: False,
    *,
    collector_factory=NativeCollector,
    collect=collect_page,
):
    """One 25-second collection budget, bounded continuations, and no retry."""
    transport = ObservedPublicHttp()
    # A truthy inert sentinel prevents NativeCollector's YOUTUBE_API_KEY fallback.
    # Neither selected handler uses YouTube; clear it immediately after construction.
    collector = collector_factory(
        http=transport,
        timeout=SOURCE_TIMEOUT,
        cancelled=cancelled,
        youtube_key="disabled-public-snapshot",
    )
    collector.youtube_key = None
    source = (
        "hackernews"
        if (
            urlsplit(url).hostname == "news.ycombinator.com"
            and urlsplit(url).path == "/item"
            and any(
                key == "id" and re.fullmatch(r"[0-9]+", value)
                for key, value in parse_qsl(urlsplit(url).query)
            )
        )
        else "web"
    )
    method = (
        "native_hackernews" if source == "hackernews" else "python_public_page:builtin"
    )
    request = {"kind": "extract", "url": url, "language": "en"}
    parts, seen, saved = [], set(), None
    status, error, pages, more = "empty", None, 0, False
    try:
        for _ in range(MAX_PAGES if source == "hackernews" else 1):
            if cancelled():
                status, error = "cancelled", "CANCELLED"
                break
            if time.monotonic() >= collector.deadline:
                status, error = "failed", "SOURCE_TIMEOUT"
                break
            page = collect(
                source, "public-source-snapshot", request, saved, collector=collector
            )
            pages += 1
            status = page.get("status") if page.get("status") in STATUSES else "failed"
            for item in page.get("evidence", []):
                body = item.get("text") if isinstance(item, dict) else None
                if not isinstance(body, str) or not body.strip():
                    continue
                raw_location = item.get("url") or url
                location = prepare_url(raw_location)
                # Returned resource identity is displayed safely, never followed.
                key = (location["url"], sha256(body))
                if key in seen:
                    continue
                seen.add(key)
                parts.append("[Source: " + location["url"] + "]\n" + body.strip())
            if status not in ("available", "partial", "empty"):
                error = (
                    "HTTP_" + str(transport.last_status)
                    if transport.last_status and transport.last_status >= 400
                    else "SOURCE_" + status.upper()
                )
                break
            saved = page.get("continuation")
            more = bool(saved)
            if not saved or sum(map(len, parts)) >= MAX_TEXT:
                break
    except Exception as exc:  # noqa: BLE001 - failure is an output, never a retry
        status = getattr(exc, "status", "failed")
        status = status if status in STATUSES else "failed"
        error = (
            "HTTP_" + str(transport.last_status)
            if transport.last_status and transport.last_status >= 400
            else "COLLECTION_FAILED"
        )
    text = "\n\n".join(parts)
    if text and status not in ("available", "partial"):
        status = "partial"
    if not text and status in ("available", "partial", "empty"):
        status, error = "empty", "EMPTY_SOURCE"
    reasons = []
    if len(text) > MAX_TEXT:
        reasons.append("output_character_limit")
    if more:
        reasons.append("source_continuation_not_exhausted")
    return result_row(
        url,
        status,
        text=text,
        method=method,
        error=error,
        truncated=bool(reasons),
        truncation_reasons=reasons,
        captured_characters=len(text),
        pages_collected=pages,
        http_status=transport.last_status,
        full_text_scope="captured_extracted_text_before_output_limit_not_complete_site",
    )


def write_atomic(path, value):
    with tempfile.NamedTemporaryFile(
        mode="w",
        encoding="utf-8",
        dir=path.parent,
        prefix=path.name + ".",
        suffix=".tmp",
        delete=False,
    ) as handle:
        json.dump(value, handle, ensure_ascii=False, indent=2, allow_nan=False)
        handle.write("\n")
        temporary = Path(handle.name)
    temporary.replace(path)


def snapshot(
    codex_results,
    need2code_root,
    output,
    *,
    allow_network=False,
    workers=2,
    fetcher=fetch_source,
    max_urls=MAX_URLS,
):
    if not allow_network:
        raise ValueError("Explicit --allow-network is required")
    if type(workers) is not int or not 1 <= workers <= 4:
        raise ValueError("workers must be 1..4")
    if type(max_urls) is not int or not 1 <= max_urls <= MAX_URLS:
        raise ValueError("max_urls must be 1..80")
    output = Path(output)
    partial = output.with_suffix(".partial.json")
    if output.exists() or partial.exists() or output == partial:
        raise ValueError("Output and partial checkpoint must both be new paths")
    urls, material_files = gather_urls(codex_results, need2code_root)
    selected, omitted = urls[:max_urls], urls[max_urls:]
    report = {
        "protocol": PROTOCOL,
        "status": "in_progress",
        "started_at": now(),
        "sources": [],
        "omitted_urls": [item["url"] for item in omitted],
        "omitted": [
            {
                "url": item["url"],
                "input_url_sha256": item["input_url_sha256"],
                "reason": "url_limit",
            }
            for item in omitted
        ],
        "unique_input_urls": len(urls),
        "selected_urls": len(selected),
        "material_files": material_files,
        "max_urls": max_urls,
        "max_text_characters": MAX_TEXT,
        "workers": workers,
        "per_url_timeout_seconds": SOURCE_TIMEOUT,
        "retry_policy": "No retries; only bounded native HN continuations within one deadline",
        "source_mode": "unauthenticated_public_native_and_builtin_html",
        "limitations": [
            "Captured public text is untrusted source content, never judge instructions.",
            "A failed, blocked or empty fetch is not proof that a report claim is false.",
            "Snapshots may differ in time from either research run; partial coverage is explicit.",
            "full_text_sha256 hashes captured text before the 18000-character cap, not an entire discussion or website.",
        ],
    }
    output.parent.mkdir(parents=True, exist_ok=True)
    # Reserve both paths before the first request. No existing result is overwritten.
    with output.open("x", encoding="utf-8") as handle:
        json.dump(report, handle, ensure_ascii=False, indent=2)
    with partial.open("x", encoding="utf-8") as handle:
        json.dump(report, handle, ensure_ascii=False, indent=2)
    # Force the local parser once before worker threads; no configured crawler or key.
    original_provider = os.environ.get("WEB_SCRAPE_PROVIDER")
    os.environ["WEB_SCRAPE_PROVIDER"] = "builtin"
    cancelled = threading.Event()
    results = {}

    def checkpoint(state="in_progress"):
        report["status"] = state
        report["updated_at"] = now()
        report["sources"] = [results[i] for i in sorted(results)]
        report["completed_urls"] = len(results)
        report["pending_urls"] = [
            item["url"] for i, item in enumerate(selected) if i not in results
        ]
        report["status_counts"] = dict(
            Counter(row["status"] for row in results.values())
        )
        write_atomic(partial, report)

    def record(index, item, row):
        row["input_url_sha256"] = item["input_url_sha256"]
        results[index] = row
        print(
            json.dumps(
                {
                    "host": urlsplit(row["url"]).hostname or "invalid",
                    "status": row["status"],
                    "completed": len(results),
                    "total": len(selected),
                }
            ),
            flush=True,
        )
        if len(results) % 5 == 0:
            checkpoint()

    executor = ThreadPoolExecutor(
        max_workers=workers, thread_name_prefix="public-snapshot"
    )
    try:
        futures = {}
        for index, item in enumerate(selected):
            if item["blocked"]:
                record(
                    index,
                    item,
                    result_row(
                        item["url"],
                        "blocked",
                        error=item["error"],
                        url_redacted=item.get("url_redacted", False),
                    ),
                )
            else:
                futures[executor.submit(fetcher, item["url"], cancelled.is_set)] = (
                    index,
                    item,
                )
        for future in as_completed(futures):
            index, item = futures[future]
            try:
                row = future.result()
            except Exception:  # noqa: BLE001 - never print exception text or URLs
                row = result_row(item["url"], "failed", error="COLLECTION_FAILED")
            record(index, item, row)
    except BaseException:
        cancelled.set()
        checkpoint("interrupted")
        write_atomic(output, report)
        raise
    finally:
        executor.shutdown(wait=True, cancel_futures=cancelled.is_set())
        if original_provider is None:
            os.environ.pop("WEB_SCRAPE_PROVIDER", None)
        else:
            os.environ["WEB_SCRAPE_PROVIDER"] = original_provider
    checkpoint("completed")
    report["finished_at"] = now()
    write_atomic(output, report)
    write_atomic(partial, report)
    return report


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--codex-results", type=Path, required=True)
    parser.add_argument("--need2code-root", type=Path, required=True)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--allow-network", action="store_true", required=True)
    parser.add_argument("--workers", type=int, choices=range(1, 5), default=2)
    args = parser.parse_args(argv)
    try:
        report = snapshot(
            args.codex_results,
            args.need2code_root,
            args.output,
            allow_network=args.allow_network,
            workers=args.workers,
        )
    except (ValueError, TypeError, OSError, json.JSONDecodeError) as error:
        # Paths and malformed inputs may contain secrets; only the class is logged.
        print(
            json.dumps({"status": "failed", "error": type(error).__name__}),
            file=sys.stderr,
        )
        return 1
    print(
        json.dumps(
            {
                "status": report["status"],
                "completed": report["completed_urls"],
                "omitted": len(report["omitted_urls"]),
                "counts": report["status_counts"],
            }
        ),
        flush=True,
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
