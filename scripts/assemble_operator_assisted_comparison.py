"""Assemble a fixed operator-assisted comparison without changing source runs.

Exactly one named read-later recovery replaces its parent, regardless of outcome.
All other cases are byte copies. Only allowlisted artifacts are copied; parent
archives and nested result files never enter the judge input root. No live calls.
"""

import argparse
import copy
import hashlib
import json
import shutil
import sqlite3
import sys
from contextlib import closing
from datetime import UTC, datetime
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from scripts import summarize_product_confirmation as summary

RECOVERED_CASE = "read-later-backlog"
COPY_FILES = (
    "result.json",
    "review-bundle.json",
    "materials.json",
    "reports.json",
    "plans.json",
    "final_report.md",
    "metadata.json",
    "checkpoint.json",
    "interactions.jsonl",
    "run.db",
    "run.db-wal",
)
PROTOCOL = "operator-assisted-selection-v1"
RECOVERY_PROTOCOL = "live-product-known-transport-recovery-v1"


class AssemblyError(ValueError):
    pass


def ensure(value, message):
    if not value:
        raise AssemblyError(message)


def write_new(path, value):
    with path.open("x", encoding="utf-8", newline="\n") as handle:
        json.dump(value, handle, ensure_ascii=False, indent=2, allow_nan=False)
        handle.write("\n")


def case_record(reader, directory, task):
    directory = directory.resolve()
    path = directory / "result.json"
    record = reader.json(path)
    ensure(
        record.get("protocol") == "live-product-comparison-v1",
        "Unsupported case result protocol",
    )
    ensure(
        record.get("case_id") == task["case_id"]
        and record.get("task_sha256") == summary.digest(task),
        "Case identity or objective differs from registration",
    )
    ensure(
        isinstance(record.get("finished_at"), str), "Case has no final runner export"
    )
    ensure(
        record.get("status") != "running" or bool(record.get("error")),
        "Case is still running",
    )
    checkpoint = directory / "checkpoint.json"
    if checkpoint.exists():
        ensure(
            reader.json(checkpoint).get("phase") == "finished",
            "Case checkpoint is not a finished runner export",
        )
    report = directory / "final_report.md"
    text = reader.text(report) if report.exists() else ""
    bundle_path = directory / "review-bundle.json"
    bundle = reader.json(bundle_path) if bundle_path.exists() else {}
    if record.get("calls") and bundle.get("calls"):
        ensure(
            summary.digest(record["calls"]) == summary.digest(bundle["calls"]),
            "Case result and review-bundle calls disagree",
        )
    files = []
    for name in COPY_FILES:
        source = directory / name
        if source.exists():
            ensure(
                source.is_file() and source.resolve().is_relative_to(directory),
                "Allowlisted artifact escapes its case directory",
            )
            reader.binary(source)
            files.append(
                {
                    "name": name,
                    "source": str(source),
                    "sha256": reader.files[str(source.resolve())],
                }
            )
    ensure(
        any(item["name"] == "run.db" for item in files),
        "A selected case has no auditable run.db",
    )
    return {
        "case_id": task["case_id"],
        "directory": directory,
        "result": record,
        "files": files,
        "calls": record.get("calls") or bundle.get("calls"),
        "delivered": bool(text.strip())
        and record.get("report_available") is True
        and record.get("research_completed") is True,
    }


def index_rows(case, field):
    identity = case["result"].get("identity") or {}
    rows = (case.get("calls") or {}).get(field)
    if not isinstance(rows, list) or not all(
        isinstance(identity.get(k), str) for k in ("owner_id", "run_id")
    ):
        return None
    output = {}
    for row in rows:
        ensure(
            isinstance(row, dict) and isinstance(row.get("id"), str),
            "Call accounting row has no stable ID",
        )
        key = (identity["owner_id"], identity["run_id"], row["id"])
        ensure(key not in output, "Call accounting contains a duplicate physical ID")
        output[key] = row
    return output


