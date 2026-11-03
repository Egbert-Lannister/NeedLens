"""Real CLI startup/static/backup/restore against an isolated database."""

import json
import os
import socket
import subprocess
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path

import pytest

from need2code import settings as application_settings


@pytest.mark.parametrize(
    ("data_override", "database_override"),
    [
        pytest.param(None, None, id="defaults"),
        pytest.param("relative", None, id="relative-data-directory"),
        pytest.param("absolute", None, id="absolute-data-directory"),
        pytest.param("absolute", "relative", id="relative-database-override"),
        pytest.param("relative", "absolute", id="absolute-database-override"),
        pytest.param(None, ":memory:", id="memory-database"),
        pytest.param("relative", ":memory:", id="memory-with-data-directory"),
    ],
)
def test_runtime_paths_are_independent_of_working_directory(
    tmp_path, data_override, database_override
):
    settings_file = Path(application_settings.__file__).resolve()
    root = settings_file.parent.parent
    data_values = {
        "relative": "runtime/unused/..",
        "absolute": str(tmp_path / "runtime" / "unused" / ".."),
    }
    database_values = {
        "relative": "databases/unused/../custom.db",
        "absolute": str(tmp_path / "databases" / "unused" / ".." / "custom.db"),
        ":memory:": ":memory:",
    }
    env = {
        key: value
        for key, value in os.environ.items()
        if key not in {"NEED2CODE_DATA_DIR", "NEED2CODE_DATABASE"}
    }
    env["NEED2CODE_SECRET_KEY"] = "synthetic-path-settings-only"
    expected_data = root / "data"
    if data_override:
        env["NEED2CODE_DATA_DIR"] = data_values[data_override]
        expected_data = (
            root / "runtime" if data_override == "relative" else tmp_path / "runtime"
        )
    expected_database = str(expected_data / "python.db")
    if database_override:
        env["NEED2CODE_DATABASE"] = database_values[database_override]
        expected_database = (
            ":memory:"
            if database_override == ":memory:"
            else str(
                (root if database_override == "relative" else tmp_path)
                / "databases"
                / "custom.db"
            )
        )
    expected = {
        "data": str(expected_data),
        "database": expected_database,
        "static": str(expected_data / "staticfiles"),
    }
    probe = """
import json
import runpy
import sys

settings = runpy.run_path(sys.argv[1])
print(json.dumps({
    "data": str(settings["DATA_DIR"]),
    "database": str(settings["DATABASES"]["default"]["NAME"]),
    "static": str(settings["STATIC_ROOT"]),
}))
"""
    flags = subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0
    for directory in (tmp_path / "first", tmp_path / "second" / "nested"):
        directory.mkdir(parents=True)
        result = subprocess.run(
            [sys.executable, "-c", probe, str(settings_file)],
            cwd=directory,
            env=env,
            capture_output=True,
            text=True,
            timeout=30,
            creationflags=flags,
            check=False,
        )
        assert result.returncode == 0, result.stdout + result.stderr
        assert json.loads(result.stdout) == expected


def test_python_cli_deployment_and_backup_restore(tmp_path):
    package_root = Path(application_settings.__file__).resolve().parent.parent
    data_dir = tmp_path / "runtime"
    database = data_dir / "python.db"
    first_directory, second_directory = tmp_path / "first", tmp_path / "second"
    first_directory.mkdir()
    second_directory.mkdir()
    env = {
        **os.environ,
        "NEED2CODE_SECRET_KEY": "synthetic-deployment-only",
        "NEED2CODE_DATA_DIR": str(data_dir),
        "NEED2CODE_ALLOWED_HOSTS": "127.0.0.1,localhost",
        "PYTHONPATH": str(package_root),
    }
    env.pop("NEED2CODE_DATABASE", None)
    flags = subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0

    def command(*args, cwd=first_directory):
        result = subprocess.run(
            [sys.executable, "-m", "need2code.cli", *map(str, args)],
            cwd=cwd,
            env=env,
            capture_output=True,
            text=True,
            timeout=90,
            creationflags=flags,
            check=False,
        )
        assert result.returncode == 0, result.stdout + result.stderr
        return result.stdout

    command("init-db")
    command("collect-static", cwd=second_directory)
    command("check", cwd=second_directory)
    assert database.is_file()
    assert list((data_dir / "staticfiles").rglob("htmx*.js"))
    assert not (first_directory / "data").exists()
    assert not (second_directory / "data").exists()
    with socket.socket() as probe:
        probe.bind(("127.0.0.1", 0))
        port = probe.getsockname()[1]
    log = (tmp_path / "server.log").open("w", encoding="utf-8")
    server = subprocess.Popen(
        [sys.executable, "-m", "need2code.cli", "serve", "--port", str(port)],
        cwd=second_directory,
        env=env,
        stdout=log,
        stderr=subprocess.STDOUT,
        creationflags=flags,
    )
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
    try:
        deadline = time.monotonic() + 60
        while True:
            try:
                with opener.open(
                    f"http://127.0.0.1:{port}/health", timeout=3
                ) as response:
                    assert json.load(response)["service"] == "need2code-python"
                    break
            except (urllib.error.URLError, TimeoutError):
                assert server.poll() is None and time.monotonic() < deadline
                time.sleep(0.1)
        with opener.open(f"http://127.0.0.1:{port}/login", timeout=10) as response:
            assert b"csrfmiddlewaretoken" in response.read()
        static_file = next((data_dir / "staticfiles").rglob("htmx*.js"))
        relative = static_file.relative_to(data_dir / "staticfiles").as_posix()
        with opener.open(
            f"http://127.0.0.1:{port}/static/{relative}", timeout=10
        ) as response:
            assert response.read() == static_file.read_bytes()
    finally:
        server.terminate()
        try:
            server.wait(timeout=15)
        except subprocess.TimeoutExpired:
            server.kill()
            server.wait(timeout=15)
        log.close()
    backup, restored = tmp_path / "backup.db", tmp_path / "restored.db"
    before = database.read_bytes()
    first = json.loads(command("backup", "--source", database, "--target", backup))
    second = json.loads(command("restore", "--source", backup, "--target", restored))
    env["NEED2CODE_DATABASE"] = str(restored)
    command("check")
    # SQLite backup updates file-header counters; every typed cell/row digest,
    # foreign key and integrity check must match, while the source is untouched.
    assert first["tables"] == second["tables"]
    assert database.read_bytes() == before
