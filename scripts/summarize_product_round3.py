"""Read-only R3 report; keep earlier rounds outside the new measurement cohort.

No API calls, recovery, retries or best-run selection. Only a new output directory
may be written. Existing pure accounting and committed-receipt helpers are reused.
"""

import argparse
import hashlib
import json
import sys
from collections import Counter
from datetime import UTC, datetime
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from scripts import judge_live_product_comparison_v3 as judge
from scripts import summarize_product_confirmation as accounting

SummaryError = accounting.SummaryError
CASE_IDS = accounting.CASE_IDS
ARMS = accounting.ARMS
fmt = accounting.fmt
PROTOCOL = "product-round3-summary-v1"


def register_inputs(reader, root):
    manifest = accounting.load_manifest(reader, root)
    if manifest.get("round") != 3 or manifest.get("analysis_view"):
        raise SummaryError(
            "A standalone R3 manifest is required; no selected recovery view"
        )
    registered = reader.json(root / "judge-manifest.json")
    configured = judge.validate_manifest(registered)
    for field in ("experiment_id", "tasks", "common_goal", "need2code", "codex"):
        if registered.get(field) != manifest.get(field):
            raise SummaryError("Research and judge preregistration disagree")
    if any(
        registered["judge"].get(key) != value
        for key, value in manifest.get("judge", {}).items()
    ):
        raise SummaryError("Judge configuration differs from the research registration")
    if (
        registered.get("judge_registration", {}).get("research_manifest_sha256")
        != reader.files[str((root / "manifest.json").resolve())]
    ):
        raise SummaryError("Judge registration is not bound to the exact R3 manifest")
    if manifest["need2code"].get("endpoint") != configured["endpoint"]:
        raise SummaryError(
            "R3 writer and judge endpoints differ from this registered condition"
        )
    return manifest, registered, configured


def research_stage(reader, root):
    # This helper has no pilot/r2 assumptions: it reads one manifest and rejects
    # duplicate cases anywhere within that one root. Never select a successful retry.
    stage = accounting.summarize_stage(reader, root, "R3 单次自主运行")
    for case in stage["cases"]:
        if not case["result_path"]:
            case["materials"] = {"available": False, "count": None, "unique_urls": None}
            continue
        path = Path(case["result_path"])
        record = reader.json(path)
        if record.get("recovery"):
            raise SummaryError(
                "Recovered runs require a separate explicit analysis; no automatic selection"
            )
        case["terminal_failure"] = record.get("status") == "failed"
        case["failure_detail"] = {
            key: record.get(key) for key in ("error", "run_error", "export_errors")
        }
        # An exported summary subtotal must not override a missing or dangling
        # physical model-attempt usage link. Keep the helper's known subtotals.
        tokens = case["model_token_accounting"]
        if tokens["attempts_without_usage"] or tokens["unknown_usage_records"]:
            for field in ("input_tokens", "output_tokens", "total_tokens"):
                case[field] = None
            if tokens["attempts_without_usage"]:
                case["estimated_cost_usd"] = None
        material_path = path.with_name("materials.json")
        rows = (
            judge.legacy.source_rows(reader.json(material_path))
            if material_path.exists()
            else None
        )
        case["materials"] = {
            "available": rows is not None,
            "path": str(material_path) if rows is not None else None,
            "count": len(rows) if rows is not None else None,
            "unique_urls": len({row["url"] for row in rows})
            if rows is not None
            else None,
        }
    stage["aggregate"]["failed_cases"] = sum(
        case.get("terminal_failure") is True for case in stage["cases"]
    )
    for field in accounting.METRICS:
        stage["aggregate"][field] = accounting.strict_sum(
            [case[field] for case in stage["cases"]]
        )
        stage["aggregate"]["observed_subtotals"][field] = sum(
            case[field] for case in stage["cases"] if accounting.number(case[field])
        )
    return stage


