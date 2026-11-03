"""Lossless SQLite staging copy. Never upgrades or resumes the source database."""

import hashlib
import json
import os
import sqlite3
from contextlib import closing
from pathlib import Path


def quote(name: str) -> str:
    return '"' + name.replace('"', '""') + '"'


def inventory(connection: sqlite3.Connection) -> dict:
    result = {}
    tables = connection.execute(
        "SELECT name FROM sqlite_master WHERE type='table' ORDER BY name"
    ).fetchall()
    for (name,) in tables:
        # Type-tag every cell, preserve raw JSON strings; order-independent row digest.
        rows = []
        for row in connection.execute(f"SELECT * FROM {quote(name)}"):
            cells = [
                (type(cell).__name__, cell.hex() if isinstance(cell, bytes) else cell)
                for cell in row
            ]
            rows.append(
                hashlib.sha256(
                    json.dumps(cells, ensure_ascii=True, separators=(",", ":")).encode()
                ).hexdigest()
            )
        result[name] = {
            "rows": len(rows),
            "sha256": hashlib.sha256("".join(sorted(rows)).encode()).hexdigest(),
        }
    return result


def stage_legacy(source: Path, target: Path) -> dict:
    source = source.resolve(strict=True)
    target = target.resolve()
    if source == target:
        raise ValueError("Source and target must differ")
    # Exclusive creation also refuses symlinks/existing targets. Never overwrite.
    fd = os.open(target, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600)
    os.close(fd)
    try:
        with (
            closing(
                sqlite3.connect(source.as_uri() + "?mode=ro", uri=True)
            ) as original,
            closing(sqlite3.connect(":memory:")) as snapshot,
        ):
            original.backup(snapshot)
            if snapshot.execute("PRAGMA integrity_check").fetchall() != [("ok",)]:
                raise ValueError("Source integrity check failed")
            if snapshot.execute("PRAGMA foreign_key_check").fetchall():
                raise ValueError("Source has foreign key violations")
            before = inventory(snapshot)
            with closing(sqlite3.connect(target)) as destination:
                snapshot.backup(destination)
                if inventory(destination) != before:
                    raise ValueError("Copied data differs from snapshot")
                if destination.execute("PRAGMA integrity_check").fetchall() != [
                    ("ok",)
                ]:
                    raise ValueError("Destination integrity check failed")
        return {
            "status": "staged_only",
            "tables": before,
            "applicationMigrationComplete": False,
        }
    except BaseException:
        target.unlink(missing_ok=True)
        raise
