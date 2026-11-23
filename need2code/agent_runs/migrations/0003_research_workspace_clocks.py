"""Refresh versioned research views for independently persisted agent records."""

from typing import ClassVar

from django.db import migrations


def trigger_sql():
    statements = {}

    def content(table, targets):
        for event, aliases in (
            ("INSERT", ("NEW",)),
            ("UPDATE", ("OLD", "NEW")),
            ("DELETE", ("OLD",)),
        ):
            name = f"n2c_workspace_{table.lower()}_{event.lower()}"
            selections = " UNION ".join(targets(alias) for alias in aliases)
            statements[name] = (
                f'CREATE TRIGGER "{name}" AFTER {event} ON "{table}" BEGIN '
                'UPDATE "agent_runs_runreadclock" SET version = version + 1 '
                f"WHERE run_id IN ({selections}); END"
            )

    content("ResearchInquiry", lambda alias: f'SELECT {alias}."runId_id"')
    for table in ("ResearchMission", "ResearchDerivedTask"):
        content(
            table,
            lambda alias: (
                f'SELECT "runId_id" FROM "ResearchInquiry" WHERE id={alias}."inquiry_id"'
            ),
        )
    for table in ("ResearchEmbeddingBatch", "ResearchEmbeddingChunk"):
        content(
            table,
            lambda alias: (
                'SELECT r.id FROM "ValidationRun" r JOIN "Project" p ON p.id=r."projectId" '
                f'WHERE r.id={alias}.run_id AND p."userId"={alias}.owner_id'
            ),
        )
    content(
        "ResearchMemoryOperation",
        lambda alias: (
            'SELECT r.id FROM "ValidationRun" r JOIN "Project" p ON p.id=r."projectId" '
            f'WHERE p."userId"={alias}."userId" AND '
            f"substr({alias}.scope,1,length('research-retrieval:v1:' || r.id || ':')) "
            "= 'research-retrieval:v1:' || r.id || ':'"
        ),
    )
    return statements


def install(apps, schema_editor):
    if schema_editor.connection.vendor != "sqlite":
        raise RuntimeError("Research workspace clocks require SQLite")
    for statement in trigger_sql().values():
        schema_editor.execute(statement)


def remove(apps, schema_editor):
    for name in trigger_sql():
        schema_editor.execute(f'DROP TRIGGER IF EXISTS "{name}"')


class Migration(migrations.Migration):
    dependencies: ClassVar[list] = [
        ("agent_runs", "0002_read_clocks_and_worker_heartbeat"),
        ("core", "0006_inquiry_models"),
    ]
    operations: ClassVar[list] = [migrations.RunPython(install, remove)]
