"""Synthetic offline checks for post-run confirmation analysis."""

import copy
import hashlib
import json
import sqlite3

import pytest

from scripts import summarize_product_confirmation as s


def write(path, value):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(value), encoding="utf-8")


def inputs(tmp_path):
    pilot = tmp_path / "r2"
    final = pilot / "confirmed-v2"
    diagnostic = pilot / "confirmed"
    judge = final / "judge"
    tasks = [{"case_id": cid, "objective": f"Assess {cid}"} for cid in s.CASE_IDS]
    for root, name in ((pilot, "pilot"), (diagnostic, "diagnostic"), (final, "final")):
        write(
            root / "manifest.json",
            {
                "protocol": "live-product-comparison-v1",
                "experiment_id": name,
                "tasks": tasks,
            },
        )
    reports = {}
    for index, task in enumerate(tasks):
        cid = task["case_id"]
        # Two corrections and their original requests; no source calls.
        attempts = [
            {
                "id": f"{cid}-{n}",
                "kind": "model",
                "logical_task_key": f"logical-{n // 2}",
                "ordinal": n % 2,
                "purpose": "research_planning" if n < 2 else "research_agent_turn",
                "status": "response",
                "usage_id": f"u-{n}",
            }
            for n in range(4)
        ]
        usage = [
            {
                "id": f"u-{n}",
                "kind": "model",
                "input_tokens": 10,
                "output_tokens": 5,
                "estimated_cost_usd": None if index == 0 else 0.01,
            }
            for n in range(4)
        ]
        record = {
            "protocol": "live-product-comparison-v1",
            "case_id": cid,
            "task_sha256": s.digest(task),
            "status": "completed",
            "report_available": True,
            "research_completed": True,
            "calls": {"attempts": attempts, "usage_records": usage},
        }
        path = final / "shards" / cid
        write(path / "result.json", record)
        write(path / "review-bundle.json", {"calls": record["calls"]})
        text = "# Report\nA cautious conclusion."
        (path / "final_report.md").write_text(text, encoding="utf-8")
        reports[cid] = {"record": record, "text": text}
    # Preserve one failed pilot and a complete failed diagnostic round.
    for root, ids in ((pilot, s.CASE_IDS[:1]), (diagnostic, s.CASE_IDS)):
        for cid in ids:
            task = next(task for task in tasks if task["case_id"] == cid)
            write(
                root / "shards" / cid / "result.json",
                {
                    "protocol": "live-product-comparison-v1",
                    "case_id": cid,
                    "task_sha256": s.digest(task),
                    "status": "failed",
                    "error": "MODEL_EMPTY_RESPONSE",
                    "report_available": False,
                    "research_completed": False,
                    "calls": {"attempts": [], "usage_records": []},
                },
            )
    case_rows = []
    for cid in s.CASE_IDS:
        orders = []
        for index, order in enumerate(
            ({"A": "need2code", "B": "codex"}, {"A": "codex", "B": "need2code"}), 1
        ):
            judged = {
                label: {
                    "dimensions": {
                        name: {"score": 3 if arm == "need2code" else 2}
                        for name in s.WEIGHTS
                    }
                }
                for label, arm in order.items()
            }
            orders.append(
                {
                    "order_index": index,
                    "order": order,
                    "status": "valid",
                    "usage": {"prompt_tokens": 100, "completion_tokens": 20},
                    "duration_s": 1,
                    "judgment": {"reports": judged, "preference": "A"},
                    "scores_by_arm": {"need2code": 75, "codex": 50},
                }
            )
        record = reports[cid]
        case_rows.append(
            {
                "case_id": cid,
                "arms": {
                    "need2code": {
                        "delivered": True,
                        "record_sha256": s.digest(record["record"]),
                        "report_sha256": s.digest(record["text"]),
                    },
                    "codex": {"delivered": True},
                },
                "judgments": orders,
            }
        )
    write(
        judge / "comparison-report.json",
        {
            "protocol": "live-product-judge-v2",
            "experiment_id": "final",
            "weights": s.WEIGHTS,
            "expected_cases": 6,
            "cases": case_rows,
        },
    )
    return pilot, final, judge, diagnostic


