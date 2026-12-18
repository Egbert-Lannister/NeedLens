"""Synthetic, provenance-bound working memory; no provider or source calls."""

import json
import uuid
from copy import deepcopy
from datetime import timedelta

import pytest
from django.db import connection, transaction
from django.test.utils import CaptureQueriesContext
from django.utils import timezone
from test_agent_actions import create_run
from test_agent_observation import (
    GROUNDED,
    ORIGINAL,
    extract,
    material,
    reviewed_fixture,
)
from test_research_context_tools import invoke

from need2code.core import models as m
from need2code.research import context_tools, evidence_corpus
from need2code.research import working_memory as memory
from need2code.research.identity import bound_hash, stringify, text_hash
from need2code.research.persistence import ResearchError
from need2code.research.session_store import SESSION_TOOL, TURN_TOOL

pytestmark = pytest.mark.django_db


def read_all(run, state, snapshot, **kwargs):
    entries, cursor = [], None
    while True:
        result = memory.read_page(run, state, snapshot, cursor=cursor, **kwargs)
        entries.extend(result["entries"])
        cursor = result["next_cursor"]
        if cursor is None:
            return entries


def record_prepared_step(run, state, prepared, kind):
    identity = {
        "protocol": "python-foreground-v1",
        "runId": run.pk,
        "revision": state["revision"],
        "stage": run.currentStage,
        "round": state["round"],
        "planVersion": state["planVersion"],
        "input": prepared["context"],
    }
    work = {
        "protocol": identity["protocol"],
        "ownerId": run.projectId.userId_id,
        "runId": run.pk,
        "revision": state["revision"],
        "stage": run.currentStage,
        "identity": identity,
        "context": prepared["context"],
        "request": prepared["request"],
        "requestSha256": text_hash(stringify(prepared["request"])),
        "logicalTaskKey": bound_hash(identity),
        "agentAction": {"candidate": {"kind": kind}},
    }
    return m.AgentStep.objects.create(
        runId=run,
        sequence=m.AgentStep.objects.filter(runId=run).count() + 1,
        stage=run.currentStage,
        tool=prepared["purpose"],
        status="completed",
        completedAt=timezone.now(),
        input=stringify(work),
        output=stringify({"revision": state["revision"], "workHash": bound_hash(work)}),
    )


@pytest.mark.parametrize("multi", [False, True])
def test_collection_attempts_filter_by_each_verified_task_hypothesis(multi):
    from test_agent_actions import TARGET

    from need2code.research import collection

    run, state, _ = create_run()
    tasks = list(m.ResearchTask.objects.filter(runId=run).order_by("id"))
    ids = [(["h1", "h2"] if multi else ["h1"]), ["h2"]]
    steps = []
    for task, hypotheses in zip(tasks, ids, strict=True):
        spec = json.loads(task.spec)
        spec["hypothesisIds"] = hypotheses
        task.spec = stringify(spec)
        task.save()
        prepared = collection.prepare(
            run, state, TARGET, selection={"kind": "collect_page", "ref": task.pk}
        )
        steps.append(record_prepared_step(run, state, prepared, "collect_page"))
    snapshot = memory.freeze(run, state)
    for hypothesis in ("h1", "h2"):
        attempts = read_all(
            run, state, snapshot, kind="attempt", hypothesis_id=hypothesis
        )
        assert {entry["step_id"] for entry in attempts} == {
            row.pk
            for row, hypotheses in zip(steps, ids, strict=True)
            if hypothesis in hypotheses
        }
        assert all(hypothesis in entry["hypothesis_ids"] for entry in attempts)


def test_analysis_attempt_filter_does_not_return_other_hypothesis_work():
    from test_investigation_cycle_parallel import batch

    from need2code.research import parallel

    run, state, parent = batch(kind="analyze")
    expected = {}
    for child in parallel.children(parent):
        work = child["work"]
        expected[work["context"]["work"]["hypothesis"]["id"]] = child["stepId"]
        m.AgentStep.objects.filter(pk=child["stepId"]).update(
            status="completed",
            completedAt=timezone.now(),
            output=stringify(
                {"revision": state["revision"], "workHash": bound_hash(work)}
            ),
        )
    snapshot = memory.freeze(run, state)
    for hypothesis, step_id in expected.items():
        attempts = read_all(
            run, state, snapshot, kind="attempt", hypothesis_id=hypothesis
        )
        assert len(attempts) == 1 and attempts[0]["step_id"] == step_id
        assert attempts[0]["hypothesis_ids"] == [hypothesis]


