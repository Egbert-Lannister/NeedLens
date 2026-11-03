import sqlite3
from datetime import UTC, datetime

import pytest

from need2code.compat import iso_milliseconds, utf16_length, utf16_slice
from need2code.legacy import stage_legacy


def test_utf16_legacy_offsets():
    assert utf16_length("中😀文") == 4
    assert utf16_slice("中😀文", 1, 3) == "😀"
    assert utf16_length(utf16_slice("😀", 0, 1)) == 1
    assert utf16_slice("abc", -2) == "bc"
    assert utf16_slice("abc", 2, 1) == ""


def test_identity_timestamp():
    assert (
        iso_milliseconds(datetime(2026, 1, 1, microsecond=123456, tzinfo=UTC))
        == "2026-01-01T00:00:00.123Z"
    )
    with pytest.raises(ValueError):
        iso_milliseconds(datetime(2026, 1, 1))


def test_lossless_staging_and_overwrite_refusal(tmp_path):
    source, target = tmp_path / "old.db", tmp_path / "new.db"
    with sqlite3.connect(source) as db:
        db.execute("CREATE TABLE evidence (id TEXT PRIMARY KEY, data TEXT, bytes BLOB)")
        db.execute(
            "INSERT INTO evidence VALUES (?, ?, ?)",
            ("unchanged", '{"z": null, "a":"中文😀"}', b"\x00\xff"),
        )
    original = source.read_bytes()
    report = stage_legacy(source, target)
    assert report["tables"]["evidence"]["rows"] == 1
    assert report["applicationMigrationComplete"] is False
    assert source.read_bytes() == original
    with sqlite3.connect(target) as db:
        assert (
            db.execute("SELECT data FROM evidence").fetchone()[0]
            == '{"z": null, "a":"中文😀"}'
        )
    with pytest.raises(FileExistsError):
        stage_legacy(source, target)
    with pytest.raises(ValueError):
        stage_legacy(source, source)