def test_separate_all_attempts_and_count_costs_corrections_and_swaps(tmp_path):
    pilot, final, judge, _ = inputs(tmp_path)
    result = s.build_summary(pilot, final, judge)
    assert result["stages"]["pilot"]["aggregate"]["observed_cases"] == 1
    assert len(result["stages"]["diagnostic_attempts"]) == 1
    assert (
        result["stages"]["diagnostic_attempts"][0]["aggregate"]["delivered_cases"] == 0
    )
    measured = result["stages"]["confirmation"]
    assert measured["aggregate"]["delivered_cases"] == 6
    assert measured["aggregate"]["model_calls"] == 24
    assert measured["aggregate"]["source_calls"] == 0
    assert measured["aggregate"]["total_tokens"] == 360
    assert measured["aggregate"]["estimated_cost_usd"] is None
    assert measured["cases"][0]["repairs"]["planning"]["logical_corrections"] == 1
    assert measured["cases"][0]["repairs"]["tool"]["physical_attempts"] == 1
    assert result["judge"]["aggregate"]["need2code"]["quality_on_completed"] == 75
    assert result["judge"]["aggregate"]["codex"]["delivery_adjusted_mean"] == 50
    assert len(result["judge"]["order_disagreement_cases"]) == 6
    assert result["judge"]["usage"]["total_tokens"] == 1440
    assert result["judge"]["estimated_cost_usd"] is None


def test_one_failed_order_keeps_completed_quality_unknown_not_zero(tmp_path):
    pilot, final, judge, _ = inputs(tmp_path)
    path = judge / "comparison-report.json"
    saved = json.loads(path.read_text())
    saved["cases"][0]["judgments"][0]["status"] = "failed"
    write(path, saved)
    result = s.build_summary(pilot, final, judge)
    assert result["judge"]["complete_pairs"] == 5
    for arm in s.ARMS:
        assert result["judge"]["aggregate"][arm]["delivery_adjusted_mean"] is None
        assert result["judge"]["aggregate"][arm]["quality_on_completed"] is None
        assert (
            result["judge"]["cases"][0]["scores"][arm]["quality_on_completed"] is None
        )


def test_missing_report_is_software_zero_but_quality_not_applicable(tmp_path):
    pilot, final, judge, _ = inputs(tmp_path)
    cid = s.CASE_IDS[0]
    run_path = final / "shards" / cid / "result.json"
    record = json.loads(run_path.read_text())
    record.update(
        report_available=False,
        research_completed=False,
        status="failed",
        error="INVALID_PLAN",
    )
    write(run_path, record)
    # An existing partial file is not a delivered report.
    path = judge / "comparison-report.json"
    saved = json.loads(path.read_text())
    case = saved["cases"][0]
    case["arms"]["need2code"].update(delivered=False, record_sha256=s.digest(record))
    for order in case["judgments"]:
        label = next(
            label for label, arm in order["order"].items() if arm == "need2code"
        )
        order["judgment"]["reports"][label] = None
        order["scores_by_arm"]["need2code"] = 0
    write(path, saved)
    result = s.build_summary(pilot, final, judge)
    assert (
        result["judge"]["cases"][0]["scores"]["need2code"]["delivery_adjusted_score"]
        == 0
    )
    assert result["judge"]["aggregate"]["need2code"]["delivery_adjusted_mean"] == 62.5
    assert result["judge"]["aggregate"]["need2code"]["quality_on_completed"] == 75


def test_ledger_missing_usage_makes_tokens_unknown():
    calls = {
        "attempts": [
            {
                "id": "a",
                "kind": "model",
                "logical_task_key": "task",
                "ordinal": 1,
                "purpose": "research_agent_turn",
                "status": "started",
                "unknown_outcome_possible": True,
            }
        ],
        "usage_records": [],
    }
    result = s.run_metrics({}, calls)
    assert result["model_calls"] == 1 and result["source_calls"] == 0
    assert result["input_tokens"] is None and result["estimated_cost_usd"] is None
    assert result["unknown_outcome_attempts"] == 1
    assert result["model_token_accounting"]["attempts_without_usage"] == 1