def test_history_budget_reserves_outcome_rows_and_preserves_findings(monkeypatch):
    run, state, _, _ = reviewed_fixture()
    m.ResearchMemoryOperation.objects.create(
        userId=run.projectId.userId_id,
        scope=f"research-outcome:v1:{run.pk}:1",
        key="synthetic-incomplete-receipt",
        requestHash=bound_hash({}),
        result="{}",
    )
    for index in range(4):
        m.AgentStep.objects.create(
            runId=run,
            sequence=m.AgentStep.objects.filter(runId=run).count() + 1,
            stage="analyzing",
            tool="research_analysis",
            status="completed",
            completedAt=timezone.now(),
            input=stringify(
                {"protocol": "python-foreground-v1", "revision": 1, "fixture": index}
            ),
        )
    baseline = memory.freeze(run, state)
    needed = sum(len(baseline[name]) for name in memory._TABLES if name != "steps")
    monkeypatch.setattr(memory, "MAX_ROWS", needed + 1)
    snapshot = memory.freeze(run, state)
    assert len(snapshot["steps"]) == 1 and len(snapshot["outcomes"]) == 1
    assert "history_step_budget" in snapshot["coverage"]["reasons"]
    assert read_all(run, state, snapshot, kind="finding")
    assert [key for key in snapshot if key in memory._TABLES] == list(memory._TABLES)


@pytest.mark.parametrize("status", ["answered", "user_required", "satisfied"])
def test_unreplayed_gap_labels_cannot_close_an_approved_evidence_gap(status):
    run, state, _, _ = reviewed_fixture()
    row = m.ResearchGapV3.objects.filter(runId=run.pk).first()
    row.status = status
    row.save()
    result = read_all(run, state, memory.freeze(run, state), kind="gap")
    selected = next(entry for entry in result if entry["gap_key"] == row.gapKey)
    assert selected["status"] == "unknown"
    assert all(entry["status"] in {"open", "unknown"} for entry in result)
    row.delete()
    missing = read_all(run, state, memory.freeze(run, state), kind="gap")
    assert (
        next(entry for entry in missing if entry["gap_key"] == selected["gap_key"])[
            "status"
        ]
        == "unknown"
    )


def test_memory_is_read_only_traceable_and_contains_only_replayed_findings():
    run, state, _, evidence_id = reviewed_fixture()
    before = (run.status, run.currentStage, run.approvalStatus)
    with CaptureQueriesContext(connection) as captured:
        snapshot = memory.freeze(run, state)
        findings = read_all(run, state, snapshot, kind="finding")
        conflicts = read_all(run, state, snapshot, kind="conflict")
    assert all(query["sql"].lstrip().upper().startswith("SELECT") for query in captured)
    assert (run.status, run.currentStage, run.approvalStatus) == before
    assert ORIGINAL not in stringify(snapshot)
    assert not any(statement in stringify(snapshot) for statement in GROUNDED.values())
    assert "UNREVIEWED CANDIDATE" not in stringify(findings)
    assert {entry["statement"] for entry in findings} == set(GROUNDED.values())
    assert len(findings) == 4 and len(conflicts) == 2
    for entry in findings:
        assert entry["original"]["evidence_id"] == evidence_id
        assert entry["original"]["version_ids"]
        assert len(entry["original"]["material_sha256"]) == 64
        assert len(entry["review_hash"]) == 64
        assert len(entry["semantic_input_hash"]) == 64
        assert len(entry["fidelity_input_hash"]) == 64
        assert entry["citation"]["start"] == 0
        assert entry["citation"]["end"] > 0
    for conflict in conflicts:
        assert conflict["status"] == "support_and_oppose_unresolved"
        assert conflict["support_refs"] and conflict["oppose_refs"]


