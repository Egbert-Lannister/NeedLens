"""Read-only, post-experiment summaries of separate product comparison attempts.

Optional SQLite mode=ro receipt verification; no model calls, source retrieval,
or rewriting existing results.
The output directory must be new. Repeated --diagnostic-root arguments retain
additional attempts; sibling manifest directories under r2-root are also found.
"""

import argparse
import hashlib
import json
import runpy
import sqlite3
import sys
from collections import Counter
from contextlib import closing
from datetime import UTC, datetime
from pathlib import Path

CASE_IDS = (
    "habit-tracker-retention",
    "invoice-freelancers",
    "meeting-notes-action-items",
    "personal-finance-csv",
    "read-later-backlog",
    "self-hosted-analytics",
)
TITLES = dict(
    zip(
        CASE_IDS,
        (
            "习惯追踪留存",
            "自由职业者开票催款",
            "会议行动项",
            "个人财务 CSV",
            "稍后阅读积压",
            "自托管分析",
        ),
    )
)
WEIGHTS = {
    "evidence_grounding": 25,
    "coverage": 20,
    "counterevidence": 15,
    "decision_calibration": 20,
    "validation_plan": 10,
    "traceability": 10,
}
ARMS = ("need2code", "codex")
METRICS = (
    "model_calls",
    "source_calls",
    "input_tokens",
    "output_tokens",
    "total_tokens",
    "estimated_cost_usd",
)
SESSION_PROTOCOL = "research-agent-session-v1"
TURN_PROTOCOL = "research-agent-turn-v1"
CURSOR_PROTOCOL = "research-read-tool-errors-v1"


class SummaryError(ValueError):
    pass


def digest(value):
    return hashlib.sha256(
        json.dumps(value, sort_keys=True, ensure_ascii=True, allow_nan=False).encode()
    ).hexdigest()


def number(value):
    return type(value) in (int, float) and value >= 0


def strict_sum(values):
    return sum(values) if values and all(number(value) for value in values) else None


def strict_mean(values):
    total = strict_sum(values)
    return round(total / len(values), 6) if total is not None else None


class Reader:
    def __init__(self):
        self.files = {}

    def text(self, path):
        path = Path(path).resolve()
        raw = path.read_bytes()
        if len(raw) > 128 * 1024 * 1024:
            raise SummaryError("Input exceeds the 128 MiB analysis limit")
        self.files[str(path)] = hashlib.sha256(raw).hexdigest()
        # Match Path.read_text's universal-newline semantics used by the judge,
        # while the separate file hash above still preserves exact raw bytes.
        return raw.decode("utf-8-sig").replace("\r\n", "\n").replace("\r", "\n")

    def json(self, path):
        def nonfinite(_value):
            raise SummaryError("Nonfinite JSON value")

        return json.loads(self.text(path), parse_constant=nonfinite)

    def binary(self, path):
        path = Path(path).resolve()
        with path.open("rb") as handle:
            self.files[str(path)] = hashlib.file_digest(handle, "sha256").hexdigest()

    def identity_hash(self):
        # This pure serializer has no Django/database or provider initialization.
        path = Path(__file__).resolve().parents[1] / "need2code/research/identity.py"
        self.binary(path)
        return runpy.run_path(str(path))["bound_hash"]

    def verify_unchanged(self):
        for path, expected in self.files.items():
            with Path(path).open("rb") as handle:
                actual = hashlib.file_digest(handle, "sha256").hexdigest()
            if actual != expected:
                raise SummaryError(
                    "An input changed during analysis; no summary was written"
                )


def load_manifest(reader, root):
    value = reader.json(root / "manifest.json")
    tasks = value.get("tasks", [])
    if (
        value.get("protocol") != "live-product-comparison-v1"
        or len(tasks) != 6
        or {task.get("case_id") for task in tasks} != set(CASE_IDS)
    ):
        raise SummaryError(
            "Each attempt manifest must contain the same six registered cases"
        )
    return value


def kind(row):
    return row.get("kind") or (
        "source" if str(row.get("model", "")).startswith("source/") else "model"
    )


def metric_from_rows(rows, field, camel, pending):
    values = [row.get(field, row.get(camel)) for row in rows]
    if pending or any(not number(value) for value in values):
        return None
    return sum(values)


