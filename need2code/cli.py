import argparse
import json
import os
import sqlite3
from contextlib import closing
from pathlib import Path

from .legacy import stage_legacy
from .migrate_legacy import migrate_legacy


def main():
    parser = argparse.ArgumentParser(
        description="Need2Code Python application and migration tools"
    )
    commands = parser.add_subparsers(dest="command", required=True)
    local = commands.add_parser(
        "verify-local",
        help="Run isolated Python quality and behavioral acceptance; never reads the application database",
    )
    local.add_argument("--output-dir", type=Path, required=True)
    local.add_argument("--browser", action="store_true")
    quality = commands.add_parser(
        "evaluate-research",
        help="Run offline research-quality cases and score optional saved model outputs; no database, network or paid calls",
    )
    quality.add_argument("--output-dir", type=Path, required=True)
    quality.add_argument("--results", type=Path)
    quality.add_argument("--cases", type=Path)
    replay = commands.add_parser(
        "evaluate-investigation",
        help="Compare policies on a fixed synthetic response pool; no database, network or paid calls",
    )
    replay.add_argument("--suite", type=Path)
    replay.add_argument("--output-dir", type=Path, required=True)
    calibration = commands.add_parser(
        "calibrate-investigation",
        help="Select a policy on development comparisons and check separate holdout cases; never applies it automatically",
    )
    calibration.add_argument("--reports", type=Path, nargs="+", required=True)
    calibration.add_argument("--output-dir", type=Path, required=True)
    calibration.add_argument("--min-development-cases", type=int, default=2)
    calibration.add_argument("--min-holdout-cases", type=int, default=2)
    comparison = commands.add_parser(
        "compare-research-runs",
        help="Reauthorize and rescore two annotated DB runs as a matched observational comparison; no external calls",
    )
    comparison.add_argument("--owner-id", required=True)
    comparison.add_argument("--manifest", type=Path, required=True)
    comparison.add_argument("--output-dir", type=Path, required=True)
    registration = commands.add_parser(
        "register-capability-experiment",
        help="Preregister two approved task-free runs, fixed materials/labels and one capability change; does not start workers or call providers",
    )
    registration.add_argument("--owner-id", required=True)
    registration.add_argument("--manifest", type=Path, required=True)
    registration.add_argument("--output-dir", type=Path, required=True)
    measured = commands.add_parser(
        "compare-capability-runs",
        help="Verify preregistration and rescore actual authorized runs; no provider calls",
    )
    measured.add_argument("--owner-id", required=True)
    measured.add_argument("--registration-id", required=True)
    measured.add_argument("--manifest", type=Path, required=True)
    measured.add_argument("--output-dir", type=Path, required=True)
    for name, help_text in (
        (
            "export-research-quality",
            "Export an authorized run for human quality annotation; no external calls",
        ),
        (
            "score-research-run",
            "Recheck run permissions and ledger, then score human annotations; no external calls",
        ),
        (
            "export-investigation-outcomes",
            "Export investigation receipts, current validity and bound call costs; no external calls",
        ),
    ):
        run_quality = commands.add_parser(name, help=help_text)
        run_quality.add_argument("--owner-id", required=True)
        run_quality.add_argument("--project-id", required=True)
        run_quality.add_argument("--run-id", required=True)
        run_quality.add_argument("--revision", type=int, required=True)
        run_quality.add_argument("--output-dir", type=Path, required=True)
        if name == "score-research-run":
            run_quality.add_argument("--annotations", type=Path, required=True)
    wheel = commands.add_parser(
        "verify-wheel",
        help="Install a clean non-editable Python wheel and test without the source package or Node application",
    )
    wheel.add_argument("--output-dir", type=Path, required=True)
    wheel.add_argument("--uv", default="uv")
    wheel.add_argument("--browser", action="store_true")
    stage = commands.add_parser(
        "stage-legacy", help="Verified lossless staging copy; not application cutover"
    )
    stage.add_argument("--source", required=True, type=Path)
    stage.add_argument("--target", required=True, type=Path)
    migrate = commands.add_parser(
        "migrate-legacy",
        help="Import into a NEW Django database; does not switch the application",
    )
    migrate.add_argument("--source", required=True, type=Path)
    migrate.add_argument("--target", required=True, type=Path)
    for name in ("backup", "restore"):
        command = commands.add_parser(
            name, help="Verified database copy into a NEW file; never overwrites"
        )
        command.add_argument("--source", required=True, type=Path)
        command.add_argument("--target", required=True, type=Path)
    commands.add_parser(
        "init-db",
        help="Initialize or migrate a Python database; refuses an unmigrated legacy database",
    )
    commands.add_parser("check", help="Check Django configuration and migration state")
    commands.add_parser(
        "collect-static", help="Collect local CSS/JavaScript for deployment"
    )
    browser = commands.add_parser(
        "install-browser",
        help="Install the Playwright Chromium runtime; no Node/npm installation required",
    )
    browser.add_argument(
        "--with-deps",
        action="store_true",
        help="Also install Linux system libraries (requires OS package permissions)",
    )
    live_source = commands.add_parser(
        "verify-source",
        help="Explicit bounded live-source probe; no automatic collection during tests",
    )
    live_source.add_argument("--owner-id", required=True)
    live_source.add_argument("--source-id", required=True)
    target = live_source.add_mutually_exclusive_group(required=True)
    target.add_argument("--url")
    target.add_argument("--query")
    live_source.add_argument("--language", choices=("en", "zh"), default="en")
    live_source.add_argument("--pages", type=int, choices=(1, 2, 3), default=1)
    live_source.add_argument("--allow-network", action="store_true", required=True)
    live_model = commands.add_parser(
        "verify-model",
        help="Explicit paid connection probe with durable attempt/usage receipts",
    )
    live_model.add_argument("--owner-id", required=True)
    live_model.add_argument("--project-id", required=True)
    live_model.add_argument("--idempotency-key", required=True)
    live_model.add_argument("--allow-paid-call", action="store_true", required=True)
    live_model.add_argument("--retry-unknown", action="store_true")
    _benchmark_parsers(commands)
    serve = commands.add_parser("serve", help="Start a single-process ASGI server")
    serve.add_argument("--host", default="127.0.0.1")
    serve.add_argument("--port", type=int, default=8000)
    args = parser.parse_args()
    if args.command.startswith("benchmark-"):
        from .research.benchmark import BenchmarkError

        try:
            result = _benchmark(args)
        except (BenchmarkError, ValueError, OSError) as error:
            parser.error(str(error))
        print(json.dumps(result, ensure_ascii=False, indent=2))
        return
    if args.command in ("evaluate-investigation", "calibrate-investigation"):
        from .research.controlled_eval import _write, run_replay

        try:
            if args.command == "evaluate-investigation":
                report = run_replay(args.suite, args.output_dir)
            else:
                from .research.investigation_calibration import calibrate
                from .research.quality_eval import _read

                comparisons = []
                input_bytes = 0
                for path in args.reports:
                    input_bytes += path.stat().st_size
                    if input_bytes > 32 * 1024 * 1024:
                        raise ValueError("Calibration input exceeds the 32 MiB limit")
                    supplied = _read(path)
                    if not isinstance(supplied, dict):
                        raise TypeError("Expected a comparison report object")
                    if (
                        supplied.get("protocol")
                        == "research-controlled-replay-report-v1"
                    ):
                        if not isinstance(supplied.get("comparisons"), list):
                            raise ValueError("Invalid replay comparison list")
                        comparisons.extend(supplied["comparisons"])
                    else:
                        comparisons.append(supplied)
                    if len(comparisons) > 256:
                        raise ValueError("Calibration accepts at most 256 comparisons")
                report = calibrate(
                    comparisons,
                    min_development_cases=args.min_development_cases,
                    min_holdout_cases=args.min_holdout_cases,
                )
                artifacts = {"calibration-report.json": report}
                if report.get("recommended_profile"):
                    artifacts["profile.json"] = report["recommended_profile"]
                _write(args.output_dir, artifacts)
        except (TypeError, ValueError, OSError) as error:
            parser.error(str(error))
        print(json.dumps(report, ensure_ascii=False, indent=2))
        return
    if args.command == "evaluate-research":
        from .research.quality_eval import run

        try:
            report = run(
                args.output_dir, results_path=args.results, cases_path=args.cases
            )
        except (ValueError, FileExistsError) as error:
            parser.error(str(error))
        print(json.dumps(report, ensure_ascii=False, indent=2))
        raise SystemExit(0 if report["passed"] else 1)
    if args.command == "verify-wheel":
        from .acceptance import run_wheel

        try:
            raise SystemExit(
                run_wheel(Path.cwd(), args.output_dir, uv=args.uv, browser=args.browser)
            )
        except (ValueError, FileExistsError) as error:
            parser.error(str(error))
    if args.command == "verify-local":
        from .acceptance import run_local

        try:
            raise SystemExit(
                run_local(Path.cwd(), args.output_dir, browser=args.browser)
            )
        except (ValueError, FileExistsError) as error:
            parser.error(str(error))
    if args.command == "install-browser":
        import subprocess
        import sys

        subprocess.run(
            [
                sys.executable,
                "-m",
                "playwright",
                "install",
                *(["--with-deps"] if args.with_deps else []),
                "chromium",
            ],
            check=True,
        )
        return
    if args.command in ("stage-legacy", "migrate-legacy", "backup", "restore"):
        operation = migrate_legacy if args.command == "migrate-legacy" else stage_legacy
        print(json.dumps(operation(args.source, args.target), indent=2))
        return
    os.environ.setdefault("DJANGO_SETTINGS_MODULE", "need2code.settings")
    import django

    django.setup()
    from django.conf import settings
    from django.core.management import call_command

    database = settings.DATABASES["default"]["NAME"]
    if database != ":memory:":
        db = Path(str(database)).resolve()
        db.parent.mkdir(parents=True, exist_ok=True)
        if db.exists():
            with closing(
                sqlite3.connect(db.as_uri() + "?mode=ro", uri=True)
            ) as connection:
                tables = {
                    r[0]
                    for r in connection.execute(
                        "SELECT name FROM sqlite_master WHERE type='table'"
                    )
                }
            if "ValidationRun" in tables and "django_migrations" not in tables:
                parser.error(
                    "Legacy database detected. Use migrate-legacy into a separate target; in-place conversion is prohibited."
                )
        elif args.command != "init-db":
            parser.error("Database does not exist. Run need2code init-db first.")
    if args.command in {"register-capability-experiment", "compare-capability-runs"}:
        from .core.http import ApiError
        from .research import capability_eval
        from .research.persistence import ResearchError

        try:
            result = (
                capability_eval.register(args.owner_id, args.manifest, args.output_dir)
                if args.command == "register-capability-experiment"
                else capability_eval.compare_registered(
                    args.owner_id, args.registration_id, args.manifest, args.output_dir
                )
            )
        except (ApiError, ResearchError, ValueError, OSError) as error:
            parser.error(str(error))
        print(json.dumps(result, ensure_ascii=False, indent=2))
    elif args.command == "compare-research-runs":
        from .core.http import ApiError
        from .research.controlled_eval import compare_runs
        from .research.persistence import ResearchError

        try:
            result = compare_runs(args.owner_id, args.manifest, args.output_dir)
        except (ApiError, ResearchError, ValueError, OSError) as error:
            parser.error(str(error))
        print(json.dumps(result, ensure_ascii=False, indent=2))
    elif args.command in (
        "export-research-quality",
        "score-research-run",
        "export-investigation-outcomes",
    ):
        from .core.http import ApiError
        from .research.persistence import ResearchError
        from .research.quality_runs import export_outcomes, export_run, score_run

        try:
            if args.command in (
                "export-research-quality",
                "export-investigation-outcomes",
            ):
                export = (
                    export_outcomes
                    if args.command == "export-investigation-outcomes"
                    else export_run
                )
                result = export(
                    args.owner_id,
                    args.project_id,
                    args.run_id,
                    args.revision,
                    args.output_dir,
                )
            else:
                result = score_run(
                    args.owner_id,
                    args.project_id,
                    args.run_id,
                    args.revision,
                    args.annotations,
                    args.output_dir,
                )
        except (ApiError, ResearchError, ValueError, OSError) as error:
            parser.error(str(error))
        print(json.dumps(result, ensure_ascii=False, indent=2))
        if args.command == "score-research-run" and not result["passed"]:
            raise SystemExit(1)
    elif args.command == "init-db":
        call_command("migrate", interactive=False)
    elif args.command == "check":
        call_command("check")
        call_command("migrate", check_unapplied=True, interactive=False)
    elif args.command == "collect-static":
        call_command("collectstatic", interactive=False)
    elif args.command in ("verify-source", "verify-model"):
        from .core.http import ApiError
        from .research.persistence import ResearchError
        from .sources.transport import SourceError
        from .verification import model_probe, source_probe

        call_command("migrate", check_unapplied=True, interactive=False, verbosity=0)
        try:
            result = (
                source_probe(
                    args.owner_id,
                    args.source_id,
                    url=args.url,
                    query=args.query,
                    language=args.language,
                    pages=args.pages,
                )
                if args.command == "verify-source"
                else model_probe(
                    args.owner_id,
                    args.project_id,
                    args.idempotency_key,
                    args.retry_unknown,
                )
            )
        except (ApiError, ResearchError, SourceError) as error:
            parser.error(str(error))
        print(json.dumps(result, ensure_ascii=False, indent=2))
        if not result["probeSuccessful"]:
            raise SystemExit(1)
    else:
        call_command("check")
        call_command("migrate", check_unapplied=True, interactive=False)
        import uvicorn

        uvicorn.run(
            "need2code.asgi:application",
            host=args.host,
            port=args.port,
            workers=1,
            limit_concurrency=16,
            timeout_keep_alive=5,
            proxy_headers=False,
        )