def test_late_reviewed_counterevidence_is_retrievable_among_101_originals():
    run, state, _, evidence_id = reviewed_fixture()
    original = m.ResearchEvidence.objects.get(pk=evidence_id)
    anchor = original.createdAt
    rows = []
    for index in range(100):
        key = uuid.uuid4().hex
        data = json.loads(original.data)
        data["text"] = f"Synthetic unrelated source {index}."
        data["url"] = f"manual://unrelated/{index}"
        rows.append(
            m.ResearchEvidence(
                id=key,
                runId=run,
                revision=1,
                dedupeKey=key,
                contentHash=text_hash(data["text"]),
                independentKey=key,
                hypothesisIds='["h1"]',
                sourceId="manual",
                kind="manual",
                url=data["url"],
                data=stringify(data),
                createdAt=anchor
                + timedelta(seconds=index - 79 if index < 79 else index + 1),
            )
        )
    m.ResearchEvidence.objects.bulk_create(rows)
    ordered = list(
        m.ResearchEvidence.objects.filter(runId=run)
        .order_by("createdAt", "id")
        .values_list("pk", flat=True)
    )
    assert ordered[79] == evidence_id
    snapshot = memory.freeze(run, state)
    assert len(snapshot["evidence"]) == 101
    findings = read_all(run, state, snapshot, kind="finding", query="do not lose notes")
    assert len(findings) == 2
    assert all(
        entry["role"] == "oppose" and entry["original"]["evidence_id"] == evidence_id
        for entry in findings
    )


@pytest.mark.parametrize(
    "change",
    ["body", "review", "version", "processed", "plan", "corrections", "purged"],
)
def test_changed_dependencies_block_old_memory_instead_of_serving_a_stale_summary(
    change,
):
    run, state, _, evidence_id = reviewed_fixture()
    snapshot = memory.freeze(run, state)
    if change == "body":
        row = m.ResearchEvidence.objects.get(pk=evidence_id)
        row.data = stringify({**json.loads(row.data), "text": "Changed source."})
        row.save()
    elif change == "review":
        row = m.ResearchClaimV3.objects.filter(runId=run.pk).first()
        data = json.loads(row.data)
        data["semanticReview"]["inputHash"] = "f" * 64
        row.data = stringify(data)
        row.save()
    elif change == "version":
        version = m.ResearchEvidenceLink.objects.get(evidenceId=evidence_id).versionId
        version.data = '{"text":"changed version"}'
        version.save()
    elif change == "processed":
        m.ResearchProcessedEvidenceV3.objects.filter(runId=run.pk).first().delete()
    elif change == "plan":
        row = m.ResearchPlan.objects.get(runId=run)
        row.data += " "
        row.save()
    elif change == "corrections":
        state["corrections"] = ["A new correction"]
    else:
        state["purged"] = True
    with pytest.raises(ResearchError, match="WORKING_MEMORY_CHANGED|SOURCE_PURGED"):
        memory.read_page(run, state, snapshot)


def test_current_grant_revocation_blocks_every_memory_category():
    run, state, _, evidence_id = reviewed_fixture()
    document = m.ResearchEvidenceLink.objects.get(
        evidenceId=evidence_id
    ).versionId.documentId
    document.originProjectId = "another-owned-project"
    document.save()
    group = m.ResearchProjectGroup.objects.create(
        userId=run.projectId.userId_id, name="Memory tests"
    )
    m.ResearchGroupMembership.objects.create(
        userId=run.projectId.userId_id, projectId=run.projectId_id, groupId=group.pk
    )
    grant = m.ResearchMemoryGrant.objects.create(
        userId=run.projectId.userId_id,
        documentId=document,
        groupId=group,
        explicitPrivate=True,
    )
    snapshot = memory.freeze(run, state)
    grant.revokedAt = timezone.now()
    grant.save()
    for kind in ("finding", "gap", "attempt"):
        with pytest.raises(ResearchError, match="MEMORY_ACCESS_REVOKED"):
            memory.read_page(run, state, snapshot, kind=kind)