def run_metrics(result, calls):
    empty_repairs = {
        name: {"logical_corrections": None, "physical_attempts": None}
        for name in ("planning", "tool")
    }
    if not isinstance(calls, dict) or not isinstance(calls.get("attempts"), list):
        usage = result.get("usage_fallback") or {}
        records = result.get("usage_records")
        model_records = (
            [row for row in records if kind(row) == "model"]
            if isinstance(records, list)
            else None
        )
        complete = (
            model_records is not None
            and usage.get("unknownCalls") == 0
            and usage.get("modelCalls") == len(model_records)
        )
        observed = {}
        for field, camel in (
            ("input_tokens", "inputTokens"),
            ("output_tokens", "outputTokens"),
            ("total_tokens", "totalTokens"),
        ):
            values = [row.get(field, row.get(camel)) for row in model_records or []]
            observed[field] = sum(value for value in values if number(value))
            observed[field + "_complete"] = all(number(value) for value in values)
        tokens = {
            field: observed[field]
            if complete and observed[field + "_complete"]
            else None
            if model_records is not None
            else usage.get(camel)
            for field, camel in (
                ("input_tokens", "inputTokens"),
                ("output_tokens", "outputTokens"),
                ("total_tokens", "totalTokens"),
            )
        }
        return {
            "model_calls": usage.get("modelCalls"),
            "source_calls": usage.get("toolCalls"),
            **tokens,
            "model_token_accounting": {
                **{
                    "observed_" + field: observed[field]
                    if model_records is not None
                    else None
                    for field in ("input_tokens", "output_tokens", "total_tokens")
                },
                "unknown_usage_records": sum(
                    any(
                        not number(row.get(field, row.get(camel)))
                        for field, camel in (
                            ("input_tokens", "inputTokens"),
                            ("output_tokens", "outputTokens"),
                            ("total_tokens", "totalTokens"),
                        )
                    )
                    for row in model_records
                )
                if model_records is not None
                else None,
                "attempts_without_usage": None,
                "source_tokens": "not_applicable",
                "basis": "independent usage_records reconciled with usage_fallback counts; ledger bindings unavailable"
                if model_records is not None
                else "usage_fallback; individual model token records unavailable",
            },
            "estimated_cost_usd": usage.get("estimatedCostUsd"),
            "repairs": empty_repairs,
            "unclassified_ordinal_one_attempts": None,
            "unknown_outcome_attempts": usage.get("unknownCalls"),
            "count_basis": "usage_fallback; correction identities unavailable"
            if usage
            else "unavailable",
        }
    attempts = calls["attempts"]
    ids = [row.get("id") for row in attempts]
    if any(not isinstance(key, str) for key in ids) or len(ids) != len(set(ids)):
        raise SummaryError("Attempt export contains missing or duplicate IDs")
    rows = calls.get("usage_records")
    if not isinstance(rows, list):
        rows = result.get("usage_records", [])
    summary = calls.get("summary") or {}
    metrics = {
        "model_calls": sum(kind(row) == "model" for row in attempts),
        "source_calls": sum(kind(row) == "source" for row in attempts),
        "count_basis": "exported physical ledger attempts, including unsettled attempts",
        "unknown_outcome_attempts": sum(
            row.get("unknown_outcome_possible") is True
            or row.get("status") in {"started", "inherited_unknown"}
            for row in attempts
        ),
    }
    for field, camel in (
        ("input_tokens", "inputTokens"),
        ("output_tokens", "outputTokens"),
        ("estimated_cost_usd", "estimatedCostUsd"),
    ):
        values = []
        # Source-page usage tokens are not applicable, rather than missing LLM tokens.
        for selected in (
            ("model", "source") if field == "estimated_cost_usd" else ("model",)
        ):
            saved = summary.get(selected, {}).get(field)
            if isinstance(saved, dict) and "total" in saved:
                values.append(saved["total"])
            else:
                selected_rows = [row for row in rows if kind(row) == selected]
                pending = any(
                    kind(row) == selected and not row.get("usage_id")
                    for row in attempts
                )
                if any(kind(row) == selected for row in attempts) and not selected_rows:
                    pending = True
                values.append(metric_from_rows(selected_rows, field, camel, pending))
        metrics[field] = strict_sum(values)
    metrics["total_tokens"] = strict_sum(
        [metrics["input_tokens"], metrics["output_tokens"]]
    )
    metrics["total_tokens_basis"] = (
        "model_usage_input_plus_output; source-page tokens are not applicable; unknown model tokens remain unknown"
    )
    model_rows = [row for row in rows if kind(row) == "model"]
    model_attempts = [row for row in attempts if kind(row) == "model"]
    usage_ids = {row.get("id") for row in model_rows}
    observed = {
        field: sum(
            row.get(field, row.get(camel))
            for row in model_rows
            if number(row.get(field, row.get(camel)))
        )
        for field, camel in (
            ("input_tokens", "inputTokens"),
            ("output_tokens", "outputTokens"),
        )
    }
    metrics["model_token_accounting"] = {
        "observed_input_tokens": observed["input_tokens"],
        "observed_output_tokens": observed["output_tokens"],
        "observed_total_tokens": observed["input_tokens"] + observed["output_tokens"],
        "unknown_usage_records": sum(
            not number(row.get("input_tokens", row.get("inputTokens")))
            or not number(row.get("output_tokens", row.get("outputTokens")))
            for row in model_rows
        ),
        "attempts_without_usage": sum(
            not row.get("usage_id") or row["usage_id"] not in usage_ids
            for row in model_attempts
        ),
        "source_tokens": "not_applicable",
        "basis": "Only model usage records; known subtotals are lower bounds when model tokens are missing",
    }
    metrics["repairs"] = {}
    correction_rows = [
        row
        for row in attempts
        if type(row.get("ordinal")) is int and row["ordinal"] == 1
    ]
    for name, purpose in (
        ("planning", "research_planning"),
        ("tool", "research_agent_turn"),
    ):
        selected = [row for row in correction_rows if row.get("purpose") == purpose]
        metrics["repairs"][name] = {
            "logical_corrections": len({row["logical_task_key"] for row in selected}),
            "physical_attempts": len(selected),
            "attempt_ids": [row["id"] for row in selected],
            "statuses": dict(Counter(row.get("status", "unknown") for row in selected)),
        }
    metrics["unclassified_ordinal_one_attempts"] = sum(
        row.get("purpose") not in {"research_planning", "research_agent_turn"}
        for row in correction_rows
    )
    return metrics


def cursor_unknown(reason):
    return {
        "status": "unknown",
        "count": None,
        "export_count": None,
        "export_status": "receipt_payload_not_exported",
        "database_count": None,
        "count_basis": reason,
        "receipts": [],
        "category": "request_rejected/results_returned=false",
        "error_code": "CONTEXT_INVALID_CURSOR",
    }


def cursor_receipts(receipts, session_id, turn_id, hash_value):
    """Read only the committed turn's direct receipts, never nested histories."""
    if not isinstance(receipts, list):
        raise SummaryError("Committed tool receipt list is malformed")
    rows, seen = [], set()
    for receipt in receipts:
        if not isinstance(receipt, dict) or not isinstance(receipt.get("call_id"), str):
            raise SummaryError("Committed tool receipt lacks an identity")
        if receipt["call_id"] in seen:
            raise SummaryError("Duplicate committed tool call identity")
        seen.add(receipt["call_id"])
        value = receipt.get("value")
        if receipt.get("name") != "research_find_evidence" or not isinstance(
            value, dict
        ):
            continue
        if (
            value.get("protocol") == CURSOR_PROTOCOL
            and value.get("request_rejected") is True
            and value.get("results_returned") is False
            and isinstance(value.get("error"), dict)
            and value["error"].get("code") == "CONTEXT_INVALID_CURSOR"
        ):
            rows.append(
                {
                    "session_id": session_id,
                    "turn_id": turn_id,
                    "call_id": receipt["call_id"],
                    "receipt_sha256": hash_value(receipt),
                    "tool": receipt["name"],
                    "error_code": "CONTEXT_INVALID_CURSOR",
                    "category": "request_rejected/results_returned=false",
                }
            )
    return rows


def ordered_cursor_receipts(rows):
    identities = [(row["session_id"], row["call_id"]) for row in rows]
    if len(identities) != len(set(identities)):
        raise SummaryError("Cursor receipt repeats a committed call identity")
    return sorted(
        rows, key=lambda row: (row["session_id"], row["turn_id"], row["call_id"])
    )


