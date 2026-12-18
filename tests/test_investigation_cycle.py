"""New investigation cycles review committed originals between source pages."""

import json
from copy import deepcopy
from datetime import timedelta

import pytest
from django.db import transaction
from django.utils import timezone
from test_agent_actions import TARGET, create_run
from test_agent_observation import GROUNDED, material, review
from test_agent_policy import command

from need2code.agent_runs import store
from need2code.core import models as m
from need2code.research import (
    agent_actions,
    agent_observation,
    agent_policy,
    analysis,
    controller,
    definition,
    foreground,
    model_client,
)
from need2code.research.identity import bound_hash, stringify
from need2code.research.persistence import ResearchError

pytestmark = pytest.mark.django_db
CYCLE = "research-investigation-cycle-v1"


def cycle_run(*, second_original=False):
    run, state, plan = create_run("executing")
    state.update(agent_policy.initial_state({"orchestration_mode": "agent"}))
    state["agentControl"]["cycle"] = CYCLE
    run.researchState = stringify(state)
    run.save(update_fields=["researchState"])
    with transaction.atomic():
        first = material(run)
        second = (
            material(
                run, marker="other", text="Another synthetic original awaits analysis."
            )
            if second_original
            else None
        )
    return run, state, plan, first, second


def extract_unit(run, state, unit):
    prepared = analysis.prepare(
        run,
        state,
        TARGET,
        selection={"kind": "analyze", "ref": unit["key"]},
    )
    refs = [item["ref"] for item in prepared["context"]["work"]["passages"]]
    value = analysis.validate(
        stringify(
            {
                "claims": [
                    {
                        "semanticKey": "support",
                        "statement": "UNREVIEWED CANDIDATE support",
                        "stance": "support",
                        "passageRefs": refs[:1],
                        "limitations": [],
                        "relation": "new",
                    }
                ],
                "reviewedPassageRefs": refs,
            }
        ),
        prepared["context"],
    )
    with transaction.atomic():
        analysis.authorize(run, state, prepared)
        analysis.commit(run, state, value, work=prepared)
    assert run.currentStage == "executing"


def original_units(run, state, plan, evidence_id):
    return [
        unit
        for unit in analysis.works(run, state, plan, analysis.originals(run, state))
        if unit["evidenceId"] == evidence_id
    ]


def original_claims(run, state, evidence_id):
    return [
        row
        for row in analysis.claim_rows(run, state)
        if evidence_id in json.loads(row.data)["evidenceIds"]
    ]


def test_cycle_reviews_existing_original_before_collecting_the_next_page():
    run, state, plan, first, _ = cycle_run()
    choices = controller.candidates(run, state)
    assert {item["kind"] for item in choices} == {"collect_page", "analyze"}
    investigation = controller.investigation_for(run, state, choices)
    assert {
        item["kind"] for item in choices if item["id"] in investigation["eligible_ids"]
    } == {"analyze"}
    for unit in original_units(run, state, plan, first):
        extract_unit(run, state, unit)
    assert {item["kind"] for item in controller.candidates(run, state)} == {
        "collect_page",
        "semantic",
    }
    for row in original_claims(run, state, first):
        review(run, state, row)
        assert run.currentStage == "executing"
    choices = controller.candidates(run, state)
    assert {item["kind"] for item in choices} == {"collect_page"}
    feedback = agent_observation.build(run, state)
    assert all(group["findings"] for group in feedback["scopes"])
    assert "UNREVIEWED CANDIDATE" not in stringify(feedback)
    assert all(
        finding["statement"] == GROUNDED["support"]
        for group in feedback["scopes"]
        for finding in group["findings"]
    )
    assert not m.ResearchEvaluation.objects.filter(runId=run).exists()
    assert not m.ResearchUsage.objects.filter(runId=run).exists()


def test_early_review_requires_all_analysis_units_of_its_own_original():
    run, state, plan, first, _ = cycle_run(second_original=True)
    units = original_units(run, state, plan, first)
    assert len(units) > 1
    extract_unit(run, state, units[0])
    row = original_claims(run, state, first)[0]
    assert not any(
        item["kind"] in {"semantic", "fidelity"}
        for item in controller.candidates(run, state)
    )
    with pytest.raises(ResearchError, match="AGENT_ACTION_UNAVAILABLE"):
        analysis.prepare(
            run, state, TARGET, selection={"kind": "semantic", "ref": row.pk}
        )
    for unit in units[1:]:
        extract_unit(run, state, unit)
    prepared = analysis.prepare(
        run, state, TARGET, selection={"kind": "semantic", "ref": row.pk}
    )
    # Host-cycle metadata must not change the canonical review seal input.
    assert set(prepared["context"]) == {
        "protocol",
        "plan",
        "corrections",
        "phase",
        "claimId",
        "claim",
        "materials",
    }
    assert prepared["context"]["phase"] == "semantic"