def test_pending_or_tampered_review_prose_never_becomes_a_finding():
    run, state, _ = create_run("analyzing", tasks=False)
    material(run)
    extract(run, state, roles=("support",))
    snapshot = memory.freeze(run, state)
    result = memory.read_page(run, state, snapshot, kind="finding")
    assert result["entries"] == []
    assert "pending_or_invalid_reviews" in result["limitations"]
    assert "UNREVIEWED" not in stringify(result)
    assert read_all(run, state, snapshot, kind="processed")
    assert read_all(run, state, snapshot, kind="gap")


def test_new_session_turns_originals_and_claims_do_not_invalidate_old_snapshot():
    run, state, _, _ = reviewed_fixture()
    snapshot = memory.freeze(run, state)
    before = read_all(run, state, snapshot)
    for tool in (SESSION_TOOL, TURN_TOOL):
        m.AgentStep.objects.create(
            runId=run,
            sequence=m.AgentStep.objects.filter(runId=run).count() + 1,
            stage=run.currentStage,
            tool=tool,
            status="completed",
            completedAt=timezone.now(),
            input='{"checkpoint":"new conversation data"}',
        )
    material(run, text="A later source is not part of an old request.", marker="new")
    m.ResearchClaimV3.objects.create(
        runId=run.pk,
        revision=1,
        hypothesisId="h1",
        language="en",
        semanticKey="new-unreviewed",
        statement="UNREVIEWED later claim",
        data="{}",
    )
    memory.authorize(run, state, snapshot)
    assert read_all(run, state, snapshot) == before
    assert memory.freeze(run, state)["memoryHash"] != snapshot["memoryHash"]


def test_pagination_covers_frozen_memory_once_and_cursors_bind_filters():
    run, state, _, _ = reviewed_fixture()
    snapshot = memory.freeze(run, state)
    all_entries = read_all(run, state, snapshot, limit=1)
    assert len({entry["id"] for entry in all_entries}) == len(all_entries)
    first = memory.read_page(run, state, snapshot, limit=1)
    assert first["next_cursor"]
    with pytest.raises(ResearchError, match="WORKING_MEMORY_INVALID_CURSOR"):
        memory.read_page(
            run, state, snapshot, cursor=first["next_cursor"], kind="finding"
        )
    with pytest.raises(ResearchError, match="CONTEXT_REFERENCE_UNAVAILABLE"):
        memory.read_page(run, state, snapshot, hypothesis_id="another-run-hypothesis")


def test_mismatched_memory_cursor_is_rejected_without_reading_a_page():
    run, state, _, _ = reviewed_fixture()
    scope = context_tools.freeze_full_scope(run, state)
    page = invoke(
        scope, "research_read_working_memory", {"kind": "finding", "limit": 1}
    )
    cursor = page["next_cursor"]
    assert cursor
    rejected = invoke(
        scope,
        "research_read_working_memory",
        {
            "kind": "finding",
            "limit": 1,
            "cursor": cursor,
            "hypothesis_id": "h1",
        },
    )
    assert rejected == {
        "status": "request_rejected",
        "read_executed": False,
        "error_code": "WORKING_MEMORY_INVALID_CURSOR",
        "guidance": (
            "No memory page was read. This cursor is bound to the kind, query, "
            "and hypothesis_id that issued it. Repeat those filters exactly, or "
            "omit the cursor to read the first page of a different filter. This "
            "rejection is not an empty memory page."
        ),
    }
    with pytest.raises(ResearchError, match="WORKING_MEMORY_INVALID_CURSOR"):
        memory.read_page(
            run,
            state,
            scope["workingMemory"],
            kind="finding",
            cursor=cursor,
            hypothesis_id="h1",
            limit=1,
        )
    continued = invoke(
        scope,
        "research_read_working_memory",
        {"kind": "finding", "limit": 1, "cursor": cursor},
    )
    assert continued["entries"]
    assert continued["memory_hash"] == page["memory_hash"]
    with pytest.raises(ResearchError, match="CONTEXT_REFERENCE_UNAVAILABLE"):
        invoke(
            scope,
            "research_read_working_memory",
            {"hypothesis_id": "another-run-hypothesis"},
        )


