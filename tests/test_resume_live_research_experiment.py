"""Offline recovery boundaries, immutable snapshots and incremental accounting."""

import copy
import importlib.util
import json
import shutil
import socket
import sqlite3
import subprocess
import sys
from datetime import UTC, datetime
from pathlib import Path

import pytest

SCRIPT = (
    Path(__file__).resolve().parents[1] / "scripts/resume_live_research_experiment.py"
)
spec = importlib.util.spec_from_file_location("resume_experiment", SCRIPT)
recovery = importlib.util.module_from_spec(spec)
spec.loader.exec_module(recovery)
AT = datetime(2026, 11, 27, 15, tzinfo=UTC)


@pytest.fixture(autouse=True)
def no_network(monkeypatch):
    def forbidden(*args, **kwargs):
        raise AssertionError("Offline recovery tests must not call the network")

    monkeypatch.setattr(socket, "create_connection", forbidden)


def fixture_records():
    state = {
        "revision": 1,
        "foregroundWork": {"stepId": "step", "workHash": "hash"},
        "allowedUnknownAttemptIds": [],
        "agentControl": {"limits": {"model_calls": 100}},
    }
    identity = {
        "owner_id": "owner",
        "project_id": "project",
        "run_id": "run",
        "create_idempotency_key": "original-create",
    }
    result = {
        "protocol": "live-product-comparison-v1",
        "case_id": "read-later-backlog",
        "identity": identity,
        "status": "failed",
        "error": recovery.ERROR,
        "run_error": recovery.ERROR,
        "final_state": state,
        "steps": 9,
        "report_available": False,
        "research_completed": False,
        "clarification_answer_used": False,
        "finished_at": "2026-11-27T14:30:00Z",
    }
    run = {
        "id": "run",
        "owner_id": "owner",
        "projectId": "project",
        "objective": "Research a backlog tool",
        "status": "failed",
        "error": recovery.ERROR,
        "researchState": json.dumps(state),
        "leaseToken": None,
        "leaseUntil": None,
        "serverAdvance": False,
    }
    failed = {
        "protocol": "persistent-model-attempts-v1",
        "runId": "run",
        "revision": 1,
        "status": "transport_failed",
        "retryable": True,
        "errorCode": recovery.ERROR,
        "usageId": "usage-failed",
        "finishedAt": "2026-11-27T14:23:34Z",
        "retryNotBefore": "2026-11-27T14:23:35Z",
        "unknownOutcomePossible": True,
        "physicalAttempt": 1,
        "ordinal": 0,
    }
    successful = {
        **failed,
        "status": "response",
        "usageId": "usage-old",
        "response": {"content": "prior response"},
    }
    records = {
        "run": run,
        "attempts": [
            {
                "id": "attempt-old",
                "userId": "owner",
                "scope": "research-model:v1:run:1:old:0",
                "result": json.dumps(successful),
            },
            {
                "id": "attempt-failed",
                "userId": "owner",
                "scope": "research-model:v1:run:1:current:0",
                "result": json.dumps(failed),
            },
        ],
        "usage": [
            {
                "id": "usage-old",
                "runId": "run",
                "status": "success",
                "inputTokens": 20,
                "estimatedCostUsd": 0.001,
            },
            {
                "id": "usage-failed",
                "runId": "run",
                "status": "failed",
                "inputTokens": None,
                "estimatedCostUsd": None,
            },
        ],
    }
    checkpoint = {"phase": "finished", "identity": identity, "steps": 9}
    return records, result, checkpoint


def write(path, value):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(value), encoding="utf-8")