def baseline(reader, root, manifest):
    path = root / "codex/results.json"
    document = reader.json(path)
    expected = manifest.get("codex", {}).get("results_sha256")
    if not expected or reader.files[str(path.resolve())] != expected:
        raise SummaryError(
            "Reused Codex results do not match their registered file hash"
        )
    if document.get("protocol") != "open-web-research-results-v1":
        raise SummaryError("Unsupported Codex baseline protocol")
    return {
        "path": str(path),
        "sha256": expected,
        "reuse": manifest["codex"].get("reuse"),
        "thread_id": manifest["codex"].get("thread_id"),
        "rerun_in_round3": False,
        "model": manifest["codex"].get("model"),
        "current_round_model_calls": None,
        "current_round_cost": None,
        "note": "沿用 r1 的报告字节，不是同期重新运行；旧生成用量不加入 R3，未知成本不记为零。",
    }


def preflight_usage(reader, root):
    path = root / "gateway-preflight.json"
    if not path.exists():
        return {"available": False, "model_calls": None, "total_tokens": None}
    rows = reader.json(path)
    if not isinstance(rows, list) or not all(isinstance(row, dict) for row in rows):
        raise SummaryError("Gateway preflight records must be a list")
    values = []
    for row in rows:
        usage = row.get("usage") or {}
        total = usage.get("total_tokens")
        if total is None:
            total = accounting.strict_sum(
                [usage.get("prompt_tokens"), usage.get("completion_tokens")]
            )
        values.append(total)
    result = {
        "available": True,
        "path": str(path),
        "model_calls": len(rows),
        "total_tokens": accounting.strict_sum(values) if rows else 0,
        "observed_total_tokens": sum(
            value for value in values if accounting.number(value)
        ),
        "calls_missing_usage": sum(not accounting.number(value) for value in values),
        "estimated_cost_usd": None,
        "included_in_six_case_research_or_judge_totals": False,
        "note": "独立网关兼容性预检，单列耗用，不加入六例研究调用或正式 Judge 分母。",
    }
    configuration_path = root / "configuration-change.json"
    if configuration_path.exists():
        configuration = reader.json(configuration_path)
        if any(
            configuration.get(key) != result[field]
            for key, field in (
                ("compatibility_calls", "model_calls"),
                ("compatibility_tokens", "total_tokens"),
            )
        ):
            raise SummaryError(
                "Gateway preflight usage differs from the configuration audit"
            )
    return result


def verify_order_artifacts(reader, directory, task, arms, order, model):
    """Bind final totals to retained audits and recheck valid report-line anchors."""
    index = order["order_index"]
    audit_path = directory / f"judge-{index}.json"
    audit = reader.json(audit_path)
    retained = {
        key: value
        for key, value in audit.items()
        if key not in {"request", "raw_response", "raw_response_text"}
    }
    if retained != order:
        raise SummaryError("Comparison order differs from its retained per-call audit")
    payload_path, request_path = (
        directory / f"payload-{index}.json",
        directory / f"request-{index}.json",
    )
    if order["status"] == "valid" and not (
        payload_path.is_file() and request_path.is_file()
    ):
        raise SummaryError("Valid judge order lacks its frozen payload or request")
    if payload_path.exists():
        payload = reader.json(payload_path)
        expected = judge.make_payload(
            task, arms, payload["source_snapshots"], order["order"], accounting.WEIGHTS
        )
        if payload != expected or (
            audit.get("payload_sha256") is not None
            and audit["payload_sha256"] != accounting.digest(payload)
        ):
            raise SummaryError(
                "Judge payload differs from its registered reports or saved hash"
            )
        if request_path.exists():
            request = reader.json(request_path)
            if request != judge.make_request(payload, model) or (
                audit.get("request_sha256") is not None
                and audit["request_sha256"] != accounting.digest(request)
            ):
                raise SummaryError(
                    "Judge request differs from its registered payload or model"
                )
        if order["status"] == "valid":
            judge.validate_judgment(order["judgment"], payload)
    response_path = directory / f"response-{index}.json"
    if response_path.exists():
        response = reader.json(response_path)
        if any(
            response.get(key) != audit.get(key)
            for key in ("raw_response", "raw_response_text", "usage", "http_status")
        ):
            raise SummaryError(
                "Judge response differs from its retained per-call audit"
            )
    return str(audit_path)