def test_oversized_originals_have_explicit_incomplete_coverage(monkeypatch):
    run, state, _, evidence_id = reviewed_fixture()
    monkeypatch.setattr(evidence_corpus, "MAX_RECORD_CHARS", 10)
    snapshot = memory.freeze(run, state)
    assert not snapshot["coverage"]["complete"]
    assert "oversized_evidence" in snapshot["coverage"]["reasons"]
    result = memory.read_page(run, state, snapshot)
    assert not result["complete"]
    assert all(
        entry.get("original", {}).get("evidence_id") != evidence_id
        for entry in result["entries"]
    )


def test_memory_limits_fail_before_hydrating_records_instead_of_omitting_late_rows(
    monkeypatch,
):
    run, state, _, _ = reviewed_fixture()
    monkeypatch.setattr(memory, "MAX_READ_BYTES", 1)
    with (
        CaptureQueriesContext(connection) as captured,
        pytest.raises(ResearchError, match="WORKING_MEMORY_LIMIT"),
    ):
        memory.freeze(run, state)
    assert not any(
        '"ResearchClaimV3"."data"' in query["sql"]
        and "SELECT SUM" not in query["sql"]
        and "SUM(" not in query["sql"]
        for query in captured
    )


def test_snapshot_identity_cannot_read_another_owner_or_revision():
    run, state, _, _ = reviewed_fixture()
    snapshot = memory.freeze(run, state)
    other, other_state, _ = create_run("analyzing", tasks=False)
    with pytest.raises(ResearchError, match="WORKING_MEMORY_CHANGED"):
        memory.read_page(other, other_state, snapshot)
    changed = deepcopy(state)
    changed["revision"] += 1
    with pytest.raises(ResearchError, match="WORKING_MEMORY_CHANGED"):
        memory.read_page(run, changed, snapshot)
    corrupted = deepcopy(snapshot)
    corrupted["claims"][0]["sha256"] = "f" * 64
    with pytest.raises(ResearchError, match="WORKING_MEMORY_CHANGED"):
        memory.authorize(run, state, corrupted)


def test_planning_and_old_runs_need_no_backfilled_receipts_or_model_calls():
    run, state, _ = create_run("planning", tasks=False)
    m.ResearchPlan.objects.filter(runId=run).delete()
    snapshot = memory.freeze(run, state)
    assert snapshot["plan"] is None
    result = memory.read_page(run, state, snapshot)
    assert result["entries"] == []
    assert (
        m.ResearchMemoryOperation.objects.filter(
            scope__startswith="research-model:"
        ).count()
        == 0
    )
    assert m.ResearchUsage.objects.filter(runId=run).count() == 0


def test_old_revision_and_malformed_large_steps_do_not_enter_hydration_budget():
    run, state, _, _ = reviewed_fixture()
    for value in (
        stringify(
            {
                "protocol": "python-foreground-v1",
                "revision": 0,
                "padding": "x" * (memory.MAX_RECORD_BYTES + 1),
            }
        ),
        "malformed " + "x" * (memory.MAX_RECORD_BYTES + 1),
    ):
        m.AgentStep.objects.create(
            runId=run,
            sequence=m.AgentStep.objects.filter(runId=run).count() + 1,
            stage="analyzing",
            tool="research_analysis",
            status="completed",
            completedAt=timezone.now(),
            input=value,
        )
    snapshot = memory.freeze(run, state)
    assert snapshot["coverage"]["complete"]
    assert read_all(run, state, snapshot, kind="finding")


def test_large_current_history_is_explicitly_partial_without_blocking_findings():
    run, state, _, _ = reviewed_fixture()
    m.AgentStep.objects.create(
        runId=run,
        sequence=m.AgentStep.objects.filter(runId=run).count() + 1,
        stage="analyzing",
        tool="research_analysis",
        status="completed",
        completedAt=timezone.now(),
        input=stringify(
            {
                "protocol": "python-foreground-v1",
                "revision": 1,
                "agentRuntime": {"scope": "x" * (memory.MAX_RECORD_BYTES + 1)},
            }
        ),
    )
    snapshot = memory.freeze(run, state)
    assert "oversized_history_steps" in snapshot["coverage"]["reasons"]
    result = memory.read_page(run, state, snapshot, kind="finding")
    assert result["entries"] and not result["complete"]
    assert "oversized_history_steps" in result["limitations"]


