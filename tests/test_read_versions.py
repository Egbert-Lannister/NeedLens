"""Database generations survive bulk writes without reading research payloads."""

import importlib
import json
import uuid

import pytest
from django.core.management import call_command
from django.db import connection, connections, models, transaction
from django.db.migrations.executor import MigrationExecutor
from django.db.models import F
from django.test.utils import CaptureQueriesContext
from django.utils import timezone

from need2code.agent_runs.models import OwnerAccessClock, RunReadClock
from need2code.agent_runs.read_versions import versions
from need2code.core import models as m

pytestmark = pytest.mark.django_db
migration = importlib.import_module(
    "need2code.agent_runs.migrations.0002_read_clocks_and_worker_heartbeat"
)


def scope():
    owner = m.User.objects.create(email=f"clocks-{uuid.uuid4().hex}@example.invalid")
    project = m.Project.objects.create(userId=owner, title="Synthetic")
    run = m.ValidationRun.objects.create(projectId=project, objective="Synthetic")
    return owner, project, run


def material(owner, project):
    doc = m.ResearchDocument.objects.create(
        userId=owner.pk,
        originProjectId=project.pk,
        originKey=uuid.uuid4().hex,
        sourceUrl="https://example.invalid",
        visibility="public",
    )
    version = m.ResearchDocumentVersion.objects.create(
        documentId=doc, contentHash=uuid.uuid4().hex, data="{}"
    )
    return doc, version


def child(table, run):
    model = next(
        model
        for model in m.__dict__.values()
        if isinstance(model, type)
        and issubclass(model, models.Model)
        and not model._meta.abstract
        and model._meta.db_table == table
    )
    values = {}
    for field in model._meta.fields:
        if field.name == "runId":
            values[field.attname] = run.pk
        elif not field.primary_key and not field.null and not field.has_default():
            values[field.attname] = (
                1 if isinstance(field, models.IntegerField) else "fixture"
            )
    return model.objects.create(**values)


@pytest.mark.parametrize("table", migration.RUN_TABLES)
def test_child_insert_queryset_update_move_delete_invalidates_both_runs(table):
    owner, project, run = scope()
    other = m.ValidationRun.objects.create(projectId=project, objective="Other")
    before = versions(owner.pk, run.pk)[0]
    row = child(table, run)
    assert versions(owner.pk, run.pk)[0] > before
    before, other_before = (
        versions(owner.pk, run.pk)[0],
        versions(owner.pk, other.pk)[0],
    )
    type(row).objects.filter(pk=row.pk).update(runId=other.pk)
    assert versions(owner.pk, run.pk)[0] > before
    assert versions(owner.pk, other.pk)[0] > other_before
    before = versions(owner.pk, other.pk)[0]
    type(row).objects.filter(pk=row.pk).delete()
    assert versions(owner.pk, other.pk)[0] > before


def test_run_noop_locks_and_ticks_do_not_invalidate_but_bulk_content_changes_do():
    owner, _, run = scope()
    before = versions(owner.pk, run.pk)
    m.ValidationRun.objects.filter(pk=run.pk).update(status=F("status"))
    m.ValidationRun.objects.filter(pk=run.pk).update(lastServerTickAt=timezone.now())
    assert versions(owner.pk, run.pk) == before
    m.ValidationRun.objects.filter(pk=run.pk).update(result="new content")
    assert versions(owner.pk, run.pk)[0] > before[0]


def test_rollback_rolls_back_content_and_access_epochs():
    owner, project, run = scope()
    doc, _ = material(owner, project)
    before = versions(owner.pk, run.pk)
    with transaction.atomic():
        m.ValidationRun.objects.filter(pk=run.pk).update(result="rollback")
        m.ResearchDocument.objects.filter(pk=doc.pk).update(deletedAt=timezone.now())
        assert all(a > b for a, b in zip(versions(owner.pk, run.pk), before))
        transaction.set_rollback(True)
    assert versions(owner.pk, run.pk) == before


@pytest.mark.parametrize(
    "change",
    [
        {"visibility": "private"},
        {"originProjectId": "moved"},
        {"deletedAt": timezone.now()},
        {"kind": "conclusion"},
    ],
)
def test_source_authority_changes_invalidate_historical_cross_project_reads(change):
    owner, project, run = scope()
    historical = m.Project.objects.create(userId=owner, title="Historical")
    old_run = m.ValidationRun.objects.create(projectId=historical, objective="Old")
    doc, _ = material(owner, project)
    before = versions(owner.pk, old_run.pk)[1]
    m.ResearchDocument.objects.filter(pk=doc.pk).update(**change)
    assert versions(owner.pk, old_run.pk)[1] > before
    assert versions(owner.pk, run.pk)[1] > before