def judge_summary(reader, directory, registered, configured, actual_arms, stage):
    path = directory / "comparison-report.json"
    if not path.exists():
        return {
            "available": False,
            "status": "no_final_judge_report",
            "cases": [],
            "aggregate": {
                arm: {"quality_on_completed": None, "delivery_adjusted_mean": None}
                for arm in ARMS
            },
            "note": "无最终评审汇总；不从已交付状态推断质量，也不选择部分审阅结果。",
        }
    saved = reader.json(path)
    if (
        saved.get("protocol") != judge.JUDGE_PROTOCOL
        or saved.get("weights") != accounting.WEIGHTS
        or saved.get("expected_cases") != 6
        or saved.get("experiment_id") != registered["experiment_id"]
        or saved.get("manifest_sha256") != accounting.digest(registered)
        or saved.get("judge_model") != configured["model"]
        or saved.get("judge_endpoint") != configured["endpoint"]
        or saved.get("locked_configuration") != configured
    ):
        raise SummaryError(
            "Judge report is not bound to the exact R3 configuration and registration"
        )
    indexed = {row["case_id"]: row for row in saved.get("cases", [])}
    if len(saved.get("cases", [])) != 6 or set(indexed) != set(CASE_IDS):
        raise SummaryError("Judge report must retain exactly all six cases")
    observed = {case["case_id"]: case for case in stage["cases"]}
    tasks = {task["case_id"]: task for task in registered["tasks"]}
    cases, calls = [], []
    for cid in CASE_IDS:
        case = indexed[cid]
        arms = case.get("arms", {})
        expected_arms = judge.prepare_case_arms(actual_arms[cid])
        if set(arms) != set(ARMS) or observed[cid]["delivered"] is None:
            raise SummaryError(
                "A final judge report requires both arms and a final export for each case"
            )
        for arm in ARMS:
            if any(
                arms[arm].get(key) != expected_arms[arm][key]
                for key in ("record_sha256", "report_sha256", "delivered")
            ):
                raise SummaryError(
                    "Judge used different R3 research or Codex report records"
                )
        orders = [
            accounting.score_order(row, arms) for row in case.get("judgments", [])
        ]
        if len(orders) != 2 or sorted(row["order_index"] for row in orders) != [1, 2]:
            raise SummaryError(
                "Judge must retain both original orders, including failures"
            )
        orders.sort(key=lambda row: row["order_index"])
        if orders[0]["order"]["A"] != orders[1]["order"]["B"]:
            raise SummaryError("Judge orders must be swapped")
        paired = all(row["status"] == "valid" for row in orders)
        scores = {}
        for arm in ARMS:
            quality = (
                accounting.strict_mean([row["scores_by_arm"][arm] for row in orders])
                if paired and arms[arm]["delivered"]
                else None
            )
            scores[arm] = {
                "delivered": arms[arm]["delivered"],
                "quality_on_completed": quality,
                "delivery_adjusted_score": quality if arms[arm]["delivered"] else 0.0,
                "zero_assigned_by_software_for_missing_report": not arms[arm][
                    "delivered"
                ],
            }
            for key in ("quality_on_completed", "delivery_adjusted_score"):
                if case.get("scores", {}).get(arm, {}).get(key) != scores[arm][key]:
                    raise SummaryError(
                        "Stored case score differs from strict two-order recomputation"
                    )
        for row, original in zip(
            orders,
            sorted(case["judgments"], key=lambda item: item["order_index"]),
            strict=True,
        ):
            row["audit_path"] = verify_order_artifacts(
                reader,
                directory / cid,
                tasks[cid],
                expected_arms,
                original,
                configured["model"],
            )
            if row["status"] != "skipped_no_reports":
                calls.append(
                    {
                        "case_id": cid,
                        **row,
                        "estimated_cost_usd": original.get("estimated_cost_usd"),
                    }
                )
        cases.append(
            {
                "case_id": cid,
                "paired_valid": paired,
                "orders": orders,
                "scores": scores,
                "order_disagreement": orders[0]["preferred_arm"]
                != orders[1]["preferred_arm"]
                if paired
                else None,
            }
        )
    aggregate = {}
    for arm in ARMS:
        delivered = [case for case in cases if case["scores"][arm]["delivered"]]
        aggregate[arm] = {
            "expected_cases": 6,
            "delivered_cases": len(delivered),
            "quality_measured_cases": sum(
                case["scores"][arm]["quality_on_completed"] is not None
                for case in cases
            ),
            "quality_on_completed": accounting.strict_mean(
                [case["scores"][arm]["quality_on_completed"] for case in delivered]
            ),
            "delivery_adjusted_mean": accounting.strict_mean(
                [case["scores"][arm]["delivery_adjusted_score"] for case in cases]
            ),
        }
        if any(
            saved.get("aggregate", {}).get(arm, {}).get(key) != value
            for key, value in aggregate[arm].items()
        ):
            raise SummaryError("Stored aggregate differs from recomputed R3 scores")
    usage, observed_usage, missing_usage = {}, {}, {}
    for field in ("prompt_tokens", "completion_tokens", "total_tokens"):
        values = []
        for row in calls:
            record = row.get("usage") or {}
            value = record.get(field)
            if field == "total_tokens" and value is None:
                value = accounting.strict_sum(
                    [record.get("prompt_tokens"), record.get("completion_tokens")]
                )
            values.append(value)
        usage[field] = accounting.strict_sum(values) if calls else 0
        observed_usage[field] = sum(
            value for value in values if accounting.number(value)
        )
        missing_usage[field] = sum(not accounting.number(value) for value in values)
    return {
        "available": True,
        "protocol": saved["protocol"],
        "path": str(path),
        "cases": cases,
        "aggregate": aggregate,
        "recorded_judge_orders": len(calls),
        "valid_orders": sum(row["status"] == "valid" for row in calls),
        "complete_pairs": sum(case["paired_valid"] for case in cases),
        "status_counts": dict(
            Counter(row["status"] for case in cases for row in case["orders"])
        ),
        "usage": usage,
        "observed_usage_subtotals": observed_usage,
        "orders_missing_usage": missing_usage,
        "estimated_cost_usd": accounting.strict_sum(
            [row["estimated_cost_usd"] for row in calls]
        )
        if calls
        else 0,
        "order_disagreement_cases": [
            case["case_id"] for case in cases if case["order_disagreement"]
        ],
        "limitations": saved.get("limitations", []),
    }