def _database_cursor_receipts(reader, path, bundle, identity):
    """Follow sealed session -> turn references in a read-only SQLite snapshot."""
    run = bundle.get("run", {})
    if (
        not all(
            isinstance(identity.get(key), str) and identity[key] == run.get(field)
            for key, field in (
                ("run_id", "id"),
                ("owner_id", "owner_id"),
                ("project_id", "project_id"),
            )
        )
        or type(run.get("revision")) is not int
    ):
        raise SummaryError("Cursor receipt run identity is unavailable or inconsistent")
    steps = bundle.get("steps")
    if not isinstance(steps, list):
        raise SummaryError("Cursor receipt step inventory is unavailable")
    exported = {step["id"]: step for step in steps}
    if len(exported) != len(steps):
        raise SummaryError("Cursor receipt export has duplicate steps")
    hash_value = reader.identity_hash()
    database = path.with_name("run.db")
    reader.binary(database)
    wal = Path(str(database) + "-wal")
    had_wal = wal.exists()
    if had_wal:
        reader.binary(wal)
    rows, committed = [], set()
    with closing(
        sqlite3.connect(database.resolve().as_uri() + "?mode=ro", uri=True)
    ) as conn:
        conn.row_factory = sqlite3.Row
        conn.execute("PRAGMA query_only=ON")
        conn.execute("BEGIN")

        def sealed(row):
            meta = exported.get(row["id"], {})
            if any(meta.get(k) != row[k] for k in ("tool", "status")) or any(
                meta.get(k + "_sha256")
                != (
                    hashlib.sha256(row[k].encode("utf-8")).hexdigest()
                    if row[k]
                    else None
                )
                for k in ("input", "output")
            ):
                raise SummaryError(
                    "Cursor receipt database/export step hashes disagree"
                )
            return json.loads(row["input"]), json.loads(row["output"])

        sessions = conn.execute(
            "SELECT id,tool,status,input,output FROM AgentStep WHERE runId=? AND tool=?",
            (identity["run_id"], "research_agent_session"),
        ).fetchall()
        for session in sessions:
            header = json.loads(session["input"])
            if header.get("revision") != run["revision"]:
                continue
            header, saved = sealed(session)
            if (
                header.get("protocol") != SESSION_PROTOCOL
                or header.get("ownerId") != identity["owner_id"]
                or header.get("runId") != identity["run_id"]
                or saved.get("protocol") != SESSION_PROTOCOL
                or saved.get("stateHash")
                != hash_value({k: v for k, v in saved.items() if k != "stateHash"})
                or not isinstance(saved.get("turns"), list)
            ):
                raise SummaryError("Cursor receipt session binding is invalid")
            tool_count, seen = 0, set()
            for ref in saved["turns"]:
                turn_id = ref["stepId"]
                if turn_id in seen:
                    raise SummaryError("Cursor receipt session repeats a turn")
                seen.add(turn_id)
                row = conn.execute(
                    "SELECT id,tool,status,input,output FROM AgentStep WHERE runId=? AND id=?",
                    (identity["run_id"], turn_id),
                ).fetchone()
                if row is None:
                    raise SummaryError("Cursor receipt turn is missing")
                turn = json.loads(row["input"])
                if (
                    turn.get("protocol") != TURN_PROTOCOL
                    or turn.get("sessionId") != session["id"]
                    or turn.get("runId") != identity["run_id"]
                    or turn.get("ownerId") != identity["owner_id"]
                    or turn.get("revision") != run["revision"]
                    or hash_value(turn) != ref["inputHash"]
                ):
                    raise SummaryError("Cursor receipt turn binding is invalid")
                if not row["output"]:
                    if row["status"] != "pending" or ref["outputHash"] is not None:
                        raise SummaryError("Uncommitted cursor receipt is inconsistent")
                    continue
                _, output = sealed(row)
                if (
                    row["tool"] != "research_agent_turn"
                    or row["status"] != "completed"
                    or output.get("protocol") != TURN_PROTOCOL
                    or hash_value(output) != ref["outputHash"]
                    or turn_id in committed
                ):
                    raise SummaryError("Cursor receipt committed turn is inconsistent")
                committed.add(turn_id)
                direct = output.get("tool_receipts")
                rows.extend(cursor_receipts(direct, session["id"], turn_id, hash_value))
                tool_count += len(direct)
            if tool_count != saved.get("toolCalls"):
                raise SummaryError("Cursor receipt session tool count disagrees")
        expected = {
            step["id"]
            for step in steps
            if step.get("tool") == "research_agent_turn"
            and step.get("status") == "completed"
            and step.get("revision") == run["revision"]
        }
        if committed != expected:
            raise SummaryError("Cursor receipt committed turn inventory is incomplete")
    if wal.exists() != had_wal:
        raise SummaryError("Cursor receipt database WAL changed during analysis")
    return ordered_cursor_receipts(rows)