def test_owner_moves_invalidate_old_and_new_owner_but_not_unrelated_owner():
    old, project, run = scope()
    new, _, new_run = scope()
    stranger, _, stranger_run = scope()
    doc, _ = material(old, project)
    before = [
        versions(o.pk, r.pk)[1]
        for o, r in [(old, run), (new, new_run), (stranger, stranger_run)]
    ]
    m.ResearchDocument.objects.filter(pk=doc.pk).update(userId=new.pk)
    assert versions(old.pk, run.pk)[1] > before[0]
    assert versions(new.pk, new_run.pk)[1] > before[1]
    assert versions(stranger.pk, stranger_run.pk)[1] == before[2]
    before = [versions(o.pk, r.pk)[1] for o, r in [(old, run), (new, new_run)]]
    m.Project.objects.filter(pk=project.pk).update(userId=new.pk)
    assert versions(old.pk, run.pk)[1] > before[0]
    assert versions(new.pk, new_run.pk)[1] > before[1]


def test_collection_inserts_keep_drafts_but_link_refreshes_already_displayed_evidence():
    owner, project, run = scope()
    evidence = child("ResearchEvidence", run)
    before = versions(owner.pk, run.pk)
    doc, version = material(owner, project)
    group = m.ResearchProjectGroup.objects.create(userId=owner.pk, name="Group")
    m.ResearchMemoryGrant.objects.create(userId=owner.pk, documentId=doc, groupId=group)
    m.ResearchEvidenceLink.objects.create(
        versionId=version, evidenceId=evidence.pk, projectId=project.pk
    )
    assert versions(owner.pk, run.pk)[0] > before[0]
    assert versions(owner.pk, run.pk)[1] == before[1]


def test_new_link_invalidates_historical_conclusion_authority():
    owner, project, run = scope()
    evidence = child("ResearchEvidence", run)
    _, version = material(owner, project)
    conclusion, _ = material(owner, project)
    m.ResearchDocument.objects.filter(pk=conclusion.pk).update(kind="conclusion")
    m.ResearchDocumentVersion.objects.filter(documentId=conclusion).update(
        data=json.dumps({"evidenceIds": [evidence.pk]})
    )
    before = versions(owner.pk, run.pk)[1]
    m.ResearchEvidenceLink.objects.create(
        versionId=version, evidenceId=evidence.pk, projectId=project.pk
    )
    assert versions(owner.pk, run.pk)[1] > before


def test_grant_membership_version_and_link_revocation_bulk_writes():
    owner, project, run = scope()
    doc, version = material(owner, project)
    group = m.ResearchProjectGroup.objects.create(userId=owner.pk, name="Group")
    grant = m.ResearchMemoryGrant.objects.create(
        userId=owner.pk, documentId=doc, groupId=group
    )
    membership = m.ResearchGroupMembership.objects.create(
        userId=owner.pk, projectId=project.pk, groupId=group.pk
    )
    evidence = child("ResearchEvidence", run)
    link = m.ResearchEvidenceLink.objects.create(
        versionId=version, evidenceId=evidence.pk, projectId=project.pk
    )
    for query, updates in [
        (
            m.ResearchMemoryGrant.objects.filter(pk=grant.pk),
            {"revokedAt": timezone.now()},
        ),
        (m.ResearchGroupMembership.objects.filter(pk=membership.pk), {"groupId": None}),
        (m.ResearchDocumentVersion.objects.filter(pk=version.pk), {"data": "changed"}),
        (m.ResearchEvidenceLink.objects.filter(pk=link.pk), {"projectId": "changed"}),
        (
            m.ResearchEvidence.objects.filter(pk=evidence.pk),
            {"data": '{"purged":true}'},
        ),
    ]:
        before = versions(owner.pk, run.pk)[1]
        query.update(**updates)
        assert versions(owner.pk, run.pk)[1] > before
    for row in [link, evidence, grant, membership, version]:
        before = versions(owner.pk, run.pk)[1]
        type(row).objects.filter(pk=row.pk).delete()
        assert versions(owner.pk, run.pk)[1] > before


def test_ledger_scope_and_owner_binding_then_result_change():
    owner, _, run = scope()
    foreign, _, foreign_run = scope()
    before = versions(owner.pk, run.pk)
    forged = m.ResearchMemoryOperation.objects.create(
        userId=foreign.pk,
        scope=f"research-model:v1:{run.pk}:1:task:0",
        key="forged",
        requestHash="hash",
        result="{}",
    )
    assert versions(owner.pk, run.pk) == before
    m.ResearchMemoryOperation.objects.filter(pk=forged.pk).update(userId=owner.pk)
    assert versions(owner.pk, run.pk)[0] > before[0]
    before = versions(owner.pk, run.pk)
    m.ResearchMemoryOperation.objects.filter(pk=forged.pk).update(
        result='{"status":"unknown"}'
    )
    assert versions(owner.pk, run.pk)[0] > before[0]
    assert versions(owner.pk, run.pk)[1] == before[1]
    foreign_before = versions(foreign.pk, foreign_run.pk)[0]
    m.ResearchMemoryOperation.objects.filter(pk=forged.pk).update(
        userId=foreign.pk, scope=f"research-model:v1:{foreign_run.pk}:1:task:0"
    )
    assert versions(foreign.pk, foreign_run.pk)[0] > foreign_before


