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
    serve = commands.add_parser("serve", help="Start a single-process ASGI server")
    serve.add_argument("--host", default="127.0.0.1")
    serve.add_argument("--port", type=int, default=8000)
    args = parser.parse_args()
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


if __name__ == "__main__":
    main()