def _export_cursor_receipts(reader, record, bundle):
    """Enriched exports require the same committed session->turn bindings."""
    run, steps = bundle.get("run", {}), bundle.get("steps")
    if not isinstance(steps, list):
        return None
    selected = [step for step in steps if step.get("revision") == run.get("revision")]
    sessions = [
        step for step in selected if step.get("tool") == "research_agent_session"
    ]
    turns = [step for step in selected if step.get("tool") == "research_agent_turn"]
    if not sessions or any(
        not isinstance(step.get("input"), dict)
        or (
            step.get("status") != "pending" and not isinstance(step.get("output"), dict)
        )
        for step in [*sessions, *turns]
    ):
        return None
    if any(not isinstance(session.get("output"), dict) for session in sessions):
        return None
    identity = record.get("identity", {})
    if not all(
        isinstance(identity.get(key), str) and identity[key] == run.get(field)
        for key, field in (
            ("run_id", "id"),
            ("owner_id", "owner_id"),
            ("project_id", "project_id"),
        )
    ):
        raise SummaryError("Exported cursor receipt run identity is inconsistent")
    hash_value = reader.identity_hash()
    index = {step["id"]: step for step in turns}
    if len(index) != len(turns) or len({s["id"] for s in sessions}) != len(sessions):
        raise SummaryError("Exported cursor receipts repeat a step")
    rows, committed = [], set()
    for session in sessions:
        header, saved = session["input"], session["output"]
        if (
            hash_value(header) != session.get("input_sha256")
            or hash_value(saved) != session.get("output_sha256")
            or header.get("protocol") != SESSION_PROTOCOL
            or saved.get("protocol") != SESSION_PROTOCOL
            or header.get("runId") != run.get("id")
            or header.get("ownerId") != run.get("owner_id")
            or header.get("revision") != run.get("revision")
            or saved.get("stateHash")
            != hash_value({k: v for k, v in saved.items() if k != "stateHash"})
            or not isinstance(saved.get("turns"), list)
        ):
            raise SummaryError("Exported cursor receipt session binding is invalid")
        count, seen = 0, set()
        for ref in saved["turns"]:
            step = index.get(ref.get("stepId"))
            if step is None or step["id"] in seen:
                raise SummaryError("Exported cursor receipt turn inventory is invalid")
            seen.add(step["id"])
            turn, output = step["input"], step.get("output")
            if (
                turn.get("protocol") != TURN_PROTOCOL
                or turn.get("sessionId") != session["id"]
                or any(
                    turn.get(k) != header.get(k)
                    for k in ("runId", "ownerId", "revision")
                )
                or hash_value(turn) != ref.get("inputHash")
                or hash_value(turn) != step.get("input_sha256")
            ):
                raise SummaryError("Exported cursor receipt turn binding is invalid")
            if output is None:
                if (
                    step["status"] != "pending"
                    or ref.get("outputHash") is not None
                    or step.get("output_sha256") is not None
                ):
                    raise SummaryError(
                        "Exported pending cursor receipt is inconsistent"
                    )
                continue
            if (
                step["status"] != "completed"
                or output.get("protocol") != TURN_PROTOCOL
                or hash_value(output) != ref.get("outputHash")
                or hash_value(output) != step.get("output_sha256")
                or step["id"] in committed
            ):
                raise SummaryError("Exported cursor receipt output binding is invalid")
            committed.add(step["id"])
            direct = output.get("tool_receipts")
            rows.extend(cursor_receipts(direct, session["id"], step["id"], hash_value))
            count += len(direct)
        if count != saved.get("toolCalls"):
            raise SummaryError("Exported cursor receipt session count disagrees")
    if committed != {step["id"] for step in turns if step["status"] == "completed"}:
        raise SummaryError("Exported cursor receipt committed inventory is incomplete")
    return ordered_cursor_receipts(rows)


def summarize_cursor_receipts(reader, path, record, bundle):
    result = cursor_unknown(
        "No complete exported receipt payload or verified local database"
    )
    export_rows = _export_cursor_receipts(reader, record, bundle)
    if export_rows is not None:
        result.update(
            export_count=len(export_rows), export_status="complete_direct_turn_receipts"
        )
    database_rows = None
    if path.with_name("run.db").is_file():
        try:
            database_rows = _database_cursor_receipts(
                reader, path, bundle, record.get("identity", {})
            )
        except (sqlite3.Error, OSError, ValueError, KeyError, TypeError):
            result["database_status"] = "unavailable_or_unverifiable"
        else:
            result.update(
                database_count=len(database_rows),
                database_status="verified_committed_turns",
            )
    if (
        export_rows is not None
        and database_rows is not None
        and export_rows != database_rows
    ):
        raise SummaryError("Export and database cursor receipts disagree")
    selected = database_rows if database_rows is not None else export_rows
    if selected is not None:
        result.update(
            status="known",
            count=len(selected),
            receipts=selected,
            count_basis="sqlite_mode_ro_committed_session_turns"
            if database_rows is not None
            else "exported_direct_turn_receipts",
        )
    return result


def operator_selection(reader, root, manifest, cases):
    if manifest.get("analysis_view") != "operator_assisted_selection":
        return None
    selection = reader.json(root / "selection.json")
    recovery = reader.json(root / "recovery-summary.json")
    registered = manifest.get("selection", {})
    if (
        selection.get("protocol") != "operator-assisted-selection-v1"
        or recovery.get("protocol") != "operator-recovery-summary-v1"
        or digest(selection) != registered.get("selection_record_sha256")
        or digest(recovery) != registered.get("recovery_summary_record_sha256")
        or selection.get("operator_resume_count") != 1
        or recovery.get("operator_resume_count") != 1
        or {row.get("case_id") for row in selection.get("cases", [])} != set(CASE_IDS)
        or len(selection.get("cases", [])) != 6
        or {row.get("case_id") for row in recovery.get("cases", [])} != set(CASE_IDS)
        or len(recovery.get("cases", [])) != 6
    ):
        raise SummaryError("Operator-assisted selection provenance is incomplete")
    selected = {row["case_id"]: row for row in selection["cases"]}
    outcomes = {row["case_id"]: row for row in recovery["cases"]}
    for case in cases:
        cid = case["case_id"]
        if (
            not case.get("result_path")
            or reader.files[case["result_path"]]
            != selected[cid].get("selected_result_sha256")
            or case["delivered"] != outcomes[cid].get("selected_delivered")
            or selected[cid].get("selection")
            != (
                "operator_resumed"
                if cid == "read-later-backlog"
                else "original_terminal"
            )
        ):
            raise SummaryError(
                "Operator-assisted selected result differs from its frozen mapping"
            )
    for field, flag in (
        ("autonomous_delivery", "autonomous_delivered"),
        ("operator_assisted_delivery", "selected_delivered"),
    ):
        saved = recovery.get(field, {})
        count = sum(row.get(flag) is True for row in outcomes.values())
        if saved != {"delivered": count, "expected": 6, "rate": count / 6}:
            raise SummaryError("Operator-assisted delivery denominator is inconsistent")
    return {
        "view": "operator_assisted",
        "operator_resume_count": 1,
        "recovered_case": "read-later-backlog",
        "autonomous_delivery": recovery["autonomous_delivery"],
        "operator_assisted_delivery": recovery["operator_assisted_delivery"],
        "additional_deliveries": recovery["additional_deliveries"],
        "selection_path": str(root / "selection.json"),
        "recovery_summary_path": str(root / "recovery-summary.json"),
        "accounting_note": "Stage costs are cumulative selected-cohort costs. Do not add them to the original cohort; recovery-summary.json separately verifies original plus incremental physical usage IDs.",
    }


