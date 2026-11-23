"""Synthetic committed-work yields; no provider or source requests."""

import json

import pytest
from django.db import transaction
from test_agent_actions import create_run
from test_agent_observation import ORIGINAL
from test_agent_policy import command
from test_investigation_cycle import fake_extraction_transport
from test_investigation_cycle_execution import (
    source_result,
)
from test_investigation_cycle_execution import (
    test_foreground_collects_analyzes_verifies_and_redispatches_with_ledger as run_cycle,
)
from test_investigation_cycle_parallel import batch

from need2code.core import models as m
from need2code.research import (
    controller,
    foreground,
    parallel,
    quality_runs,
)
from need2code.research import (
    investigation_outcomes as outcomes,
)
from need2code.research.identity import bound_hash, stringify
from need2code.research.persistence import ResearchError


def current(run):
    run.refresh_from_db()
    return json.loads(run.researchState)


def ledger_projection(run, state):
    inputs = {
        row.pk: json.loads(row.input) for row in m.AgentStep.objects.filter(runId=run)
    }
    return quality_runs._ledger(
        run,
        state["revision"],
        quality_runs._work_bindings(inputs),
        quality_runs._ReadBudget(),
    )[0]


@pytest.fixture
def completed_cycle(monkeypatch):
    run_cycle(monkeypatch)
    run = m.ValidationRun.objects.get()
    return run, current(run)


@pytest.mark.django_db(transaction=True)
def test_each_commit_is_recorded_and_gain_has_whole_chain_cost(completed_cycle):
    run, state = completed_cycle
    calls = ledger_projection(run, state)
    result = outcomes.read_run_outcomes(run, state, ledger_data=calls)
    events = result["events"]
    assert {event["kind"] for event in events} == {
        "collect_page",
        "analyze",
        "semantic",
        "fidelity",
    }
    assert result["summary"]["active_gains_by_role"] == {"support": 1}
    gained = next(event for event in events if event["active_gains"])
    chain = gained["chains"][0]
    indexed = {event["event_id"]: event for event in events}
    assert {indexed[key]["kind"] for key in chain["event_ids"]} == {
        "collect_page",
        "analyze",
        "semantic",
        "fidelity",
    }
    assert chain["collection_recorded"]
    assert chain["exclusive_causality_established"] is False
    assert chain["cost"]["source_attempts"] == 1
    assert chain["cost"]["model_attempts"] == 3
    assert chain["cost"]["physical_attempts"] == 4
    assert gained["cost"]["physical_attempts"] == 1
    assert result["recorded_action_cost"]["physical_attempts"] == len(events)
    assert result["recorded_action_cost"]["includes_coordinator_overhead"] is False
    assert ORIGINAL not in stringify(result)
    assert "UNREVIEWED" not in stringify(result)
    assert result["criticality"] == "requires_independent_human_labels"
    assert events[-1]["outcome"] == "duplicate_material"
    assert not events[-1]["gains"]


@pytest.mark.django_db(transaction=True)
def test_receipt_replay_is_immutable_and_does_not_count_another_call(completed_cycle):
    run, state = completed_cycle
    before = outcomes.read_run_outcomes(run, state)
    event = next(item for item in before["events"] if item["gains"])
    work = json.loads(m.AgentStep.objects.get(pk=event["step_id"]).input)
    physical = m.ResearchMemoryOperation.objects.filter(
        scope__startswith="research-model:"
    ).count()
    with transaction.atomic():
        outcomes.record_commit(run, state, work, event["step_id"], {})
    assert outcomes.read_run_outcomes(run, state) == before
    assert (
        m.ResearchMemoryOperation.objects.filter(
            scope__startswith="research-model:"
        ).count()
        == physical
    )


