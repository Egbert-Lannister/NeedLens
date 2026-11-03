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


def test_python_cli_deployment_and_backup_restore(tmp_path):
    root = Path(__file__).parents[1]
    database = tmp_path / "application.db"
    env = {
        **os.environ,
        "NEED2CODE_SECRET_KEY": "synthetic-deployment-only",
        "NEED2CODE_DATA_DIR": str(tmp_path),
        "NEED2CODE_DATABASE": str(database),
        "NEED2CODE_ALLOWED_HOSTS": "127.0.0.1,localhost",
    }
    flags = subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0

    def command(*args):
        result = subprocess.run(
            [sys.executable, "-m", "need2code.cli", *map(str, args)],
            cwd=root,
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
    command("collect-static")
    command("check")
    assert list((tmp_path / "staticfiles").rglob("htmx*.js"))
    with socket.socket() as probe:
        probe.bind(("127.0.0.1", 0))
        port = probe.getsockname()[1]
    log = (tmp_path / "server.log").open("w", encoding="utf-8")
    server = subprocess.Popen(
        [sys.executable, "-m", "need2code.cli", "serve", "--port", str(port)],
        cwd=root,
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
        static_file = next((tmp_path / "staticfiles").rglob("htmx*.js"))
        relative = static_file.relative_to(tmp_path / "staticfiles").as_posix()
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
