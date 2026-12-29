"""Confirmation snapshots use the exact judge citation union without network."""

import json
from copy import deepcopy
from pathlib import Path

import pytest

from scripts import snapshot_confirmation_sources_v3 as script


def write(path, value):
    path.write_text(json.dumps(value), encoding="utf-8")


def fixture_inputs(tmp_path, count=3):
    judge = script.judge
    manifest = {
        "protocol": judge.legacy.PROTOCOL,
        "experiment_id": "offline-confirmation-sources-v3",
        "need2code": {"model": "deepseek-v4.1-flash-1017"},
        "tasks": [
            {"case_id": cid, "objective": "Assess " + cid}
            for cid in sorted(judge.CASE_IDS)
        ],
        "judge": {
            "protocol": judge.JUDGE_PROTOCOL,
            "model": "deepseek-v4.1-flash-1017",
            "endpoint": "https://www.sytokens.cn/v1",
            "reasoning_effort": "low",
            "writer_model": "deepseek-v4.1-flash-1017",
            "model_family": "deepseek",
            "writer_model_family": "deepseek",
            "protocol_spec_sha256": judge.legacy.digest(judge.PROTOCOL_SPEC),
            "orders": ["AB", "BA"],
            "dimensions": judge.DIMENSIONS,
        },
    }
    manifest_path = tmp_path / "manifest.json"
    write(manifest_path, manifest)
    root = tmp_path / "research"
    root.mkdir()
    urls = [f"https://example.org/source-{index:03d}" for index in range(count)]
    cases = []
    for index, task in enumerate(manifest["tasks"]):
        directory = root / task["case_id"]
        directory.mkdir()
        write(
            directory / "result.json",
            {
                "protocol": judge.legacy.PROTOCOL,
                "case_id": task["case_id"],
                "task_sha256": judge.legacy.digest(task),
                "status": "completed",
                "research_completed": True,
                "report_available": True,
            },
        )
        (directory / "final_report.md").write_text(
            "Claim [evidence:used]." if index == 0 else "No citations.",
            encoding="utf-8",
        )
        write(
            directory / "materials.json",
            [
                {
                    "id": "used",
                    "url": "https://example.org/cited-material",
                    "text": "Cited body",
                },
                {
                    "id": "unused",
                    "url": "https://example.org/unused-material",
                    "text": "Unused body",
                },
            ],
        )
        cases.append(
            {
                "case_id": task["case_id"],
                "status": "completed",
                "report_markdown": "A research report.",
                "sources": [{"url": url} for url in urls[index::6]],
            }
        )
    codex = tmp_path / "codex.json"
    write(codex, {"protocol": "open-web-research-results-v1", "cases": cases})
    reused = (
        [
            script.capture.result_row(
                urls[0],
                "partial",
                text="Old incomplete source",
                truncated=True,
                retrieved_at="2026-11-01T00:00:00+00:00",
            ),
            script.capture.result_row(
                urls[1],
                "failed",
                error="SOURCE_FAILED",
                retrieved_at="2026-11-02T00:00:00+00:00",
            ),
        ]
        if count >= 2
        else []
    )
    reuse_path = tmp_path / "reuse.json"
    write(
        reuse_path,
        {"protocol": script.capture.PROTOCOL, "status": "completed", "sources": reused},
    )
    return (manifest_path, root, codex, reuse_path), urls, reused


def test_network_opt_in_and_existing_output_are_required(tmp_path):
    inputs, _, _ = fixture_inputs(tmp_path)
    output = tmp_path / "capture"
    with pytest.raises(ValueError, match="allow-network"):
        script.snapshot_confirmation(*inputs, output)
    assert not output.exists()
    output.mkdir()
    with pytest.raises(ValueError, match="must be new"):
        script.snapshot_confirmation(*inputs, output, allow_network=True)


