"""Explicit read-only baseline, including unresolved and failed research."""

import json
import sqlite3
import sys
from contextlib import closing

import pytest
from test_investigation_evaluation import commit, enabled_fixture, seal

from need2code import cli
from need2code.research import runtime_baseline
from need2code.research.identity import bound_hash
from need2code.research.persistence import ResearchError


@pytest.fixture
def archive(tmp_path):
    db = tmp_path / "a #1.db"
    state = {
        "agentControl": {
            "limits": {"actions": 5, "model_calls": 1, "source_pages": 1},
            "actionsUsed": 1,
        },
    }
    identity = {
        "requestSha256": "a" * 64,
        "targetSha256": "b" * 64,
        "purpose": "research_analysis",
    }
    reply = {
        "content": "private material",
        "usage": {"prompt_tokens": 3, "completion_tokens": 5, "total_tokens": 8},
    }
    started = {
        **identity,
        "protocol": "persistent-model-attempts-v1",
        "runId": "run",
        "revision": 1,
        "logicalTaskKey": "work",
        "ordinal": 0,
        "physicalAttempt": 1,
        "status": "started",
        "leaseTokenSha256": "d" * 64,
        "unknownOutcomePossible": True,
        "startedAt": "2026-01-02T02:03:04Z",
    }
    settled = {
        **started,
        "status": "response",
        "physicalAttempt": 2,
        "response": reply,
        "responseSha256": bound_hash(reply),
        "finishedAt": "2026-01-02T02:03:15Z",
        "unknownOutcomePossible": False,
        "usageId": "used",
    }
    with closing(sqlite3.connect(db)) as conn, conn:
        conn.executescript("""
        CREATE TABLE Project(id, userId);
        INSERT INTO Project VALUES ('project','secret-owner');
        CREATE TABLE ValidationRun(id, status, researchState, projectId, engineVersion);
        CREATE TABLE ResearchMemoryOperation(userId,scope,key,requestHash,result);
        CREATE TABLE ResearchUsage(id,runId,revision,purpose,model,status,inputTokens,outputTokens,totalTokens,estimatedCostUsd,durationMs);
        CREATE TABLE ResearchEvaluation(id,runId,revision,round,data);
        INSERT INTO ResearchUsage VALUES ('used','run',1,'research_analysis','model','success',3,5,8,NULL,22);
        """)
        conn.execute(
            "INSERT INTO ValidationRun VALUES ('run','paused',?,'project',3)",
            (json.dumps(state),),
        )
        for n, item in enumerate([started, settled], 1):
            conn.execute(
                "INSERT INTO ResearchMemoryOperation VALUES ('secret-owner','research-model:v1:run:1:work:0',?,?,?)",
                (str(n), bound_hash(identity), json.dumps(item)),
            )
    return db


def test_ledger_preserves_unknowns_and_does_not_write_or_export_content(archive):
    before = archive.read_bytes()
    report = runtime_baseline.audit(archive)
    assert report["status_counts"] == {"paused": 1}
    row = report["runs"][0]
    assert row["above_configured"] == ["model_calls"]
    assert row["ledger"]["observed_tokens"]["total_tokens"] == 8
    assert row["ledger"]["total_tokens"] is None
    assert row["ledger"]["observed_duration_ms"] == 22
    assert row["ledger"]["duration_ms"] is None
    assert report["distinct_evaluated_objectives"] == 0
    assert row["ledger"]["estimated_cost_usd"] is None
    assert report["totals"]["unsettled"] == 1
    assert report["totals"]["model_calls"] == 2
    assert "private material" not in json.dumps(report)
    assert "secret-owner" not in json.dumps(report)
    assert archive.read_bytes() == before


@pytest.mark.parametrize(
    "sql",
    [
        "UPDATE ResearchMemoryOperation SET userId='other'",
        "UPDATE ResearchMemoryOperation SET requestHash='x'",
        "UPDATE ResearchUsage SET revision=2",
        "UPDATE ResearchUsage SET inputTokens=5,totalTokens=10",
        "INSERT INTO ResearchUsage SELECT * FROM ResearchUsage",
        "UPDATE ResearchUsage SET estimatedCostUsd=-1",
        "UPDATE ResearchUsage SET durationMs=-1",
        "UPDATE ResearchUsage SET estimatedCostUsd=1e999",
        "UPDATE ResearchUsage SET inputTokens=3.0",
        "DELETE FROM ResearchUsage",
        "INSERT INTO ResearchMemoryOperation SELECT * FROM ResearchMemoryOperation WHERE key='2'",
        "INSERT INTO ResearchUsage SELECT 'extra',runId,revision,purpose,model,status,inputTokens,outputTokens,totalTokens,estimatedCostUsd,durationMs FROM ResearchUsage",
    ],
)
def test_mismatched_receipts_cannot_pass(archive, sql):
    with closing(sqlite3.connect(archive)) as conn, conn:
        conn.execute(sql)
    with pytest.raises(ValueError):
        runtime_baseline.audit(archive)


def test_no_missing_db_creation(tmp_path):
    path = tmp_path / "missing.db"
    with pytest.raises(FileNotFoundError):
        runtime_baseline.audit(path)
    assert not path.exists()


@pytest.mark.django_db
def test_evaluation_binds_run_revision_round_and_rederives_the_decision():
    run, state, _, _ = enabled_fixture(direct=True)
    row = commit(run, state, seal(run, state, answered={"audience"}))
    data = json.loads(row.data)
    identity = (run.pk, row.revision, row.round)
    reading = runtime_baseline._reading(data, *identity)
    assert reading["replay"] == "no_admission"
    assert reading["opportunity"] == data["opportunity"]
    assert reading["input_sha256"] == data["inputHash"]
    for other in [
        ("other", row.revision, row.round),
        (run.pk, 99, row.round),
        (run.pk, row.revision, 99),
    ]:
        with pytest.raises(ValueError, match="different run"):
            runtime_baseline._reading(data, *other)
    data["sufficiency"] = "sufficient"
    del data["compileHash"]
    data["compileHash"] = bound_hash(data)
    with pytest.raises(ResearchError, match="EVALUATION_DERIVATION_CHANGED"):
        runtime_baseline._reading(data, *identity)


def test_cli_new_reports_only(monkeypatch, tmp_path, archive):
    out = tmp_path / "offline"
    monkeypatch.setattr(
        sys,
        "argv",
        [
            "need2code",
            "benchmark-baseline",
            "--suite-dir",
            "benchmarks/research-pilot-model-reviewed-v1",
            "--database",
            str(archive),
            "--retrieval",
            "--output-dir",
            str(out),
        ],
    )
    cli.main()
    assert {f.name for f in out.iterdir()} == {
        "runtime.json",
        "decisions.json",
        "retrieval.json",
    }
    assert (
        json.loads((out / "runtime.json").read_text(encoding="utf-8"))["totals"][
            "model_calls"
        ]
        == 2
    )
    with pytest.raises(SystemExit):
        cli.main()