def _benchmark_parsers(commands):
    from .research.benchmark import DEFAULT_SUITE

    baseline = commands.add_parser(
        "benchmark-baseline",
        help="Audit a complete suite and optional local run ledger offline. Never calls providers.",
    )
    baseline.add_argument("--suite-dir", type=Path, default=DEFAULT_SUITE)
    baseline.add_argument(
        "--database", type=Path, help="Explicit local SQLite file, read only"
    )
    baseline.add_argument("--base", type=Path, help="Saved benchmark report")
    baseline.add_argument("--candidate", type=Path, help="Saved benchmark report")
    baseline.add_argument(
        "--retrieval",
        action="store_true",
        help="Run the six-case frozen pilot diagnostics",
    )
    baseline.add_argument(
        "--ranking-dir",
        type=Path,
        help="Optional archived ranking JSONL for --retrieval",
    )
    baseline.add_argument("--output-dir", type=Path, required=True)

    def suite(command):
        command.add_argument("--suite-dir", type=Path, default=DEFAULT_SUITE)
        command.add_argument("--only", nargs="*", default=None, help="Case ids")

    validate = commands.add_parser(
        "benchmark-validate-suite",
        help="Validate frozen cases and optional human sign-offs offline",
    )
    validate.add_argument("--suite-dir", type=Path, default=DEFAULT_SUITE)
    validate.add_argument("--reviews", type=Path)
    validate.add_argument("--require-reviewed", action="store_true")
    for name, help_text in (
        (
            "benchmark-prepare-review",
            "Export complete originals and version-bound human label review templates",
        ),
        (
            "benchmark-approve-labels",
            "Create a NEW reviewed suite from explicit completed human attestations",
        ),
    ):
        review = commands.add_parser(name, help=help_text)
        review.add_argument("--suite-dir", type=Path, default=DEFAULT_SUITE)
        review.add_argument("--output-dir", type=Path, required=True)
        if name == "benchmark-approve-labels":
            review.add_argument("--reviews", type=Path, required=True)

    build = commands.add_parser(
        "benchmark-build-pool",
        help="Freeze real public material for benchmark questions with live source requests; no model calls",
    )
    suite(build)
    build.add_argument("--questions", type=Path)
    build.add_argument("--documents-per-query", type=int, default=4)
    build.add_argument("--rebuild", action="store_true", help="Replace unlabeled cases")
    draft = commands.add_parser(
        "benchmark-draft-labels",
        help="Ask the judge model to draft labels for unlabeled cases (paid); drafts never count as official",
    )
    suite(draft)
    draft.add_argument("--live-model", action="store_true", required=True)
    run = commands.add_parser(
        "benchmark-run",
        help="Run the research agent on frozen benchmark pools in an isolated database (paid model calls)",
    )
    suite(run)
    run.add_argument("--config", type=Path, required=True)
    run.add_argument("--output-dir", type=Path, required=True)
    run.add_argument("--live-model", action="store_true", required=True)
    score = commands.add_parser(
        "benchmark-score",
        help="Judge saved runs against labels and write a benchmark report",
    )
    suite(score)
    score.add_argument("--runs", type=Path, required=True)
    score.add_argument("--output-dir", type=Path, required=True)
    score.add_argument(
        "--judgments",
        type=Path,
        help="Reuse saved judge mappings instead of calling the judge",
    )
    score.add_argument("--live-model", action="store_true")
    compare = commands.add_parser(
        "benchmark-compare", help="Paired comparison of two benchmark reports"
    )
    compare.add_argument("--base", type=Path, required=True)
    compare.add_argument("--candidate", type=Path, required=True)
    compare.add_argument("--output-dir", type=Path, required=True)
    calibrate = commands.add_parser(
        "benchmark-calibrate-judge",
        help="Agreement between judge mappings and human mappings",
    )
    calibrate.add_argument("--judgments", type=Path, required=True)
    calibrate.add_argument("--human", type=Path, required=True)
    calibrate.add_argument("--output-dir", type=Path, required=True)