def source_fixture(tmp_path):
    source = tmp_path / "source"
    source.mkdir()
    records, result, checkpoint = fixture_records()
    task = {"case_id": result["case_id"], "objective": records["run"]["objective"]}
    result["task_sha256"] = recovery.digest(task)
    metadata = {
        "protocol": result["protocol"],
        "case_id": task["case_id"],
        "task": task,
        "task_sha256": recovery.digest(task),
        "configuration": {"agent_budgets": {"model_calls": 100}},
        "max_steps": 300,
        "clarification_answer": None,
    }
    metadata["configuration_sha256"] = recovery.digest(metadata["configuration"])
    for name, value in (
        ("result", result),
        ("checkpoint", checkpoint),
        ("metadata", metadata),
    ):
        write(source / f"{name}.json", value)
    with sqlite3.connect(source / "run.db") as conn:
        conn.execute("CREATE TABLE Project(id TEXT PRIMARY KEY, userId TEXT)")
        conn.execute("INSERT INTO Project VALUES (?,?)", ("project", "owner"))
        conn.execute(
            "CREATE TABLE ValidationRun(id TEXT PRIMARY KEY, projectId TEXT, objective TEXT, status TEXT, error TEXT, researchState TEXT, leaseToken TEXT, leaseUntil TEXT, serverAdvance INTEGER)"
        )
        conn.execute(
            "INSERT INTO ValidationRun VALUES (?,?,?,?,?,?,?,?,?)",
            tuple(
                records["run"][key]
                for key in (
                    "id",
                    "projectId",
                    "objective",
                    "status",
                    "error",
                    "researchState",
                    "leaseToken",
                    "leaseUntil",
                    "serverAdvance",
                )
            ),
        )
        conn.execute(
            "CREATE TABLE ResearchMemoryOperation(id TEXT PRIMARY KEY, userId TEXT, scope TEXT, result TEXT)"
        )
        for row in records["attempts"]:
            conn.execute(
                "INSERT INTO ResearchMemoryOperation VALUES (?,?,?,?)",
                tuple(row[key] for key in ("id", "userId", "scope", "result")),
            )
        conn.execute(
            "CREATE TABLE ResearchUsage(id TEXT PRIMARY KEY,runId TEXT,status TEXT,inputTokens INTEGER,estimatedCostUsd REAL)"
        )
        for row in records["usage"]:
            conn.execute(
                "INSERT INTO ResearchUsage VALUES (?,?,?,?,?)", tuple(row.values())
            )
    code_root = tmp_path / "frozen-code"
    paths = [
        "scripts/run_live_research_experiment.py",
        "need2code/research/foreground.py",
    ]
    for name in paths:
        p = code_root / name
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_text("# Frozen test fixture; never imported\n", encoding="utf-8")
    snapshot = tmp_path / "code-snapshot.json"
    write(
        snapshot,
        {
            "files": [
                {"path": name, "sha256": recovery.sha(code_root / name)}
                for name in paths
            ]
        },
    )
    manifest = tmp_path / "manifest.json"
    write(manifest, {"tasks": [task], "code_snapshot_sha256": recovery.sha(snapshot)})
    return source, manifest, code_root, result


def test_known_finished_transport_accepts_persisted_unknown_cost_flag():
    records, result, checkpoint = fixture_records()
    proof = recovery.validate_eligibility(records, result, checkpoint, at=AT)
    assert proof["failed_attempt_ids"] == ["attempt-failed"]
    assert proof["transport_unknown_outcome_possible"] is True
    assert proof["pending_unknown_attempt_ids"] == []
    assert records["usage"][1]["estimatedCostUsd"] is None


@pytest.mark.parametrize(
    "change",
    [
        "started",
        "inherited_unknown",
        "auth",
        "scope",
        "nonretryable",
        "payment_402",
        "cooldown",
        "missing_usage",
        "lease",
        "unknown_permission",
        "state_changed",
        "open_checkpoint",
    ],
)
def test_rejects_every_out_of_protocol_resume(change):
    records, result, checkpoint = fixture_records()
    failed = json.loads(records["attempts"][1]["result"])
    if change in {"started", "inherited_unknown"}:
        failed["status"] = change
    elif change in {"auth", "scope"}:
        failed["errorCode"] = (
            "MODEL_RESPONSE_AUTHORIZATION_REVOKED"
            if change == "auth"
            else "INVESTIGATION_PATH_OUTSIDE_APPROVAL"
        )
    elif change == "nonretryable":
        failed["retryable"] = False
    elif change == "payment_402":
        failed.update(errorCode="MODEL_HTTP_402", httpStatus=402, retryable=False)
        records["run"]["error"] = "MODEL_HTTP_402"
        result.update(error="MODEL_HTTP_402", run_error="MODEL_HTTP_402")
    elif change == "cooldown":
        failed["retryNotBefore"] = "2026-11-28T00:00:00Z"
    elif change == "missing_usage":
        failed["usageId"] = "missing"
    elif change == "lease":
        records["run"]["leaseToken"] = "active"
    elif change == "unknown_permission":
        result["final_state"]["allowedUnknownAttemptIds"] = ["unknown"]
        records["run"]["researchState"] = json.dumps(result["final_state"])
    elif change == "state_changed":
        result["final_state"]["revision"] = 2
    else:
        checkpoint["phase"] = "before_mutation"
    records["attempts"][1]["result"] = json.dumps(failed)
    with pytest.raises(recovery.RecoveryError):
        recovery.validate_eligibility(records, result, checkpoint, at=AT)


def test_rejects_exhausted_physical_budget_and_multiple_failed_calls():
    records, result, checkpoint = fixture_records()
    records["attempts"].extend(
        [copy.deepcopy(records["attempts"][1]) for _ in range(2)]
    )
    with pytest.raises(recovery.RecoveryError, match="physical budget"):
        recovery.validate_eligibility(records, result, checkpoint, at=AT)
    records["attempts"] = records["attempts"][:3]
    records["attempts"][2]["scope"] += "other"
    with pytest.raises(recovery.RecoveryError, match="exactly one"):
        recovery.validate_eligibility(records, result, checkpoint, at=AT)