@pytest.mark.parametrize("status", ["failed", "interrupted"])
def test_bound_failure_receipts_retain_uncommitted_attempts_without_retry_permission(
    status,
):
    from test_investigation_cycle_parallel import batch

    from need2code.research import investigation_outcomes, parallel

    run, state, parent = batch(kind="analyze")
    child = parallel.children(parent)[0]
    work = deepcopy(child["work"])
    if status == "failed":
        work.pop("delegation")
    step = m.AgentStep.objects.get(pk=child["stepId"])
    step.input = stringify(work)
    step.output = None
    step.status = status
    step.completedAt = None
    step.save()
    with transaction.atomic():
        before = investigation_outcomes.before_commit(run, state, work)
        investigation_outcomes.record_commit(
            run, state, work, step.pk, before, error_code="SYNTHETIC_FAILURE"
        )
    snapshot = memory.freeze(run, state)
    attempts = read_all(run, state, snapshot, kind="attempt")
    assert len(attempts) == 1
    entry = attempts[0]
    assert entry["status"] == status + "_uncommitted"
    assert entry["outcome"] == "failed" and entry["first_gain_keys"] == []
    assert entry["work_hash"] == bound_hash(work)
    assert entry["authority"] == "historical_attempt_not_retry_permission"
    assert not m.ResearchProcessedEvidenceV3.objects.filter(runId=run.pk).exists()
    receipt = m.ResearchMemoryOperation.objects.filter(
        scope__startswith="research-outcome:"
    ).get()
    event = json.loads(receipt.result)
    event["work_hash"] = "f" * 64
    receipt.result, receipt.requestHash = stringify(event), bound_hash(event)
    receipt.save()
    invalid = memory.read_page(run, state, memory.freeze(run, state), kind="attempt")
    assert invalid["entries"] == []
    assert (
        not invalid["complete"] and "invalid_outcome_receipt" in invalid["limitations"]
    )


def test_revocation_during_reconstruction_cannot_release_a_memory_page(monkeypatch):
    run, state, _, evidence_id = reviewed_fixture()
    snapshot = memory.freeze(run, state)
    original_entries = memory._entries

    def revoke(*args):
        result = original_entries(*args)
        version = m.ResearchEvidenceLink.objects.get(evidenceId=evidence_id).versionId
        m.ResearchDocument.objects.filter(pk=version.documentId_id).update(
            deletedAt=timezone.now()
        )
        return result

    monkeypatch.setattr(memory, "_entries", revoke)
    with pytest.raises(ResearchError, match="MEMORY_ACCESS_REVOKED"):
        memory.read_page(run, state, snapshot)


@pytest.mark.django_db(transaction=True)
def test_real_committed_paths_reuse_receipts_without_new_gains_or_calls(monkeypatch):
    from test_investigation_cycle_execution import (
        test_foreground_collects_analyzes_verifies_and_redispatches_with_ledger as run_cycle,
    )

    run_cycle(monkeypatch)
    run = m.ValidationRun.objects.get()
    state = json.loads(run.researchState)
    physical = m.ResearchMemoryOperation.objects.filter(
        scope__startswith="research-model:"
    ).count()
    receipts = m.ResearchMemoryOperation.objects.filter(
        scope__startswith="research-outcome:"
    ).count()
    snapshot = memory.freeze(run, state)
    attempts = read_all(run, state, snapshot, kind="attempt")
    assert {entry["action"] for entry in attempts} >= {
        "collect_page",
        "analyze",
        "semantic",
        "fidelity",
    }
    assert any(entry["outcome"] == "duplicate_material" for entry in attempts)
    gains = [entry for entry in attempts if entry.get("first_gain_keys")]
    assert len(gains) == 1
    assert gains[0]["gain_attribution"] == "historical_receipt_not_new_gain"
    assert read_all(run, state, snapshot, kind="attempt") == attempts
    assert (
        m.ResearchMemoryOperation.objects.filter(
            scope__startswith="research-model:"
        ).count()
        == physical
    )
    assert (
        m.ResearchMemoryOperation.objects.filter(
            scope__startswith="research-outcome:"
        ).count()
        == receipts
    )
    assert snapshot["memoryHash"] == bound_hash(
        {key: value for key, value in snapshot.items() if key != "memoryHash"}
    )