def test_exact_judge_union_reuse_and_batches_above_eighty(tmp_path, monkeypatch):
    inputs, urls, reused = fixture_inputs(tmp_path, count=82)
    output = tmp_path / "capture"
    fetched, batches = [], []
    original = script.capture.snapshot

    def observed_snapshot(*args, **kwargs):
        assert (output / "input-audit.json").exists()
        assert kwargs["workers"] == 2 and kwargs["max_urls"] == 80
        batches.append(json.loads(args[0].read_text())["sources"])
        return original(*args, **kwargs)

    def fetcher(url, cancelled):
        fetched.append(url)
        return script.capture.result_row(url, "available", text="Public fixture source")

    monkeypatch.setattr(script.capture, "snapshot", observed_snapshot)
    result = script.snapshot_confirmation(
        *inputs, output, allow_network=True, fetcher=fetcher
    )
    registered = script.judge.load_manifest(inputs[0])
    union = script.judge.gather_source_urls(
        script.judge.load_inputs(registered, inputs[1], inputs[2])
    )
    assert [row["url"] for row in result["sources"]] == union
    assert len(union) == 83
    assert len(fetched) == 81 and [len(batch) for batch in batches] == [80, 1]
    assert "https://example.org/unused-material" not in fetched
    assert not set(urls[:2]) & set(fetched)
    index = {row["url"]: row for row in result["sources"]}
    assert all(index[row["url"]] == row for row in reused)
    assert result["omitted_urls"] == [] and result["pending_urls"] == []
    audit = json.loads((output / "input-audit.json").read_text())
    assert audit["inputs"] and audit["code_files"]
    assert all(
        len(row["sha256"]) == 64 for row in audit["inputs"] + audit["code_files"]
    )
    assert audit["judge_protocol"] == "live-product-judge-v3"
    assert audit["judge_model"] == "deepseek-v4.1-flash-1017"
    assert audit["judge_endpoint"] == "https://www.sytokens.cn/v1"
    assert audit["judge_protocol_spec_sha256"] == script.judge.legacy.digest(
        script.judge.PROTOCOL_SPEC
    )
    dependency_paths = {row["path"] for row in audit["code_files"]}
    assert {
        "scripts/snapshot_confirmation_sources_v3.py",
        "scripts/judge_live_product_comparison_v3.py",
        "scripts/judge_live_product_comparison_v2.py",
        "scripts/judge_live_product_comparison.py",
        "scripts/snapshot_comparison_sources.py",
    } <= dependency_paths
    assert all(
        script.digest_file(script.ROOT / row["path"]) == row["sha256"]
        for row in audit["code_files"]
    )
    assert all(
        (output / f"batch-{index:04d}" / "public-snapshots.partial.json").exists()
        for index in (1, 2)
    )
    assert set(
        script.judge.legacy.load_snapshots(output / "public-snapshots.json")
    ) == set(union)


def test_all_reused_does_not_call_snapshotter(tmp_path, monkeypatch):
    inputs, _, _ = fixture_inputs(tmp_path)
    union = script.judge.gather_source_urls(
        script.judge.load_inputs(
            script.judge.load_manifest(inputs[0]), inputs[1], inputs[2]
        )
    )
    rows = [
        script.capture.result_row(url, "empty", error="EMPTY_SOURCE") for url in union
    ]
    write(inputs[3], {"protocol": script.capture.PROTOCOL, "sources": rows})

    def unexpected(*args, **kwargs):
        raise AssertionError("Reused empty/failed sources must not be retried")

    monkeypatch.setattr(script.capture, "snapshot", unexpected)
    result = script.snapshot_confirmation(
        *inputs, tmp_path / "capture", allow_network=True
    )
    assert result["sources"] == rows and result["batches"] == []


def test_fetch_failure_is_explicit_and_does_not_invent_body(tmp_path):
    inputs, _, _ = fixture_inputs(tmp_path)

    def fetcher(url, cancelled):
        raise RuntimeError("Do not leak private exception text")

    result = script.snapshot_confirmation(
        *inputs, tmp_path / "capture", allow_network=True, fetcher=fetcher
    )
    fresh = [
        row
        for row in result["sources"]
        if result["source_provenance"][row["url"]]["kind"] == "new"
    ]
    assert fresh and all(
        row["status"] == "failed" and row["text"] == "" for row in fresh
    )
    assert "private exception" not in json.dumps(result)


def test_interrupted_batch_has_no_final_merged_file(tmp_path, monkeypatch):
    inputs, _, reused = fixture_inputs(tmp_path)
    output = tmp_path / "capture"

    def interrupted(*args, **kwargs):
        raise KeyboardInterrupt()

    monkeypatch.setattr(script.capture, "snapshot", interrupted)
    with pytest.raises(KeyboardInterrupt):
        script.snapshot_confirmation(*inputs, output, allow_network=True)
    assert not (output / "public-snapshots.json").exists()
    partial = json.loads((output / "incomplete.json").read_text())
    assert partial["status"] == "interrupted" and partial["pending_urls"]
    assert len(partial["sources"]) == len(reused)


def test_duplicate_reuse_url_is_rejected_before_output(tmp_path):
    inputs, _, reused = fixture_inputs(tmp_path)
    write(
        inputs[3],
        {
            "protocol": script.capture.PROTOCOL,
            "sources": reused + [deepcopy(reused[0])],
        },
    )
    output = tmp_path / "capture"
    with pytest.raises(ValueError, match="duplicate"):
        script.snapshot_confirmation(*inputs, output, allow_network=True)
    assert not output.exists()


