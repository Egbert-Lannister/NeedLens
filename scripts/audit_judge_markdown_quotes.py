"""Post-hoc sensitivity audit; never replace or rewrite the primary judge result.

The rule was chosen AFTER observing that habit-tracker-retention/judge-1 failed
because a quoted sentence omitted the report's literal Markdown ** markers.
This is not preregistered. It only removes literal ** from report Markdown and
dimension excerpts, then invokes the unchanged primary validator. No model calls,
word edits, whitespace normalization, schema repairs or selective reruns occur.

Optional --version 2 adds a separately disclosed exception observed later:
an absent, all-zero report may retain uncertainties=[]; a software-only note in
a separate validation copy records non-delivery, never a fabricated model claim.
"""

import argparse
import copy
import hashlib
import json
import sys
from collections import Counter
from datetime import UTC, datetime
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from scripts import judge_live_product_comparison as primary

PROTOCOL = "live-product-judge-bold-marker-sensitivity-v1"
NOTICE = {
    "classification": "post_hoc_exploratory_sensitivity_analysis",
    "preregistered": False,
    "trigger": "The first observed habit-tracker-retention judge-1 failure omitted literal ** around an otherwise matching decision-calibration sentence. This normalization rule was selected after seeing that failure.",
    "allowed_change": "str.replace('**', '') only in payload.reports.*.report_markdown and judgment.reports.*.dimensions.*.report_excerpt, on separate copies.",
    "unchanged_checks": "The same primary.validate_judgment validates both copies, including scores, reasons, exact excerpts, missing-report zeroes, source verification and uncertainties.",
    "prohibited_changes": "No other normalization, rewriting, source substitution, schema repair, model call, retry or modification of primary files.",
    "interpretation": "Exploratory only. It cannot replace the preregistered primary outcome, establish a new primary win rate, or count an unfinished experiment as complete.",
}
NOTICE_V2 = {
    **NOTICE,
    "version": 2,
    "additional_trigger": "After the bold-only rule was selected, invoice-freelancers judge-1 was observed to fail because an absent, all-zero report had uncertainties=[]. This second exception was selected after seeing that response.",
    "additional_allowed_exception": "For an absent report with all six integer scores exactly zero and all excerpts empty, accept its original uncertainties=[] only in this exploratory analysis. The model's list remains empty. A separately identified software annotation supplies the missing-report fact only to a validation copy.",
    "prohibited_changes": "No other schema exception, text normalization, rewriting, source substitution, model call or retry. Do not attribute the software annotation to the model. Preserve primary and bold-only v1 results.",
}
EXPLORATORY_SUCCESSES = {
    "only_bold_markers_resolved",
    "only_absent_uncertainty_resolved",
    "bold_and_absent_uncertainty_resolved",
}