@pytest.mark.django_db(transaction=True)
@pytest.mark.parametrize(
    "change", ["original", "review", "revoked", "excluded", "purged"]
)
def test_changed_or_revoked_inputs_invalidate_gain_without_erasing_history(
    completed_cycle, change
):
    run, state = completed_cycle
    original = outcomes.read_run_outcomes(run, state)
    event = next(item for item in original["events"] if item["gains"])
    if change == "review":
        row = m.ResearchClaimV3.objects.get(pk=event["gains"][0]["claim_id"])
        value = json.loads(row.data)
        value["semanticReview"]["inputHash"] = "0" * 64
        row.data = stringify(value)
        row.save()
    elif change == "revoked":
        link = m.ResearchEvidenceLink.objects.get(
            evidenceId=event["materials"][0]["evidence_id"]
        )
        m.ResearchDocument.objects.filter(pk=link.versionId.documentId_id).update(
            deletedAt=run.updatedAt
        )
    elif change == "purged":
        state["purged"] = True
        m.AgentStep.objects.filter(runId=run).update(input="{}")
    else:
        row = m.ResearchEvidence.objects.get(pk=event["materials"][0]["evidence_id"])
        value = json.loads(row.data)
        if change == "original":
            value["text"] += " Changed after execution."
        else:
            value.setdefault("metadata", {})["excluded"] = True
        row.data = stringify(value)
        row.save()
    result = outcomes.read_run_outcomes(run, state)
    assert result["summary"]["active_gains_by_role"] == {}
    invalid = next(
        item for item in result["events"] if item["event_id"] == event["event_id"]
    )
    assert invalid["validity"] == "invalidated"
    assert invalid["gains"] == event["gains"]
    assert invalid["active_gains"] == []
    assert result["summary"]["events"] == original["summary"]["events"]


@pytest.mark.django_db(transaction=True)
def test_read_guard_covers_claims_and_its_limit_is_not_swallowed(completed_cycle):
    run, state = completed_cycle

    def guard(query):
        if query.model is m.ResearchClaimV3:
            raise ResearchError("QUALITY_EXPORT_LIMIT", 413)

    with pytest.raises(ResearchError, match="^QUALITY_EXPORT_LIMIT$"):
        outcomes.read_run_outcomes(run, state, read_guard=guard)


@pytest.mark.django_db(transaction=True)
def test_unknown_or_unbound_cost_remains_unknown(completed_cycle):
    run, state = completed_cycle
    calls = ledger_projection(run, state)
    chosen = next(
        item for item in calls["attempts"] if item["purpose"] == "research_fidelity"
    )
    chosen["usage_id"] = None
    result = outcomes.read_run_outcomes(run, state, ledger_data=calls)
    event = next(item for item in result["events"] if item["gains"])
    assert event["cost"]["physical_attempts"] == 1
    assert event["cost"]["estimated_cost_usd"]["total"] is None
    chosen["bound_step_ids"] = []
    event = next(
        item
        for item in outcomes.read_run_outcomes(run, state, ledger_data=calls)["events"]
        if item["gains"]
    )
    assert event["cost"]["availability"] == "partial_binding"
    assert event["cost"]["physical_attempts"] is None
    assert chosen["id"] in event["cost"]["unbound_attempt_ids"]


@pytest.mark.django_db
def test_history_without_receipts_is_not_backfilled_or_read_as_zero_yield():
    run, state, _ = create_run()
    observed = []
    result = outcomes.read_run_outcomes(
        run, state, read_guard=lambda query: observed.append(query.model)
    )
    assert result["coverage"] == "not_recorded"
    assert result["recorded_action_cost"]["physical_attempts"] is None
    assert observed == [m.ResearchMemoryOperation]


@pytest.mark.django_db
def test_parallel_source_receipts_keep_own_materials_and_shared_batch():
    run, state, work = batch(kind="collect_page")
    children = parallel.children(work)
    receipts = []
    for index, child in enumerate(children):
        value = source_result()
        value["evidence"][0]["externalId"] += str(index)
        value["evidence"][0]["url"] += str(index)
        receipts.append(
            {
                "id": child["stepId"],
                "result": {"value": value, "attemptId": None, "replayed": True},
            }
        )
    with transaction.atomic():
        parallel.commit(run, state, {"children": receipts})
    events = outcomes.read_run_outcomes(run, state)["events"]
    assert len(events) == 2
    assert all(len(item["materials"]) == 1 for item in events)
    assert (
        events[0]["materials"][0]["evidence_id"]
        != events[1]["materials"][0]["evidence_id"]
    )
    assert len({item["batch_id"] for item in events}) == 1
    assert all(item["material_delta_basis"] == "batch_start_shared" for item in events)