def union_maps(maps):
    output, complete = {}, True
    for values in maps:
        if values is None:
            complete = False
            continue
        for key, row in values.items():
            ensure(
                key not in output or summary.digest(output[key]) == summary.digest(row),
                "Shared physical accounting record changed across parent and recovery",
            )
            output[key] = row
    return output, complete


def ids(values):
    return [
        {
            "owner_id": key[0],
            "run_id": key[1],
            "id": key[2],
            "record_sha256": summary.digest(row),
        }
        for key, row in sorted(values.items())
    ]


def usage_metric(rows, field, complete, unaccounted):
    values = [row.get(field) for row in rows]
    known = [value for value in values if summary.number(value)]
    return {
        "total": sum(known)
        if complete and not unaccounted and len(known) == len(values)
        else None,
        "known_subtotal": sum(known),
        "unknown_usage_records": len(values) - len(known),
        "attempts_without_usage": unaccounted,
    }


def accounting(attempts, usage, *, complete):
    groups = {}
    for kind in ("model", "source", "all"):
        calls = {
            key: row
            for key, row in attempts.items()
            if kind == "all" or summary.kind(row) == kind
        }
        rows = [
            row for row in usage.values() if kind == "all" or summary.kind(row) == kind
        ]
        unaccounted = sum(
            (key[0], key[1], row.get("usage_id")) not in usage
            for key, row in calls.items()
        )
        metrics = {
            "estimated_cost_usd": usage_metric(
                rows, "estimated_cost_usd", complete, unaccounted
            )
        }
        model_rows = [row for row in rows if summary.kind(row) == "model"]
        missing_model_usage = sum(
            (key[0], key[1], row.get("usage_id")) not in usage
            for key, row in calls.items()
            if summary.kind(row) == "model"
        )
        for field in ("input_tokens", "output_tokens"):
            metrics[field] = (
                {
                    "total": None,
                    "known_subtotal": None,
                    "unknown_usage_records": 0,
                    "attempts_without_usage": 0,
                    "applicability": "not_applicable",
                }
                if kind == "source"
                else usage_metric(model_rows, field, complete, missing_model_usage)
            )
        components = [
            metrics[field]["total"] for field in ("input_tokens", "output_tokens")
        ]
        groups[kind] = {
            "physical_calls": len(calls) if complete else None,
            "observed_physical_calls": len(calls),
            "usage_records": len(rows),
            "token_basis": "not_applicable" if kind == "source" else "model_usage_only",
            **metrics,
            "total_tokens": sum(components)
            if all(summary.number(v) for v in components)
            else None,
            "unknown_outcome_possible_attempts": sum(
                row.get("unknown_outcome_possible") is True for row in calls.values()
            ),
        }
    return {
        "complete_id_accounting": complete,
        "by_kind": groups,
        "attempt_records": ids(attempts),
        "usage_records": ids(usage),
    }