def summarize_stage(reader, root, label, *, excludes=()):
    root = Path(root).resolve()
    manifest = load_manifest(reader, root)
    tasks = {task["case_id"]: task for task in manifest["tasks"]}
    records = {}
    for path in sorted(root.rglob("result.json")):
        if any(path.resolve().is_relative_to(other) for other in excludes):
            continue
        record = reader.json(path)
        if record.get("protocol") != "live-product-comparison-v1":
            continue
        cid = record.get("case_id")
        if cid not in tasks or cid in records:
            raise SummaryError(
                "Unknown or duplicate case result within an attempt root"
            )
        if record.get("task_sha256") != digest(tasks[cid]):
            raise SummaryError("Case task hash does not match its attempt manifest")
        bundle_path = path.with_name("review-bundle.json")
        bundle = reader.json(bundle_path) if bundle_path.exists() else {}
        calls = record.get("calls") or bundle.get("calls")
        if (
            record.get("calls")
            and bundle.get("calls")
            and digest(record["calls"]) != digest(bundle["calls"])
        ):
            raise SummaryError("Result and review-bundle call exports disagree")
        report_path = path.with_name("final_report.md")
        report = reader.text(report_path) if report_path.exists() else ""
        delivered = (
            bool(report.strip())
            and record.get("report_available") is True
            and record.get("research_completed") is True
        )
        records[cid] = {
            "case_id": cid,
            "result_path": str(path.resolve()),
            "status": record.get("status"),
            "stage": record.get("stage"),
            "error_codes": list(
                dict.fromkeys(
                    code
                    for code in (record.get("error"), record.get("run_error"))
                    if code
                )
            ),
            "delivered": delivered,
            "report_file_present": bool(report.strip()),
            "report_sha256": digest(report),
            "duration_s": record.get("duration_s"),
            "export_errors": record.get("export_errors", {}),
            "result_record_sha256": digest(record),
            **run_metrics(record, calls),
            "cursor_error_receipts": summarize_cursor_receipts(
                reader, path, record, bundle
            ),
        }
    cases = []
    for cid in CASE_IDS:
        cases.append(
            records.get(
                cid,
                {
                    "case_id": cid,
                    "status": "no_final_result_export",
                    "error_codes": [],
                    "delivered": None,
                    "result_path": None,
                    **run_metrics({}, None),
                    "cursor_error_receipts": cursor_unknown("No final result export"),
                },
            )
        )
    aggregate = {
        "expected_cases": 6,
        "observed_cases": len(records),
        "delivered_cases": sum(row["delivered"] is True for row in cases),
        "unknown_delivery_cases": sum(row["delivered"] is None for row in cases),
        "delivery_rate": sum(row["delivered"] is True for row in cases) / 6
        if len(records) == 6
        else None,
        "complete_stage_totals": len(records) == 6,
        **{key: strict_sum([row[key] for row in cases]) for key in METRICS},
        "observed_subtotals": {
            key: sum(row[key] for row in cases if number(row[key])) for key in METRICS
        },
        "repairs": {
            name: {
                key: strict_sum([row["repairs"][name][key] for row in cases])
                for key in ("logical_corrections", "physical_attempts")
            }
            for name in ("planning", "tool")
        },
        "cursor_error_receipts": {
            "count": strict_sum(
                [row["cursor_error_receipts"]["count"] for row in cases]
            ),
            "known_cases": sum(
                row["cursor_error_receipts"]["count"] is not None for row in cases
            ),
            "observed_subtotal": sum(
                row["cursor_error_receipts"]["count"] or 0 for row in cases
            ),
            "interpretation": "Committed rejected local pagination requests; not model corrections or source calls. Missing receipt payloads remain unknown.",
        },
        "model_token_accounting": {
            "observed_total_tokens": sum(
                row["model_token_accounting"]["observed_total_tokens"] or 0
                for row in cases
            ),
            "unknown_usage_records": strict_sum(
                [
                    row["model_token_accounting"]["unknown_usage_records"]
                    for row in cases
                ]
            ),
            "attempts_without_usage": strict_sum(
                [
                    row["model_token_accounting"]["attempts_without_usage"]
                    for row in cases
                ]
            ),
            "source_tokens": "not_applicable",
        },
    }
    intervention = operator_selection(reader, root, manifest, cases)
    return {
        "available": True,
        "label": "操作员恢复辅助后的最终视图" if intervention else label,
        "operator_intervention": intervention,
        "root": str(root),
        "experiment_id": manifest.get("experiment_id"),
        "manifest_sha256": digest(manifest),
        "cases": cases,
        "aggregate": aggregate,
        "tasks": manifest["tasks"],
        "configuration": manifest.get("need2code"),
        "codex_reuse": manifest.get("codex"),
        "limitations": manifest.get("limitations", []),
    }


def score_order(row, arms):
    order = row.get("order", {})
    if set(order) != {"A", "B"} or set(order.values()) != set(ARMS):
        raise SummaryError(
            "Judge order does not map both anonymous labels to both arms"
        )
    output = {
        "order_index": row.get("order_index"),
        "order": order,
        "status": row.get("status"),
        "scores_by_arm": dict.fromkeys(ARMS),
        "preferred_arm": None,
        "failure": row.get("failure"),
        "usage": row.get("usage"),
        "duration_s": row.get("duration_s"),
    }
    if row.get("status") != "valid":
        return output
    judgment = row.get("judgment", {})
    for label, arm in order.items():
        report = judgment.get("reports", {}).get(label)
        if arms[arm]["delivered"] is False:
            if report is not None:
                raise SummaryError("V2 missing report judgment must be null")
            score = 0.0
        else:
            dimensions = (
                report.get("dimensions", {}) if isinstance(report, dict) else {}
            )
            if set(dimensions) != set(WEIGHTS) or any(
                type(item.get("score")) is not int or not 0 <= item["score"] <= 4
                for item in dimensions.values()
            ):
                raise SummaryError("Valid judgment has invalid dimension scores")
            score = round(
                sum(
                    dimensions[name]["score"] * weight
                    for name, weight in WEIGHTS.items()
                )
                / 4,
                6,
            )
        if row.get("scores_by_arm", {}).get(arm, score) != score:
            raise SummaryError(
                "Stored judge score differs from the fixed-weight recomputation"
            )
        output["scores_by_arm"][arm] = score
    preference = judgment.get("preference")
    if preference not in {"A", "B", "tie"}:
        raise SummaryError("Invalid preference in a valid judgment")
    output["preferred_arm"] = order.get(preference, "tie")
    return output