@pytest.mark.django_db
def test_receipts_rollback_with_atomic_parallel_domain_commit():
    run, state, work = batch(kind="analyze")
    receipts = [
        {
            "id": item["stepId"],
            "result": {
                "value": {"claims": [], "reviewedPassageRefs": []},
                "attemptId": None,
                "replayed": True,
            },
        }
        for item in parallel.children(work)
    ]
    with pytest.raises(RuntimeError, match="abort"), transaction.atomic():
        parallel.commit(run, state, {"children": receipts})
        assert (
            m.ResearchMemoryOperation.objects.filter(
                scope__startswith="research-outcome:"
            ).count()
            == 2
        )
        raise RuntimeError("abort")
    assert not m.ResearchMemoryOperation.objects.filter(
        scope__startswith="research-outcome:"
    ).exists()
    assert not m.ResearchProcessedEvidenceV3.objects.filter(runId=run.pk).exists()


@pytest.mark.django_db(transaction=True)
def test_modified_receipt_is_rejected(completed_cycle):
    run, state = completed_cycle
    row = m.ResearchMemoryOperation.objects.filter(
        scope__startswith="research-outcome:"
    ).first()
    value = json.loads(row.result)
    value["new_materials"] = 100
    row.result = stringify(value)
    row.save()
    with pytest.raises(ResearchError, match="^INVESTIGATION_OUTCOME_CHANGED$"):
        outcomes.read_run_outcomes(run, state)


@pytest.mark.django_db(transaction=True)
def test_historical_revision_uses_frozen_approved_plan(completed_cycle):
    run, state = completed_cycle
    # A newer revision's current planVersion need not exist in the old revision.
    state["planVersion"] = 999
    result = outcomes.read_run_outcomes(run, state)
    assert result["summary"]["active_gains_by_role"] == {"support": 1}
    assert bound_hash(result["events"][0]["materials"])


@pytest.mark.django_db(transaction=True)
def test_observation_limits_do_not_rollback_legal_business_work(monkeypatch):
    monkeypatch.setattr(outcomes, "MAX_MATERIALS", 0)
    run_cycle(monkeypatch)
    run = m.ValidationRun.objects.get()
    state = current(run)
    monkeypatch.setattr(outcomes, "MAX_MATERIALS", 256)
    result = outcomes.read_run_outcomes(run, state)
    assert m.ResearchClaimV3.objects.filter(runId=run.pk).exists()
    assert m.ResearchEvidence.objects.filter(runId=run).count() == 1
    assert result["coverage"] == "partial_recording"
    assert result["summary"]["active_gains_by_role"] is None
    assert result["summary"]["active_gains_total"] is None
    assert all(event["outcome"] == "unmeasured" for event in result["events"])


@pytest.mark.django_db(transaction=True)
def test_event_limit_keeps_one_bounded_marker_and_continues(monkeypatch):
    monkeypatch.setattr(outcomes, "MAX_EVENTS", 2)
    run_cycle(monkeypatch)
    run = m.ValidationRun.objects.get()
    result = outcomes.read_run_outcomes(run, current(run))
    assert len(result["events"]) == 2
    assert result["events"][-1]["coverage"] == "event_limit_exceeded"
    assert result["summary"]["gains_availability"] == "partial"
    assert m.ResearchUsage.objects.filter(
        runId=run, purpose="research_fidelity"
    ).exists()


def add_same_original_claim(run):
    row = m.ResearchClaimV3.objects.get(runId=run.pk)
    claim = json.loads(row.data)
    for field in ("semanticReview", "quoteFidelity", "storageKey"):
        claim.pop(field)
    claim["semanticKey"] = "another-proposition-from-same-original"
    claim["statement"] = "Another candidate proposition from this original"
    key = "python-claim:" + bound_hash(claim)
    claim["storageKey"] = key
    return m.ResearchClaimV3.objects.create(
        runId=run.pk,
        revision=1,
        hypothesisId=row.hypothesisId,
        language=row.language,
        region=row.region,
        semanticKey=key,
        statement=claim["statement"],
        data=stringify(claim),
    )