def recovery_accounting(original, recovered):
    parent = original[RECOVERED_CASE]
    for name in ("owner_id", "project_id", "run_id"):
        ensure(
            parent["result"]["identity"].get(name)
            == recovered["result"]["identity"].get(name),
            "Recovery changed the parent run identity",
        )
    parent_attempts, parent_usage = (
        index_rows(parent, "attempts"),
        index_rows(parent, "usage_records"),
    )
    new_attempts, new_usage = (
        index_rows(recovered, "attempts"),
        index_rows(recovered, "usage_records"),
    )
    ensure(
        all(
            value is not None
            for value in (parent_attempts, parent_usage, new_attempts, new_usage)
        ),
        "Recovery requires complete parent and child physical accounting exports",
    )
    ensure(
        parent_attempts.keys() <= new_attempts.keys()
        and parent_usage.keys() <= new_usage.keys(),
        "Recovery does not retain all parent calls and usage IDs",
    )
    union_maps([parent_attempts, new_attempts])
    union_maps([parent_usage, new_usage])
    delta_attempts = {
        key: row for key, row in new_attempts.items() if key not in parent_attempts
    }
    delta_usage = {
        key: row for key, row in new_usage.items() if key not in parent_usage
    }
    original_attempts, attempts_complete = union_maps(
        [index_rows(case, "attempts") for case in original.values()]
    )
    original_usage, usage_complete = union_maps(
        [index_rows(case, "usage_records") for case in original.values()]
    )
    all_attempts, _ = union_maps([original_attempts, delta_attempts])
    all_usage, _ = union_maps([original_usage, delta_usage])
    selected = {**original, RECOVERED_CASE: recovered}
    selected_attempts, _ = union_maps(
        [index_rows(case, "attempts") for case in selected.values()]
    )
    selected_usage, _ = union_maps(
        [index_rows(case, "usage_records") for case in selected.values()]
    )
    ensure(
        all_attempts == selected_attempts and all_usage == selected_usage,
        "Selected cohort does not match parent plus incremental physical records",
    )
    complete = attempts_complete and usage_complete
    return {
        "autonomous": accounting(original_attempts, original_usage, complete=complete),
        "recovery_increment": accounting(delta_attempts, delta_usage, complete=True),
        "operator_assisted_union": accounting(
            all_attempts, all_usage, complete=complete
        ),
        "parent_shared_records_unchanged": True,
        "selected_equals_autonomous_plus_increment": True,
        "parent_attempt_ids": ids(parent_attempts),
        "parent_usage_ids": ids(parent_usage),
    }