def build_summary(r3_root, judge_dir):
    root, directory = Path(r3_root).resolve(), Path(judge_dir).resolve()
    reader = accounting.Reader()
    manifest, registered, configured = register_inputs(reader, root)
    stage = research_stage(reader, root)
    codex = baseline(reader, root, manifest)
    actual_arms = judge.load_inputs(registered, root, root / "codex/results.json")
    codex["delivered_cases"] = sum(
        pair["codex"]["delivered"] for pair in actual_arms.values()
    )
    judged = judge_summary(
        reader, directory, registered, configured, actual_arms, stage
    )
    dependencies = (
        Path(__file__),
        Path(accounting.__file__),
        Path(judge.__file__),
        Path(judge.v2.__file__),
        Path(judge.legacy.__file__),
    )
    for path in dependencies:
        reader.binary(path)
    value = {
        "protocol": PROTOCOL,
        "created_at": datetime.now(UTC).isoformat(),
        "experiment_id": manifest["experiment_id"],
        "expected_cases": 6,
        "configuration": {
            "research": manifest["need2code"],
            "judge": configured,
            "judge_protocol": judge.JUDGE_PROTOCOL,
        },
        "research": stage,
        "codex_baseline": codex,
        "judge": judged,
        "gateway_preflight": preflight_usage(reader, root),
        "independent_audits": [
            {"path": str(root / name), "exists": (root / name).exists()}
            for name in (
                "audit-independent-corrected.md",
                "audit-independent-corrected.json",
                "history-preservation-check.json",
            )
        ],
        "earlier_rounds": [
            {
                "round": label,
                "path": str(root.parent / name / filename),
                "reference_exists": (root.parent / name / filename).exists(),
                "preservation": "仅引用；本脚本未读取旧轮指标或写入旧目录；前后字节保留由独立完整性审计核验。",
            }
            for label, name, filename in (
                ("r1", "need2code-vs-codex-20261127-r1", "REPORT.md"),
                ("r2", "need2code-vs-codex-20261127-r2", "STATUS.md"),
            )
        ],
        "policies": {
            "selection": "All six registered R3 runs are retained; duplicate cases and recovered views are rejected. No retries, recovery or best-result selection.",
            "tokens": "Only model records contribute tokens. Source-page tokens are not applicable. Missing model usage stays unknown, with observed subtotals and missing record/attempt counts.",
            "scores": "Both orders must be valid for paired quality. A failed judge is unknown, never zero. Only missing final reports receive software zero in delivery-adjusted scores.",
            "costs": "Research and judge accounting remain separate. Earlier-round and Codex generation costs are not pooled; unknown prices/usage are not zero.",
        },
        "limitations": [
            "研究与 Judge 使用同一命名模型及家族，存在相关偏好和自模型偏差；身份遮蔽、交换顺序不能消除这一偏差。",
            "模型与端点均已变更；这里只描述 R3，不计算与 r1/r2 的分数差，也不把变化归因于代码修复。",
            "Codex 沿用 r1 报告，不是同期重跑；工具和底层模型不同，不能隔离架构效果。",
            "六题各一次，且用于开发诊断；不构成留出验证或统计显著性结论。",
            "网关公布和返回的模型 ID 不是对其底层模型的独立证明。",
            "Judge 失败保留为未知；无最终报告的质量不适用，仅交付调整分由软件赋零。",
            "来源正文可能缺失或截断；复用快照保留原检索时间，不代表本轮重新验证。",
            "并行案例耗时之和不是实验墙钟时间；历史 Codex 用量未知不能当作零。",
        ],
        "analysis_script_sha256": hashlib.sha256(
            Path(__file__).read_bytes()
        ).hexdigest(),
    }
    reader.verify_unchanged()
    value["input_files"] = [
        {"path": path, "sha256": sha} for path, sha in sorted(reader.files.items())
    ]
    return value