def test_input_mutation_is_not_reported_as_a_complete_capture(tmp_path):
    inputs, _, _ = fixture_inputs(tmp_path)
    output = tmp_path / "capture"

    def fetcher(url, cancelled):
        inputs[2].write_text("{}", encoding="utf-8")
        return script.capture.result_row(url, "available", text="Captured body")

    with pytest.raises(ValueError, match="input changed"):
        script.snapshot_confirmation(
            *inputs, output, allow_network=True, fetcher=fetcher
        )
    assert not (output / "public-snapshots.json").exists()
    assert (output / "incomplete.json").exists()


def test_normalized_aliases_cover_both_exact_citation_urls_once(tmp_path):
    inputs, _, _ = fixture_inputs(tmp_path, count=0)
    document = json.loads(inputs[2].read_text())
    aliases = ["https://example.org/alias", "https://example.org./alias"]
    document["cases"][0]["sources"] = [{"url": url} for url in aliases]
    write(inputs[2], document)
    calls = []

    def fetcher(url, cancelled):
        calls.append(url)
        return script.capture.result_row(url, "available", text="Same public source")

    result = script.snapshot_confirmation(
        *inputs, tmp_path / "capture", allow_network=True, fetcher=fetcher
    )
    index = {row["url"]: row for row in result["sources"]}
    assert all(url in index for url in aliases)
    assert calls.count("https://example.org/alias") == 1
    assert index[aliases[1]]["snapshot_url"] == aliases[0]
    assert index[aliases[0]]["retrieved_at"] == index[aliases[1]]["retrieved_at"]


@pytest.mark.parametrize("mutation", ["protocol", "writer_model", "protocol_hash"])
def test_invalid_v3_registration_rejected_before_capture(tmp_path, mutation):
    inputs, _, _ = fixture_inputs(tmp_path)
    manifest = json.loads(inputs[0].read_text())
    if mutation == "protocol":
        manifest["judge"]["protocol"] = "live-product-judge-v2"
    elif mutation == "writer_model":
        manifest["judge"]["writer_model"] = "unregistered-writer-model"
    else:
        manifest["judge"]["protocol_spec_sha256"] = "0" * 64
    write(inputs[0], manifest)
    output = tmp_path / "capture"
    with pytest.raises(script.judge.JudgeError):
        script.snapshot_confirmation(*inputs, output, allow_network=True)
    assert not output.exists()


def test_code_mutation_is_not_reported_as_complete_capture(tmp_path, monkeypatch):
    inputs, _, _ = fixture_inputs(tmp_path)
    output = tmp_path / "capture"
    original = script.code_files
    calls = 0

    def changing_code_files():
        nonlocal calls
        rows = original()
        calls += 1
        if calls > 1:
            rows[0]["sha256"] = "0" * 64
        return rows

    monkeypatch.setattr(script, "code_files", changing_code_files)
    with pytest.raises(ValueError, match="Code changed"):
        script.snapshot_confirmation(
            *inputs,
            output,
            allow_network=True,
            fetcher=lambda url, cancelled: script.capture.result_row(
                url, "available", text="Fixture public source"
            ),
        )
    assert not (output / "public-snapshots.json").exists()
    assert (output / "incomplete.json").exists()


def test_cli_keeps_v3_inputs_and_needs_no_model_credentials(
    tmp_path, monkeypatch, capsys
):
    inputs, _, _ = fixture_inputs(tmp_path)
    output = tmp_path / "capture"
    urls = script.judge.gather_source_urls(
        script.judge.load_inputs(
            script.judge.load_manifest(inputs[0]), inputs[1], inputs[2]
        )
    )
    write(
        inputs[3],
        {
            "protocol": script.capture.PROTOCOL,
            "sources": [
                script.capture.result_row(
                    url, "partial", text="Historical source", truncated=True
                )
                for url in urls
            ],
        },
    )
    for name in ("JUDGE_API_KEY", "JUDGE_BASE_URL", "JUDGE_MODEL"):
        monkeypatch.delenv(name, raising=False)
    arguments = []
    for name, path in zip(
        (
            "manifest",
            "need2code-root",
            "codex-results",
            "reuse-snapshots",
            "output-dir",
        ),
        (*inputs, output),
        strict=True,
    ):
        arguments.extend(("--" + name, str(Path(path))))
    assert script.main([*arguments, "--allow-network"]) == 0
    assert json.loads(capsys.readouterr().out)["reused_urls"] == len(urls)
