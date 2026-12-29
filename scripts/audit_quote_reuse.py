"""Count repeated verified observations in a frozen local cohort.

Only an explicitly supplied, inactive database and a pinned runtime report
are used. No report, database, journal or application state is written. No
quote text, objective, row identity, quote fingerprint or location is printed.
"""

import argparse
import hashlib
import json
import sqlite3
import sys
from collections import Counter
from contextlib import closing
from pathlib import Path

if __name__ == "__main__":
    sys.dont_write_bytecode = True
    sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from need2code.research import runtime_baseline


def summarize(runs):
    """A lexical overlap within an objective is neither corroboration nor truth."""
    counts: Counter[tuple[str, str]] = Counter()
    presence: Counter[tuple[str, str]] = Counter()
    supporting = set()
    same_run = set()
    objectives = set()
    evaluations = 0
    visited = 0
    for snapshots in runs:
        visited += 1
        here, directional = set(), set()
        for snapshot in snapshots:
            evaluations += 1
            plan = snapshot["plan"]
            objective = plan["objective"]
            objectives.add(objective)
            scope = {h["id"]: h["importance"] for h in plan["hypotheses"]}
            for obs in snapshot["observations"]:
                quote = obs["citation"]["quote"]
                if not isinstance(quote, str) or not quote.strip():
                    raise ValueError("Invalid quotation")
                key = (objective, quote)
                importance = scope[obs["hypothesisId"]]
                if importance == "core":
                    counts[key] += 1
                    here.add(key)
                elif importance == "supporting" and obs["role"] in (
                    "support",
                    "oppose",
                ):
                    directional.add(key)
        presence.update(here)
        supporting.update(directional)
        same_run.update(here & directional)
    return {
        "protocol": "offline-quote-reuse-v1",
        "evaluated_runs": visited,
        "evaluations": evaluations,
        "distinct_objectives": len(objectives),
        "core_observations": sum(counts.values()),
        "distinct_exact_core_quotes_across_runs": len(counts),
        "maximum_occurrences_of_one_core_quote": max(counts.values(), default=0),
        "core_quotes_in_multiple_runs": sum(n > 1 for n in presence.values()),
        "exact_core_quotes_also_directional_in_supporting_scopes": len(
            counts.keys() & supporting
        ),
        "core_quotes_also_directional_in_supporting_same_run": len(same_run),
    }


def verified(db, record):
    prefix = record["run"]
    matches = db.execute(
        "SELECT r.id,p.userId FROM ValidationRun r JOIN Project p ON p.id=r.projectId "
        "WHERE substr(r.id,1,12)=?",
        (prefix,),
    ).fetchall()
    if len(matches) != 1:
        raise ValueError("Missing or ambiguous run")
    run, owner = matches[0]
    attempts = db.execute(
        "SELECT userId,scope,key,requestHash,result FROM ResearchMemoryOperation "
        "WHERE instr(scope,?)=1 ORDER BY scope,key",
        (f"research-model:v1:{run}:",),
    ).fetchall()
    usage = db.execute("SELECT * FROM ResearchUsage WHERE runId=?", (run,)).fetchall()
    ledger = runtime_baseline._ledger(run, owner, attempts, usage)
    if ledger["attempts_sha256"] != record["ledger"]["attempts_sha256"]:
        raise ValueError("Run attempts changed")
    rows = db.execute(
        "SELECT revision,round,data FROM ResearchEvaluation WHERE runId=? "
        "ORDER BY revision, round, id",
        (run,),
    )
    for (revision, number, raw), saved in zip(rows, record["evaluations"], strict=True):
        result = json.loads(raw)
        check = runtime_baseline._reading(result, run, revision, number)
        # Older reports omit the newer role-transition diagnostic. Require
        # at least the original admission seal as well as every recorded field.
        if (
            saved["replay"] != "verified"
            or not saved["manifest_sha256"]
            or any(k not in check or check[k] != v for k, v in saved.items())
        ):
            raise ValueError("Reading changed or unverified")
        yield result["inputSnapshot"]


def frozen_stat(path):
    if any(
        path.with_name(path.name + tail).exists()
        for tail in ("-wal", "-shm", "-journal")
    ):
        raise ValueError("Expected a settled, offline database without sidecars")
    stat = path.stat()
    return stat.st_ino, stat.st_size, stat.st_mtime_ns


def audit(baseline, database, expected):
    raw = baseline.read_bytes()
    if hashlib.sha256(raw).hexdigest() != expected:
        raise ValueError("Changed runtime report")
    manifest = json.loads(raw)
    records = [r for r in manifest["runs"] if r["evaluations"]]
    if (
        manifest["protocol"] != "research-runtime-baseline-v1"
        or not records
        or len({r["run"] for r in records}) != len(records)
    ):
        raise ValueError("Expected distinct evaluated runs")
    path = database.resolve(strict=True)
    before = frozen_stat(path)
    runtime_baseline._setup()
    with closing(
        sqlite3.connect(path.as_uri() + "?mode=ro&immutable=1", uri=True)
    ) as db:
        db.row_factory = sqlite3.Row
        db.execute("PRAGMA query_only=ON")
        db.execute("BEGIN")
        report = summarize(verified(db, r) for r in records)
    if frozen_stat(path) != before:
        raise ValueError("Database changed during replay")
    return report


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("baseline", type=Path)
    parser.add_argument("database", type=Path)
    parser.add_argument("--baseline-sha256", required=True)
    args = parser.parse_args()
    try:
        result = audit(args.baseline, args.database, args.baseline_sha256)
    except Exception as exc:  # noqa: BLE001 - never print raw private validation errors
        # Validators may include sensitive input in errors. Fail closed.
        parser.error(f"Unable to verify frozen cohort ({type(exc).__name__})")
    print(json.dumps(result, sort_keys=True))


if __name__ == "__main__":
    main()