def file_hash(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def error_detail(error):
    return {
        "type": type(error).__name__,
        "reason": str(error)
        if isinstance(error, primary.JudgeError)
        else "Response parsing, schema or artifact integrity failure.",
    }


def strip_bold_copies(value, payload):
    """The entire permitted transformation, with no parsing or other cleanup."""
    normalized_value, normalized_payload = copy.deepcopy(value), copy.deepcopy(payload)
    reports = normalized_payload.get("reports", {})
    if isinstance(reports, dict):
        for report in reports.values():
            if isinstance(report, dict) and isinstance(
                report.get("report_markdown"), str
            ):
                report["report_markdown"] = report["report_markdown"].replace("**", "")
    reports = normalized_value.get("reports", {})
    if isinstance(reports, dict):
        for report in reports.values():
            if not isinstance(report, dict) or not isinstance(
                report.get("dimensions"), dict
            ):
                continue
            for dimension in report["dimensions"].values():
                if isinstance(dimension, dict) and isinstance(
                    dimension.get("report_excerpt"), str
                ):
                    dimension["report_excerpt"] = dimension["report_excerpt"].replace(
                        "**", ""
                    )
    return normalized_value, normalized_payload


def quote_differences(value, payload):
    """Record failures and actual marker removal; never change the evidence."""
    rows = []
    if not isinstance(value, dict) or not isinstance(value.get("reports"), dict):
        return rows
    for label, report in value["reports"].items():
        if not isinstance(report, dict) or not isinstance(
            report.get("dimensions"), dict
        ):
            continue
        text = payload.get("reports", {}).get(label, {}).get("report_markdown")
        if not isinstance(text, str):
            continue
        for name, dimension in report["dimensions"].items():
            if not isinstance(dimension, dict) or not isinstance(
                dimension.get("report_excerpt"), str
            ):
                continue
            quote = dimension["report_excerpt"]
            exact = quote in text
            normalized = quote.replace("**", "")
            if not exact or normalized != quote:
                rows.append(
                    {
                        "anonymous_report": label,
                        "dimension": name,
                        "original_excerpt": quote,
                        "original_exact_match": exact,
                        "exploratory_excerpt": normalized,
                        "exact_after_only_bold_removal": normalized
                        in text.replace("**", ""),
                        "excerpt_markers_removed": quote.count("**"),
                        "report_markers_removed": text.count("**"),
                    }
                )
    return rows


def validate_attempt(audit, payload):
    """Revalidate one saved physical attempt, with only the declared fallback."""
    result = {
        "original_saved_status": audit.get("status"),
        "strict_status": "invalid",
        "sensitivity_status": "still_invalid",
        "quote_differences": [],
        "normalized_copy": None,
    }
    if audit.get("status") == "started":
        return {**result, "strict_status": "pending", "sensitivity_status": "pending"}
    try:
        if audit.get("payload_sha256") != primary.digest(payload):
            raise primary.JudgeError("Saved payload hash mismatch")
        request = audit.get("request")
        if not isinstance(request, dict) or audit.get(
            "request_sha256"
        ) != primary.digest(request):
            raise primary.JudgeError("Saved request hash mismatch")
        if primary.parse_json(request["messages"][1]["content"]) != payload:
            raise primary.JudgeError("Saved request does not contain this payload")
        choice = audit["raw_response"]["choices"][0]
        if choice.get("finish_reason") not in (None, "stop"):
            raise primary.JudgeError("Judge response was truncated or did not finish")
        value = primary.parse_json(choice["message"]["content"])
        result["quote_differences"] = quote_differences(value, payload)
    except Exception as error:  # noqa: BLE001 - a malformed original stays invalid
        return {
            **result,
            "strict_failure": error_detail(error),
            "sensitivity_failure": error_detail(error),
        }
    try:
        primary.validate_judgment(value, payload)
        return {
            **result,
            "strict_status": "valid",
            "sensitivity_status": "strict_valid",
            "judgment": value,
        }
    except Exception as error:  # noqa: BLE001 - preserve original validation failure
        result["strict_failure"] = error_detail(error)
    result["bold_only_attempted"] = True
    try:
        normalized_value, normalized_payload = strip_bold_copies(value, payload)
        primary.validate_judgment(normalized_value, normalized_payload)
        return {
            **result,
            "sensitivity_status": "only_bold_markers_resolved",
            "judgment": normalized_value,
            "normalized_copy": {
                "judgment": normalized_value,
                "payload": normalized_payload,
            },
            "exploratory_payload_sha256": primary.digest(normalized_payload),
            "exploratory_judgment_sha256": primary.digest(normalized_value),
        }
    except Exception as error:  # noqa: BLE001 - do not repair any other failure
        return {**result, "sensitivity_failure": error_detail(error)}


def absent_uncertainty_validation_copy(value, payload):
    """V2 exception: keep model output intact; annotate only a validation copy."""
    validation_value = copy.deepcopy(value)
    annotations = []
    if not isinstance(validation_value, dict):
        return validation_value, annotations
    reports = validation_value.get("reports")
    if not isinstance(reports, dict):
        return validation_value, annotations
    for label, judged in reports.items():
        report = payload.get("reports", {}).get(label, {})
        if not isinstance(judged, dict) or not isinstance(report, dict):
            continue
        dimensions = judged.get("dimensions")
        if (
            report.get("final_report_present") is not False
            or report.get("report_markdown") != ""
            or judged.get("uncertainties") != []
            or not isinstance(dimensions, dict)
            or set(dimensions) != set(primary.DIMENSIONS)
            or not all(
                isinstance(dimension, dict)
                and type(dimension.get("score")) is int
                and dimension["score"] == 0
                and dimension.get("report_excerpt") == ""
                for dimension in dimensions.values()
            )
        ):
            continue
        note = "SOFTWARE AUDIT ANNOTATION, NOT MODEL TEXT: No final report was delivered; the model supplied an empty uncertainties list."
        judged["uncertainties"] = [note]
        annotations.append(
            {
                "anonymous_report": label,
                "model_uncertainties": [],
                "annotation_origin": "software",
                "validation_only_note": note,
            }
        )
    return validation_value, annotations


def validate_attempt_v2(saved, payload):
    result = validate_attempt(saved, payload)
    result["bold_only_v1_status"] = result["sensitivity_status"]
    if result["sensitivity_status"] != "still_invalid" or not result.get(
        "bold_only_attempted"
    ):
        return result
    # Parsing and original artifact binding already passed in validate_attempt.
    value = primary.parse_json(
        saved["raw_response"]["choices"][0]["message"]["content"]
    )
    if not isinstance(value, dict):
        return result
    candidates = [(value, payload, "only_absent_uncertainty_resolved")]
    normalized_value, normalized_payload = strip_bold_copies(value, payload)
    candidates.append(
        (normalized_value, normalized_payload, "bold_and_absent_uncertainty_resolved")
    )
    for candidate, candidate_payload, status in candidates:
        validation_value, annotations = absent_uncertainty_validation_copy(
            candidate, candidate_payload
        )
        if not annotations:
            continue
        try:
            primary.validate_judgment(validation_value, candidate_payload)
            result.pop("sensitivity_failure", None)
            return {
                **result,
                "sensitivity_status": status,
                "judgment": candidate,
                "software_validation_annotations": annotations,
                "normalized_copy": {
                    "judgment": candidate,
                    "payload": candidate_payload,
                    "software_validation_judgment": validation_value,
                },
                "exploratory_payload_sha256": primary.digest(candidate_payload),
                "exploratory_judgment_sha256": primary.digest(candidate),
                "software_validation_judgment_sha256": primary.digest(validation_value),
            }
        except Exception as error:  # noqa: BLE001 - all other schema checks remain strict
            result["sensitivity_failure"] = error_detail(error)
    return result


def summarize(cases, *, sensitivity, pending):
    totals = {}
    for arm in primary.ARMS:
        adjusted, qualities = [], []
        unknown_delivery = 0
        complete_pairs = 0
        for case in cases:
            delivered = case["delivery"].get(arm)
            valid = [
                row
                for row in case["attempts"]
                if row.get("strict_status") == "valid"
                or (
                    sensitivity
                    and row.get("sensitivity_status") in EXPLORATORY_SUCCESSES
                )
            ]
            complete = len(valid) == 2
            complete_pairs += complete
            score = (
                primary._mean([row["scores_by_arm"][arm] for row in valid])
                if complete and delivered is True
                else None
            )
            if score is not None:
                qualities.append(score)
            if delivered is False:
                adjusted.append(0.0)
            else:
                adjusted.append(score)
            if delivered is None:
                unknown_delivery += 1
        totals[arm] = {
            "expected_cases": len(cases),
            "delivered_cases": sum(case["delivery"].get(arm) is True for case in cases),
            "unknown_delivery_cases": unknown_delivery,
            "complete_judgment_pairs": complete_pairs,
            "quality_measured_cases": len(qualities),
            "quality_on_completed": None if pending else primary._mean(qualities),
            "delivery_adjusted_mean": primary._mean(adjusted)
            if not pending and all(v is not None for v in adjusted)
            else None,
            "unmeasured_cases": sum(v is None for v in adjusted),
            "original_calls_complete": not pending,
            "complete_experiment": not pending
            and unknown_delivery == 0
            and complete_pairs == len(cases),
        }
    return totals


def run_audit(judge_root, output_dir, *, version=1):
    judge_root, output_dir = Path(judge_root), Path(output_dir)
    if output_dir.exists():
        raise primary.JudgeError("Sensitivity output directory must be new")
    if version not in {1, 2}:
        raise primary.JudgeError("Sensitivity version must be 1 or 2")
    notice = NOTICE if version == 1 else NOTICE_V2
    manifest = primary.load_manifest(judge_root / "manifest.json")
    output_dir.mkdir(parents=True, exist_ok=False)
    primary.write_json(output_dir / "analysis-notice.json", notice)
    primary.write_json(output_dir / "manifest.json", manifest)
    plan_path = judge_root.parent / (
        "judge-format-audit-plan.json"
        if version == 1
        else "judge-format-audit-plan-v2.json"
    )
    if plan_path.exists():
        primary.write_json(
            output_dir / "recorded-audit-plan.json", primary.read_json(plan_path)
        )
    cases = []
    for task in manifest["tasks"]:
        cid = task["case_id"]
        directory = output_dir / cid
        directory.mkdir()
        inputs_path = judge_root / cid / "inputs.json"
        inputs = primary.read_json(inputs_path) if inputs_path.exists() else {}
        delivery = {arm: inputs.get(arm, {}).get("delivered") for arm in primary.ARMS}
        for value in delivery.values():
            if value is not None and type(value) is not bool:
                raise primary.JudgeError("Invalid saved delivery flag")
        case = {"case_id": cid, "delivery": delivery, "attempts": []}
        for index, expected_order in enumerate(primary.case_orders(manifest, cid), 1):
            audit_path = judge_root / cid / f"judge-{index}.json"
            payload_path = judge_root / cid / f"payload-{index}.json"
            row = {
                "order_index": index,
                "order": expected_order,
                "strict_status": "pending",
                "sensitivity_status": "pending",
            }
            if audit_path.exists():
                audit = primary.read_json(audit_path)
                row["original_audit_file_sha256"] = file_hash(audit_path)
                if audit.get("status") == "skipped_no_reports":
                    # No physical attempt; deterministic missing reports remain zero.
                    row.update(
                        strict_status="not_called",
                        sensitivity_status="not_called_no_reports",
                        original_saved_status="skipped_no_reports",
                    )
                elif payload_path.exists():
                    payload = primary.read_json(payload_path)
                    row["original_payload_file_sha256"] = file_hash(payload_path)
                    if audit.get("order") != expected_order:
                        row.update(
                            strict_status="invalid",
                            sensitivity_status="still_invalid",
                            strict_failure={
                                "type": "JudgeError",
                                "reason": "Order differs from deterministic preregistered order",
                            },
                        )
                    else:
                        row.update(
                            (validate_attempt if version == 1 else validate_attempt_v2)(
                                audit, payload
                            )
                        )
                        for label, arm in expected_order.items():
                            actual = (
                                payload.get("reports", {})
                                .get(label, {})
                                .get("final_report_present")
                            )
                            if delivery[arm] is None and type(actual) is bool:
                                delivery[arm] = actual
                            elif delivery[arm] != actual:
                                row.update(
                                    strict_status="invalid",
                                    sensitivity_status="still_invalid",
                                    strict_failure={
                                        "type": "JudgeError",
                                        "reason": "Delivery flag differs across saved artifacts",
                                    },
                                )
                                row.pop("judgment", None)
                elif audit.get("status") != "started":
                    row.update(
                        strict_status="invalid",
                        sensitivity_status="still_invalid",
                        strict_failure={
                            "type": "JudgeError",
                            "reason": "Finished attempt is missing its original payload",
                        },
                    )
            normalized = row.pop("normalized_copy", None)
            if row["sensitivity_status"] in EXPLORATORY_SUCCESSES:
                primary.write_json(
                    directory / f"exploratory-payload-{index}.json",
                    normalized["payload"],
                )
                primary.write_json(
                    directory / f"exploratory-judgment-{index}.json",
                    normalized["judgment"],
                )
                if "software_validation_judgment" in normalized:
                    primary.write_json(
                        directory / f"software-validation-only-{index}.json",
                        normalized["software_validation_judgment"],
                    )
            if (
                row["strict_status"] == "valid"
                or row["sensitivity_status"] in EXPLORATORY_SUCCESSES
            ):
                row["scores_by_arm"] = {
                    arm: primary.weighted_score(
                        row["judgment"]["reports"][label]["dimensions"],
                        manifest["judge"]["dimensions"],
                    )
                    for label, arm in expected_order.items()
                }
                row["preferred_arm"] = expected_order.get(
                    row["judgment"]["preference"], "tie"
                )
            primary.write_json(directory / f"audit-{index}.json", row)
            case["attempts"].append(row)
        for label, sensitivity in (("strict", False), ("exploratory", True)):
            valid = [
                r
                for r in case["attempts"]
                if r["strict_status"] == "valid"
                or (sensitivity and r["sensitivity_status"] in EXPLORATORY_SUCCESSES)
            ]
            case[label + "_pair"] = {
                "complete": len(valid) == 2,
                "mean_scores": {
                    arm: primary._mean([r["scores_by_arm"][arm] for r in valid])
                    for arm in primary.ARMS
                }
                if len(valid) == 2
                else None,
                "order_disagreement": len({r["preferred_arm"] for r in valid}) > 1
                if len(valid) == 2
                else None,
            }
        cases.append(case)
    counts = Counter(
        r["sensitivity_status"] for case in cases for r in case["attempts"]
    )
    pending = counts["pending"] > 0
    report = {
        "protocol": PROTOCOL
        if version == 1
        else "live-product-judge-format-sensitivity-v2",
        "sensitivity_version": version,
        "analysis_notice": notice,
        "recorded_audit_plan_file_sha256": file_hash(plan_path)
        if plan_path.exists()
        else None,
        "created_at": datetime.now(UTC).isoformat(),
        "manifest_sha256": primary.digest(manifest),
        "primary_manifest_file_sha256": file_hash(judge_root / "manifest.json"),
        "primary_comparison_report_file_sha256": file_hash(
            judge_root / "comparison-report.json"
        )
        if (judge_root / "comparison-report.json").exists()
        else None,
        "expected_cases": len(cases),
        "expected_attempt_slots": 2 * len(cases),
        "status": "pending_original_calls"
        if pending
        else (
            "complete_with_unresolved_errors"
            if counts["still_invalid"]
            else "complete_exploratory_audit"
        ),
        "attempt_counts": dict(counts),
        "cases": cases,
        "strict_revalidation_aggregate": summarize(
            cases, sensitivity=False, pending=pending
        ),
        "exploratory_bold_only_aggregate"
        if version == 1
        else "exploratory_v2_aggregate": summarize(
            cases, sensitivity=True, pending=pending
        ),
    }
    primary.write_json(output_dir / "sensitivity-report.json", report)
    return report


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--judge-root", type=Path, required=True)
    parser.add_argument("--output-dir", type=Path, required=True)
    parser.add_argument("--version", type=int, choices=(1, 2), default=1)
    args = parser.parse_args(argv)
    try:
        report = run_audit(args.judge_root, args.output_dir, version=args.version)
    except (primary.JudgeError, ValueError, OSError, KeyError, TypeError) as error:
        print(json.dumps(error_detail(error)), file=sys.stderr)
        return 2
    print(
        json.dumps(
            {
                key: report[key]
                for key in (
                    "status",
                    "expected_cases",
                    "expected_attempt_slots",
                    "attempt_counts",
                )
            }
        )
    )
    return 0 if report["status"] == "complete_exploratory_audit" else 2


if __name__ == "__main__":
    raise SystemExit(main())