def assemble(original_root, recovery_case, output_dir):
    original_root, recovery_case, output_dir = (
        Path(value).resolve() for value in (original_root, recovery_case, output_dir)
    )
    ensure(not output_dir.exists(), "Output directory must be new")
    ensure(
        not output_dir.is_relative_to(original_root)
        and not output_dir.is_relative_to(recovery_case),
        "Output must be outside both input trees",
    )
    reader = summary.Reader()
    manifest = summary.load_manifest(reader, original_root)
    tasks = {task["case_id"]: task for task in manifest["tasks"]}
    original = {}
    for path in sorted(original_root.rglob("result.json")):
        record = reader.json(path)
        if record.get("protocol") != "live-product-comparison-v1":
            continue
        cid = record.get("case_id")
        ensure(
            cid in tasks and cid not in original,
            "Original root has an unknown or duplicate case",
        )
        original[cid] = case_record(reader, path.parent, tasks[cid])
    ensure(
        set(original) == set(summary.CASE_IDS),
        "Wait for all six original terminal exports before assembly",
    )
    recovered = case_record(reader, recovery_case, tasks[RECOVERED_CASE])
    audit_candidates = [
        path
        for path in (
            recovery_case / "recovery-audit.json",
            recovery_case.parent / "recovery-audit.json",
        )
        if path.is_file()
    ]
    ensure(
        len(audit_candidates) == 1,
        "Recovery must have one unambiguous recovery-audit.json",
    )
    audit_path = audit_candidates[0]
    audit = reader.json(audit_path)
    ensure(
        audit.get("protocol") == RECOVERY_PROTOCOL and audit.get("phase") == "finished",
        "Recovery audit has no finished terminal export",
    )
    ensure(
        type(audit.get("operator_resume_count")) is int
        and audit["operator_resume_count"] == 1,
        "Only the explicitly designated single operator resume is accepted",
    )
    ensure(
        audit.get("original_request_preserved") is True
        and audit.get("budget_extended") is False
        and audit.get("original_input_hashes_verified_after") is True,
        "Recovery audit does not preserve the original scope and budgets",
    )
    ensure(
        audit.get("code_snapshot_sha256") == manifest.get("code_snapshot_sha256"),
        "Recovery code treatment differs from the original registered snapshot",
    )
    recovery_marker = recovered["result"].get("recovery") or {}
    ensure(
        recovery_marker.get("protocol") == RECOVERY_PROTOCOL
        and recovery_marker.get("operator_resume_count") == 1,
        "Selected result is not the audited explicit recovery",
    )
    parent_result = original[RECOVERED_CASE]["directory"] / "result.json"
    ensure(
        audit.get("parent_result_sha256") == reader.files[str(parent_result)],
        "Recovery parent result hash does not match the original terminal result",
    )
    parent_db = original[RECOVERED_CASE]["directory"] / "run.db"
    if audit.get("parent_database_sha256") is not None:
        ensure(
            audit["parent_database_sha256"] == reader.files[str(parent_db)],
            "Recovery parent database hash differs",
        )
    costs = recovery_accounting(original, recovered)
    for field, actual in (
        ("parent_usage_ids", costs["parent_usage_ids"]),
        ("parent_attempt_ids", costs["parent_attempt_ids"]),
        ("new_usage_ids", costs["recovery_increment"]["usage_records"]),
        ("new_attempt_ids", costs["recovery_increment"]["attempt_records"]),
    ):
        ensure(
            sorted(audit.get(field, [])) == sorted(row["id"] for row in actual),
            "Recovery audit IDs differ from the independent exported-record accounting",
        )
    selected = {**original, RECOVERED_CASE: recovered}
    timestamp = datetime.now(UTC).isoformat()
    original_delivery = sum(case["delivered"] for case in original.values())
    assisted_delivery = sum(case["delivered"] for case in selected.values())
    recovery_summary = {
        "protocol": "operator-recovery-summary-v1",
        "created_at": timestamp,
        "expected_cases": 6,
        "operator_resume_count": 1,
        "autonomous_delivery": {
            "delivered": original_delivery,
            "expected": 6,
            "rate": original_delivery / 6,
        },
        "operator_assisted_delivery": {
            "delivered": assisted_delivery,
            "expected": 6,
            "rate": assisted_delivery / 6,
        },
        "additional_deliveries": assisted_delivery - original_delivery,
        "recovered_case": RECOVERED_CASE,
        "recovery_success_required_for_selection": False,
        "cost_policy": "Distinct physical attempt IDs count calls; distinct (owner,run,usage ID) records count tokens/cost. Shared records must match. Sum original cohort plus recovery increment, never original plus recovery cumulative. Unknown prices, tokens and possible transport costs remain unknown; this is not proof that failed calls were free.",
        "accounting": costs,
        "cases": [
            {
                "case_id": cid,
                "autonomous_delivered": original[cid]["delivered"],
                "selected_delivered": selected[cid]["delivered"],
                "intervention": "operator_resume" if cid == RECOVERED_CASE else "none",
                "autonomous_status": original[cid]["result"].get("status"),
                "autonomous_error": original[cid]["result"].get("error"),
                "selected_status": selected[cid]["result"].get("status"),
                "selected_error": selected[cid]["result"].get("error"),
            }
            for cid in summary.CASE_IDS
        ],
    }
    selection = {
        "protocol": PROTOCOL,
        "created_at": timestamp,
        "view": "operator_assisted",
        "original_root": str(original_root),
        "designated_recovery_case": str(recovery_case),
        "selection_rule": "Use this exact designated read-later recovery regardless of success or failure; byte-copy the other five original terminal cases. No best-of selection.",
        "parent_manifest_sha256": reader.files[str(original_root / "manifest.json")],
        "parent_experiment_id": manifest["experiment_id"],
        "operator_resume_count": 1,
        "audit_source": str(audit_path),
        "audit_sha256": reader.files[str(audit_path)],
        "copy_allowlist": list(COPY_FILES),
        "cases": [],
        "analysis_script_sha256": hashlib.sha256(
            Path(__file__).read_bytes()
        ).hexdigest(),
    }
    reader.verify_unchanged()
    output_dir.mkdir(parents=True, exist_ok=False)
    for cid in summary.CASE_IDS:
        case = selected[cid]
        destination = output_dir / "cases" / cid
        destination.mkdir(parents=True, exist_ok=False)
        copied = []
        for file in case["files"]:
            target = destination / file["name"]
            shutil.copyfile(file["source"], target)
            with target.open("rb") as handle:
                copied_hash = hashlib.file_digest(handle, "sha256").hexdigest()
            ensure(
                copied_hash == file["sha256"],
                "A selected artifact changed while copying",
            )
            copied.append(
                {**file, "selected_path": str(target.relative_to(output_dir))}
            )
        with closing(
            sqlite3.connect((destination / "run.db").as_uri() + "?mode=ro", uri=True)
        ) as conn:
            conn.execute("PRAGMA query_only=ON")
            ensure(
                conn.execute("PRAGMA quick_check").fetchall() == [("ok",)],
                "Selected database audit copy is inconsistent",
            )
        selection["cases"].append(
            {
                "case_id": cid,
                "selection": "operator_resumed"
                if cid == RECOVERED_CASE
                else "original_terminal",
                "source_directory": str(case["directory"]),
                "original_result_sha256": reader.files[
                    str(original[cid]["directory"] / "result.json")
                ],
                "selected_result_sha256": reader.files[
                    str(case["directory"] / "result.json")
                ],
                "files": copied,
            }
        )
    shutil.copyfile(audit_path, output_dir / "recovery-audit.json")
    reader.verify_unchanged()
    selection["input_files"] = [
        {"path": path, "sha256": sha} for path, sha in sorted(reader.files.items())
    ]
    selected_manifest = copy.deepcopy(manifest)
    selected_manifest.update(
        experiment_id=manifest["experiment_id"] + "-operator-assisted-selected",
        assembled_at=timestamp,
        original_experiment_id=manifest["experiment_id"],
        analysis_view="operator_assisted_selection",
        selection_protocol=PROTOCOL,
        selection={
            "file": "selection.json",
            "selection_record_sha256": summary.digest(selection),
            "recovery_summary": "recovery-summary.json",
            "recovery_summary_record_sha256": summary.digest(recovery_summary),
            "operator_resume_count": 1,
            "case_id": RECOVERED_CASE,
        },
        confirmation="Selected operator-assisted final view. Original six-case autonomous outcomes remain immutable and separately reported; one designated recovery is used regardless of its outcome.",
        autonomous_retry_policy=manifest.get("retry_policy"),
        retry_policy="Original six cases unchanged; exactly one separately authorized checkpoint resume for the designated read-later transport failure. This assembled view is not a fresh autonomous confirmation run.",
    )
    selected_manifest["limitations"] = [
        *manifest.get("limitations", []),
        "The read-later result includes one operator-authorized recovery. Report original autonomous delivery separately from this assisted view; never sum inherited recovery costs twice.",
    ]
    write_new(output_dir / "selection.json", selection)
    write_new(output_dir / "recovery-summary.json", recovery_summary)
    # Commit marker last: judge inputs are usable only after all copies verify.
    write_new(output_dir / "manifest.json", selected_manifest)
    return {
        "selection": selection,
        "recovery_summary": recovery_summary,
        "manifest": selected_manifest,
    }


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ("original-root", "recovery-case", "output-dir"):
        parser.add_argument("--" + name, type=Path, required=True)
    args = parser.parse_args(argv)
    try:
        result = assemble(args.original_root, args.recovery_case, args.output_dir)
    except (
        AssemblyError,
        summary.SummaryError,
        OSError,
        ValueError,
        KeyError,
        TypeError,
        sqlite3.Error,
    ) as error:
        print(
            json.dumps(
                {
                    "error": type(error).__name__,
                    "reason": str(error)
                    if isinstance(error, (AssemblyError, summary.SummaryError))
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
                "autonomous_delivery": result["recovery_summary"][
                    "autonomous_delivery"
                ],
                "operator_assisted_delivery": result["recovery_summary"][
                    "operator_assisted_delivery"
                ],
            }
        )
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
