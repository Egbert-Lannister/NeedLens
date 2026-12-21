"""Offline selection fixtures: retain autonomous failure and count each call once."""

import copy
import hashlib
import json
import sqlite3

import pytest

from scripts import assemble_operator_assisted_comparison as a


def write(path, value):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(value), encoding="utf-8")


def sha(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def save_case(directory, task, *, delivered, attempts, usage, recovery=False):
    cid = task["case_id"]
    record = {
        "protocol": "live-product-comparison-v1",
        "case_id": cid,
        "task_sha256": a.summary.digest(task),
        "identity": {
            "owner_id": "owner",
            "project_id": "project-" + cid,
            "run_id": "run-" + cid,
        },
        "status": "completed" if delivered else "failed",
        "error": None if delivered else "MODEL_CONNECTION_FAILED",
        "report_available": delivered,
        "research_completed": delivered,
        "finished_at": "2026-11-27T16:00:00Z",
        "calls": {"attempts": attempts, "usage_records": usage},
    }
    if recovery:
        record["recovery"] = {
            "protocol": a.RECOVERY_PROTOCOL,
            "operator_resume_count": 1,
        }
    write(directory / "result.json", record)
    write(directory / "review-bundle.json", {"calls": record["calls"]})
    write(directory / "checkpoint.json", {"phase": "finished"})
    write(directory / "materials.json", [])
    if delivered:
        (directory / "final_report.md").write_bytes(
            b"# Research\r\nCautious result.\r\n"
        )
    conn = sqlite3.connect(directory / "run.db")
    conn.execute("CREATE TABLE preserved (value TEXT)")
    conn.execute("INSERT INTO preserved VALUES (?)", (cid,))
    conn.commit()
    conn.close()
    return record


def fixture(tmp_path, *, recovered_delivered=True):
    original, recovery = tmp_path / "original", tmp_path / "recovery" / a.RECOVERED_CASE
    tasks = [
        {"case_id": cid, "objective": "Research " + cid} for cid in a.summary.CASE_IDS
    ]
    manifest = {
        "protocol": "live-product-comparison-v1",
        "experiment_id": "confirmed-v3",
        "tasks": tasks,
        "code_snapshot_sha256": "a" * 64,
        "need2code": {"model": "frozen-model", "budget": 100},
        "judge": {"dimensions": a.summary.WEIGHTS, "orders": ["AB", "BA"]},
        "retry_policy": "No autonomous resume",
        "limitations": [],
    }
    write(original / "manifest.json", manifest)
    records = {}
    for task in tasks:
        cid = task["case_id"]
        attempt = {
            "id": cid + "-attempt",
            "kind": "model",
            "logical_task_key": cid,
            "ordinal": 0,
            "physical_attempt": 1,
            "usage_id": cid + "-usage",
            "unknown_outcome_possible": cid == a.RECOVERED_CASE,
        }
        usage = {
            "id": cid + "-usage",
            "kind": "model",
            "input_tokens": 10,
            "output_tokens": 5,
            "estimated_cost_usd": 0.1,
        }
        if cid == a.RECOVERED_CASE:
            usage.update(input_tokens=None, output_tokens=None, estimated_cost_usd=None)
        records[cid] = save_case(
            original / cid,
            task,
            delivered=cid != a.RECOVERED_CASE,
            attempts=[attempt],
            usage=[usage],
        )
    parent = records[a.RECOVERED_CASE]
    child_calls = copy.deepcopy(parent["calls"])
    child_calls["attempts"] += [
        {
            "id": "recovery-model",
            "kind": "model",
            "logical_task_key": a.RECOVERED_CASE,
            "ordinal": 0,
            "physical_attempt": 2,
            "usage_id": "new-model-usage",
        },
        {
            "id": "recovery-source",
            "kind": "source",
            "logical_task_key": "page",
            "ordinal": 0,
            "physical_attempt": 1,
            "usage_id": "new-source-usage",
        },
    ]
    child_calls["usage_records"] += [
        {
            "id": "new-model-usage",
            "kind": "model",
            "input_tokens": 20,
            "output_tokens": 10,
            "estimated_cost_usd": 0.2,
        },
        {
            "id": "new-source-usage",
            "kind": "source",
            "input_tokens": None,
            "output_tokens": None,
            "estimated_cost_usd": None,
        },
    ]
    task = next(task for task in tasks if task["case_id"] == a.RECOVERED_CASE)
    save_case(
        recovery,
        task,
        delivered=recovered_delivered,
        attempts=child_calls["attempts"],
        usage=child_calls["usage_records"],
        recovery=True,
    )
    parent_dir = original / a.RECOVERED_CASE
    audit = {
        "protocol": a.RECOVERY_PROTOCOL,
        "phase": "finished",
        "operator_resume_count": 1,
        "original_request_preserved": True,
        "budget_extended": False,
        "original_input_hashes_verified_after": True,
        "code_snapshot_sha256": "a" * 64,
        "parent_result_sha256": sha(parent_dir / "result.json"),
        "parent_database_sha256": sha(parent_dir / "run.db"),
        "parent_attempt_ids": [a.RECOVERED_CASE + "-attempt"],
        "parent_usage_ids": [a.RECOVERED_CASE + "-usage"],
        "new_attempt_ids": ["recovery-model", "recovery-source"],
        "new_usage_ids": ["new-model-usage", "new-source-usage"],
    }
    write(recovery.parent / "recovery-audit.json", audit)
    write(recovery.parent / "recovery-manifest.json", audit)
    # Neither an archive nor an alternative successful result may be selected.
    write(recovery / "parent-archive" / "result.json", parent)
    write(
        recovery.parent / "other-success" / "result.json",
        {**parent, "status": "completed"},
    )
    (recovery / "private-extra.txt").write_text("Do not copy", encoding="utf-8")
    return original, recovery, tmp_path / "selected", manifest


def test_fixed_selection_copy_and_usage_union_preserve_autonomous_failure(tmp_path):
    original, recovery, output, manifest = fixture(tmp_path)
    before = {
        str(path): sha(path)
        for root in (original, recovery.parent)
        for path in root.rglob("*")
        if path.is_file()
    }
    result = a.assemble(original, recovery, output)
    measured = result["recovery_summary"]
    assert measured["autonomous_delivery"]["delivered"] == 5
    assert measured["operator_assisted_delivery"]["delivered"] == 6
    assert measured["additional_deliveries"] == 1
    counts = measured["accounting"]
    assert counts["autonomous"]["by_kind"]["all"]["physical_calls"] == 6
    assert counts["recovery_increment"]["by_kind"]["all"]["physical_calls"] == 2
    assert counts["operator_assisted_union"]["by_kind"]["all"]["physical_calls"] == 8
    assert counts["operator_assisted_union"]["by_kind"]["model"]["physical_calls"] == 7
    assert (
        counts["recovery_increment"]["by_kind"]["model"]["estimated_cost_usd"]["total"]
        == 0.2
    )
    assert (
        counts["operator_assisted_union"]["by_kind"]["all"]["estimated_cost_usd"][
            "total"
        ]
        is None
    )
    assert counts["operator_assisted_union"]["by_kind"]["model"]["total_tokens"] is None
    assert len(list(output.rglob("result.json"))) == 6
    assert not list(output.rglob("private-extra.txt"))
    assert not list(output.rglob("parent-archive"))
    for cid in a.summary.CASE_IDS:
        source = recovery if cid == a.RECOVERED_CASE else original / cid
        for name in a.COPY_FILES:
            if (source / name).exists():
                assert (output / "cases" / cid / name).read_bytes() == (
                    source / name
                ).read_bytes()
    assert result["manifest"]["tasks"] == manifest["tasks"]
    assert result["manifest"]["need2code"] == manifest["need2code"]
    assert (
        result["manifest"]["code_snapshot_sha256"] == manifest["code_snapshot_sha256"]
    )
    assert all(
        sha(__import__("pathlib").Path(path)) == value for path, value in before.items()
    )
    with pytest.raises(a.AssemblyError, match="must be new"):
        a.assemble(original, recovery, output)


def test_failed_designated_recovery_is_selected_without_cherry_picking(tmp_path):
    original, recovery, output, _ = fixture(tmp_path, recovered_delivered=False)
    value = a.assemble(original, recovery, output)
    assert value["recovery_summary"]["operator_assisted_delivery"]["delivered"] == 5
    assert value["recovery_summary"]["additional_deliveries"] == 0
    assert (output / "cases" / a.RECOVERED_CASE / "result.json").read_bytes() == (
        recovery / "result.json"
    ).read_bytes()
    assert value["selection"]["cases"][4]["selection"] == "operator_resumed"


@pytest.mark.parametrize(
    "mutation", ["usage", "attempt", "remove_parent", "audit", "not_finished"]
)
def test_bad_lineage_or_changed_shared_rows_refuse_before_output(tmp_path, mutation):
    original, recovery, output, _ = fixture(tmp_path)
    path = recovery / "result.json"
    record = json.loads(path.read_text())
    if mutation == "usage":
        record["calls"]["usage_records"][0]["input_tokens"] = 1
    elif mutation == "attempt":
        record["calls"]["attempts"][0]["physical_attempt"] = 99
    elif mutation == "remove_parent":
        record["calls"]["usage_records"].pop(0)
    elif mutation == "not_finished":
        record.pop("finished_at")
    else:
        audit_path = recovery.parent / "recovery-audit.json"
        audit = json.loads(audit_path.read_text())
        audit["parent_result_sha256"] = "wrong"
        write(audit_path, audit)
    write(path, record)
    write(recovery / "review-bundle.json", {"calls": record["calls"]})
    with pytest.raises(a.AssemblyError):
        a.assemble(original, recovery, output)
    assert not output.exists()


def test_unavailable_recovery_never_falls_back_to_original(tmp_path):
    original, recovery, output, _ = fixture(tmp_path)
    with pytest.raises(OSError):
        a.assemble(original, recovery.parent / "not-created", output)
    assert not output.exists()


def test_missing_original_case_requires_all_six_terminal_exports(tmp_path):
    original, recovery, output, _ = fixture(tmp_path)
    (original / a.summary.CASE_IDS[0] / "result.json").unlink()
    with pytest.raises(a.AssemblyError, match="all six"):
        a.assemble(original, recovery, output)
    assert not output.exists()


def test_summary_labels_assistance_and_excludes_recovery_from_pilot(tmp_path):
    original, recovery, output, manifest = fixture(tmp_path)
    write(tmp_path / "manifest.json", {**manifest, "experiment_id": "r2-pilot"})
    a.assemble(original, recovery, output)
    result = a.summary.build_summary(tmp_path, output, output / "absent-judge")
    assert result["stages"]["pilot"]["aggregate"]["observed_cases"] == 0
    final = result["stages"]["confirmation"]
    assert final["label"] == "操作员恢复辅助后的最终视图"
    assert final["operator_intervention"]["autonomous_delivery"]["delivered"] == 5
    assert (
        final["operator_intervention"]["operator_assisted_delivery"]["delivered"] == 6
    )
    markdown = a.summary.markdown(result)
    assert "原始自主交付：5/6" in markdown
    assert "操作员恢复辅助视图的双顺序评审" in markdown