def test_versions_are_single_indexed_read_without_loading_payloads_or_writing():
    owner, _, run = scope()
    m.ValidationRun.objects.filter(pk=run.pk).update(
        researchState='{"large":"' + "x" * 1_000_000 + '"}'
    )
    with CaptureQueriesContext(connection) as captured:
        result = versions(owner.pk, run.pk)
    assert len(captured) == 1 and result[0] > 0
    sql = captured[0]["sql"]
    assert "ValidationRun" not in sql and "Research" not in sql
    with connection.cursor() as cursor:
        cursor.execute("EXPLAIN QUERY PLAN " + sql)
        plans = " ".join(str(row) for row in cursor.fetchall())
    assert "SEARCH agent_runs_runreadclock USING INDEX" in plans
    assert "SEARCH agent_runs_owneraccessclock USING INDEX" in plans
    RunReadClock.objects.filter(run=run).delete()
    OwnerAccessClock.objects.filter(owner=owner).delete()
    with CaptureQueriesContext(connection) as captured:
        assert versions(owner.pk, run.pk) == (0, 0)
    assert len(captured) == 1 and captured[0]["sql"].startswith("SELECT")


@pytest.mark.django_db(transaction=True)
def test_flush_cascade_and_migration_reverse_leave_no_orphan_clocks(tmp_path):
    # A separate disposable database allows real forward/reverse migration and
    # flush checks without changing the test suite's schema or persisted data.
    alias = "read_clock_migration"
    database = connection.copy(alias=alias)
    database.settings_dict["NAME"] = str(tmp_path / "read-clocks.sqlite3")
    connections[alias] = database
    try:
        executor = MigrationExecutor(database)
        other_apps = [
            node
            for node in executor.loader.graph.leaf_nodes()
            if node[0] != "agent_runs"
        ]
        old = [*other_apps, ("agent_runs", "0001_initial")]
        new = [*other_apps, ("agent_runs", "0002_read_clocks_and_worker_heartbeat")]
        executor.migrate(old)
        state = executor.loader.project_state(old).apps
        user = (
            state.get_model("core", "User")
            .objects.using(alias)
            .create(id="old", email="old@example.invalid")
        )
        project = (
            state.get_model("core", "Project")
            .objects.using(alias)
            .create(id="p", userId_id=user.pk, title="Old")
        )
        state.get_model("core", "ValidationRun").objects.using(alias).create(
            id="r", projectId_id=project.pk, objective="Old"
        )
        executor = MigrationExecutor(database)
        executor.migrate(new)
        assert RunReadClock.objects.using(alias).get(run_id="r").version == 1
        assert OwnerAccessClock.objects.using(alias).get(owner_id="old").version == 1
        with database.cursor() as cursor:
            cursor.execute(
                "SELECT name FROM sqlite_master WHERE type='trigger' AND name LIKE 'n2c_read_%'"
            )
            assert {row[0] for row in cursor.fetchall()} == set(migration.trigger_sql())
        # Cascades may delete clock rows before other trigger-producing rows.
        m.ResearchEvidence.objects.using(alias).create(
            runId_id="r", revision=1, kind="fixture", data="{}"
        )
        m.User.objects.using(alias).filter(pk="old").delete()
        database.check_constraints()
        assert not RunReadClock.objects.using(alias).exists()
        assert not OwnerAccessClock.objects.using(alias).exists()
        user = m.User.objects.using(alias).create(email="flush@example.invalid")
        project = m.Project.objects.using(alias).create(userId=user, title="Flush")
        run = m.ValidationRun.objects.using(alias).create(
            projectId=project, objective="Flush"
        )
        m.ResearchEvidence.objects.using(alias).create(
            runId=run, revision=1, kind="fixture", data="{}"
        )
        call_command("flush", database=alias, interactive=False, verbosity=0)
        database.check_constraints()
        assert not RunReadClock.objects.using(alias).exists()
        assert not OwnerAccessClock.objects.using(alias).exists()
        MigrationExecutor(database).migrate(old)
        with database.cursor() as cursor:
            cursor.execute(
                "SELECT name FROM sqlite_master WHERE type='trigger' AND name LIKE 'n2c_read_%'"
            )
            assert cursor.fetchall() == []
        MigrationExecutor(database).migrate(new)
        database.check_constraints()
    finally:
        database.close()
        del connections[alias]