def test_other_pending_originals_do_not_hide_verified_feedback_from_completed_one():
    run, state, plan, first, second = cycle_run(second_original=True)
    for unit in original_units(run, state, plan, first):
        extract_unit(run, state, unit)
    remaining = {unit["key"] for unit in original_units(run, state, plan, second)}
    for row in original_claims(run, state, first):
        review(run, state, row)
    choices = controller.candidates(run, state)
    assert remaining <= {item["ref"] for item in choices if item["kind"] == "analyze"}
    assert "collect_page" in {item["kind"] for item in choices}
    assert run.currentStage == "executing"
    feedback = agent_observation.build(run, state)
    assert all(group["pending_units"] > 0 for group in feedback["scopes"])
    assert all(group["reviewed_claims"] == 1 for group in feedback["scopes"])
    assert all(
        group["evidence_balance"] == "support_observed" for group in feedback["scopes"]
    )
    assert "UNREVIEWED CANDIDATE" not in stringify(feedback)


def test_future_source_retry_does_not_delay_ready_local_analysis_or_reviews():
    run, state, plan, first, _ = cycle_run()
    due = timezone.now() + timedelta(hours=1)
    m.ResearchTask.objects.filter(runId=run).update(nextAttemptAt=due)
    assert {item["kind"] for item in controller.candidates(run, state)} == {"analyze"}
    assert agent_actions.wait_until(run, state) is None
    assert store.source_due(run, state) is None
    for unit in original_units(run, state, plan, first):
        extract_unit(run, state, unit)
    assert {item["kind"] for item in controller.candidates(run, state)} == {"semantic"}
    assert agent_actions.wait_until(run, state) is None
    assert store.source_due(run, state) is None
    for row in original_claims(run, state, first):
        review(run, state, row)
    assert controller.candidates(run, state) == []
    assert agent_actions.wait_until(run, state) == due
    assert store.source_due(run, state) == due


def test_missing_cycle_keeps_collection_first_and_global_review_gate():
    run, state, plan, first, _ = cycle_run(second_original=True)
    state["agentControl"].pop("cycle")
    run.researchState = stringify(state)
    run.save(update_fields=["researchState"])
    assert {item["kind"] for item in controller.candidates(run, state)} == {
        "collect_page"
    }
    run.currentStage = "analyzing"
    for unit in original_units(run, state, plan, first):
        prepared = analysis.prepare(
            run, state, TARGET, selection={"kind": "analyze", "ref": unit["key"]}
        )
        with transaction.atomic():
            analysis.commit(
                run,
                state,
                analysis.validate(
                    stringify(
                        {
                            "claims": [
                                {
                                    "semanticKey": "support",
                                    "statement": "Unreviewed claim from legacy execution",
                                    "stance": "support",
                                    "passageRefs": [unit["passages"][0]["ref"]],
                                    "limitations": [],
                                    "relation": "new",
                                }
                            ],
                            "reviewedPassageRefs": [p["ref"] for p in unit["passages"]],
                        }
                    ),
                    prepared["context"],
                ),
                work=prepared,
            )
    row = original_claims(run, state, first)[0]
    with pytest.raises(ResearchError, match="AGENT_ACTION_UNAVAILABLE"):
        analysis.prepare(
            run, state, TARGET, selection={"kind": "semantic", "ref": row.pk}
        )
    run.currentStage = "executing"
    due = timezone.now() + timedelta(hours=1)
    m.ResearchTask.objects.filter(runId=run).update(nextAttemptAt=due)
    assert agent_actions.wait_until(run, state) == due
    assert store.source_due(run, state) == due