def markdown(summary):
    config, research, judged = (
        summary["configuration"],
        summary["research"],
        summary["judge"],
    )
    totals = research["aggregate"]
    lines = [
        "# R3 六案例研究与双顺序评测",
        "",
        f"实验 `{summary['experiment_id']}`；生成时间 {summary['created_at']}。本报告只统计 R3 的固定六题。",
        "",
        f"研究模型：`{config['research']['model']}`；端点：`{config['research']['endpoint']}`。Judge：`{config['judge']['model']}`，端点 `{config['judge']['endpoint']}`，协议 `{config['judge_protocol']}`。",
        "",
        f"Codex 沿用 r1 报告（{summary['codex_baseline']['delivered_cases']}/6 交付），不是同期重跑。网关/模型已变更，不跨轮相减分数，不合并历史用量。",
        "",
        "## 六例研究交付与用量",
        "",
        f"结果导出 {totals['observed_cases']}/6；最终报告交付 {totals['delivered_cases']}/6；终态失败 {totals['failed_cases']}；缺最终结果 {totals['unknown_delivery_cases']}。",
        "",
        "| 案例 | 交付 | 状态 / 错误 | 模型调用 | 来源调用 | 已知模型 tokens | 缺失用量记录 / 调用 |",
        "| --- | --- | --- | ---: | ---: | ---: | ---: |",
    ]
    for case in research["cases"]:
        token = case["model_token_accounting"]
        delivered = (
            "是"
            if case["delivered"]
            else "否"
            if case["delivered"] is False
            else "未知"
        )
        status = ", ".join(map(str, case["error_codes"])) or case["status"] or "未知"
        lines.append(
            f"| {accounting.TITLES[case['case_id']]} | {delivered} | {status.replace('|', '/')} | {fmt(case['model_calls'])} | {fmt(case['source_calls'])} | {fmt(token['observed_total_tokens'])} | {fmt(token['unknown_usage_records'])} / {fmt(token['attempts_without_usage'])} |"
        )
    token = totals["model_token_accounting"]
    preflight = summary["gateway_preflight"]
    lines += [
        "",
        f"六题模型调用 {fmt(totals['model_calls'])}，来源调用 {fmt(totals['source_calls'])}；完整模型 tokens {fmt(totals['total_tokens'])}，已知小计 {fmt(token['observed_total_tokens'])}；缺 token 用量记录 {fmt(token['unknown_usage_records'])}，缺对应模型用量的调用 {fmt(token['attempts_without_usage'])}。来源 tokens 不适用，不参与模型统计。",
        "",
        f"记录估算费用 {fmt(totals['estimated_cost_usd'])} USD。缺价保持未知；已知小计不等于完整账单。已核实本地游标拒绝 {totals['cursor_error_receipts']['known_cases']}/6 题，已知小计 {totals['cursor_error_receipts']['observed_subtotal']}，完整计数 {fmt(totals['cursor_error_receipts']['count'])}；此项不增加来源调用或模型纠正次数。",
        "",
        "## 双顺序 LLM-as-Judge",
        "",
    ]
    if preflight["available"]:
        lines[-2:-2] = [
            f"另有网关兼容性预检 {preflight['model_calls']} 次，tokens {fmt(preflight['total_tokens'])}（已知小计 {fmt(preflight['observed_total_tokens'])}）。这部分单列，不包含在上述六例研究或下述正式 Judge 用量中；预检价格未知。",
            "",
        ]
    if not judged["available"]:
        lines += ["尚无最终 Judge 汇总；报告质量未知，未将缺失评分填成零。", ""]
    else:
        lines += [
            f"记录 {judged['recorded_judge_orders']} 个评审顺序；有效 {judged['valid_orders']}，完整双序 {judged['complete_pairs']}/6。N 为 Need2Code，C 为复用的 Codex 报告。",
            "",
            "| 案例 | 首序 N / C | 交换序 N / C | 双序质量 N / C | 首序 / 交换偏好 | 状态 |",
            "| --- | ---: | ---: | ---: | --- | --- |",
        ]
        for case in judged["cases"]:
            order_scores = [
                " / ".join(fmt(row["scores_by_arm"][arm]) for arm in ARMS)
                for row in case["orders"]
            ]
            qualities = " / ".join(
                fmt(case["scores"][arm]["quality_on_completed"])
                if case["scores"][arm]["delivered"]
                else "不适用"
                for arm in ARMS
            )
            preferences = " / ".join(
                row["preferred_arm"] or "未知" for row in case["orders"]
            )
            statuses = " / ".join(str(row["status"]) for row in case["orders"])
            lines.append(
                f"| {accounting.TITLES[case['case_id']]} | {order_scores[0]} | {order_scores[1]} | {qualities} | {preferences} | {statuses} |"
            )
        lines += [
            "",
            "仅两序均有效才计算质量均分。无最终报告的单序零值是软件交付规则，质量不适用；Judge 失败的分数为未知。",
            "",
        ]
        for arm in ARMS:
            measured = judged["aggregate"][arm]
            lines.append(
                f"- {arm}：交付 {measured['delivered_cases']}/6；质量已测 {measured['quality_measured_cases']} 题；已交付报告质量均分 {fmt(measured['quality_on_completed'])}，六题交付调整均分 {fmt(measured['delivery_adjusted_mean'])}。"
            )
        lines += [
            "",
            f"Judge tokens {fmt(judged['usage']['total_tokens'])}，已知小计 {fmt(judged['observed_usage_subtotals']['total_tokens'])}；缺总 token 用量的顺序 {judged['orders_missing_usage']['total_tokens']}。记录估算费用 {fmt(judged['estimated_cost_usd'])} USD。研究与评审用量分别保留。",
            "",
        ]
        failures = [
            (case, order)
            for case in judged["cases"]
            for order in case["orders"]
            if order["status"] not in {"valid", "skipped_no_reports"}
        ]
        if failures:
            lines += ["### 保留的评审失败", ""]
            for case, order in failures:
                detail = (
                    json.dumps(order["failure"], ensure_ascii=False)
                    if order["failure"] is not None
                    else "未导出详细失败原因"
                )
                lines.append(
                    f"- {accounting.TITLES[case['case_id']]}，顺序 {order['order_index']}，`{order['status']}`：{detail}"
                )
            lines.append("")
    lines += [
        "## 解释边界与旧轮保留",
        "",
        *[f"- {text}" for text in summary["limitations"]],
        "",
    ]
    for old in summary["earlier_rounds"]:
        lines.append(
            f"- [{old['round']} 保留记录]({Path(old['path']).as_posix()})：{old['preservation']}"
        )
    for audit in summary["independent_audits"]:
        if audit["exists"]:
            lines.append(
                f"- [独立核验：{Path(audit['path']).name}]({Path(audit['path']).as_posix()})；完整性结论请以更正后的独立核验记录为准。"
            )
    lines += [
        "",
        "完整失败字段、用量缺失、双序偏好、输入文件与脚本哈希见 [summary.json](summary.json)。本脚本不恢复运行、不重试、不选优。",
        "",
    ]
    return "\n".join(lines)


