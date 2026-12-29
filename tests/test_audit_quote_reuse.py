"""Synthetic sealed rows only. No external database or operator settings."""

import hashlib
import io
import json
import sqlite3
import tempfile
import unittest
from contextlib import closing, redirect_stderr, redirect_stdout
from pathlib import Path
from unittest.mock import patch

from scripts import audit_quote_reuse as quotes


def snapshot(*facts, objective="private question"):
    return {
        "plan": {
            "objective": objective,
            "hypotheses": [
                {"id": "x", "importance": "core"},
                {"id": "y", "importance": "supporting"},
            ],
        },
        "observations": [
            {"hypothesisId": h, "role": role, "citation": {"quote": q}}
            for h, role, q in facts
        ],
    }


class QuoteReuseTests(unittest.TestCase):
    def test_counts_exact_text_separately_by_objective_and_run(self):
        core = ("x", "background", "private quote")
        second = ("x", "support", "Private Quote")
        indirect = ("y", "support", "private quote")
        irrelevant = ("y", "background", "Private Quote")
        other = ("y", "oppose", "Private Quote")
        output = quotes.summarize(
            [
                [snapshot(core, core, second, irrelevant), snapshot(core, indirect)],
                [snapshot(core, other)],
                [snapshot(core, objective="another objective")],
            ]
        )
        self.assertEqual(output["core_observations"], 6)
        self.assertEqual(output["distinct_exact_core_quotes_across_runs"], 3)
        self.assertEqual(output["maximum_occurrences_of_one_core_quote"], 4)
        self.assertEqual(output["core_quotes_in_multiple_runs"], 1)
        self.assertEqual(
            output["exact_core_quotes_also_directional_in_supporting_scopes"], 2
        )
        self.assertEqual(
            output["core_quotes_also_directional_in_supporting_same_run"], 1
        )
        self.assertNotIn("private", json.dumps(output).lower())
        self.assertEqual(output["distinct_objectives"], 2)
        self.assertEqual(output["evaluated_runs"], 3)
        self.assertEqual(output["evaluations"], 4)

    def test_never_transfer_roles_between_questions_or_count_background(self):
        core = ("x", "background", "same quote")
        stats = quotes.summarize(
            [
                [snapshot(core, ("y", "background", "same quote"))],
                [snapshot(("y", "oppose", "same quote"), objective="other question")],
            ]
        )
        self.assertEqual(
            stats["exact_core_quotes_also_directional_in_supporting_scopes"], 0
        )
        self.assertEqual(
            quotes.summarize([[snapshot()]])["maximum_occurrences_of_one_core_quote"], 0
        )
        with self.assertRaisesRegex(ValueError, "quotation"):
            quotes.summarize([[snapshot(("x", "support", " "))]])

    def test_readonly_pinned_ledger_and_admission(self):
        with tempfile.TemporaryDirectory() as temp:
            folder = Path(temp)
            db, baseline = folder / "frozen.db", folder / "baseline.json"
            run = "prefix012345-host"
            data = {"inputSnapshot": snapshot(("x", "background", "not for output"))}
            with closing(sqlite3.connect(db)) as conn:
                conn.executescript("""
                    CREATE TABLE Project(id,userId);
                    CREATE TABLE ValidationRun(id,projectId);
                    CREATE TABLE ResearchMemoryOperation(userId,scope,key,requestHash,result);
                    CREATE TABLE ResearchUsage(runId);
                    CREATE TABLE ResearchEvaluation(id,revision,round,runId,data);
                    INSERT INTO Project VALUES (1,'owner');
                    INSERT INTO ValidationRun VALUES ('different-run',1);
                    INSERT INTO ResearchEvaluation VALUES (2,1,1,'different-run','invalid');
                """)
                conn.execute("INSERT INTO ValidationRun VALUES (?,1)", (run,))
                conn.execute(
                    "INSERT INTO ResearchEvaluation VALUES (1,1,1,?,?)",
                    (run, json.dumps(data)),
                )
                conn.commit()
            ledger = {"attempts_sha256": "pinned"}
            reading = {"replay": "verified", "manifest_sha256": "admission"}
            rec = {"run": run[:12], "ledger": ledger, "evaluations": [reading]}
            baseline.write_text(
                json.dumps({"runs": [rec], "protocol": "research-runtime-baseline-v1"}),
                encoding="utf8",
            )
            digest = hashlib.sha256(baseline.read_bytes()).hexdigest()
            before = db.read_bytes()
            with (
                patch.object(quotes.runtime_baseline, "_setup"),
                patch.object(
                    quotes.runtime_baseline, "_ledger", return_value=ledger
                ) as check_ledger,
                patch.object(
                    quotes.runtime_baseline, "_reading", return_value=reading
                ) as check_reading,
            ):
                with self.assertRaisesRegex(ValueError, "runtime report"):
                    quotes.audit(baseline, db, "changed")
                check_ledger.assert_not_called()
                result = quotes.audit(baseline, db, digest)
                self.assertEqual(result["core_observations"], 1)
                check_ledger.assert_called_once_with(run, "owner", [], [])
                check_reading.assert_called_once_with(data, run, 1, 1)
                check_reading.return_value = dict(reading, manifest_sha256="other")
                with self.assertRaisesRegex(ValueError, "Reading"):
                    quotes.audit(baseline, db, digest)
                check_ledger.return_value = {"attempts_sha256": "other"}
                with self.assertRaisesRegex(ValueError, "attempts"):
                    quotes.audit(baseline, db, digest)
                self.assertEqual(db.read_bytes(), before)
                self.assertEqual(set(folder.iterdir()), {baseline, db})
                (folder / "frozen.db-wal").touch()
                with self.assertRaisesRegex(ValueError, "sidecars"):
                    quotes.audit(baseline, db, digest)

    def test_cli_errors_do_not_echo_untrusted_rows(self):
        output, errors = io.StringIO(), io.StringIO()
        with (
            redirect_stdout(output),
            redirect_stderr(errors),
            patch(
                "sys.argv", ["audit", "manifest", "db", "--baseline-sha256", "unused"]
            ),
            patch.object(quotes, "audit", side_effect=ValueError("secret excerpt")),
            self.assertRaises(SystemExit),
        ):
            quotes.main()
        self.assertFalse(output.getvalue())
        self.assertNotIn("secret excerpt", errors.getvalue())