@pytest.mark.parametrize("missing_model_tokens", [False, True])
def test_source_tokens_are_not_applicable_but_missing_model_tokens_stay_unknown(
    missing_model_tokens,
):
    calls = {
        "attempts": [
            {"id": "model", "kind": "model", "usage_id": "um", "ordinal": 0},
            {"id": "source", "kind": "source", "usage_id": "us", "ordinal": 0},
            {"id": "model2", "kind": "model", "usage_id": "um2", "ordinal": 0},
        ],
        "usage_records": [
            {"id": "um", "kind": "model", "input_tokens": 10, "output_tokens": 5},
            {"id": "us", "kind": "source", "input_tokens": None, "output_tokens": None},
            {
                "id": "um2",
                "kind": "model",
                "input_tokens": None if missing_model_tokens else 20,
                "output_tokens": None if missing_model_tokens else 10,
            },
        ],
    }
    result = s.run_metrics({}, calls)
    assert result["total_tokens"] == (None if missing_model_tokens else 45)
    assert result["model_token_accounting"]["observed_total_tokens"] == (
        15 if missing_model_tokens else 45
    )
    assert result["model_token_accounting"]["unknown_usage_records"] == int(
        missing_model_tokens
    )
    assert result["model_token_accounting"]["source_tokens"] == "not_applicable"
    assert result["estimated_cost_usd"] is None


def test_duplicate_case_and_wrong_judge_provenance_rejected(tmp_path):
    pilot, final, judge, _ = inputs(tmp_path)
    source = final / "shards" / s.CASE_IDS[0] / "result.json"
    write(final / "copy" / "result.json", json.loads(source.read_text()))
    with pytest.raises(s.SummaryError, match="duplicate"):
        s.build_summary(pilot, final, judge)


def test_output_is_new_and_inputs_unchanged(tmp_path):
    pilot, final, judge, _ = inputs(tmp_path)
    output = tmp_path / "summary"
    before = {str(path): path.read_bytes() for path in tmp_path.rglob("*.json")}
    result = s.summarize(pilot, final, judge, output)
    assert (output / "REPORT.md").read_text(encoding="utf-8").startswith("# 产品研究")
    assert result["input_files"] and result["analysis_script_sha256"]
    assert all(
        path == str(path) and __import__("pathlib").Path(path).read_bytes() == value
        for path, value in before.items()
    )
    with pytest.raises(s.SummaryError, match="must be new"):
        s.summarize(pilot, final, judge, output)


def test_prior_root_can_be_passed_explicitly_without_duplicate(tmp_path):
    pilot, final, judge, diagnostic = inputs(tmp_path)
    result = s.build_summary(pilot, final, judge, [diagnostic, diagnostic])
    assert len(result["stages"]["diagnostic_attempts"]) == 1


def test_changed_scores_cannot_be_silently_accepted(tmp_path):
    pilot, final, judge, _ = inputs(tmp_path)
    path = judge / "comparison-report.json"
    saved = json.loads(path.read_text())
    altered = copy.deepcopy(saved)
    altered["cases"][0]["judgments"][0]["scores_by_arm"]["need2code"] = 99
    write(path, altered)
    with pytest.raises(s.SummaryError, match="recomputation"):
        s.build_summary(pilot, final, judge)


