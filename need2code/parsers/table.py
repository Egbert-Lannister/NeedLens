"""Bounded parent for the existing isolated table parser; no secrets in children."""

import io
import json
import math
import os
import subprocess
import sys
import threading
from contextlib import contextmanager
from pathlib import Path
from typing import BinaryIO, cast

from need2code.compat import utf16_length
from need2code.core.http import ApiError

MIB = 1024 * 1024
FILE_LIMIT = 10 * MIB
JSON_LIMIT = 8 * MIB
CHILD_MEMORY_MIB = 128
_lock = threading.Lock()
_active = 0


def _capacity():
    try:
        processes = int(os.environ.get("TABLE_IMPORT_MAX_PROCESSES", "2"))
        budget = int(os.environ.get("TABLE_IMPORT_MEMORY_BUDGET_MIB", "256"))
        if not 1 <= processes <= 16 or not 128 <= budget <= 2048:
            raise ValueError()
        return min(processes, budget // CHILD_MEMORY_MIB)
    except ValueError:
        raise ApiError(
            "Invalid parser capacity configuration", 503, "IMPORT_CONFIGURATION"
        ) from None


@contextmanager
def parser_slot():
    global _active
    with _lock:
        if _active >= _capacity():
            raise ApiError(
                "Import service is busy; retry shortly", 503, "IMPORT_OVERLOADED"
            )
        _active += 1
    try:
        yield
    finally:
        with _lock:
            _active -= 1


def child_environment():
    allowed = {
        "SYSTEMROOT",
        "WINDIR",
        "PATH",
        "PATHEXT",
        "TEMP",
        "TMP",
        "TMPDIR",
        "USERPROFILE",
        "HOME",
        "LOCALAPPDATA",
        "LANG",
        "LC_ALL",
        "TZ",
    }
    return {key: value for key, value in os.environ.items() if key.upper() in allowed}


def validate_rows(rows, headers=None):
    if not isinstance(rows, list) or len(rows) > 10000:
        raise ApiError("Import exceeds 10000 rows", 413)
    if headers is not None and (
        not isinstance(headers, list)
        or len(headers) > 200
        or any(not isinstance(h, str) for h in headers)
        or len(set(headers)) != len(headers)
    ):
        raise ApiError("Invalid parser columns")
    forbidden = {"__proto__", "constructor", "prototype"}
    if headers is not None and forbidden.intersection(headers):
        raise ApiError("Unsafe column name")
    for row in rows:
        if not isinstance(row, dict) or len(row) > 200:
            raise ApiError("Invalid table row", 413)
        if forbidden.intersection(row) or (
            headers is not None and set(row) - set(headers)
        ):
            raise ApiError("Invalid table columns")
        for key, value in row.items():
            if (
                not isinstance(key, str)
                or isinstance(value, (list, dict))
                or value is None
                or not isinstance(value, (str, int, float, bool))
            ):
                raise ApiError("Invalid table value")
            if isinstance(value, float) and not math.isfinite(value):
                raise ApiError("Invalid table number")
            if utf16_length(str(value)) > 64000:
                raise ApiError("A cell exceeds 64000 characters", 413)
    if (
        utf16_length(json.dumps(rows, ensure_ascii=False, separators=(",", ":")))
        > JSON_LIMIT
    ):
        raise ApiError("Parsed data exceeds 8 MB", 413)


def parse_upload(upload, *, timeout=10):
    suffix = Path(upload.name).suffix.lower()
    if suffix not in (".csv", ".xlsx", ".xls"):
        raise ApiError("Upload a CSV, XLSX or XLS file")
    if upload.size > FILE_LIMIT:
        raise ApiError("File exceeds 10 MB", 413)
    # Reserve before reading the uploaded file or creating the process.
    with parser_slot():
        raw = upload.read(FILE_LIMIT + 1)
        if len(raw) > FILE_LIMIT:
            raise ApiError("File exceeds 10 MB", 413)
        worker = Path(__file__).with_name("table_worker.py")
        encoded = run_worker(raw, worker, [suffix], timeout=timeout)
        try:
            envelope = json.loads(encoded)
            if not isinstance(envelope, dict):
                raise TypeError()
            if "error" in envelope:
                raise ApiError(str(envelope["error"])[:500])
            result = envelope["result"]
            if not isinstance(result, dict) or set(result) != {"headers", "rows"}:
                raise ValueError()
            validate_rows(result["rows"], result["headers"])
            if (
                utf16_length(
                    json.dumps(result, ensure_ascii=False, separators=(",", ":"))
                )
                > JSON_LIMIT
            ):
                raise ApiError("Parsed data exceeds 8 MB", 413)
            return result
        except (KeyError, TypeError, ValueError) as exc:
            if isinstance(exc, ApiError):
                raise
            raise ApiError("Invalid parser response") from None


def run_worker(
    raw, worker, arguments=(), *, timeout=10, output_limit=JSON_LIMIT * 4 + 1024
):
    job = None
    process = None
    creation_flags = 0
    if sys.platform == "win32":
        creation_flags = subprocess.CREATE_NO_WINDOW | 0x4  # CREATE_SUSPENDED
    try:
        if os.name == "nt":
            from .windows_job import WindowsJob

            job = WindowsJob()
        process = subprocess.Popen(
            [sys.executable, "-I", str(worker), *arguments],
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            stderr=subprocess.DEVNULL,
            env=child_environment(),
            creationflags=creation_flags,
        )
        if job:
            job.bind_and_resume(process)
    except OSError:
        if process is not None:
            if job:
                job.terminate()
            process.kill()
            process.wait()
            for pipe in (process.stdin, process.stdout):
                if pipe:
                    pipe.close()
        if job:
            job.close()
        raise ApiError(
            "Parser process could not start", 503, "IMPORT_CONFIGURATION"
        ) from None
    expired = threading.Event()
    input_stream = cast(BinaryIO, process.stdin)
    output_stream = cast(io.BufferedReader, process.stdout)

    def expire():
        expired.set()
        try:
            if job:
                job.terminate()
            else:
                process.kill()
        except OSError:
            pass

    def write_input():
        try:
            input_stream.write(raw)
            input_stream.close()
        except (BrokenPipeError, OSError):
            pass

    timer = threading.Timer(timeout, expire)
    writer = threading.Thread(target=write_input, daemon=True)
    chunks = []
    count = 0
    timer.start()
    writer.start()
    try:
        while chunk := output_stream.read1(65536):
            count += len(chunk)
            if count > output_limit:
                if job:
                    job.terminate()
                else:
                    process.kill()
                raise ApiError("Parser output exceeds limit", 413)
            chunks.append(chunk)
        process.wait()
        if expired.is_set():
            raise ApiError("Parsing timed out", 408, "IMPORT_TIMEOUT")
        if process.returncode != 0:
            raise ApiError("Parser exited before completing the import")
    finally:
        timer.cancel()
        timer.join()
        if job:
            job.terminate()
        if process.poll() is None:
            process.kill()
        process.wait()  # Capacity stays reserved until the OS reaps the child.
        if job:
            job.wait_empty()
            job.close()
        writer.join()
        output_stream.close()
        input_stream.close()
    return b"".join(chunks)