def summarize_judge(reader, directory, final_stage):
    path = Path(directory).resolve() / "comparison-report.json"
    if not path.exists():
        return {
            "available": False,
            "status": "no_final_judge_report",
            "expected_cases": 6,
            "cases": [],
            "aggregate": {
                arm: {"quality_on_completed": None, "delivery_adjusted_mean": None}
                for arm in ARMS
            },
        }
    saved = reader.json(path)
    if (
        saved.get("protocol") != "live-product-judge-v2"
        or saved.get("weights") != WEIGHTS
        or saved.get("expected_cases") != 6
        or saved.get("experiment_id") != final_stage["experiment_id"]
    ):
        raise SummaryError(
            "Judge report protocol, weights, denominator or experiment differs"
        )
    case_index = {row["case_id"]: row for row in saved.get("cases", [])}
    if len(saved.get("cases", [])) != 6 or set(case_index) != set(CASE_IDS):
        raise SummaryError("Judge must retain exactly all six cases")
    final_index = {row["case_id"]: row for row in final_stage["cases"]}
    cases, calls = [], []
    for cid in CASE_IDS:
        case = case_index[cid]
        arms = case.get("arms", {})
        if set(arms) != set(ARMS) or any(
            type(arm.get("delivered")) is not bool for arm in arms.values()
        ):
            raise SummaryError("Judge delivery flags are incomplete")
        product = final_index[cid]
        if (
            product["delivered"] is None
            or arms["need2code"]["delivered"] != product["delivered"]
        ):
            raise SummaryError("Judge delivery flag differs from final product result")
        if arms["need2code"].get("record_sha256") not in (
            None,
            product["result_record_sha256"],
        ) or arms["need2code"].get("report_sha256") not in (
            None,
            product["report_sha256"],
        ):
            raise SummaryError("Judge used different product result or report bytes")
        orders = [score_order(row, arms) for row in case.get("judgments", [])]
        if len(orders) != 2 or sorted(row["order_index"] for row in orders) != [1, 2]:
            raise SummaryError("Each case requires both original judge orders")
        orders.sort(key=lambda row: row["order_index"])
        if orders[0]["order"]["A"] != orders[1]["order"]["B"]:
            raise SummaryError("Judge orders are not swapped")
        paired = all(row["status"] == "valid" for row in orders)
        scores = {}
        for arm in ARMS:
            quality = (
                strict_mean([row["scores_by_arm"][arm] for row in orders])
                if paired and arms[arm]["delivered"]
                else None
            )
            scores[arm] = {
                "delivered": arms[arm]["delivered"],
                "quality_on_completed": quality,
                "delivery_adjusted_score": quality if arms[arm]["delivered"] else 0.0,
            }
        for row, original in zip(
            orders, sorted(case["judgments"], key=lambda item: item["order_index"])
        ):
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
        delivered = [row for row in cases if row["scores"][arm]["delivered"]]
        aggregate[arm] = {
            "expected_cases": 6,
            "delivered_cases": len(delivered),
            "quality_measured_cases": sum(
                row["scores"][arm]["quality_on_completed"] is not None for row in cases
            ),
            "quality_on_completed": strict_mean(
                [row["scores"][arm]["quality_on_completed"] for row in delivered]
            ),
            "delivery_adjusted_mean": strict_mean(
                [row["scores"][arm]["delivery_adjusted_score"] for row in cases]
            ),
        }
    usage = {}
    for field in ("prompt_tokens", "completion_tokens", "total_tokens"):
        values = []
        for row in calls:
            record = row.get("usage") or {}
            value = record.get(field)
            if field == "total_tokens" and value is None:
                value = strict_sum(
                    [record.get("prompt_tokens"), record.get("completion_tokens")]
                )
            values.append(value)
        usage[field] = strict_sum(values) if calls else 0
    return {
        "available": True,
        "protocol": saved["protocol"],
        "expected_cases": 6,
        "cases": cases,
        "aggregate": aggregate,
        "recorded_judge_orders": len(calls),
        "valid_orders": sum(row["status"] == "valid" for row in calls),
        "complete_pairs": sum(row["paired_valid"] for row in cases),
        "usage": usage,
        "duration_sum_s": strict_sum([row["duration_s"] for row in calls]),
        "estimated_cost_usd": strict_sum([row["estimated_cost_usd"] for row in calls])
        if calls
        else 0,
        "order_disagreement_cases": [
            row["case_id"] for row in cases if row["order_disagreement"]
        ],
        "saved_aggregate": saved.get("aggregate"),
        "limitations": saved.get("limitations", []),
    }


