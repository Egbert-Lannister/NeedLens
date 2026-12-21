"""Public citation snapshot tests without network, models or business databases."""

import importlib.util
import json
import subprocess
import sys
import time
from pathlib import Path

import pytest

SCRIPT = (
    Path(__file__).resolve().parents[1] / "scripts" / "snapshot_comparison_sources.py"
)
spec = importlib.util.spec_from_file_location("comparison_snapshot", SCRIPT)
snapshot = importlib.util.module_from_spec(spec)
spec.loader.exec_module(snapshot)


def inputs(tmp_path, urls=()):
    codex = tmp_path / "codex.json"
    codex.write_text(
        json.dumps(
            {
                "protocol": "open-web-research-results-v1",
                "cases": [
                    {"sources": [{"url": url} for url in urls], "report_markdown": ""}
                ],
            }
        ),
        encoding="utf-8",
    )
    materials = tmp_path / "need2code"
    materials.mkdir()
    return codex, materials


def test_enumeration_deduplicates_sources_report_links_and_materials(tmp_path):
    codex, materials = inputs(tmp_path, ["https://example.com/a#one"])
    data = json.loads(codex.read_text())
    data["cases"][0]["report_markdown"] = (
        "[A](https://example.com/a#two) [B](https://example.com/a_(b)) <https://news.ycombinator.com/item?id=42>"
    )
    data["cases"][0]["sources"][0]["excerpt"] = (
        "Unrelated https://not-a-citation.example/"
    )
    codex.write_text(json.dumps(data), encoding="utf-8")
    child = materials / "case-a"
    child.mkdir()
    (child / "materials.json").write_text(
        json.dumps(
            [
                {"url": "https://example.com/a"},
                {"url": "https://example.com/c"},
                {"url": None},
            ]
        ),
        encoding="utf-8",
    )
    rows, count = snapshot.gather_urls(codex, materials)
    assert count == 1
    assert [row["url"] for row in rows] == [
        "https://example.com/a",
        "https://example.com/a_(b)",
        "https://news.ycombinator.com/item?id=42",
        "https://example.com/c",
    ]


@pytest.mark.parametrize(
    "url",
    [
        "http://127.0.0.1/",
        "http://10.0.0.1/",
        "http://[::1]/",
        "http://[::ffff:127.0.0.1]/",
        "http://localhost/a",
        "http://app.internal/a",
        "https://user:supersecret@example.com/a",
        "https://example.com/a?api_key=supersecret",
        "https://example.com/a?X-Amz-Signature=supersecret",
        "file:///etc/passwd",
    ],
)
def test_private_and_credential_urls_are_blocked_without_leaking_secrets(url):
    row = snapshot.prepare_url(url)
    assert row["blocked"]
    assert "supersecret" not in json.dumps(row)


def test_public_identifiers_preserved_and_fragments_removed():
    row = snapshot.prepare_url("https://news.ycombinator.com/item?id=42#comment")
    assert not row["blocked"]
    assert row["url"] == "https://news.ycombinator.com/item?id=42"


def test_network_flag_existing_output_and_checkpoints_are_enforced(tmp_path):
    codex, materials = inputs(tmp_path, ["https://example.com/a"])
    output = tmp_path / "out.json"
    calls = []

    def fetcher(url, cancelled):
        calls.append(url)
        assert output.exists() and output.with_suffix(".partial.json").exists()
        return snapshot.result_row(url, "available", text="Public source.")

    with pytest.raises(ValueError, match="allow-network"):
        snapshot.snapshot(codex, materials, output, fetcher=fetcher)
    assert not output.exists() and not calls
    result = snapshot.snapshot(
        codex, materials, output, allow_network=True, fetcher=fetcher
    )
    assert result["status"] == "completed" and len(calls) == 1
    before = output.read_bytes()
    with pytest.raises(ValueError, match="new paths"):
        snapshot.snapshot(codex, materials, output, allow_network=True, fetcher=fetcher)
    assert output.read_bytes() == before and len(calls) == 1


def test_limit_failures_checkpoint_and_stdout_redaction(tmp_path, monkeypatch, capsys):
    urls = ["https://example.com/a?token=supersecret"] + [
        f"https://example.com/{i}" for i in range(7)
    ]
    codex, materials = inputs(tmp_path, urls)
    writes, calls = [], []
    write_atomic = snapshot.write_atomic

    def observed_write(path, report):
        writes.append((report["status"], report.get("completed_urls")))
        write_atomic(path, report)

    def fetcher(url, cancelled):
        calls.append(url)
        if url.endswith("/0"):
            raise RuntimeError("private body and supersecret")
        return snapshot.result_row(url, "empty", error="EMPTY_SOURCE")

    monkeypatch.setattr(snapshot, "write_atomic", observed_write)
    result = snapshot.snapshot(
        codex,
        materials,
        tmp_path / "out.json",
        allow_network=True,
        workers=1,
        fetcher=fetcher,
        max_urls=6,
    )
    assert len(result["sources"]) == 6 and len(calls) == 5
    assert len(result["omitted_urls"]) == 2
    assert ("in_progress", 5) in writes
    assert result["status_counts"] == {"blocked": 1, "failed": 1, "empty": 4}
    assert "supersecret" not in json.dumps(result)
    assert "private body" not in capsys.readouterr().out
    assert result["sources"][1]["error"] == "COLLECTION_FAILED"