def _write_outputs(output_dir, files):
    output_dir = Path(output_dir)
    if output_dir.exists():
        raise ValueError(f"Output directory already exists: {output_dir}")
    output_dir.mkdir(parents=True)
    for name, value in files.items():
        (output_dir / name).write_text(
            json.dumps(value, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
        )


def _django(database):
    os.environ["NEED2CODE_DATABASE"] = str(Path(database).resolve())
    Path(database).parent.mkdir(parents=True, exist_ok=True)
    os.environ.setdefault("DJANGO_SETTINGS_MODULE", "need2code.settings")
    import django

    django.setup()
    from django.core.management import call_command

    call_command("migrate", interactive=False, verbosity=0)


def _selected(cases, only):
    if only is None:
        return cases
    known = {case.id for case in cases}
    if set(only) - known:
        raise ValueError(f"Unknown case ids: {sorted(set(only) - known)}")
    return [case for case in cases if case.id in only]


def _benchmark(args):
    from .research import benchmark as b

    if args.command == "benchmark-baseline":
        from .research import decision_baseline

        if bool(args.base) != bool(args.candidate):
            raise ValueError("Supply both --base and --candidate, or neither")
        if args.ranking_dir and not args.retrieval:
            raise ValueError("--ranking-dir requires --retrieval")
        cases = b.load_suite(args.suite_dir)
        files = {
            "decisions.json": decision_baseline.compare(
                cases,
                b.read_json(args.base) if args.base else None,
                b.read_json(args.candidate) if args.candidate else None,
            )
        }
        if args.retrieval:
            from .research import retrieval_baseline

            files["retrieval.json"] = retrieval_baseline.evaluate(
                args.ranking_dir, suite_directory=args.suite_dir
            )
        if args.database:
            from .research import runtime_baseline

            files["runtime.json"] = runtime_baseline.audit(args.database)
        _write_outputs(args.output_dir, files)
        return {"cases": len(cases), "reports": list(files)}

    if args.command in {
        "benchmark-validate-suite",
        "benchmark-prepare-review",
        "benchmark-approve-labels",
    }:
        from .research import benchmark_review as review

        if args.command == "benchmark-prepare-review":
            return review.export_reviews(args.suite_dir, args.output_dir)
        if args.command == "benchmark-approve-labels":
            return review.approve_labels(args.suite_dir, args.reviews, args.output_dir)
        result = review.validate_suite(args.suite_dir, reviews=args.reviews)
        if args.require_reviewed and result["reviewed_cases"] != result["total_cases"]:
            raise b.BenchmarkError(
                "Human-reviewed labels are required for every selected case"
            )
        return result

    if args.command == "benchmark-build-pool":
        questions = b.load_questions(
            args.questions or args.suite_dir / "questions.json"
        )
        chosen = [
            item
            for item in questions.questions
            if args.only is None or item.id in args.only
        ]
        existing = {
            path.stem: path for path in (args.suite_dir / "cases").glob("*.json")
        }
        _django(args.suite_dir / ".build" / "build.db")
        from .core.models import User
        from .sources import configuration, deep

        owner, _ = User.objects.get_or_create(
            pk="benchmark-builder",
            defaults={"email": "benchmark-builder@example.invalid"},
        )
        built, skipped, failed = [], [], []
        for question in chosen:
            if question.id in existing:
                case = b.load_case(existing[question.id])
                if case.labels is not None or not args.rebuild:
                    skipped.append(question.id)
                    continue
            try:
                case = b.build_case(
                    question,
                    owner.pk,
                    collect=deep.collect_page,
                    collector_for=lambda source, kind: configuration.collector(
                        owner.pk, source_id=source, kind=kind
                    ),
                    documents_per_query=args.documents_per_query,
                )
            except b.BenchmarkError as error:
                failed.append({"case_id": question.id, "error": str(error)})
                continue
            b.write_case(case, args.suite_dir)
            built.append(
                {
                    "case_id": case.id,
                    "documents": len(case.documents),
                    "evidence": len(case.evidence_index()),
                }
            )
        return {"built": built, "skipped_existing": skipped, "failed": failed}
    if args.command == "benchmark-draft-labels":
        from .research import benchmark_judge as judge

        target = judge.judge_target()
        drafted, skipped = [], []
        for case in _selected(b.load_suite(args.suite_dir), args.only):
            if case.labels is not None:
                skipped.append(case.id)
                continue
            labels, audit = judge.draft_labels(case, target)
            updated = b.BenchmarkCase.model_validate(
                {**case.model_dump(), "labels": labels.model_dump()}
            )
            b.write_case(updated, args.suite_dir)
            audit_path = args.suite_dir / "drafts" / f"{case.id}.json"
            audit_path.parent.mkdir(parents=True, exist_ok=True)
            audit_path.write_text(
                json.dumps(audit, ensure_ascii=False, indent=2), encoding="utf-8"
            )
            drafted.append({"case_id": case.id, "facts": len(labels.facts)})
        return {"drafted": drafted, "skipped_labeled": skipped}
    if args.command == "benchmark-run":
        from .research import benchmark_runner as runner

        config = runner.validate_config(b.read_json(args.config))
        cases = _selected(b.load_suite(args.suite_dir), args.only)
        if args.output_dir.exists():
            raise ValueError(f"Output directory already exists: {args.output_dir}")
        (args.output_dir / "runs").mkdir(parents=True)
        _django(args.output_dir / "benchmark.db")
        from .agent_runs import services
        from .research import quality_runs
        from .sources import deep

        summary = []
        for case in cases:
            record = runner.run_case(
                case,
                config,
                deep_module=deep,
                services=services,
                read_run=quality_runs.read_run,
            )
            (args.output_dir / "runs" / f"{case.id}.json").write_text(
                json.dumps(record, ensure_ascii=False, indent=2), encoding="utf-8"
            )
            summary.append(
                {
                    "case_id": case.id,
                    "status": record.get("status"),
                    "error": record.get("error"),
                    "steps": record["steps"],
                }
            )
        result = {"config_id": config["id"], "runs": summary}
        (args.output_dir / "summary.json").write_text(
            json.dumps(result, ensure_ascii=False, indent=2), encoding="utf-8"
        )
        return result
    if args.command == "benchmark-score":
        from .research import benchmark_judge as judge

        cases = _selected(b.load_suite(args.suite_dir), args.only)
        wanted = {case.id for case in cases}
        records = [
            record
            for record in (
                b.read_json(path)
                for path in sorted((args.runs / "runs").glob("*.json"))
            )
            if record["case_id"] in wanted
        ]
        if not records:
            raise ValueError("No run records for the selected cases")
        configs = {item["config_id"] for item in records}
        if len(configs) != 1:
            raise ValueError("A report covers exactly one run configuration")
        by_id = {case.id: case for case in cases}
        if len({item["case_id"] for item in records}) != len(records):
            raise b.BenchmarkError(
                "Duplicate case runs; score repeated trials in separate directories"
            )
        if args.output_dir.exists():
            raise ValueError(f"Output directory already exists: {args.output_dir}")
        # Reject stale runs before paying for a judge or reusing saved mappings.
        for item in records:
            b.validate_run_record(by_id[item["case_id"]], item)
        if args.judgments:
            saved = b.read_json(args.judgments)
            if saved.get("protocol") != "research-benchmark-judgments-v1":
                raise b.BenchmarkError("Invalid saved judgment protocol")
            selected_ids = {item["case_id"] for item in records}
            judgments = {
                key: value
                for key, value in saved["cases"].items()
                if key in selected_ids
            }
            for item in records:
                case = by_id[item["case_id"]]
                if (
                    case.labels
                    and (item.get("bundle") or {}).get("evaluation") is not None
                ):
                    b.validate_judgment(case, item, judgments.get(case.id, {}))
        else:
            if not args.live_model:
                raise ValueError(
                    "Judging calls a model: pass --live-model or reuse --judgments"
                )
            target = judge.judge_target()
            judgments = {
                item["case_id"]: judge.judge_case(by_id[item["case_id"]], item, target)
                for item in records
                if by_id[item["case_id"]].labels is not None
            }
        report = b.report(cases, records, judgments, config_id=configs.pop())
        from .research.benchmark_calibration import calibration_template
        from .research.benchmark_review import output_review_template

        _write_outputs(
            args.output_dir,
            {
                "report.json": report,
                "judgments.json": {
                    "protocol": "research-benchmark-judgments-v1",
                    "cases": judgments,
                },
                "human-output-review.json": output_review_template(
                    cases, records, judgments
                ),
                "human-calibration-template.json": calibration_template(
                    cases, records, judgments
                ),
            },
        )
        return {"official": report["official"], "provisional": report["provisional"]}
    if args.command == "benchmark-compare":
        result = b.compare(b.read_json(args.base), b.read_json(args.candidate))
        _write_outputs(args.output_dir, {"comparison.json": result})
        return {key: result[key] for key in ("paired_cases", "groups", "excluded")}
    if args.command == "benchmark-calibrate-judge":
        from .research.benchmark_calibration import calibrate_human

        result = calibrate_human(b.read_json(args.judgments), b.read_json(args.human))
        _write_outputs(args.output_dir, {"calibration.json": result})
        return {key: value for key, value in result.items() if key != "disagreements"}
    raise ValueError(f"Unknown benchmark command {args.command}")


if __name__ == "__main__":
    main()
