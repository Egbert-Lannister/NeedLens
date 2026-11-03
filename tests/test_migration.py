import json
import sqlite3
from pathlib import Path

from need2code.migrate_legacy import migrate_legacy


def test_complete_legacy_schema_import(tmp_path, monkeypatch):
    monkeypatch.setenv("NEED2CODE_SECRET_KEY", "synthetic-migration-only")
    source, target = tmp_path / "source.db", tmp_path / "target.db"
    root = Path(__file__).resolve().parent.parent
    with sqlite3.connect(source) as db:
        db.executescript(
            (root / "migration_baseline/legacy_schema.sql").read_text("utf-8")
        )
        db.execute(
            "INSERT INTO User (id,email,passwordHash,createdAt,updatedAt) VALUES (?,?,?,?,?)",
            (
                "old-user",
                "old@example.com",
                "synthetic-hash",
                1790000000123,
                1790000000123,
            ),
        )
        db.execute(
            "INSERT INTO Project (id,userId,title,ideaDescription,createdAt,updatedAt) VALUES (?,?,?,?,?,?)",
            (
                "old-project",
                "old-user",
                "中文😀",
                "Original description",
                1790000000123,
                1790000000123,
            ),
        )
        contract = json.loads(
            (root / "migration_baseline/contracts.json").read_text("utf-8")
        )
        ids = {
            entry["table"]: "legacy-" + entry["table"] for entry in contract["models"]
        }
        ids.update(User="old-user", Project="old-project")
        for entry in contract["models"]:
            table = entry["table"]
            if table in ("User", "Project"):
                continue
            foreign = {
                row[3]: row[2]
                for row in db.execute(f'PRAGMA foreign_key_list("{table}")')
            }
            fields = {"id": ids[table]}
            for _, name, kind, required, default, _pk in db.execute(
                f'PRAGMA table_info("{table}")'
            ):
                if name == "id":
                    continue
                if name in foreign:
                    fields[name] = ids[foreign[name]]
                elif name == "runId":
                    fields[name] = ids["ValidationRun"]
                elif name == "userId":
                    fields[name] = ids["User"]
                elif name == "originProjectId":
                    fields[name] = ids["Project"]
                elif name == "researchState":
                    fields[name] = (
                        '{ "revision": 7, "modelRecoveryPolicy":"persistent-model-attempts-v1", "allowedUnknownAttemptIds": ["original-attempt"] }'
                    )
                elif name in ("data", "state", "request", "result"):
                    fields[name] = (
                        '{ "raw": "原文 😀", "10":null, "2":false, "hash":"historical-not-recomputed" }'
                    )
                elif name in ("contentHash", "requestHash", "dedupeKey"):
                    fields[name] = "a" * 64
                elif kind.upper() == "DATETIME":
                    fields[name] = 1790000000123
                elif default is not None or not required:
                    continue
                elif kind.upper() in ("INTEGER", "BOOLEAN"):
                    fields[name] = 1
                elif kind.upper() in ("REAL", "FLOAT"):
                    fields[name] = 0.25
                else:
                    fields[name] = "original-" + name
            columns = ",".join('"' + field + '"' for field in fields)
            placeholders = ",".join("?" for _ in fields)
            db.execute(
                f'INSERT INTO "{table}" ({columns}) VALUES ({placeholders})',
                list(fields.values()),
            )
        db.execute(
            "INSERT INTO ResearchMemoryFts(versionId,tokens) VALUES (?,?)",
            (ids["ResearchDocumentVersion"], "原文 memory"),
        )
        assert db.execute("PRAGMA foreign_key_check").fetchall() == []
    before = source.read_bytes()
    result = migrate_legacy(source, target)
    assert len(result["tables"]) == 46
    assert result["tables"]["User"] == 1
    assert all(count == 1 for count in result["tables"].values())
    assert source.read_bytes() == before
    with sqlite3.connect(target) as db:
        assert db.execute("SELECT metadata FROM ExtractedContent").fetchone()[0] is None
        assert db.execute("SELECT title FROM Project").fetchone()[0] == "中文😀"
        assert (
            db.execute("SELECT passwordHash FROM User").fetchone()[0]
            == "synthetic-hash"
        )
        assert db.execute("PRAGMA foreign_key_check").fetchall() == []
        with sqlite3.connect(source) as old:
            for table in (
                "ResearchEvidence",
                "ResearchDocumentVersion",
                "ResearchMemoryOperation",
                "CollectionCheckpointV3",
                "ValidationRun",
            ):
                columns = {
                    row[1] for row in old.execute(f'PRAGMA table_info("{table}")')
                }
                for column in columns & {
                    "data",
                    "contentHash",
                    "result",
                    "researchState",
                    "state",
                    "request",
                    "requestHash",
                }:
                    query = f'SELECT "{column}" FROM "{table}"'
                    assert db.execute(query).fetchall() == old.execute(query).fetchall()
        assert db.execute(
            "SELECT versionId,tokens FROM ResearchMemoryFts"
        ).fetchall() == [("legacy-ResearchDocumentVersion", "原文 memory")]