def cursor_fixture(tmp_path, *, exported=False):
    from need2code.research.identity import bound_hash, stringify, text_hash

    path = tmp_path / "result.json"
    record = {
        "identity": {"run_id": "run", "owner_id": "owner", "project_id": "project"}
    }
    value = {
        "protocol": "research-read-tool-errors-v1",
        "request_rejected": True,
        "results_returned": False,
        "error": {"code": "CONTEXT_INVALID_CURSOR", "message": "Not an empty result"},
    }
    receipt = {"call_id": "call-1", "name": "research_find_evidence", "value": value}
    # A different tool and a failed non-cursor request must not be classified.
    other = copy.deepcopy(receipt)
    other.update(call_id="call-2", name="research_read_working_memory")
    ordinary = copy.deepcopy(receipt)
    ordinary["call_id"] = "call-3"
    ordinary["value"]["error"]["code"] = "CONTEXT_REFERENCE_UNAVAILABLE"
    direct = [receipt, other, ordinary]
    header = {
        "protocol": s.SESSION_PROTOCOL,
        "runId": "run",
        "ownerId": "owner",
        "revision": 1,
    }
    turn = {
        "protocol": s.TURN_PROTOCOL,
        "sessionId": "session",
        "runId": "run",
        "ownerId": "owner",
        "revision": 1,
    }
    output = {
        "protocol": s.TURN_PROTOCOL,
        "tool_receipts": direct,
        "checkpoint": {"messages": [receipt, receipt], "tool_results": direct},
    }
    pending = {**turn, "request": {"conversation": direct}}
    saved = {
        "protocol": s.SESSION_PROTOCOL,
        "turns": [
            {
                "stepId": "turn",
                "inputHash": bound_hash(turn),
                "outputHash": bound_hash(output),
            },
            {"stepId": "pending", "inputHash": bound_hash(pending), "outputHash": None},
        ],
        "toolCalls": 3,
        "checkpoint": {"tool_results": direct},
    }
    saved["stateHash"] = bound_hash(saved)
    rows = [
        ("session", "research_agent_session", "pending", header, saved),
        ("turn", "research_agent_turn", "completed", turn, output),
        ("pending", "research_agent_turn", "pending", pending, None),
    ]
    bundle = {
        "run": {
            "id": "run",
            "owner_id": "owner",
            "project_id": "project",
            "revision": 1,
        },
        "steps": [
            {
                "id": key,
                "tool": tool,
                "status": status,
                "revision": 1,
                "input_sha256": text_hash(stringify(data)),
                "output_sha256": text_hash(stringify(result)) if result else None,
                **({"input": data, "output": result} if exported else {}),
            }
            for key, tool, status, data, result in rows
        ],
    }
    tmp_path.mkdir(parents=True, exist_ok=True)
    with sqlite3.connect(path.with_name("run.db")) as conn:
        conn.execute(
            "CREATE TABLE AgentStep (id TEXT PRIMARY KEY,runId TEXT,tool TEXT,status TEXT,input TEXT,output TEXT)"
        )
        for key, tool, status, data, result in rows:
            conn.execute(
                "INSERT INTO AgentStep VALUES (?,?,?,?,?,?)",
                (
                    key,
                    "run",
                    tool,
                    status,
                    stringify(data),
                    stringify(result) if result else None,
                ),
            )
        # Neither an orphaned output nor other-run history is a committed receipt.
        conn.execute(
            "INSERT INTO AgentStep VALUES (?,?,?,?,?,?)",
            (
                "orphan",
                "run",
                "research_agent_turn",
                "completed",
                stringify(turn),
                stringify(output),
            ),
        )
        conn.execute(
            "INSERT INTO AgentStep VALUES (?,?,?,?,?,?)",
            (
                "foreign",
                "foreign",
                "research_agent_session",
                "pending",
                stringify(header),
                stringify(saved),
            ),
        )
    conn.close()
    return path, record, bundle


def test_cursor_receipt_database_counts_only_direct_committed_turns(tmp_path):
    path, record, bundle = cursor_fixture(tmp_path)
    database = path.with_name("run.db")
    before = hashlib.sha256(database.read_bytes()).hexdigest()
    reader = s.Reader()
    value = s.summarize_cursor_receipts(reader, path, record, bundle)
    assert value["status"] == "known" and value["count"] == 1
    assert value["export_count"] is None and value["database_count"] == 1
    assert value["receipts"][0]["call_id"] == "call-1"
    assert value["receipts"][0]["category"] == "request_rejected/results_returned=false"
    reader.verify_unchanged()
    assert hashlib.sha256(database.read_bytes()).hexdigest() == before


def test_cursor_receipt_export_and_database_cross_check(tmp_path):
    path, record, bundle = cursor_fixture(tmp_path, exported=True)
    value = s.summarize_cursor_receipts(s.Reader(), path, record, bundle)
    assert value["count"] == value["export_count"] == value["database_count"] == 1


