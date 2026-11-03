import json
from pathlib import Path

from need2code.core.http import ApiError

from .table import parser_slot, run_worker


def extract_document(html):
    with parser_slot():
        raw = html.encode("utf-8") if isinstance(html, str) else html
        if len(raw) > 2_000_000:
            raise ApiError("Document exceeds 2 MB", 413)
        encoded = run_worker(
            raw, Path(__file__).with_name("document_worker.py"), output_limit=6_000_000
        )
        try:
            envelope = json.loads(encoded)
            if not isinstance(envelope, dict):
                raise TypeError()
            if "error" in envelope:
                raise ApiError(str(envelope["error"])[:500])
            result = envelope["result"]
            if (
                not isinstance(result, dict)
                or set(result) != {"title", "content"}
                or any(not isinstance(v, str) for v in result.values())
            ):
                raise ValueError()
            return result
        except (ValueError, KeyError, TypeError) as exc:
            if isinstance(exc, ApiError):
                raise
            raise ApiError("Invalid document parser response") from None