def build_summary(r2_root, confirmation_root, judge_dir, diagnostic_roots=()):
    reader = Reader()
    r2_root, confirmation_root = (
        Path(r2_root).resolve(),
        Path(confirmation_root).resolve(),
    )
    candidates = {Path(path).resolve() for path in diagnostic_roots}
    candidates.update(
        path.resolve()
        for path in r2_root.iterdir()
        if path.is_dir()
        and (path / "manifest.json").exists()
        and path.resolve() != confirmation_root
    )
    candidates.discard(r2_root)
    candidates.discard(confirmation_root)
    # Recovery exports are inherited continuations, not fresh pilot cases.
    recovery_roots = set()
    for path in r2_root.rglob("recovery-manifest.json"):
        value = reader.json(path)
        if value.get("protocol") == "live-product-known-transport-recovery-v1":
            recovery_roots.add(path.parent.resolve())
    excluded = (*candidates, confirmation_root, *recovery_roots)
    pilot = summarize_stage(reader, r2_root, "r2 先导运行", excludes=excluded)
    final_stage = summarize_stage(
        reader,
        confirmation_root,
        "最终确认运行",
        excludes=tuple(
            path for path in candidates if path.is_relative_to(confirmation_root)
        ),
    )
    diagnostics = [
        summarize_stage(
            reader,
            path,
            f"保留诊断尝试：{path.name}",
            excludes=tuple(
                other
                for other in excluded
                if other != path and other.is_relative_to(path)
            ),
        )
        for path in sorted(candidates)
    ]
    for stage in [final_stage, *diagnostics]:
        if stage["tasks"] != pilot["tasks"]:
            raise SummaryError(
                "Objectives or task registrations differ across attempts"
            )
    parent = reader.json(r2_root / "manifest.json").get("parent_experiment")
    r1 = {
        "available": False,
        "reason": "No accessible sibling r1 manifest; original preservation check is external",
    }
    if isinstance(parent, str) and Path(parent).name == parent:
        parent_root = r2_root.parent / parent
        if (parent_root / "manifest.json").exists():
            r1 = summarize_stage(reader, parent_root, "r1 原始运行")
            old_summary = parent_root / "experiment-summary.json"
            if old_summary.exists():
                r1["historical_judge_summary"] = reader.json(old_summary)
            r1["quality_comparability"] = (
                "Historical v1 and exploratory scores remain separate; no cross-protocol score gain is computed"
            )
    judged = summarize_judge(reader, judge_dir, final_stage)
    summary = {
        "protocol": "product-confirmation-summary-v1",
        "analysis_revision": "model-token-accounting-v2-cursor-receipts-v1-operator-selection-v1",
        "created_at": datetime.now(UTC).isoformat(),
        "expected_cases": 6,
        "stages": {
            "r1": r1,
            "pilot": pilot,
            "diagnostic_attempts": diagnostics,
            "confirmation": final_stage,
        },
        "judge": judged,
        "cost_policy": "Missing costs/tokens are unknown, never zero. Observed subtotals are not complete experiment totals; independent provider charges may not be exported.",
        "token_policy": "Model usage only: source-page token fields are not applicable and do not make model totals unknown. Missing model tokens remain unknown with known subtotals and missing-record/attempt counts.",
        "repair_policy": "Count ordinal=1 research_planning and research_agent_turn separately; unique logical keys count corrections, ledger rows count physical attempts. Frozen but unexecuted sidecars are not physical corrections.",
        "cursor_receipt_policy": "Count only direct committed research_find_evidence receipts with research-read-tool-errors-v1, CONTEXT_INVALID_CURSOR, request_rejected=true and results_returned=false. Export payload absence stays unknown; local SQLite mode=ro may independently verify sealed session references and exported step hashes. Never count request text, checkpoints or repeated conversation history; never add these receipts to model repairs or physical source calls.",
        "r1_preservation_verification": "Not inferred by this analysis; root-level before/after integrity audit remains separate.",
        "analysis_script_sha256": hashlib.sha256(
            Path(__file__).read_bytes()
        ).hexdigest(),
        "limitations": [
            "六题、每个版本每题单次运行；多次诊断属于开发过程，不能据此宣称独立留出验证或统计显著性。",
            "最终确认、先导及其他诊断尝试分别保留，不以成功尝试替换早期失败。",
            "Codex 沿用 r1 报告，不是同期重新运行；底层模型与工具不同，无法隔离架构效果。",
            "双顺序模型评审不等于独立人工金标；来源缺失或截断会限制证据核验。",
            "已交付报告的评审未知分保持 null；没有交付才按软件规则计交付调整分零。",
            "墙钟时间逐例记录；并行案例耗时之和不是实验总墙钟时长。",
        ],
    }
    reader.verify_unchanged()
    summary["input_files"] = [
        {"path": path, "sha256": sha} for path, sha in sorted(reader.files.items())
    ]
    return summary


def fmt(value):
    if value is None:
        return "未知"
    if isinstance(value, float):
        return f"{value:,.3f}".rstrip("0").rstrip(".")
    return str(value)


