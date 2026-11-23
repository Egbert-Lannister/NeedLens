import io
import json
import os
import struct
import subprocess
import sys
import time
import zipfile
from pathlib import Path

import pytest
from django.core.files.uploadedfile import SimpleUploadedFile

from need2code.core.http import ApiError
from need2code.parsers import table_worker
from need2code.parsers.table import (
    child_environment,
    parse_upload,
    parser_slot,
    run_worker,
)


def test_packaged_biff5_xls():
    def record(code, body):
        return struct.pack("<HH", code, len(body)) + body

    data = record(0x0809, struct.pack("<HH", 0x0500, 0x0010) + bytes(12))
    data += record(0x0042, struct.pack("<H", 936))
    data += record(0x0200, struct.pack("<HHHHH", 0, 2, 0, 1, 0))
    for row, text in enumerate(["评论", "中文"]):
        value = text.encode("gbk")
        data += record(0x0204, struct.pack("<HHHH", row, 0, 0, len(value)) + value)
    data += record(0x000A, b"")
    assert parse_upload(SimpleUploadedFile("legacy.xls", data))["rows"] == [
        {"评论": "中文"}
    ]


def test_packaged_xlsx_keeps_optional_numpy_out_of_limited_worker():
    import openpyxl

    workbook = openpyxl.Workbook()
    workbook.active.append(["评论", "数量"])
    workbook.active.append(["中文 😀", 2])
    buffer = io.BytesIO()
    workbook.save(buffer)
    worker = str(Path(table_worker.__file__).resolve())
    code = (
        f"import runpy,sys; sys.argv=[{worker!r},'.xlsx']; "
        f"runpy.run_path({worker!r},run_name='__main__'); "
        "assert not sys.modules['openpyxl'].NUMPY; "
        "assert not any(key.startswith('numpy.') for key in sys.modules)"
    )
    result = subprocess.run(
        [sys.executable, "-I", "-c", code],
        input=buffer.getvalue(),
        env=child_environment(),
        capture_output=True,
        timeout=15,
        check=False,
        creationflags=subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0,
    )
    assert result.returncode == 0, result.stderr
    assert json.loads(result.stdout)["result"]["rows"] == [
        {"评论": "中文 😀", "数量": 2}
    ]


def test_packaged_worker_actual_os_memory_limit():
    # runpy imports definitions without executing the worker's stdin protocol.
    code = f"import runpy; scope = runpy.run_path({str(Path(table_worker.__file__).resolve())!r}); guard = scope['constrain_memory']();\ntry:\n data = bytearray(140 * 1024 * 1024)\nexcept MemoryError:\n print('bounded')\n"
    result = subprocess.run(
        [sys.executable, "-I", "-c", code],
        env=child_environment(),
        capture_output=True,
        timeout=15,
        check=False,
        creationflags=subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0,
    )
    assert result.returncode == 0 and result.stdout.strip() == b"bounded", result.stderr


def test_packaged_zip_bomb_and_forged_directory_rejected():
    for data, message in (
        (os.urandom(10000), "decompressed entry size"),
        (b"x" * 2_000_000, "decompression limit"),
    ):
        buffer = io.BytesIO()
        with zipfile.ZipFile(buffer, "w", compression=zipfile.ZIP_DEFLATED) as archive:
            archive.writestr("test", data)
        raw = bytearray(buffer.getvalue())
        if message == "decompressed entry size":
            struct.pack_into("<I", raw, raw.index(b"PK\x01\x02") + 24, 1)
        with pytest.raises(ValueError, match=message):
            table_worker.validate_zip(raw)


def test_real_child_timeout_output_limit_and_environment(tmp_path, monkeypatch):
    worker = tmp_path / "probe.py"
    monkeypatch.setenv("OPENAI_API_KEY", "synthetic-secret")
    monkeypatch.setenv("NEED2CODE_SECRET_KEY", "synthetic-secret")
    monkeypatch.setenv("PYTHONPATH", "synthetic-path")
    worker.write_text(
        "import os\nassert not any(key in os.environ for key in ['OPENAI_API_KEY','NEED2CODE_SECRET_KEY','PYTHONPATH'])\nprint('isolated')\n",
        encoding="utf-8",
    )
    assert run_worker(b"", worker).strip() == b"isolated"
    worker.write_text("import time\ntime.sleep(10)\n", encoding="utf-8")
    with parser_slot(), pytest.raises(ApiError, match="timed out"):
        run_worker(b"", worker, timeout=0.2)
    worker.write_text("print('x' * 1000000)\n", encoding="utf-8")
    with parser_slot(), pytest.raises(ApiError, match="output exceeds"):
        run_worker(b"", worker, output_limit=100)
    # Both failures have reaped their children and released capacity.
    assert parse_upload(SimpleUploadedFile("test.csv", b"title\nvalue"))["rows"] == [
        {"title": "value"}
    ]


@pytest.mark.skipif(
    os.name != "nt", reason="Windows venv redirector/process-tree boundary"
)
def test_timeout_reaps_windows_redirector_and_descendants(tmp_path):
    marker = tmp_path / "orphan.txt"
    worker = tmp_path / "parent.py"
    child_code = f"import time; from pathlib import Path; time.sleep(2); Path({str(marker)!r}).write_text('orphan')"
    worker.write_text(
        f"import subprocess,sys,time; subprocess.Popen([sys.executable,'-c',{child_code!r}],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL); print('ready',flush=True); time.sleep(10)",
        "utf-8",
    )
    with parser_slot(), pytest.raises(ApiError, match="timed out"):
        run_worker(b"", worker, timeout=0.5)
    worker.unlink()  # Reaping includes the actual interpreter behind the venv shim.
    time.sleep(2.2)
    assert not marker.exists(), "A descendant survived the parser deadline"
