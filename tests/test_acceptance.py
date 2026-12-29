import json
import subprocess
from pathlib import Path

import pytest

from need2code import acceptance


def test_local_failure_is_reported_without_touching_configured_database(
    tmp_path, monkeypatch
):
    root = tmp_path / "checkout"
    root.mkdir()
    (root / "tests").mkdir()
    (root / "pyproject.toml").write_text("", "utf-8")
    production = tmp_path / "original.db"
    production.write_bytes(b"untouched original")
    monkeypatch.setenv("NEED2CODE_DATABASE", str(production))
    monkeypatch.setenv("NEED2CODE_DATA_DIR", str(tmp_path / "original-data"))
    monkeypatch.setenv("OPENAI_API_KEY", "synthetic-should-not-reach-acceptance")
    monkeypatch.setenv("CREDENTIALS_ENCRYPTION_KEY", "synthetic-runtime-key")
    invoked = []
    scratch = []

    def run(args, **kwargs):
        invoked.append(args)
        assert kwargs["env"]["NEED2CODE_DATABASE"] != str(production)
        assert kwargs["env"]["NEED2CODE_DATA_DIR"] != str(tmp_path / "original-data")
        assert (
            "OPENAI_API_KEY" not in kwargs["env"]
            and "CREDENTIALS_ENCRYPTION_KEY" not in kwargs["env"]
        )
        assert "verify-model" not in args and "verify-source" not in args
        if "pytest" in args:
            base = Path(args[args.index("--basetemp") + 1])
            if "browser" in args:
                assert base == output / "browser-data"
            else:
                assert not base.is_relative_to(root)
                assert base.parent.is_dir()
                base.mkdir()
                scratch.append(base)
        return subprocess.CompletedProcess(args, 1 if "mypy" in args else 0)

    monkeypatch.setattr(acceptance.subprocess, "run", run)
    output = root / "data" / "ci-acceptance"
    assert acceptance.run_local(root, output, browser=True) == 1
    assert len(scratch) == 1 and not scratch[0].parent.exists()
    report = json.loads((output / "report.json").read_text("utf-8"))
    assert report["status"] == "failed"
    assert any(c["name"] == "browser" and c["exitCode"] == 0 for c in report["checks"])
    assert production.read_bytes() == b"untouched original"
    with pytest.raises(FileExistsError):
        acceptance.run_local(root, output)