def fake_extraction_transport(monkeypatch, reply=None):
    """Keep the real model-client/ledger path, replacing only the transport bridge."""
    target = model_client.ModelTarget(
        "https://fixture.invalid/v1", "fixture", "fixture", "synthetic"
    )
    monkeypatch.setattr(model_client, "configured_target", lambda _: target)
    calls = []

    def request(_target, encoded, _timeout, _cancelled):
        body = json.loads(encoded)
        calls.append(body)
        payload = json.loads(body["messages"][1]["content"])
        if reply is None:
            assert "passages" in payload
            value = {
                "claims": [],
                "reviewedPassageRefs": [p["ref"] for p in payload["passages"]],
            }
        else:
            value = reply(payload)
        return (
            200,
            {},
            json.dumps(
                {
                    "choices": [
                        {
                            "message": {"content": stringify(value)},
                            "finish_reason": "stop",
                        }
                    ],
                    "usage": {
                        "prompt_tokens": 10,
                        "completion_tokens": 5,
                        "total_tokens": 15,
                    },
                }
            ).encode(),
        )

    monkeypatch.setattr(model_client, "async_to_sync", lambda _callback: request)
    return calls


def frozen_analysis_after_response(monkeypatch, *, cycle=True, shared=False):
    run, state, _, first, _ = cycle_run()
    grant = None
    if shared:
        document = (
            m.ResearchEvidenceLink.objects.select_related("versionId__documentId")
            .get(evidenceId=first)
            .versionId.documentId
        )
        document.originProjectId = "another-project"
        document.save(update_fields=["originProjectId"])
        group = m.ResearchProjectGroup.objects.create(
            userId=run.projectId.userId_id, name="Shared cycle evidence"
        )
        m.ResearchGroupMembership.objects.create(
            userId=run.projectId.userId_id,
            projectId=run.projectId_id,
            groupId=group.pk,
        )
        grant = m.ResearchMemoryGrant.objects.create(
            userId=run.projectId.userId_id,
            documentId=document,
            groupId=group,
            explicitPrivate=True,
        )
    if not cycle:
        state["agentControl"].pop("cycle")
        run.currentStage = "analyzing"
    candidate = next(
        item for item in controller.candidates(run, state) if item["kind"] == "analyze"
    )
    state["agentControl"]["pendingAction"] = {
        "candidate": candidate,
        "summary": "Interpret this committed original before another source page",
        "gap_ids": candidate["gap_ids"],
        "decision_sequence": 0,
    }
    run.researchState = stringify(state)
    run.save()
    calls = fake_extraction_transport(monkeypatch)
    original_commit = analysis.commit

    def crash(*_args, **_kwargs):
        raise ResearchError("SYNTHETIC_CYCLE_COMMIT_CRASH")

    monkeypatch.setattr(analysis, "commit", crash)
    with pytest.raises(ResearchError, match="SYNTHETIC_CYCLE_COMMIT_CRASH"):
        foreground.advance(
            run.projectId.userId_id, run.projectId_id, run.pk, command(run)
        )
    monkeypatch.setattr(analysis, "commit", original_commit)
    run.refresh_from_db()
    state = json.loads(run.researchState)
    step = m.AgentStep.objects.get(pk=state["foregroundWork"]["stepId"])
    work = json.loads(step.input)
    assert work.get("agentCycle") == (CYCLE if cycle else None)
    assert "agentCycle" not in work["context"]
    assert len(calls) == 1
    assert m.ResearchUsage.objects.filter(runId=run).count() == 1
    assert not m.ResearchProcessedEvidenceV3.objects.filter(runId=run.pk).exists()
    return run, state, step, work, calls, grant


