"""Offline comparison/calibration entrypoints must not open the application DB."""

import json
import os
import subprocess
import sys


def test_replay_and_calibration_cli_stay_offline_and_write_reviewable_artifacts(
    tmp_path,
):
    code = """
import json, socket, sys
from pathlib import Path
def denied(*args, **kwargs): raise AssertionError('network forbidden')
socket.socket = denied
from need2code.cli import main
root = Path(sys.argv[1])
sys.argv = ['need2code', 'evaluate-investigation', '--output-dir', str(root / 'replay')]
main()
sys.argv = ['need2code', 'calibrate-investigation', '--reports',
            str(root / 'replay' / 'comparison-report.json'),
            '--output-dir', str(root / 'calibration')]
main()
assert 'django' not in sys.modules, 'offline commands initialized Django'
"""
    database = tmp_path / "must-not-open.db"
    result = subprocess.run(
        [sys.executable, "-c", code, str(tmp_path)],
        env={
            **os.environ,
            "DJANGO_SETTINGS_MODULE": "deliberately.missing.settings",
            "NEED2CODE_DATABASE": str(database),
        },
        capture_output=True,
        text=True,
        check=False,
        timeout=30,
    )
    assert result.returncode == 0, result.stdout + result.stderr
    assert not database.exists()
    replay = json.loads((tmp_path / "replay/comparison-report.json").read_text())
    assert replay["quality_status"] == "synthetic_only"
    assert (tmp_path / "replay/replay-manifest.json").is_file()
    assert (tmp_path / "replay/replay-schema.json").is_file()
    assert (tmp_path / "replay/matched-run-schema.json").is_file()
    calibrated = json.loads(
        (tmp_path / "calibration/calibration-report.json").read_text()
    )
    assert calibrated["real_controlled_benefit"] == "not_measured"
    assert calibrated["automatic_application"] is False
    if calibrated["recommended_profile"]:
        assert (
            json.loads((tmp_path / "calibration/profile.json").read_text())
            == (calibrated["recommended_profile"])
        )


def test_invalid_comparison_input_does_not_create_a_calibration_directory(tmp_path):
    source = tmp_path / "bad-report.json"
    source.write_text("[]", encoding="utf-8")
    output = tmp_path / "rejected"
    result = subprocess.run(
        [
            sys.executable,
            "-m",
            "need2code.cli",
            "calibrate-investigation",
            "--reports",
            str(source),
            "--output-dir",
            str(output),
        ],
        env={**os.environ, "DJANGO_SETTINGS_MODULE": "deliberately.missing.settings"},
        capture_output=True,
        text=True,
        check=False,
        timeout=20,
    )
    assert result.returncode == 2
    assert "Expected a comparison report object" in result.stderr
    assert not output.exists()
