"""Import a read-only SQLite snapshot into a fresh Django database."""

import json
import os
import sqlite3
import subprocess
import sys
import tempfile
from contextlib import closing
from datetime import UTC, datetime
from pathlib import Path

from .legacy import quote, stage_legacy


def migrate_legacy(source: Path, target: Path):
    source = source.resolve(strict=True)
    target = target.resolve()
    if source == target or target.exists():
        raise ValueError("A new, separate target database is required")
    root = Path(__file__).resolve().parent.parent
    manifest = root / "migration_baseline/contracts.json"
    if not manifest.exists():
        manifest = Path(__file__).with_name("contracts.json")
    contract = json.loads(manifest.read_text("utf-8"))
    # Reserve the destination; never overwrite even during concurrent invocations.
    fd = os.open(target, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600)
    os.close(fd)
    try:
        with tempfile.TemporaryDirectory(
            prefix="need2code-migration-", dir=target.parent
        ) as folder:
            snapshot = Path(folder) / "snapshot.db"
            stage_legacy(source, snapshot)
            env = dict(
                os.environ,
                NEED2CODE_DATABASE=str(target),
                DJANGO_SETTINGS_MODULE="need2code.settings",
            )
            result = subprocess.run(
                [sys.executable, "-m", "django", "migrate", "--noinput"],
                env=env,
                capture_output=True,
                timeout=120,
                check=False,
            )
            if result.returncode:
                raise RuntimeError(
                    "Django target initialization failed; verify settings and dependencies"
                )
            counts = {}
            with (
                closing(
                    sqlite3.connect(snapshot.as_uri() + "?mode=ro", uri=True)
                ) as old,
                closing(sqlite3.connect(target)) as new,
            ):
                new.execute("PRAGMA foreign_keys=OFF")
                new.execute("BEGIN")
                for entry in contract["models"]:
                    table = entry["table"]
                    columns = entry["columns"]
                    actual = [
                        r[1] for r in old.execute(f"PRAGMA table_info({quote(table)})")
                    ]
                    if set(actual) != set(columns):
                        raise ValueError(
                            f"Unsupported schema for {table}; no partial migration allowed"
                        )
                    date_columns = {
                        r[1]
                        for r in new.execute(f"PRAGMA table_info({quote(table)})")
                        if r[2].lower() == "datetime"
                    }
                    count = 0
                    placeholders = ",".join("?" for _ in columns)
                    projection = ",".join(map(quote, columns))
                    for row in old.execute(f"SELECT {projection} FROM {quote(table)}"):
                        values = tuple(
                            datetime.fromtimestamp(value / 1000, UTC)
                            .replace(tzinfo=None)
                            .isoformat(" ", timespec="milliseconds")
                            if column in date_columns
                            and isinstance(value, (float, int))
                            else value
                            for column, value in zip(columns, row)
                        )
                        new.execute(
                            f"INSERT INTO {quote(table)} ({projection}) VALUES ({placeholders})",
                            values,
                        )
                        saved = new.execute(
                            f"SELECT {projection} FROM {quote(table)} WHERE id=?",
                            (row[columns.index("id")],),
                        ).fetchone()
                        if saved != values:
                            raise ValueError(f"Data verification failed for {table}")
                        count += 1
                    counts[table] = count
                for row in old.execute(
                    "SELECT versionId,tokens FROM ResearchMemoryFts"
                ):
                    new.execute(
                        "INSERT INTO ResearchMemoryFts(versionId,tokens) VALUES (?,?)",
                        row,
                    )
                if new.execute("PRAGMA foreign_key_check").fetchall():
                    raise ValueError("Foreign key verification failed")
                if new.execute("PRAGMA integrity_check").fetchall() != [("ok",)]:
                    raise ValueError("Target integrity verification failed")
                new.commit()
            return {
                "status": "data_imported",
                "tables": counts,
                "v3ResumeVerified": False,
                "readyForCutover": False,
            }
    except BaseException:
        target.unlink(missing_ok=True)
        raise
