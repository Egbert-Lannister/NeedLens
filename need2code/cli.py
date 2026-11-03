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
    wheel = commands.add_parser(
        "verify-wheel",
        help="Install a clean non-editable Python wheel and test without the source package or Node application",
    )
    wheel.add_argument("--output-dir", type=Path, required=True)
    wheel.add_argument("--uv", default="uv")
    wheel.add_argument("--browser", action="store_true")
    docker = commands.add_parser(
        "verify-docker",
        help="Build and test an isolated non-root Docker deployment with synthetic data",
    )
    docker.add_argument("--output-dir", type=Path, required=True)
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
    if args.command == "verify-wheel":
        from .acceptance import run_wheel

        try:
            raise SystemExit(
                run_wheel(Path.cwd(), args.output_dir, uv=args.uv, browser=args.browser)
            )
        except (ValueError, FileExistsError) as error:
            parser.error(str(error))
    if args.command in ("verify-local", "verify-docker"):
        from .acceptance import run_docker, run_local

        try:
            raise SystemExit(
                run_local(Path.cwd(), args.output_dir, browser=args.browser)
                if args.command == "verify-local"
                else run_docker(Path.cwd(), args.output_dir)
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
    if args.command == "init-db":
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