@pytest.mark.parametrize("complete_chain", [True, False])
def test_cursor_receipt_export_needs_committed_session_chain(tmp_path, complete_chain):
    path, record, bundle = cursor_fixture(tmp_path, exported=True)
    path.with_name("run.db").unlink()
    if not complete_chain:
        bundle["steps"][0].pop("output")
    value = s.summarize_cursor_receipts(s.Reader(), path, record, bundle)
    assert value["count"] == (1 if complete_chain else None)
    assert value["database_count"] is None


def test_cursor_receipt_export_rejects_unbound_completed_turn(tmp_path):
    path, record, bundle = cursor_fixture(tmp_path, exported=True)
    path.with_name("run.db").unlink()
    from need2code.research.identity import bound_hash

    session = bundle["steps"][0]
    session["output"]["turns"][0]["outputHash"] = "not-the-committed-turn"
    session["output"]["stateHash"] = bound_hash(
        {k: v for k, v in session["output"].items() if k != "stateHash"}
    )
    session["output_sha256"] = bound_hash(session["output"])
    with pytest.raises(s.SummaryError, match="output binding"):
        s.summarize_cursor_receipts(s.Reader(), path, record, bundle)


def test_cursor_receipt_missing_payload_is_unknown_not_zero(tmp_path):
    path = tmp_path / "result.json"
    bundle = {
        "capability_trace": {
            "tools": [{"tool": "research_find_evidence", "evidence_refs": []}]
        }
    }
    value = s.summarize_cursor_receipts(s.Reader(), path, {}, bundle)
    assert value["count"] is None and value["status"] == "unknown"


def test_cursor_receipts_order_is_stable_and_duplicate_calls_are_rejected():
    first = {"session_id": "session", "turn_id": "turn-1", "call_id": "call-1"}
    second = {"session_id": "session", "turn_id": "turn-2", "call_id": "call-2"}
    assert s.ordered_cursor_receipts([second, first]) == [first, second]
    with pytest.raises(s.SummaryError, match="repeats a committed call"):
        s.ordered_cursor_receipts([first, {**first, "turn_id": "turn-2"}])


@pytest.mark.parametrize("change", ["hash", "owner", "receipt_count"])
def test_cursor_receipt_unverifiable_database_remains_unknown(tmp_path, change):
    path, record, bundle = cursor_fixture(tmp_path)
    if change == "hash":
        bundle["steps"][1]["output_sha256"] = "wrong"
    elif change == "owner":
        record["identity"]["owner_id"] = "foreign"
    else:
        bundle["steps"].append(
            {
                "id": "missing",
                "tool": "research_agent_turn",
                "status": "completed",
                "revision": 1,
            }
        )
    value = s.summarize_cursor_receipts(s.Reader(), path, record, bundle)
    assert (
        value["count"] is None
        and value["database_status"] == "unavailable_or_unverifiable"
    )


def test_cursor_receipt_does_not_add_corrections_or_source_calls(tmp_path):
    _pilot, final, _, _ = inputs(tmp_path)
    cid = s.CASE_IDS[0]
    directory = final / "shards" / cid
    path, identity, bundle = cursor_fixture(directory)
    record = json.loads(path.read_text())
    record.update(identity)
    bundle["calls"] = record["calls"]
    write(path, record)
    write(directory / "review-bundle.json", bundle)
    measured = s.summarize_stage(s.Reader(), final, "fixture")
    case = measured["cases"][0]
    assert case["cursor_error_receipts"]["count"] == 1
    assert case["model_calls"] == 4 and case["source_calls"] == 0
    assert case["repairs"]["planning"]["logical_corrections"] == 1
    assert case["repairs"]["tool"]["logical_corrections"] == 1
    assert measured["aggregate"]["cursor_error_receipts"]["count"] is None
    assert measured["aggregate"]["cursor_error_receipts"]["observed_subtotal"] == 1
    assert measured["aggregate"]["cursor_error_receipts"]["known_cases"] == 1
