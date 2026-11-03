"""Explicit local acceptance commands, isolated from application data and secrets."""

import hashlib
import json
import os
import shutil
import subprocess
import sys
import time
import uuid
from pathlib import Path
from typing import Any
from urllib.request import urlopen


def test_environment():
    """Retain OS/browser/install configuration, excluding application credentials."""
    allowed = {
        "PATH",
        "PATHEXT",
        "SYSTEMROOT",
        "WINDIR",
        "COMSPEC",
        "HOME",
        "USERPROFILE",
        "APPDATA",
        "LOCALAPPDATA",
        "TEMP",
        "TMP",
        "TMPDIR",
        "LANG",
        "LC_ALL",
        "LC_CTYPE",
        "TZ",
        "NUMBER_OF_PROCESSORS",
        "PROCESSOR_ARCHITECTURE",
        "PROGRAMFILES",
        "PROGRAMFILES(X86)",
        "PLAYWRIGHT_BROWSERS_PATH",
        "UV_CACHE_DIR",
        "UV_PYTHON_INSTALL_DIR",
        "UV_PYTHON_PREFERENCE",
        "HTTP_PROXY",
        "HTTPS_PROXY",
        "ALL_PROXY",
        "NO_PROXY",
        "SSL_CERT_FILE",
        "SSL_CERT_DIR",
        "DISPLAY",
        "WAYLAND_DISPLAY",
        "XDG_RUNTIME_DIR",
    }
    return {k: v for k, v in os.environ.items() if k.upper() in allowed}


def run_wheel(root: Path, output: Path, *, uv="uv", browser=False):
    root, output = root.resolve(), output.resolve()
    if not (root / "tests").is_dir() or not (root / "uv.lock").is_file():
        raise ValueError("Run wheel acceptance from the project checkout")
    executable = shutil.which(str(uv))
    if not executable:
        raise ValueError("uv executable is required for clean wheel acceptance")
    executable = str(Path(executable).resolve())
    output.mkdir(parents=True, exist_ok=False)
    checkout = output / "checkout"
    checkout.mkdir()
    for name in ("need2code", "templates", "tests", "typings"):
        shutil.copytree(
            root / name,
            checkout / name,
            ignore=shutil.ignore_patterns("__pycache__", "*.pyc"),
        )
    (checkout / "migration_baseline").mkdir()
    for pattern in ("*.json", "*.sql"):
        for path in (root / "migration_baseline").glob(pattern):
            shutil.copy2(path, checkout / "migration_baseline" / path.name)
    for name in ("pyproject.toml", "uv.lock", ".python-version"):
        shutil.copy2(root / name, checkout / name)
    report: dict[str, Any] = {
        "kind": "installed-wheel",
        "paidCalls": False,
        "nodeApplicationCopied": False,
        "checks": [],
        "sourceFiles": {
            p.relative_to(checkout).as_posix(): hashlib.sha256(
                p.read_bytes()
            ).hexdigest()
            for p in sorted(checkout.rglob("*"))
            if p.is_file()
        },
    }
    env = {
        **test_environment(),
        "UV_PROJECT_ENVIRONMENT": str(checkout / ".venv"),
        "UV_LINK_MODE": "copy",
        "NEED2CODE_EXPECT_PACKAGE_ROOT": str(checkout / ".venv"),
        "NEED2CODE_SECRET_KEY": "synthetic-wheel-acceptance",
        "NEED2CODE_DATABASE": ":memory:",
    }
    interpreter = (
        checkout / ".venv" / ("Scripts/python.exe" if os.name == "nt" else "bin/python")
    )

    def invoke(name, command):
        started = time.monotonic()
        with (output / (name + ".log")).open("wb") as log:
            result = subprocess.run(
                command,
                cwd=checkout,
                env=env,
                stdout=log,
                stderr=subprocess.STDOUT,
                check=False,
            )
        report["checks"].append(
            {
                "name": name,
                "exitCode": result.returncode,
                "seconds": round(time.monotonic() - started, 2),
            }
        )
        print(f"{name}: {'passed' if result.returncode == 0 else 'failed'}", flush=True)
        return result.returncode == 0

    installed = invoke(
        "install",
        [executable, "sync", "--frozen", "--no-editable", "--project", str(checkout)],
    )
    if installed:
        source = (checkout / "need2code").resolve()
        retained = (checkout / "source_package_unused").resolve()
        if (
            source.parent != checkout
            or retained.parent != checkout
            or retained.exists()
        ):
            raise ValueError("Unexpected wheel acceptance source path")
        source.rename(retained)
        invoke(
            "tests",
            [
                str(interpreter),
                "-m",
                "pytest",
                "-q",
                "--basetemp",
                str(output / "test-data"),
            ],
        )
        if browser:
            invoke(
                "browser",
                [
                    str(interpreter),
                    "-m",
                    "pytest",
                    "-q",
                    "-m",
                    "browser",
                    "--basetemp",
                    str(output / "browser-data"),
                ],
            )
    report["status"] = (
        "passed" if all(c["exitCode"] == 0 for c in report["checks"]) else "failed"
    )
    (output / "report.json").write_text(json.dumps(report, indent=2), "utf-8")
    return 0 if report["status"] == "passed" else 1


