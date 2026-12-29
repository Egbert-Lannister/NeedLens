"""Explicit local acceptance commands, isolated from application data and secrets."""

import hashlib
import json
import os
import shutil
import subprocess
import sys
import sysconfig
import time
from contextlib import ExitStack
from pathlib import Path
from tempfile import TemporaryDirectory
from typing import Any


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


def _run_check(name, command, *, cwd, env, output):
    with ExitStack() as stack:
        if name == "tests":
            # Snapshot tests must stay outside data/ and all source trees.
            # A short temp root also leaves space for nested Windows fixtures.
            scratch = stack.enter_context(TemporaryDirectory(prefix="n2c-"))
            command = [*command, "--basetemp", str(Path(scratch) / "t")]
        log = stack.enter_context((output / (name + ".log")).open("wb"))
        return subprocess.run(
            command,
            cwd=cwd,
            env=env,
            stdout=log,
            stderr=subprocess.STDOUT,
            check=False,
        )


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
    # Tests import these offline helpers. Keep private study stores and results out.
    (checkout / "scripts").mkdir()
    for script in (root / "scripts").glob("*.py"):
        shutil.copy2(script, checkout / "scripts" / script.name)
    # test_public_inquiry reads the published V1 budget during collection.
    protocol = Path("benchmarks/public-claim-abc-v1/protocol.json")
    (checkout / protocol.parent).mkdir(parents=True)
    shutil.copy2(root / protocol, checkout / protocol)
    for suite in ("research-pilot-v1", "research-pilot-model-reviewed-v1"):
        folder = Path("benchmarks") / suite
        manifest = folder / "suite-manifest.json"
        (checkout / folder / "cases").mkdir(parents=True)
        shutil.copy2(root / manifest, checkout / manifest)
        for case in (root / folder / "cases").glob("*.json"):
            shutil.copy2(case, checkout / folder / "cases" / case.name)
            if suite == "research-pilot-v1":
                original = Path("benchmarks/research-real-v1/cases") / case.name
                (checkout / original.parent).mkdir(parents=True, exist_ok=True)
                shutil.copy2(root / original, checkout / original)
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
        result = _run_check(name, command, cwd=checkout, env=env, output=output)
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
        # Audit scripts read dependency bytes by repository-relative filename.
        # Mirror only those installed files, without a top-level __init__.py.
        site = sysconfig.get_path(
            "purelib", scheme="venv", vars={"base": str(checkout / ".venv")}
        )
        package = Path(site) / "need2code"
        (source / "research").mkdir(parents=True)
        for name in ("http_tls.py", "urls.py", "identity.py"):
            shutil.copy2(package / "research" / name, source / "research" / name)
        shutil.copytree(
            package / "sources",
            source / "sources",
            ignore=shutil.ignore_patterns("__pycache__", "*.pyc"),
        )
        invoke("tests", [str(interpreter), "-m", "pytest", "-q"])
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
        ("tests", ["pytest", "-q"]),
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
        result = _run_check(
            name, [sys.executable, "-m", *args], cwd=root, env=env, output=output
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