@pytest.mark.django_db(transaction=True)
def test_early_semantic_failure_is_isolated_and_never_counts_as_a_finding(monkeypatch):
    run, state, plan, first, _ = cycle_run(second_original=True)
    for unit in original_units(run, state, plan, first):
        extract_unit(run, state, unit)
    candidate = next(
        item for item in controller.candidates(run, state) if item["kind"] == "semantic"
    )
    state["agentControl"]["pendingAction"] = {
        "candidate": candidate,
        "summary": "Review this completed original",
        "gap_ids": candidate["gap_ids"],
        "decision_sequence": 0,
    }
    run.researchState = stringify(state)
    run.save(update_fields=["researchState"])
    calls = fake_extraction_transport(monkeypatch, reply=lambda _payload: {})
    foreground.advance(run.projectId.userId_id, run.projectId_id, run.pk, command(run))
    run.refresh_from_db()
    state = json.loads(run.researchState)
    assert run.currentStage == "executing" and run.status == "running"
    assert "foregroundWork" not in state
    assert state["agentControl"]["lastReceipt"]["status"] == "isolated_failure"
    row = m.ResearchClaimV3.objects.get(pk=candidate["ref"])
    claim = json.loads(row.data)
    assert claim["semanticReview"]["status"] == "technical_failed"
    assert claim["quoteFidelity"]["status"] == "blocked_by_semantic_failure"
    # The three rejected replies must be attributed to one isolated review.
    assert len(calls) == 3 and calls[0] == calls[1] == calls[2]
    review = claim["semanticReview"]
    assert review["errorCode"] == "INVALID_ANALYSIS_OUTPUT"
    attempts = m.ResearchMemoryOperation.objects.filter(
        scope=f"research-model:v1:{run.pk}:{state['revision']}:{review['logicalTaskKey']}:0"
    )
    assert len(review["attemptIds"]) == 3
    assert set(review["attemptIds"]) == set(attempts.values_list("pk", flat=True))
    usage = m.ResearchUsage.objects.filter(runId=run)
    assert list(usage.values_list("status", "totalTokens")) == [("failed", 15)] * 3
    assert agent_policy.usage(run, state)["model_calls"] == 3
    choices = controller.candidates(run, state)
    assert all(item["ref"] != row.pk for item in choices)
    assert {"collect_page", "analyze", "semantic"} <= {item["kind"] for item in choices}
    feedback = agent_observation.build(run, state)
    failed_scope = next(
        scope
        for scope in feedback["scopes"]
        if scope["hypothesis_id"] == row.hypothesisId
    )
    assert failed_scope["technical_failures"] == 1
    assert failed_scope["evidence_balance"] == "unknown"
    assert failed_scope["findings"] == []
    assert "UNREVIEWED CANDIDATE" not in stringify(feedback)
    assert not m.ResearchEvaluation.objects.filter(runId=run).exists()


@pytest.mark.django_db(transaction=True)
@pytest.mark.parametrize("cycle", [True, False])
def test_saved_response_replays_without_repreparing_or_billing_again(
    monkeypatch, tmp_path, cycle
):
    from need2code.harness.skills import SkillRegistry

    run, _, step, _, calls, _ = frozen_analysis_after_response(monkeypatch, cycle=cycle)
    original_input = step.input
    monkeypatch.setattr(definition, "SKILLS", SkillRegistry(tmp_path))
    foreground.resume(run.projectId.userId_id, run.projectId_id, run.pk, command(run))
    foreground.advance(run.projectId.userId_id, run.projectId_id, run.pk, command(run))
    run.refresh_from_db()
    state = json.loads(run.researchState)
    step.refresh_from_db()
    assert step.input == original_input
    assert step.status == "completed"
    assert len(calls) == 1
    assert m.ResearchUsage.objects.filter(runId=run).count() == 1
    assert agent_policy.usage(run, state) == {
        "actions": 1,
        "model_calls": 1,
        "source_pages": 0,
    }
    assert m.ResearchProcessedEvidenceV3.objects.filter(runId=run.pk).count() == 1
    assert run.currentStage == ("executing" if cycle else "analyzing")
    assert state["agentControl"]["pendingAction"] is None
    assert "foregroundWork" not in state


@pytest.mark.django_db(transaction=True)
@pytest.mark.parametrize(
    "change", ["marker_removed", "marker_unknown", "cycle_removed", "revoke"]
)
def test_recovery_rechecks_cycle_authority_and_evidence_before_cached_response(
    monkeypatch, change
):
    run, state, step, work, calls, grant = frozen_analysis_after_response(
        monkeypatch, shared=change == "revoke"
    )
    if change.startswith("marker_"):
        forged = deepcopy(work)
        if change == "marker_removed":
            forged.pop("agentCycle")
        else:
            forged["agentCycle"] = "invented-cycle"
        step.input = stringify(forged)
        step.save(update_fields=["input"])
        state["foregroundWork"]["workHash"] = bound_hash(forged)
        run.researchState = stringify(state)
        run.save(update_fields=["researchState"])
    elif change == "cycle_removed":
        state["agentControl"].pop("cycle")
        run.researchState = stringify(state)
        run.save(update_fields=["researchState"])
    else:
        grant.revokedAt = timezone.now()
        grant.save(update_fields=["revokedAt"])
    with pytest.raises(ResearchError) as error:
        foreground.resume(
            run.projectId.userId_id, run.projectId_id, run.pk, command(run)
        )
    if change == "revoke":
        assert error.value.code == "MEMORY_ACCESS_REVOKED"
    assert len(calls) == 1
    assert m.ResearchUsage.objects.filter(runId=run).count() == 1
    assert (
        m.ResearchMemoryOperation.objects.filter(
            scope__startswith=f"research-model:v1:{run.pk}:"
        ).count()
        == 1
    )
    assert not m.ResearchProcessedEvidenceV3.objects.filter(runId=run.pk).exists()