def run_local(root: Path, output: Path, *, browser=False):
    root, output = root.resolve(), output.resolve()
    if not (root / "pyproject.toml").is_file() or not (root / "tests").is_dir():
        raise ValueError("Run local acceptance from the project checkout")
    output.mkdir(parents=True, exist_ok=False)
    env = {
        **test_environment(),
        "NEED2CODE_SECRET_KEY": "synthetic-local-acceptance",
        "NEED2CODE_DATABASE": str(output / "checks.db"),
        "NEED2CODE_DATA_DIR": str(output / "runtime"),
        "DJANGO_SETTINGS_MODULE": "need2code.settings",
    }
    commands = [
        ("lint", ["ruff", "check", "need2code", "tests"]),
        ("format", ["ruff", "format", "--check", "need2code", "tests"]),
        ("types", ["mypy", "need2code"]),
        ("migrate", ["django", "migrate", "--noinput"]),
        ("check", ["django", "check"]),
        ("migration-drift", ["django", "makemigrations", "--check", "--dry-run"]),
        ("tests", ["pytest", "-q", "--basetemp", str(output / "test-data")]),
    ]
    if browser:
        commands.append(
            (
                "browser",
                [
                    "pytest",
                    "-q",
                    "-m",
                    "browser",
                    "--basetemp",
                    str(output / "browser-data"),
                ],
            )
        )
    report: dict[str, Any] = {
        "kind": "local",
        "paidCalls": False,
        "realSourceAcceptance": "not_run",
        "checks": [],
    }
    for name, args in commands:
        started = time.monotonic()
        with (output / (name + ".log")).open("wb") as log:
            result = subprocess.run(
                [sys.executable, "-m", *args],
                cwd=root,
                env=env,
                stdout=log,
                stderr=subprocess.STDOUT,
                check=False,
            )
        report["checks"].append(
            {
                "name": name,
                "exitCode": result.returncode,
                "seconds": round(time.monotonic() - started, 2),
                "log": name + ".log",
            }
        )
        print(f"{name}: {'passed' if result.returncode == 0 else 'failed'}", flush=True)
    report["status"] = (
        "passed" if all(c["exitCode"] == 0 for c in report["checks"]) else "failed"
    )
    (output / "report.json").write_text(json.dumps(report, indent=2), "utf-8")
    return 0 if report["status"] == "passed" else 1