def markdown(summary):
    lines = [
        "# 产品研究确认实验汇总",
        "",
        f"生成时间：{summary['created_at']}。固定六题；本文件是事后分析，不修改原始实验。",
        "",
    ]
    stages = summary["stages"]
    for stage in [
        stages["r1"],
        stages["pilot"],
        *stages["diagnostic_attempts"],
        stages["confirmation"],
    ]:
        if not stage["available"]:
            lines += [
                "## r1 原始运行",
                "",
                "未找到可读取的原始清单；保留校验由单独完整性审计提供。",
                "",
            ]
            continue
        totals = stage["aggregate"]
        lines += [
            f"## {stage['label']}",
            "",
            f"实验 `{stage['experiment_id']}`。Need2Code 已导出 {totals['observed_cases']}/6 题，已交付 {totals['delivered_cases']} 题，{totals['unknown_delivery_cases']} 题没有最终结果导出。",
            "",
        ]
        intervention = stage.get("operator_intervention")
        if intervention:
            autonomous = intervention["autonomous_delivery"]
            assisted = intervention["operator_assisted_delivery"]
            lines += [
                f"原始自主交付：{autonomous['delivered']}/6；明确执行一次操作员恢复后的辅助交付：{assisted['delivered']}/6；新增交付：{intervention['additional_deliveries']}。这里是指定结果装配视图，不是新一轮自主实验。",
                "",
                "该视图的调用与成本已包含父运行；不要再与原轮累计数相加。恢复增量及按物理调用/用量 ID 去重的并集见 recovery-summary.json。",
                "",
            ]
        lines += [
            "| 案例 | 交付 | 状态 / 错误 | 模型调用 | 来源调用 | 模型输入 / 输出 tokens | 规划 / 工具纠正 | 游标请求拒绝 | 记录估算费用 USD |",
            "| --- | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |",
        ]
        for case in stage["cases"]:
            errors = ", ".join(case["error_codes"]) or case["status"] or "未知"
            corrections = " / ".join(
                fmt(case["repairs"][kind]["logical_corrections"])
                for kind in ("planning", "tool")
            )
            delivery = (
                "是"
                if case["delivered"]
                else "否"
                if case["delivered"] is False
                else "未知"
            )
            lines.append(
                f"| {TITLES[case['case_id']]} | {delivery} | {str(errors).replace('|', '/')} | {fmt(case['model_calls'])} | {fmt(case['source_calls'])} | {fmt(case['input_tokens'])} / {fmt(case['output_tokens'])} | {corrections} | {fmt(case['cursor_error_receipts']['count'])} | {fmt(case['estimated_cost_usd'])} |"
            )
        lines += [
            "",
            f"完整六题模型调用：{fmt(totals['model_calls'])}；来源调用：{fmt(totals['source_calls'])}；模型 tokens：{fmt(totals['total_tokens'])}；记录估算费用：{fmt(totals['estimated_cost_usd'])} USD。",
            "",
            f"模型 token 已知小计：{fmt(totals['model_token_accounting']['observed_total_tokens'])}；token 不完整的模型用量记录：{fmt(totals['model_token_accounting']['unknown_usage_records'])}；没有对应模型用量的物理调用：{fmt(totals['model_token_accounting']['attempts_without_usage'])}。来源抓取 token 为不适用，不参与模型 token 合计。",
            "",
            f"已提交游标请求拒绝：{fmt(totals['cursor_error_receipts']['count'])}；已核实 {totals['cursor_error_receipts']['known_cases']}/6 题，已知小计 {totals['cursor_error_receipts']['observed_subtotal']}。这是本地工具错误反馈，不属于模型纠正或额外来源调用；未导出且无法核验的计数为未知。",
            "",
        ]
        for case in stage["cases"]:
            token = case["model_token_accounting"]
            if (
                case.get("total_tokens") is None
                and token["observed_total_tokens"] is not None
            ):
                lines += [
                    f"{TITLES[case['case_id']]}：模型 token 总数未知，已知小计 {fmt(token['observed_total_tokens'])}；缺失 token 的模型用量 {fmt(token['unknown_usage_records'])} 条，无用量对应的调用 {fmt(token['attempts_without_usage'])} 次。",
                    "",
                ]
        if totals["observed_cases"] != 6:
            subtotal = totals["observed_subtotals"]
            lines += [
                f"当前已知小计：模型 {fmt(subtotal['model_calls'])} 次、来源 {fmt(subtotal['source_calls'])} 次、tokens {fmt(subtotal['total_tokens'])}。小计不表示缺失案例耗用为零。",
                "",
            ]
        historical = stage.get("historical_judge_summary", {})
        baseline = historical.get("delivery", {}).get("codex", {})
        if baseline:
            lines += [
                f"r1 Codex 原始交付：{fmt(baseline.get('completed'))}/{fmt(baseline.get('expected'))}。此报告基线在后续轮次沿用。",
                "",
            ]
        old_judge = historical.get("primary_judge", {})
        if old_judge:
            lines += [
                f"r1 旧协议主评审：有效 {fmt(old_judge.get('valid'))}/{fmt(old_judge.get('attempted'))}，完整双序 {fmt(old_judge.get('complete_pairs'))} 组。旧协议与本次 v2 分数不直接相减。",
                "",
            ]
    judge = summary["judge"]
    lines += [
        "## 操作员恢复辅助视图的双顺序评审"
        if stages["confirmation"].get("operator_intervention")
        else "## 最终确认运行的双顺序评审",
        "",
    ]
    if not judge["available"]:
        lines += ["尚无最终 v2 评审汇总；报告质量保持未知，不从交付状态推断质量。", ""]
    else:
        lines += [
            f"记录 {judge['recorded_judge_orders']} 个评审顺序，{judge['valid_orders']} 个有效，形成 {judge['complete_pairs']}/6 组完整双顺序结果。",
            "",
            "| 案例 | 首序 N / C | 交换序 N / C | 双序均分 N / C | 首序 / 交换偏好 | 偏好不一致 |",
            "| --- | ---: | ---: | ---: | --- | --- |",
        ]
        for case in judge["cases"]:
            order_scores = [
                " / ".join(fmt(order["scores_by_arm"][arm]) for arm in ARMS)
                for order in case["orders"]
            ]
            paired = " / ".join(
                fmt(case["scores"][arm]["quality_on_completed"]) for arm in ARMS
            )
            preferences = " / ".join(
                order["preferred_arm"] or "未知" for order in case["orders"]
            )
            disagreement = (
                "未知"
                if case["order_disagreement"] is None
                else "是"
                if case["order_disagreement"]
                else "否"
            )
            lines.append(
                f"| {TITLES[case['case_id']]} | {order_scores[0]} | {order_scores[1]} | {paired} | {preferences} | {disagreement} |"
            )
        lines += [
            "",
            "N 表示 Need2Code，C 表示沿用的 Codex 报告。单个有效顺序不参与双序均分。缺报告的软件零只用于交付调整分，其已完成报告质量不适用。",
            "",
        ]
        for arm in ARMS:
            agg = judge["aggregate"][arm]
            lines += [
                f"- {arm}：交付 {agg['delivered_cases']}/6，质量已测 {agg['quality_measured_cases']} 题；已交付报告质量均分 {fmt(agg['quality_on_completed'])}，六题交付调整均分 {fmt(agg['delivery_adjusted_mean'])}。"
            ]
        lines += [
            "",
            f"评审 tokens：{fmt(judge['usage']['total_tokens'])}；记录估算费用：{fmt(judge['estimated_cost_usd'])} USD。",
            "",
        ]
    lines += [
        "## 解释边界",
        "",
        *[f"- {line}" for line in summary["limitations"]],
        "- r1 的严格评审、事后探索性评审与本次 v2 评审不混合计分，不计算跨协议分数提升。",
        "- 纠正次数表示实际 ledger 中 ordinal 1 的独立逻辑调用；费用包含失败与纠正调用，缺价保持未知。",
        "- 本文件不声称 r1 文件已完成前后字节核验；请结合单独完整性审计。",
        "",
        "结构化明细、输入文件哈希及分析脚本哈希见 [summary.json](summary.json)。",
        "",
    ]
    return "\n".join(lines)


def summarize(r2_root, confirmation_root, judge_dir, output_dir, diagnostic_roots=()):
    output_dir = Path(output_dir).resolve()
    if output_dir.exists():
        raise SummaryError("Output directory must be new")
    value = build_summary(r2_root, confirmation_root, judge_dir, diagnostic_roots)
    output_dir.mkdir(parents=True, exist_ok=False)
    with (output_dir / "summary.json").open("x", encoding="utf-8") as handle:
        json.dump(value, handle, ensure_ascii=False, indent=2, allow_nan=False)
        handle.write("\n")
    with (output_dir / "REPORT.md").open("x", encoding="utf-8") as handle:
        handle.write(markdown(value))
    return value


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ("r2-root", "confirmation-root", "judge-dir", "output-dir"):
        parser.add_argument("--" + name, type=Path, required=True)
    parser.add_argument("--diagnostic-root", type=Path, action="append", default=[])
    args = parser.parse_args(argv)
    try:
        value = summarize(
            args.r2_root,
            args.confirmation_root,
            args.judge_dir,
            args.output_dir,
            args.diagnostic_root,
        )
    except (SummaryError, OSError, ValueError, KeyError, TypeError) as error:
        print(
            json.dumps(
                {
                    "error": type(error).__name__,
                    "reason": str(error)
                    if isinstance(error, SummaryError)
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
                "confirmation_exports": value["stages"]["confirmation"]["aggregate"][
                    "observed_cases"
                ],
                "judge_available": value["judge"]["available"],
            }
        )
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
