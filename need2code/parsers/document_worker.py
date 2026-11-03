"""One HTML document per memory-limited process, without app imports."""

import json
import runpy
import sys
from pathlib import Path

if __name__ == "__main__":
    try:
        folder = Path(__file__).resolve().parent
        constrain = runpy.run_path(str(folder / "table_worker.py"))["constrain_memory"]
        guard = constrain()
        raw = sys.stdin.buffer.read(2_000_001)
        if len(raw) > 2_000_000:
            raise ValueError("Document exceeds 2 MB")
        extract = runpy.run_path(str(folder / "html_extract.py"))["extract"]
        result = extract(raw.decode("utf-8", errors="replace"))
        encoded = json.dumps({"result": result}, ensure_ascii=False).encode("utf-8")
        if len(encoded) > 6_000_000:
            raise ValueError("Extracted document exceeds output limit")
        sys.stdout.buffer.write(encoded)
    except Exception as exc:  # noqa: BLE001 - Fail closed across process/authorization boundaries.
        sys.stdout.buffer.write(
            json.dumps(
                {
                    "error": "Document parser resource limit exceeded"
                    if isinstance(exc, MemoryError)
                    else str(exc)[:500]
                }
            ).encode("utf-8")
        )
