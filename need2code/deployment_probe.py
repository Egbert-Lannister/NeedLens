"""Explicit synthetic deployment probe for real OS/process resource boundaries."""

import json
import subprocess
import sys
import tempfile
from pathlib import Path

from django.core.files.uploadedfile import SimpleUploadedFile

from .core.http import ApiError
from .parsers import table_worker
from .parsers.document import extract_document
from .parsers.table import child_environment, parse_upload, parser_slot, run_worker


def run():
    creation_flags = 0
    if sys.platform == "win32":
        creation_flags = subprocess.CREATE_NO_WINDOW
    code = f"import runpy; scope=runpy.run_path({str(Path(table_worker.__file__).resolve())!r}); guard=scope['constrain_memory']();\ntry:\n data=bytearray(140*1024*1024)\nexcept MemoryError:\n print('bounded')\n"
    result = subprocess.run(
        [sys.executable, "-I", "-c", code],
        env=child_environment(),
        capture_output=True,
        timeout=15,
        check=False,
        creationflags=creation_flags,
    )
    assert result.returncode == 0 and result.stdout.strip() == b"bounded", result.stderr
    with parser_slot(), parser_slot():
        try:
            with parser_slot():
                raise AssertionError("Expected overload")
        except ApiError as error:
            assert error.status == 503 and error.code == "IMPORT_OVERLOADED"
    with tempfile.TemporaryDirectory(prefix="need2code-resource-probe-") as temp:
        worker = Path(temp) / "probe.py"
        worker.write_text(
            "import os\nassert 'NEED2CODE_SECRET_KEY' not in os.environ\nprint('isolated')",
            "utf-8",
        )
        assert run_worker(b"", worker).strip() == b"isolated"
        for source, expected in [
            ("import time; time.sleep(10)", "timed out"),
            ("print('x'*1000000)", "output exceeds"),
        ]:
            worker.write_text(source, "utf-8")
            try:
                with parser_slot():
                    run_worker(
                        b"",
                        worker,
                        timeout=0.2 if expected == "timed out" else 10,
                        output_limit=100,
                    )
            except ApiError as error:
                assert expected in str(error)
            else:
                raise AssertionError("Expected bounded parser failure")
    assert parse_upload(SimpleUploadedFile("probe.csv", b"title\nvalue"))["rows"] == [
        {"title": "value"}
    ]
    parsed = extract_document(
        "<html><head><title>Probe</title></head><body><article><p>Original deployment evidence.</p></article></body></html>"
    )
    assert "Original deployment evidence." in parsed["content"]
    return {
        "osMemoryLimit": True,
        "concurrentBudget": True,
        "isolatedEnvironment": True,
        "timeout": True,
        "outputLimit": True,
        "tableAndDocumentWorkers": True,
    }


if __name__ == "__main__":
    print(json.dumps(run()))