def summarize(r3_root, judge_dir, output_dir):
    output = Path(output_dir).resolve()
    if output.exists():
        raise SummaryError("Output directory must be new")
    value = build_summary(r3_root, judge_dir)
    output.mkdir(parents=True, exist_ok=False)
    with (output / "summary.json").open("x", encoding="utf-8", newline="\n") as stream:
        json.dump(value, stream, ensure_ascii=False, indent=2, allow_nan=False)
        stream.write("\n")
    with (output / "REPORT.md").open("x", encoding="utf-8", newline="\n") as stream:
        stream.write(markdown(value))
    return value


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ("r3-root", "judge-dir", "output-dir"):
        parser.add_argument("--" + name, type=Path, required=True)
    args = parser.parse_args(argv)
    try:
        value = summarize(args.r3_root, args.judge_dir, args.output_dir)
    except (
        SummaryError,
        judge.JudgeError,
        OSError,
        ValueError,
        KeyError,
        TypeError,
    ) as error:
        print(
            json.dumps(
                {
                    "status": "failed",
                    "error": type(error).__name__,
                    "reason": str(error)
                    if isinstance(error, (SummaryError, judge.JudgeError))
                    else "Invalid input or filesystem operation",
                }
            ),
            file=sys.stderr,
        )
        return 2
    print(
        json.dumps(
            {
                "output_dir": str(args.output_dir),
                "delivered_cases": value["research"]["aggregate"]["delivered_cases"],
                "judge_available": value["judge"]["available"],
            }
        )
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