def test_parent_snapshot_is_complete_separate_and_source_hashes_unchanged(tmp_path):
    source, manifest, code_root, result = source_fixture(tmp_path)
    parent = recovery.validate_inputs(source, manifest, code_root, at=AT)
    expected = recovery.inventory(source)
    output = tmp_path / "recovery"
    backup = recovery.snapshot_parent(source, output, expected, result["identity"])
    assert recovery.database_records(backup, result["identity"]) == parent["records"]
    assert (output / "parent-case.zip").is_file()
    assert not list(
        output.rglob("result.json")
    )  # archive cannot masquerade as another case
    recovery.verify_files(source, expected)
    with pytest.raises(recovery.RecoveryError, match="new and separate"):
        recovery.snapshot_parent(source, output, expected, result["identity"])
    with pytest.raises(recovery.RecoveryError, match="new and separate"):
        recovery.snapshot_parent(
            source, source / "nested", expected, result["identity"]
        )


def test_refuses_changed_code_parent_input_and_live_sqlite_sidecars(tmp_path):
    source, manifest, code_root, result = source_fixture(tmp_path)
    frozen = code_root / "need2code/research/foreground.py"
    before = frozen.read_bytes()
    frozen.write_text("changed", encoding="utf-8")
    with pytest.raises(recovery.RecoveryError, match="frozen code"):
        recovery.validate_inputs(source, manifest, code_root, at=AT)
    frozen.write_bytes(before)
    inventory = recovery.inventory(source)
    (source / "new-result.txt").write_text("mutation", encoding="utf-8")
    with pytest.raises(recovery.RecoveryError, match="Parent case changed"):
        recovery.verify_files(source, inventory)
    (source / "run.db-wal").write_bytes(b"uncheckpointed")
    with pytest.raises(recovery.RecoveryError, match="sidecars"):
        recovery.database_records(source / "run.db", result["identity"])


def test_incremental_accounting_deduplicates_parent_ids_and_preserves_unknown_cost():
    before, _, _ = fixture_records()
    after = copy.deepcopy(before)
    after["attempts"].append({"id": "new-physical", "status": "response"})
    after["usage"].append({"id": "new-usage", "estimatedCostUsd": None})
    delta = recovery.incremental_records(before, after)
    assert delta["new_attempts_ids"] == ["new-physical"]
    assert delta["new_usage_ids"] == ["new-usage"]
    assert delta["incremental_usage_records"] == [
        {"id": "new-usage", "estimatedCostUsd": None}
    ]
    after["usage"][0]["inputTokens"] += 1
    with pytest.raises(recovery.RecoveryError, match="changed or removed"):
        recovery.incremental_records(before, after)


def test_live_flag_is_required_before_any_input_read_or_output_creation(tmp_path):
    with pytest.raises(recovery.RecoveryError, match="--live-model"):
        recovery.recover(
            tmp_path / "missing",
            tmp_path / "manifest",
            tmp_path / "code",
            tmp_path / "out",
        )
    assert not (tmp_path / "out").exists()


def test_fresh_imports_prefer_frozen_code_root_and_reject_preinitialized_app(tmp_path):
    code_root = tmp_path / "candidate"
    (code_root / "scripts").mkdir(parents=True)
    (code_root / "need2code").mkdir()
    (code_root / "need2code/__init__.py").write_text("", encoding="utf-8")
    shutil.copyfile(
        SCRIPT.with_name("run_live_research_experiment.py"),
        code_root / "scripts/run_live_research_experiment.py",
    )
    child_code = """
import importlib.util, sys
from pathlib import Path
script, root = Path(sys.argv[1]), Path(sys.argv[2])
spec = importlib.util.spec_from_file_location('recovery', script)
module = importlib.util.module_from_spec(spec); spec.loader.exec_module(module)
driver = module.load_driver(root)
import need2code
assert Path(driver.__file__).resolve() == root / 'scripts/run_live_research_experiment.py'
assert Path(need2code.__file__).resolve() == root / 'need2code/__init__.py'
try:
    module.load_driver(root)
except module.RecoveryError:
    pass
else:
    raise AssertionError('Preinitialized application must be rejected')
"""
    child = subprocess.run(
        [sys.executable, "-c", child_code, str(SCRIPT), str(code_root)],
        capture_output=True,
        text=True,
        timeout=20,
        check=False,
    )
    assert child.returncode == 0, child.stderr


def test_cli_requires_live_flag(tmp_path):
    command = subprocess.run(
        [
            sys.executable,
            str(SCRIPT),
            "--manifest",
            "missing",
            "--source-case-dir",
            "missing",
            "--code-root",
            "missing",
            "--output-dir",
            str(tmp_path / "out"),
        ],
        capture_output=True,
        text=True,
        timeout=20,
        check=False,
    )
    assert command.returncode == 2 and "--live-model" in command.stderr
    assert not (tmp_path / "out").exists()
