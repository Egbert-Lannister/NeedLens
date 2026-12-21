"""Capture exactly the judge-v3 citation union, reusing saved public snapshots.

Independent analysis only: no research DB mutation, model call, or judge change.
New URLs use the existing public snapshotter in batches of at most 80, with two
workers. An explicit --allow-network and a new output directory are required.
"""

import argparse
import hashlib
import json
import sys
from collections import Counter
from copy import deepcopy
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from scripts import judge_live_product_comparison_v3 as judge
from scripts import snapshot_comparison_sources as capture

PROTOCOL = "confirmation-source-snapshots-v3"
BATCH_SIZE = 80
WORKERS = 2


def digest_file(path):
    return hashlib.sha256(Path(path).read_bytes()).hexdigest()


def write_new(path, value):
    with Path(path).open("x", encoding="utf-8", newline="\n") as stream:
        json.dump(value, stream, ensure_ascii=False, indent=2, allow_nan=False)
        stream.write("\n")


def input_files(manifest, need2code_root, codex_results, reuse_snapshots):
    files = [Path(manifest), Path(codex_results), Path(reuse_snapshots)]
    for result in sorted(Path(need2code_root).rglob("result.json")):
        files.append(result)
        files += [
            sibling
            for name in ("materials.json", "final_report.md")
            if (sibling := result.with_name(name)).exists()
        ]
    return [
        {"path": str(path.resolve()), "sha256": digest_file(path)}
        for path in dict.fromkeys(files)
    ]


def code_files():
    files = {
        Path(__file__),
        Path(judge.__file__),
        Path(judge.v2.__file__),
        Path(judge.legacy.__file__),
        Path(capture.__file__),
        ROOT / "need2code/research/http_tls.py",
        ROOT / "need2code/research/urls.py",
    }
    files.update(
        path
        for path in (ROOT / "need2code/sources").rglob("*")
        if path.is_file() and path.suffix in {".py", ".json"}
    )
    return [
        {"path": path.relative_to(ROOT).as_posix(), "sha256": digest_file(path)}
        for path in sorted(files)
    ]


def prepared_url(url):
    prepared = capture.prepare_url(url)
    # Do not persist credentials that the underlying snapshotter would redact.
    # Reject before creating output or making a request; the original reports
    # retain their own citation, but this public-capture artifact cannot expose it.
    if prepared["blocked"] and prepared.get("url_redacted"):
        raise ValueError("A citation URL cannot be safely retained")
    return prepared


def request_key(prepared):
    return (
        ("blocked", prepared["input_url_sha256"])
        if prepared["blocked"]
        else ("public", prepared["url"])
    )


def reuse_index(path):
    document = capture.read_json(path)
    if document.get("protocol") != capture.PROTOCOL or not isinstance(
        document.get("sources"), list
    ):
        raise ValueError("Reuse input must be a public-source-snapshots-v1 file")
    index = {}
    for row in document["sources"]:
        if (
            not isinstance(row, dict)
            or not isinstance(row.get("url"), str)
            or row.get("status") not in capture.STATUSES
            or not isinstance(row.get("retrieved_at"), str)
            or type(row.get("truncated")) is not bool
            or not isinstance(row.get("text"), str)
        ):
            raise ValueError("Reuse snapshot row lacks its capture metadata")
        key = request_key(prepared_url(row["url"]))
        if key in index:
            raise ValueError("Ambiguous duplicate URL in reuse snapshots")
        index[key] = row
    return index


def at_citation_url(row, citation_url):
    """Retain capture facts; explicitly record any harmless URL normalization."""
    result = deepcopy(row)
    if row["url"] != citation_url:
        result["snapshot_url"] = row["url"]
        result["snapshot_input_url_sha256"] = row.get("input_url_sha256")
        result["url"] = citation_url
        result["input_url_sha256"] = capture.sha256(citation_url)
    return result