@pytest.mark.django_db(transaction=True)
def test_same_role_later_observation_is_linkable_but_not_another_gain(completed_cycle):
    run, _state = completed_cycle
    added = add_same_original_claim(run)
    for _ in range(4):
        foreground.advance(
            run.projectId.userId_id, run.projectId_id, run.pk, command(run)
        )
    result = outcomes.read_run_outcomes(run, current(run))
    assert result["summary"]["active_gains_by_role"] == {"support": 1}
    event = next(
        item
        for item in result["events"]
        if any(
            gain["claim_id"] == added.pk
            for gain in item["active_verified_observations"]
        )
    )
    assert event["gains"] == []
    assert event["active_verified_observations"][0]["observation_ref"].startswith(
        added.pk + ":"
    )


@pytest.mark.django_db(transaction=True)
def test_isolated_review_failure_records_cost_without_verified_gain(
    completed_cycle, monkeypatch
):
    run, state = completed_cycle
    added = add_same_original_claim(run)
    selected = next(
        item
        for item in controller.candidates(run, state)
        if item["kind"] == "semantic" and item["ref"] == added.pk
    )
    state["agentControl"]["pendingAction"] = {
        "candidate": selected,
        "summary": "Verify the approved original",
        "gap_ids": selected["gap_ids"],
        "decision_sequence": 100,
    }
    run.researchState = stringify(state)
    run.save()
    fake_extraction_transport(monkeypatch, reply=lambda _: {})
    foreground.advance(run.projectId.userId_id, run.projectId_id, run.pk, command(run))
    state = current(run)
    assert run.status == "running"
    events = outcomes.read_run_outcomes(
        run, state, ledger_data=ledger_projection(run, state)
    )["events"]
    failed = next(item for item in events if item["status"] == "failed")
    assert failed["kind"] == "semantic"
    assert failed["outcome"] == "failed"
    assert failed["error_code"] == "INVALID_ANALYSIS_OUTPUT"
    assert not failed["gains"] and not failed["active_verified_observations"]
    assert failed["cost"]["physical_attempts"] >= 1


@pytest.mark.django_db
def test_local_read_budget_checks_aggregate_bytes_before_hydration(monkeypatch):
    run, _state, _ = create_run()
    monkeypatch.setattr(outcomes, "MAX_READ_BYTES", 64)
    with pytest.raises(ResearchError, match="^INVESTIGATION_OUTCOME_LIMIT$"):
        outcomes._rows(m.ResearchPlan.objects.filter(runId=run), field="data")


@pytest.mark.django_db
def test_empty_analysis_records_no_pending_review():
    run, state, work = batch(kind="analyze")
    receipts = [
        {
            "id": item["stepId"],
            "result": {
                "value": {"claims": [], "reviewedPassageRefs": []},
                "attemptId": None,
                "replayed": True,
            },
        }
        for item in parallel.children(work)
    ]
    with transaction.atomic():
        parallel.commit(run, state, {"children": receipts})
    events = outcomes.read_run_outcomes(run, state)["events"]
    assert len(events) == 2
    assert all(event["outcome"] == "no_new_verified_evidence" for event in events)
    assert not m.ResearchClaimV3.objects.filter(runId=run.pk).exists()


@pytest.mark.parametrize("status", ["failed", "completed"])
def test_missing_attempt_ledger_never_makes_recorded_action_free(status):
    # Purging stored responses removes the attempt ledger while preserving
    # content-free outcome/usage receipts. An unbound usage row cannot prove
    # the cost of this specific failed (or completed) execution.
    event = {
        "event_id": "recorded-event",
        "status": status,
        "coverage": "recorded",
        "execution_step_ids": ["recorded-step"],
        "execution_work_keys": ["recorded-work"],
    }
    ledger_data = {
        "attempts": [],
        "usage_records": [
            {
                "id": "retained-usage",
                "input_tokens": 11,
                "output_tokens": 7,
                "duration_ms": 250,
                "estimated_cost_usd": 0.01,
            }
        ],
    }
    result = outcomes._cost([event], ledger_data)
    assert result["availability"] == "partial_binding"
    assert result["unbound_event_ids"] == [event["event_id"]]
    assert result["physical_attempts"] is None
    assert result["model_attempts"] is None
    assert result["source_attempts"] is None
    assert result["physical_attempts_lower_bound"] == 0
    for key in ("input_tokens", "output_tokens", "duration_ms", "estimated_cost_usd"):
        assert result[key]["total"] is None