class FakeCollector:
    def __init__(self, **kwargs):
        self.deadline = time.monotonic() + 25
        self.http = kwargs["http"]
        self.youtube_key = kwargs["youtube_key"]
        assert kwargs["timeout"] == 25
        assert not any(key.endswith("token") for key in kwargs)


def test_fetch_preserves_full_hash_and_explicit_truncation():
    body = "Public information. " * 1100

    def collect(source, owner, request, saved, *, collector):
        assert source == "web" and collector.youtube_key is None
        return {
            "status": "available",
            "evidence": [{"url": request["url"], "text": body}],
        }

    result = snapshot.fetch_source(
        "https://example.com/a", collector_factory=FakeCollector, collect=collect
    )
    full = "[Source: https://example.com/a]\n" + body.strip()
    assert len(result["text"]) == 18000 and result["truncated"]
    assert result["full_text_sha256"] == snapshot.sha256(full)
    assert result["truncation_reasons"] == ["output_character_limit"]


def test_hn_continuation_failure_retains_text_and_does_not_retry():
    calls = []

    def collect(source, owner, request, saved, *, collector):
        assert source == "hackernews"
        calls.append(saved)
        if saved is None:
            return {
                "status": "partial",
                "evidence": [{"url": request["url"], "text": "Opening post."}],
                "continuation": {"next": 1},
            }
        collector.http.last_status = 403
        return {
            "status": "access_denied",
            "error": "do not persist secret",
            "evidence": [],
        }

    result = snapshot.fetch_source(
        "https://news.ycombinator.com/item?id=42",
        collector_factory=FakeCollector,
        collect=collect,
    )
    assert len(calls) == 2
    assert result["status"] == "partial" and "Opening post." in result["text"]
    assert result["error"] == "HTTP_403" and result["http_status"] == 403
    assert (
        result["truncated"]
        and "source_continuation_not_exhausted" in result["truncation_reasons"]
    )
    assert "secret" not in json.dumps(result)


def test_hn_empty_root_follows_bounded_native_continuation():
    calls = []

    def collect(source, owner, request, saved, *, collector):
        calls.append(saved)
        if saved is None:
            return {"status": "empty", "evidence": [], "continuation": {"next": 1}}
        return {
            "status": "available",
            "evidence": [
                {"url": "https://news.ycombinator.com/item?id=43", "text": "A comment."}
            ],
        }

    result = snapshot.fetch_source(
        "https://news.ycombinator.com/item?id=42",
        collector_factory=FakeCollector,
        collect=collect,
    )
    assert len(calls) == 2 and result["status"] == "available"
    assert "item?id=43" in result["text"]


def test_cli_import_and_missing_flag_never_require_django_setup(tmp_path):
    result = subprocess.run(
        [
            sys.executable,
            str(SCRIPT),
            "--codex-results",
            "unused",
            "--need2code-root",
            "unused",
            "--output",
            str(tmp_path / "out.json"),
        ],
        capture_output=True,
        text=True,
        timeout=20,
        check=False,
    )
    assert result.returncode == 2
    assert "--allow-network" in result.stderr
    assert not (tmp_path / "out.json").exists()


def test_interruption_cancels_pending_work_and_retains_checkpoint(
    tmp_path, monkeypatch
):
    codex, materials = inputs(tmp_path, [f"https://example.com/{i}" for i in range(8)])
    output = tmp_path / "out.json"

    def fetcher(url, cancelled):
        deadline = time.monotonic() + 2
        while not cancelled() and time.monotonic() < deadline:
            time.sleep(0.005)
        assert cancelled()
        return snapshot.result_row(url, "cancelled", error="CANCELLED")

    def interrupted(futures):
        raise KeyboardInterrupt()

    monkeypatch.setattr(snapshot, "as_completed", interrupted)
    monkeypatch.setenv("WEB_SCRAPE_PROVIDER", "configured-provider-not-used")
    with pytest.raises(KeyboardInterrupt):
        snapshot.snapshot(codex, materials, output, allow_network=True, fetcher=fetcher)
    report = json.loads(output.read_text())
    assert report["status"] == "interrupted" and len(report["pending_urls"]) == 8
    assert snapshot.os.environ["WEB_SCRAPE_PROVIDER"] == "configured-provider-not-used"