def snapshot_confirmation(
    manifest,
    need2code_root,
    codex_results,
    reuse_snapshots,
    output_dir,
    *,
    allow_network=False,
    fetcher=None,
):
    if not allow_network:
        raise ValueError("Explicit --allow-network is required")
    output = Path(output_dir)
    if output.exists():
        raise ValueError("Output directory must be new")
    if not Path(need2code_root).is_dir():
        raise ValueError("Need2Code root must be an exported result directory")

    registered = judge.load_manifest(manifest)
    arms = judge.load_inputs(registered, need2code_root, codex_results)
    urls = judge.gather_source_urls(arms)
    previous = reuse_index(reuse_snapshots)
    sources, provenance, fresh = {}, {}, {}
    for url in urls:
        prepared = prepared_url(url)
        key = request_key(prepared)
        if key in previous:
            sources[url] = at_citation_url(previous[key], url)
            provenance[url] = {"kind": "reused", "snapshot_url": previous[key]["url"]}
        else:
            fresh.setdefault(key, []).append(url)
    groups = list(fresh.values())
    batches = [
        groups[start : start + BATCH_SIZE]
        for start in range(0, len(groups), BATCH_SIZE)
    ]
    inputs = input_files(manifest, need2code_root, codex_results, reuse_snapshots)
    codes = code_files()
    output.mkdir(parents=True, exist_ok=False)
    plan = {
        "protocol": PROTOCOL,
        "started_at": capture.now(),
        "experiment_id": registered.get("experiment_id"),
        "judge_protocol": judge.JUDGE_PROTOCOL,
        "judge_model": registered["judge"]["model"],
        "judge_endpoint": registered["judge"]["endpoint"],
        "judge_protocol_spec_sha256": registered["judge"]["protocol_spec_sha256"],
        "inputs": inputs,
        "code_files": codes,
        "citation_urls": urls,
        "citation_union_sha256": judge.legacy.digest(urls),
        "reused_urls": sorted(sources),
        "new_citation_urls": sorted(url for group in groups for url in group),
        "new_snapshot_target_count": len(groups),
        "workers_per_batch": WORKERS,
        "batch_limit": BATCH_SIZE,
        "batches": [
            {
                "index": index,
                "request_urls": [group[0] for group in batch],
                "citation_groups": batch,
            }
            for index, batch in enumerate(batches, 1)
        ],
        "retry_policy": "No refetch of reused failures, no retry or automatic restart of new batches",
        "reuse_policy": "Preserve original retrieval times, status, body and truncation; reuse is not a fresh verification",
    }
    write_new(output / "input-audit.json", plan)
    write_new(output / "reused-sources.json", [sources[url] for url in sorted(sources)])
    completed_batches = []
    try:
        for descriptor in plan["batches"]:
            directory = output / f"batch-{descriptor['index']:04d}"
            directory.mkdir()
            empty_materials = directory / "empty-materials"
            empty_materials.mkdir()
            batch_input = directory / "citation-input.json"
            write_new(
                batch_input,
                {"sources": [{"url": url} for url in descriptor["request_urls"]]},
            )
            batch_output = directory / "public-snapshots.json"
            kwargs = {"fetcher": fetcher} if fetcher is not None else {}
            result = capture.snapshot(
                batch_input,
                empty_materials,
                batch_output,
                allow_network=True,
                workers=WORKERS,
                max_urls=BATCH_SIZE,
                **kwargs,
            )
            if (
                result.get("status") != "completed"
                or result.get("omitted_urls")
                or result.get("omitted")
            ):
                raise ValueError("Batch is incomplete or omitted requested URLs")
            by_hash = {row["input_url_sha256"]: row for row in result["sources"]}
            expected = {capture.sha256(url) for url in descriptor["request_urls"]}
            if len(by_hash) != len(result["sources"]) or set(by_hash) != expected:
                raise ValueError(
                    "Batch result does not cover the exact requested URL set"
                )
            if any(
                by_hash[capture.sha256(url)]["url"] != prepared_url(url)["url"]
                for url in descriptor["request_urls"]
            ):
                raise ValueError("Batch result changed a requested source identity")
            for group in descriptor["citation_groups"]:
                row = by_hash[capture.sha256(group[0])]
                for url in group:
                    sources[url] = at_citation_url(row, url)
                    provenance[url] = {
                        "kind": "new",
                        "batch": descriptor["index"],
                        "snapshot_url": row["url"],
                    }
            completed_batches.append(
                {
                    **descriptor,
                    "input_sha256": digest_file(batch_input),
                    "output_sha256": digest_file(batch_output),
                    "status_counts": result["status_counts"],
                    "started_at": result["started_at"],
                    "finished_at": result["finished_at"],
                }
            )
        if set(sources) != set(urls):
            raise ValueError("Merged snapshots do not cover the judge citation union")
        if any(digest_file(row["path"]) != row["sha256"] for row in inputs):
            raise ValueError("An input changed during source capture")
        if code_files() != codes:
            raise ValueError("Code changed during source capture")
        report = {
            "protocol": capture.PROTOCOL,
            "preparation_protocol": PROTOCOL,
            "status": "completed",
            "started_at": plan["started_at"],
            "finished_at": capture.now(),
            "sources": [sources[url] for url in urls],
            "source_provenance": provenance,
            "unique_input_urls": len(urls),
            "completed_urls": len(sources),
            "reused_urls": len(plan["reused_urls"]),
            "new_citation_urls": len(plan["new_citation_urls"]),
            "omitted_urls": [],
            "omitted": [],
            "pending_urls": [],
            "status_counts": dict(Counter(row["status"] for row in sources.values())),
            "citation_union_sha256": plan["citation_union_sha256"],
            "input_audit_sha256": digest_file(output / "input-audit.json"),
            "batches": completed_batches,
        }
        write_new(output / "public-snapshots.json", report)
        return report
    except BaseException as error:
        write_new(
            output / "incomplete.json",
            {
                "protocol": PROTOCOL,
                "status": "interrupted"
                if isinstance(error, (KeyboardInterrupt, SystemExit))
                else "failed",
                "error_class": type(error).__name__,
                "completed_batches": completed_batches,
                "sources": [sources[url] for url in urls if url in sources],
                "pending_urls": [url for url in urls if url not in sources],
                "note": "Any started batch retains its own partial checkpoint; no final merged result was created.",
            },
        )
        raise


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    for name in (
        "manifest",
        "need2code-root",
        "codex-results",
        "reuse-snapshots",
        "output-dir",
    ):
        parser.add_argument("--" + name, type=Path, required=True)
    parser.add_argument("--allow-network", action="store_true")
    args = parser.parse_args(argv)
    try:
        result = snapshot_confirmation(**vars(args))
    except (ValueError, TypeError, OSError, KeyError, judge.JudgeError) as error:
        print(
            json.dumps({"status": "failed", "error": type(error).__name__}),
            file=sys.stderr,
        )
        return 1
    print(
        json.dumps(
            {
                key: result[key]
                for key in (
                    "status",
                    "completed_urls",
                    "reused_urls",
                    "new_citation_urls",
                    "status_counts",
                )
            }
        )
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
