"""Offline R3 accounting, registration binding and honest judge uncertainty."""

import copy
import hashlib
import json

import pytest
from test_live_product_judge_v3 import response

from scripts import summarize_product_round3 as s


def write(path, value):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(value, ensure_ascii=False), encoding="utf-8")


def file_hash(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def fixture_inputs(
    tmp_path,
    *,
    missing_report=False,
    failed_order=False,
    missing_usage=False,
    make_judge=True,
):
    root = tmp_path / "need2code-vs-codex-20261128-r3"
    directory = root / "judge-v3"
    tasks = [{"case_id": cid, "objective": f"Assess {cid}"} for cid in s.CASE_IDS]
    codex = {
        "protocol": "open-web-research-results-v1",
        "cases": [
            {
                "case_id": task["case_id"],
                "status": "completed",
                "report_markdown": "# Report\nCautious conclusion with limited evidence.",
                "sources": [],
            }
            for task in tasks
        ],
    }
    write(root / "codex/results.json", codex)
    manifest = {
        "protocol": "live-product-comparison-v1",
        "experiment_id": root.name,
        "round": 3,
        "tasks": tasks,
        "need2code": {
            "model": "deepseek-v4.1-flash-1017",
            "endpoint": "https://gateway.invalid/v1",
        },
        "codex": {
            "reuse": "Identical r1 report bytes",
            "model": "registered default",
            "results_sha256": file_hash(root / "codex/results.json"),
        },
        "judge": {
            "protocol": s.judge.JUDGE_PROTOCOL,
            "model": "deepseek-v4.1-flash-1017",
            "endpoint": "https://gateway.invalid/v1",
            "reasoning_effort": "low",
            "writer_model": "deepseek-v4.1-flash-1017",
            "writer_model_family": "deepseek",
            "model_family": "deepseek",
            "orders": ["AB", "BA"],
            "dimensions": s.judge.DIMENSIONS,
        },
    }
    write(root / "manifest.json", manifest)
    registered = copy.deepcopy(manifest)
    registered["judge"]["protocol_spec_sha256"] = s.accounting.digest(
        s.judge.PROTOCOL_SPEC
    )
    registered["judge_registration"] = {
        "research_manifest_sha256": file_hash(root / "manifest.json")
    }
    write(root / "judge-manifest.json", registered)
    for index, task in enumerate(tasks):
        cid = task["case_id"]
        case_dir = root / "need2code-shards" / cid / cid
        absent = missing_report and index == 0
        calls = {
            "attempts": [
                {
                    "id": f"{cid}-model",
                    "kind": "model",
                    "purpose": "research_planning",
                    "ordinal": 0,
                    "status": "response",
                    "usage_id": f"{cid}-model-usage",
                },
                {
                    "id": f"{cid}-source",
                    "kind": "source",
                    "ordinal": 0,
                    "status": "response",
                    "usage_id": f"{cid}-source-usage",
                },
            ],
            "usage_records": [
                {
                    "id": f"{cid}-model-usage",
                    "kind": "model",
                    "input_tokens": 10,
                    "output_tokens": 5,
                    "estimated_cost_usd": None,
                },
                {
                    "id": f"{cid}-source-usage",
                    "kind": "source",
                    "input_tokens": None,
                    "output_tokens": None,
                    "estimated_cost_usd": None,
                },
            ],
        }
        if missing_usage and index == 0:
            calls["attempts"].append(
                {
                    "id": "unsettled-model",
                    "kind": "model",
                    "ordinal": 0,
                    "status": "started",
                }
            )
        record = {
            "protocol": manifest["protocol"],
            "case_id": cid,
            "task_sha256": s.accounting.digest(task),
            "status": "failed" if absent else "completed",
            "error": "INVALID_PLAN" if absent else None,
            "run_error": "INVALID_PLAN" if absent else None,
            "report_available": not absent,
            "research_completed": not absent,
            "calls": calls,
        }
        write(case_dir / "result.json", record)
        write(case_dir / "review-bundle.json", {"calls": calls})
        write(
            case_dir / "materials.json",
            [
                {
                    "id": "sample",
                    "url": "https://example.org/material",
                    "text": "Fixture source.",
                }
            ],
        )
        if not absent:
            (case_dir / "final_report.md").write_text(
                "# Report\nCautious conclusion with limited evidence.", encoding="utf-8"
            )
    if make_judge:
        arms = s.judge.load_inputs(registered, root, root / "codex/results.json")
        called = 0

        def send(request):
            nonlocal called
            called += 1
            if failed_order and called == 1:
                return {"model": request["model"], "choices": [], "usage": None}
            return response(request)

        s.judge.run_comparison(registered, arms, {}, directory, send=send, workers=1)
    return root, directory


def test_six_case_accounting_sources_and_new_configuration(tmp_path):
    root, judge = fixture_inputs(tmp_path)
    result = s.summarize(root, judge, tmp_path / "report")
    totals = result["research"]["aggregate"]
    assert totals["delivered_cases"] == 6
    assert totals["model_calls"] == 6 and totals["source_calls"] == 6
    assert totals["total_tokens"] == 90
    assert totals["estimated_cost_usd"] is None
    assert totals["model_token_accounting"]["attempts_without_usage"] == 0
    assert result["research"]["cases"][0]["materials"]["unique_urls"] == 1
    assert totals["cursor_error_receipts"]["count"] is None
    assert result["judge"]["valid_orders"] == 12
    assert result["judge"]["complete_pairs"] == 6
    assert result["judge"]["aggregate"]["need2code"]["quality_on_completed"] == 50
    assert result["judge"]["usage"]["total_tokens"] == 1800
    assert result["configuration"]["judge"]["same_model"] is True
    assert result["codex_baseline"]["rerun_in_round3"] is False
    assert result["codex_baseline"]["current_round_model_calls"] is None
    assert (tmp_path / "report/summary.json").is_file()
    report = (tmp_path / "report/REPORT.md").read_text(encoding="utf-8")
    assert (
        "自模型偏差" in report
        and "不跨轮相减" in report
        and "网关/模型已变更" in report
    )


def test_failed_judge_order_stays_unknown_and_failure_is_retained(tmp_path):
    root, judge = fixture_inputs(tmp_path, failed_order=True)
    result = s.build_summary(root, judge)
    judged = result["judge"]
    assert judged["complete_pairs"] == 5 and judged["valid_orders"] == 11
    assert judged["cases"][0]["orders"][0]["failure"]
    for arm in s.ARMS:
        assert judged["cases"][0]["scores"][arm]["quality_on_completed"] is None
        assert judged["aggregate"][arm]["delivery_adjusted_mean"] is None
    assert judged["usage"]["total_tokens"] is None
    assert judged["observed_usage_subtotals"]["total_tokens"] == 1650
    assert judged["orders_missing_usage"]["total_tokens"] == 1
    assert "保留的评审失败" in s.markdown(result)


def test_missing_report_software_zero_is_not_quality_zero(tmp_path):
    root, judge = fixture_inputs(tmp_path, missing_report=True)
    result = s.build_summary(root, judge)
    case = result["judge"]["cases"][0]["scores"]["need2code"]
    assert case["quality_on_completed"] is None
    assert case["delivery_adjusted_score"] == 0.0
    assert result["research"]["aggregate"]["failed_cases"] == 1
    assert (
        result["research"]["cases"][0]["failure_detail"]["run_error"] == "INVALID_PLAN"
    )
    assert (
        result["judge"]["aggregate"]["need2code"]["delivery_adjusted_mean"] == 41.666667
    )
    assert "不适用" in s.markdown(result)


def test_missing_model_usage_has_known_subtotal_and_missing_attempt(tmp_path):
    root, judge = fixture_inputs(tmp_path, missing_usage=True)
    result = s.build_summary(root, judge)
    totals = result["research"]["aggregate"]
    assert totals["model_calls"] == 7 and totals["source_calls"] == 6
    assert totals["total_tokens"] is None
    assert totals["model_token_accounting"]["observed_total_tokens"] == 90
    assert totals["model_token_accounting"]["attempts_without_usage"] == 1


@pytest.mark.parametrize("saved_summary", [False, True])
def test_dangling_usage_link_cannot_be_overridden_by_exported_subtotals(
    tmp_path, saved_summary
):
    root, judge = fixture_inputs(tmp_path, make_judge=False)
    directory = root / "need2code-shards" / s.CASE_IDS[0] / s.CASE_IDS[0]
    path = directory / "result.json"
    record = json.loads(path.read_text())
    calls = record["calls"]
    calls["attempts"].append(
        {
            "id": "missing-usage",
            "kind": "model",
            "ordinal": 0,
            "status": "response",
            "usage_id": "dangling",
        }
    )
    if saved_summary:
        calls["summary"] = {
            "model": {
                field: {"total": value}
                for field, value in (
                    ("input_tokens", 10),
                    ("output_tokens", 5),
                    ("estimated_cost_usd", 0.01),
                )
            }
        }
    write(path, record)
    write(directory / "review-bundle.json", {"calls": calls})
    result = s.build_summary(root, judge)
    case = result["research"]["cases"][0]
    assert case["total_tokens"] is None and case["input_tokens"] is None
    assert case["model_token_accounting"]["observed_total_tokens"] == 15
    totals = result["research"]["aggregate"]
    assert totals["total_tokens"] is None
    assert totals["model_token_accounting"]["observed_total_tokens"] == 90
    assert totals["model_token_accounting"]["attempts_without_usage"] == 1


def test_prior_rounds_only_linked_and_no_final_judge_stays_unknown(tmp_path):
    root, judge = fixture_inputs(tmp_path, make_judge=False)
    for name in ("need2code-vs-codex-20261127-r1", "need2code-vs-codex-20261127-r2"):
        write(tmp_path / name / "result.json", {"model_calls": 99999})
    result = s.build_summary(root, judge)
    assert result["research"]["aggregate"]["model_calls"] == 6
    assert result["judge"]["available"] is False
    assert result["judge"]["aggregate"]["codex"]["quality_on_completed"] is None
    assert not any("20261127" in row["path"] for row in result["input_files"])


def test_gateway_preflight_is_disclosed_separately_from_six_cases(tmp_path):
    root, judge = fixture_inputs(tmp_path, make_judge=False)
    write(
        root / "gateway-preflight.json",
        [{"usage": {"total_tokens": 88}}, {"usage": {"total_tokens": 94}}],
    )
    write(
        root / "configuration-change.json",
        {"compatibility_calls": 2, "compatibility_tokens": 182},
    )
    result = s.build_summary(root, judge)
    assert result["research"]["aggregate"]["model_calls"] == 6
    assert result["research"]["aggregate"]["total_tokens"] == 90
    assert result["gateway_preflight"]["model_calls"] == 2
    assert result["gateway_preflight"]["total_tokens"] == 182
    assert (
        result["gateway_preflight"]["included_in_six_case_research_or_judge_totals"]
        is False
    )
    assert "兼容性预检 2 次，tokens 182" in s.markdown(result)


def test_saved_per_call_artifact_must_match_final_comparison(tmp_path):
    root, judge = fixture_inputs(tmp_path)
    path = judge / s.CASE_IDS[0] / "judge-1.json"
    saved = json.loads(path.read_text())
    saved["status"] = "failed"
    write(path, saved)
    with pytest.raises(s.SummaryError, match="per-call audit"):
        s.build_summary(root, judge)


def test_duplicate_or_recovered_run_never_selected(tmp_path):
    root, judge = fixture_inputs(tmp_path, make_judge=False)
    path = root / "need2code-shards" / s.CASE_IDS[0] / s.CASE_IDS[0] / "result.json"
    record = json.loads(path.read_text())
    write(root / "retries/result.json", record)
    with pytest.raises(s.SummaryError, match="duplicate"):
        s.build_summary(root, judge)
    (root / "retries/result.json").unlink()
    record["recovery"] = {"operator_resume_count": 1}
    write(path, record)
    with pytest.raises(s.SummaryError, match="Recovered"):
        s.build_summary(root, judge)


@pytest.mark.parametrize(
    "mutation", ["judge_model", "manifest_sha256", "report_sha256", "score"]
)
def test_judge_registration_or_report_drift_rejected(tmp_path, mutation):
    root, judge = fixture_inputs(tmp_path)
    path = judge / "comparison-report.json"
    saved = json.loads(path.read_text())
    if mutation in {"judge_model", "manifest_sha256"}:
        saved[mutation] = "other-condition"
    elif mutation == "report_sha256":
        saved["cases"][0]["arms"]["codex"]["report_sha256"] = "0" * 64
    else:
        saved["cases"][0]["scores"]["need2code"]["quality_on_completed"] = 0
    write(path, saved)
    with pytest.raises(s.SummaryError):
        s.build_summary(root, judge)


def test_baseline_hash_and_separate_manifest_seal_checked(tmp_path):
    root, judge = fixture_inputs(tmp_path, make_judge=False)
    path = root / "codex/results.json"
    original = path.read_bytes()
    path.write_bytes(original + b" ")
    with pytest.raises(s.SummaryError, match="Codex"):
        s.build_summary(root, judge)
    path.write_bytes(original)
    path = root / "manifest.json"
    path.write_bytes(path.read_bytes() + b" ")
    with pytest.raises(s.SummaryError, match="exact R3 manifest"):
        s.build_summary(root, judge)


def test_new_output_and_input_change_protection(tmp_path, monkeypatch):
    root, judge = fixture_inputs(tmp_path, make_judge=False)
    output = tmp_path / "report"
    output.mkdir()
    with pytest.raises(s.SummaryError, match="must be new"):
        s.summarize(root, judge, output)
    output.rmdir()
    original = s.accounting.Reader.verify_unchanged

    def mutate_before_verify(reader):
        path = root / "codex/results.json"
        path.write_bytes(path.read_bytes() + b" ")
        original(reader)

    monkeypatch.setattr(s.accounting.Reader, "verify_unchanged", mutate_before_verify)
    with pytest.raises(s.SummaryError, match="input changed"):
        s.summarize(root, judge, output)
    assert not output.exists()