def run_docker(root: Path, output: Path):
    root, output = root.resolve(), output.resolve()
    output.mkdir(parents=True, exist_ok=False)
    report: dict[str, Any] = {
        "kind": "docker",
        "status": "unavailable",
        "checks": [],
        "paidCalls": False,
    }
    report_path = output / "report.json"
    docker = shutil.which("docker")
    if not docker:
        report["reason"] = "Docker CLI is not installed"
        report_path.write_text(json.dumps(report, indent=2), "utf-8")
        print(report["reason"])
        return 2
    name = "need2code-acceptance-" + uuid.uuid4().hex
    volume, image = name + "-data", name + ":test"
    created_volume, created_container = False, False

    def invoke(*args, timeout=120):
        if args[0] == "build":
            with (output / "docker.log").open("a", encoding="utf-8") as log:
                build = subprocess.run(
                    [docker, *args],
                    cwd=root,
                    stdout=log,
                    stderr=subprocess.STDOUT,
                    timeout=timeout,
                    check=False,
                )
            if build.returncode:
                raise RuntimeError("Docker image build failed; see docker.log")
            return ""
        result = subprocess.run(
            [docker, *args],
            cwd=root,
            capture_output=True,
            text=True,
            timeout=timeout,
            check=False,
        )
        with (output / "docker.log").open("a", encoding="utf-8") as log:
            log.write(result.stdout + result.stderr)
        if result.returncode:
            raise RuntimeError(f"Docker command failed: {args[0]}; see docker.log")
        return result.stdout.strip()

    def checked(name):
        report["checks"].append({"name": name, "status": "passed"})

    def healthy():
        for _ in range(120):
            binding = invoke("port", name, "8000/tcp")
            try:
                with urlopen("http://" + binding + "/health", timeout=2) as reply:
                    if reply.status == 200:
                        return
            except OSError:
                pass
            time.sleep(0.5)
        raise RuntimeError("Container health check timed out")

    try:
        invoke("info", "--format", "{{.ServerVersion}}")
        checked("engine")
        invoke("build", "-t", image, ".", timeout=1800)
        checked("image-build")
        invoke("volume", "create", volume)
        created_volume = True
        invoke(
            "run",
            "-d",
            "--name",
            name,
            "--init",
            "--memory",
            "2g",
            "--pids-limit",
            "128",
            "--shm-size",
            "256m",
            "--security-opt",
            "seccomp=" + str(root / "deployment/chromium-seccomp.json"),
            "-e",
            "NEED2CODE_SECRET_KEY=synthetic-docker-acceptance",
            "-v",
            volume + ":/data",
            "-p",
            "127.0.0.1::8000",
            image,
        )
        created_container = True
        healthy()
        checked("health")
        if invoke("exec", name, "id", "-u") != "10001":
            raise RuntimeError("Container must run as the declared non-root user")
        checked("non-root")
        invoke("exec", name, "python", "-m", "need2code.cli", "check")
        invoke(
            "exec",
            name,
            "python",
            "-c",
            "from need2code.collation import key; assert key('é') < key('z')",
        )
        checked("configuration-and-icu")
        invoke("exec", name, "python", "-m", "need2code.deployment_probe")
        checked("parser-resource-boundaries")
        invoke(
            "exec",
            name,
            "python",
            "-c",
            "import os,django; os.environ['DJANGO_SETTINGS_MODULE']='need2code.settings'; django.setup(); from need2code.core.models import User; User.objects.create(email='docker-acceptance@example.test')",
        )
        invoke(
            "exec",
            name,
            "python",
            "-m",
            "need2code.cli",
            "backup",
            "--source",
            "/data/python.db",
            "--target",
            "/data/backup.db",
        )
        invoke(
            "exec",
            name,
            "python",
            "-m",
            "need2code.cli",
            "restore",
            "--source",
            "/data/backup.db",
            "--target",
            "/data/restored.db",
        )
        invoke(
            "exec",
            name,
            "python",
            "-c",
            "import sqlite3; c=sqlite3.connect('file:/data/restored.db?mode=ro',uri=True); assert c.execute('SELECT count(*) FROM User').fetchone()[0]==1; c.close()",
        )
        checked("backup-restore")
        invoke(
            "exec",
            name,
            "python",
            "-c",
            "from playwright.sync_api import sync_playwright; p=sync_playwright().start(); b=p.chromium.launch(headless=True,chromium_sandbox=True); page=b.new_page(); assert page.goto('http://127.0.0.1:8000/health').status==200; b.close(); p.stop()",
        )
        checked("sandboxed-browser")
        invoke("restart", name)
        healthy()
        invoke(
            "exec",
            name,
            "python",
            "-c",
            "import sqlite3; c=sqlite3.connect('file:/data/python.db?mode=ro',uri=True); assert c.execute('SELECT count(*) FROM User').fetchone()[0]==1; c.close()",
        )
        checked("persistent-volume-restart")
        report["status"] = "passed"
    except (RuntimeError, subprocess.TimeoutExpired) as error:
        report["status"], report["reason"] = "failed", str(error)
    finally:
        cleanup = []
        if created_container:
            cleanup.append(["rm", "-f", name])
        if created_volume:
            cleanup.append(["volume", "rm", volume])
        cleanup.append(["image", "rm", image])
        for args in cleanup:
            try:
                result = subprocess.run(
                    [docker, *args], capture_output=True, timeout=60, check=False
                )
                if result.returncode:
                    report.setdefault("cleanupWarnings", []).append(" ".join(args))
            except (OSError, subprocess.TimeoutExpired) as error:
                report.setdefault("cleanupWarnings", []).append(str(error))
        report_path.write_text(json.dumps(report, indent=2), "utf-8")
    print(json.dumps(report, indent=2))
    return 0 if report["status"] == "passed" else 1
