"""Investigation priorities are audited suggestions inside existing authority."""

import copy
import json
import os
import subprocess
import sys

import pytest
from django.db import connection
from django.test.utils import CaptureQueriesContext
from django.utils import timezone
from test_agent_actions import add_material, create_run
from test_agent_observation import ORIGINAL, extract, review, reviewed_fixture

from need2code.core import models as m
from need2code.research import (
    agent_observation,
    agent_policy,
    analysis,
    controller,
    evidence,
)
from need2code.research import (
    investigation_priority as policy,
)
from need2code.research.identity import bound_hash, stringify
from need2code.research.persistence import ResearchError


def candidate(name, *, kind="collect_page", gap="g1", budget="source"):
    return {
        "id": bound_hash(name),
        "kind": kind,
        "ref": name,
        "label": name,
        "gap_ids": [gap] if gap else [],
        "budget": budget,
        "precondition_hash": bound_hash([name, "condition"]),
    }


def scope(name="h1", *, core=True, gap="g1", **values):
    return {
        "key": name,
        "hypothesis_id": name,
        "core": core,
        "open_gaps": [{"id": gap, "kind": "counterevidence"}],
        **values,
    }


def signal(name="h1", **values):
    return {"scope_keys": [name], **values}


def assessment(result, item):
    return next(
        row for row in result["assessments"] if row["candidate_id"] == item["id"]
    )


def test_core_gap_has_priority_over_exploratory_scope():
    first, second = candidate("exploratory", gap="g2"), candidate("core")
    result = policy.rank(
        [first, second],
        [scope(), scope("h2", core=False, gap="g2")],
        {first["id"]: signal("h2"), second["id"]: signal()},
    )
    assert result["eligible_ids"] == [second["id"]]
    assert assessment(result, second)["target_gap_ids"] == ["g1"]


def test_new_channel_is_potential_diversity_never_independent_support():
    repeat, fresh = candidate("repeat"), candidate("fresh")
    result = policy.rank(
        [repeat, fresh],
        [scope(evidence_balance="support_observed", reviewed_refs=["claim:0"])],
        {
            repeat["id"]: signal(source_seen=True),
            fresh["id"]: signal(source_seen=False, has_other_source=True),
        },
    )
    assert result["eligible_ids"] == [fresh["id"]]
    checked = assessment(result, fresh)
    assert "channel_diversity_is_not_independent_support" in checked["uncertainty"]
    assert "counterevidence_gap" in checked["reasons"]
    assert checked["evidence_refs"] == ["claim:0"]
    assert checked["expected_gain"] == "seek_additional_source_perspective"


def test_unknown_coverage_gets_no_novelty_credit_and_order_does_not_change_policy():
    left, right = candidate("a"), candidate("b")
    facts = {
        left["id"]: signal(source_seen=None, has_other_source=True),
        right["id"]: signal(source_seen=True),
    }
    result = policy.rank([left, right], [scope(truncated=True)], facts)
    reversed_result = policy.rank(
        [right, left], [scope(truncated=True)], dict(reversed(list(facts.items())))
    )
    assert result == reversed_result
    assert set(result["eligible_ids"]) == {left["id"], right["id"]}
    assert "bounded_observation" in assessment(result, left)["uncertainty"]
    assert "broaden_source_channel" not in assessment(result, left)["reasons"]


@pytest.mark.parametrize(
    "change", [{"duplicate_original": True}, {"prior_failure": True}]
)
def test_redundant_or_previously_failed_collection_loses_priority(change):
    clean, reduced = candidate("clean"), candidate("reduced")
    result = policy.rank(
        [reduced, clean],
        [scope()],
        {reduced["id"]: signal(**change), clean["id"]: signal()},
    )
    assert result["eligible_ids"] == [clean["id"]]


def test_known_counterevidence_is_not_declared_absent_or_resolved():
    first = candidate("conflicting")
    result = policy.rank(
        [first],
        [scope(evidence_balance="support_and_oppose", reviewed_refs=["a:0", "b:0"])],
        {first["id"]: signal()},
    )
    assert "unresolved_disagreement" in result["assessments"][0]["reasons"]
    assert result["assessments"][0]["target_gap_ids"] == ["g1"]


def test_reading_existing_originals_and_required_review_precedes_new_collection():
    collect = candidate("collect")
    analyze = candidate("analyze", kind="analyze", budget="model")
    review = candidate("review", kind="fidelity", budget="model")
    result = policy.rank(
        [collect, analyze, review],
        [scope()],
        {item["id"]: signal() for item in [collect, analyze, review]},
    )
    assert result["ordered_ids"] == [review["id"], analyze["id"], collect["id"]]


def test_collection_boundary_processes_available_material_before_handoff():
    transition = candidate("transition", kind="transition", gap=None, budget="local")
    ask = candidate("ask", kind="request_input", budget="local")
    result = policy.rank(
        [ask, transition],
        [scope(pending_analysis=True, direct_feedback_missing=True)],
        {ask["id"]: signal(), transition["id"]: signal(original_available=True)},
    )
    assert result["eligible_ids"] == [transition["id"]]
    assert assessment(result, transition)["target_gap_ids"] == []
    assert (
        "process_available_evidence_first" in assessment(result, transition)["reasons"]
    )


def test_collection_boundary_without_available_material_can_request_user_evidence():
    transition = candidate("transition", kind="transition", gap=None, budget="local")
    ask = candidate("ask", kind="request_input", budget="local")
    result = policy.rank(
        [transition, ask],
        [scope(direct_feedback_missing=True)],
        {ask["id"]: signal(), transition["id"]: signal()},
    )
    assert result["eligible_ids"] == [ask["id"]]
    assert assessment(result, ask)["stop_condition"] == "wait_for_explicit_user_input"


def test_cost_is_only_a_physical_call_lower_bound_and_does_not_debit():
    first = candidate("source")
    simple = policy.rank([first], [scope()], {first["id"]: signal()})
    tools = policy.rank([first], [scope()], {first["id"]: signal()}, tools_runtime=True)
    assert simple["assessments"][0]["cost"] == {
        "model_calls_min": 0,
        "source_pages_min": 1,
        "availability": "lower_bound",
    }
    assert tools["assessments"][0]["cost"]["model_calls_min"] == 2


def test_batch_diversifies_scopes_within_best_priority_and_keeps_seed():
    first, repeat, diverse = candidate("a"), candidate("b"), candidate("c", gap="g2")
    choices = [first, repeat, diverse]
    result = policy.rank(
        choices,
        [scope(), scope("h2", gap="g2")],
        {first["id"]: signal(), repeat["id"]: signal(), diverse["id"]: signal("h2")},
    )
    assert policy.select_batch(
        result, [item["id"] for item in choices], seed_id=first["id"], limit=2
    ) == [first["id"], diverse["id"]]
    with pytest.raises(ValueError):
        policy.select_batch(
            result, [first["id"], "unregistered"], seed_id=first["id"], limit=2
        )


def test_pure_policy_import_does_not_load_django_models_or_require_settings():
    script = "import sys; from need2code.research.investigation_priority import rank; assert not any(x.startswith('need2code.core.models') for x in sys.modules); assert rank([], [], {})['eligible_ids']==[]"
    environment = {
        key: value
        for key, value in os.environ.items()
        if key != "DJANGO_SETTINGS_MODULE"
    }
    result = subprocess.run(
        [sys.executable, "-c", script],
        env=environment,
        capture_output=True,
        text=True,
        check=False,
    )
    assert result.returncode == 0, result.stderr


@pytest.mark.django_db
def test_builder_is_read_only_bound_to_candidate_scope_and_omits_original_prose():
    run, state, _ = create_run()
    add_material(run)
    choices = controller.candidates(run, state)
    feedback = agent_observation.build(run, state)
    with CaptureQueriesContext(connection) as captured:
        result = policy.build(run, state, choices, feedback)
    assert result == policy.build(run, state, choices)
    assert all(query["sql"].lstrip().upper().startswith("SELECT") for query in captured)
    assert set(result["ordered_ids"]) == {item["id"] for item in choices}
    assert "Private source prose" not in stringify(result)
    assert "first query" not in stringify(result)
    assert result["dependencies"] and result["dependencies"][0]["versionId"]
    assert not m.ResearchUsage.objects.filter(runId=run).exists()


@pytest.mark.django_db
def test_inflight_usage_timestamps_and_session_rows_do_not_change_frozen_priority():
    run, state, _ = create_run()
    choices = controller.candidates(run, state)
    original = policy.build(run, state, choices)
    m.ResearchUsage.objects.create(
        runId=run,
        revision=1,
        purpose="agent_decision",
        model="synthetic",
        durationMs=1,
        status="success",
    )
    m.AgentStep.objects.create(
        runId=run,
        stage=run.currentStage,
        tool="research_agent_turn",
        sequence=10,
        input="{}",
    )
    run.updatedAt = timezone.now()
    run.save(update_fields=["updatedAt"])
    assert policy.build(run, state, choices) == original


@pytest.mark.django_db
@pytest.mark.parametrize(
    "change", ["candidate", "feedback", "plan", "revision", "owner"]
)
def test_builder_rejects_stale_or_foreign_authority(change):
    run, state, _ = create_run()
    choices = controller.candidates(run, state)
    feedback = agent_observation.build(run, state)
    if change == "candidate":
        choices[0]["precondition_hash"] = "0" * 64
    elif change == "feedback":
        feedback["scopes"][0]["evidence_balance"] = "support_observed"
    elif change == "plan":
        row = m.ResearchPlan.objects.get(runId=run)
        row.data = stringify({**json.loads(row.data), "objective": "Changed plan"})
        row.save(update_fields=["data"])
    elif change == "revision":
        state = {**state, "revision": 2}
    else:
        other, other_state, _ = create_run()
        run, state = other, other_state
    with pytest.raises(ResearchError):
        policy.build(run, state, choices, feedback)


@pytest.mark.django_db
def test_material_change_invalidates_basis_without_accepting_unreviewed_findings():
    run, state, _, _evidence_id = reviewed_fixture(roles=("support",))
    run.currentStage = "executing"
    run.save(update_fields=["currentStage"])
    choices = controller.candidates(run, state)
    first = policy.build(run, state, choices)
    assert any(item["evidence_refs"] for item in first["assessments"])
    row = m.ResearchClaimV3.objects.filter(runId=run.pk).first()
    value = json.loads(row.data)
    value["semanticReview"]["citations"][0]["groundedStatement"] = "Forged claim"
    row.data = stringify(value)
    row.save(update_fields=["data"])
    second = policy.build(run, state, controller.candidates(run, state))
    assert first["basis_hash"] != second["basis_hash"]
    assert "Forged claim" not in stringify(second)
    assert not any(
        ref.startswith(row.pk + ":")
        for item in second["assessments"]
        for ref in item["evidence_refs"]
    )


@pytest.mark.django_db
@pytest.mark.parametrize("revoke", ["grant", "membership", "document"])
def test_revoked_material_cannot_influence_a_new_or_replayed_priority(revoke):
    run, state, _ = create_run()
    evidence_id = add_material(run)
    document = (
        m.ResearchEvidenceLink.objects.select_related("versionId__documentId")
        .get(evidenceId=evidence_id)
        .versionId.documentId
    )
    document.originProjectId = "other-project"
    document.save(update_fields=["originProjectId"])
    group = m.ResearchProjectGroup.objects.create(
        userId=run.projectId.userId_id, name="Priority tests"
    )
    membership = m.ResearchGroupMembership.objects.create(
        userId=run.projectId.userId_id, projectId=run.projectId_id, groupId=group.pk
    )
    grant = m.ResearchMemoryGrant.objects.create(
        userId=run.projectId.userId_id,
        documentId=document,
        groupId=group,
        explicitPrivate=True,
    )
    choices = controller.candidates(run, state)
    frozen = policy.build(run, state, choices)
    assert frozen["dependencies"]
    if revoke == "grant":
        grant.revokedAt = timezone.now()
        grant.save(update_fields=["revokedAt"])
    elif revoke == "membership":
        membership.delete()
    else:
        document.deletedAt = timezone.now()
        document.save(update_fields=["deletedAt"])
    with pytest.raises(ResearchError, match="MEMORY_ACCESS_REVOKED"):
        policy.build(run, state, choices)


@pytest.mark.django_db
def test_real_collection_boundary_moves_to_analysis_before_asking_for_material():
    run, state, _ = create_run()
    add_material(run)
    m.ResearchTask.objects.filter(runId=run).update(status="completed")
    choices = controller.candidates(run, state)
    result = policy.build(run, state, choices)
    transition = next(item for item in choices if item["kind"] == "transition")
    assert result["eligible_ids"] == [transition["id"]]


@pytest.mark.django_db
def test_truncated_material_window_stays_uncertain_and_does_not_invent_novelty(
    monkeypatch,
):
    run, state, _ = create_run()
    add_material(run)
    monkeypatch.setattr(policy, "MAX_MATERIALS", 0)
    result = policy.build(run, state, controller.candidates(run, state))
    assert result["truncated"]
    for item in result["assessments"]:
        assert "bounded_observation" in item["uncertainty"]
        assert "broaden_source_channel" not in item["reasons"]


def test_strict_policy_rejects_fabricated_score_fields():
    item = candidate("a")
    with pytest.raises(ValueError):
        policy.rank([item], [scope()], {item["id"]: signal(information_gain=1.0)})
    original = copy.deepcopy(item)
    policy.rank([item], [scope()], {item["id"]: signal()})
    assert item == original


@pytest.mark.django_db
def test_raw_direct_material_must_be_reviewed_before_it_can_reduce_input_priority():
    run, state, _ = create_run(tasks=False)
    row = m.ResearchPlan.objects.get(runId=run)
    plan = json.loads(row.data)
    for hypothesis in plan["hypotheses"]:
        hypothesis["requiresDirectFeedback"] = True
    row.data = stringify(plan)
    row.save(update_fields=["data"])
    evidence.store(
        run,
        1,
        [
            {
                "sourceId": "manual",
                "kind": "manual",
                "url": "manual://synthetic/direct",
                "title": "Direct source",
                "text": ORIGINAL,
                "language": "en",
                "method": "user_supplement",
                "completeness": "full",
                "metadata": {"directFeedbackVerified": True},
            }
        ],
        ["h1", "h2"],
    )
    choices = controller.candidates(run, state)
    before = policy.build(run, state, choices)
    handoff = next(item for item in choices if item["kind"] == "request_input")
    transition = next(item for item in choices if item["kind"] == "transition")
    assert "direct_user_evidence_required" in assessment(before, handoff)["reasons"]
    assert before["eligible_ids"] == [transition["id"]]
    run.currentStage = "analyzing"
    run.save(update_fields=["currentStage"])
    extract(run, state, roles=("support",))
    for claim in analysis.claim_rows(run, state):
        review(run, state, claim)
    run.currentStage = "executing"
    run.save(update_fields=["currentStage"])
    after = policy.build(run, state, controller.candidates(run, state))
    assert "direct_user_evidence_required" not in assessment(after, handoff)["reasons"]


@pytest.mark.django_db
def test_bounded_metadata_window_still_retains_feedback_material_dependencies(
    monkeypatch,
):
    run, state, _, evidence_id = reviewed_fixture(roles=("support",))
    run.currentStage = "executing"
    run.save(update_fields=["currentStage"])
    monkeypatch.setattr(policy, "MAX_MATERIALS", 0)
    result = policy.build(run, state, controller.candidates(run, state))
    version = m.ResearchEvidenceLink.objects.get(evidenceId=evidence_id).versionId_id
    assert result["truncated"]
    assert any(item["evidence_refs"] for item in result["assessments"])
    assert version in {item["versionId"] for item in result["dependencies"]}


def test_cycle_opt_in_preserves_frozen_legacy_ranking_bytes_and_hash():
    items = [
        candidate("collect"),
        candidate("analysis", kind="analyze", budget="model"),
        candidate("review", kind="fidelity", budget="model"),
    ]
    scopes = [scope(evidence_balance="support_observed", reviewed_refs=["claim:0"])]
    signals = {item["id"]: signal() for item in items}
    legacy = policy.rank(items, scopes, signals)
    assert legacy == policy.rank(items, scopes, signals, cycle=False)
    assert legacy["basis_hash"] == (
        "bbe253849124c0438652cbf2e45c211a192eed2348ce39625a1be547608fa188"
    )
    assert bound_hash(legacy) == (
        "360cb7a03ceaedd08366e02404ed7283b35fcccb1db0a5fb77475f96602eb6c7"
    )
    assert "cycle" not in legacy
    current = policy.rank(items, scopes, signals, cycle=True)
    assert current["cycle"] == policy.CYCLE_PROTOCOL
    assert current["basis_hash"] != legacy["basis_hash"]


@pytest.mark.parametrize("kind", ["semantic", "fidelity"])
def test_cycle_reviews_available_claim_before_core_analysis_or_new_source(kind):
    collect = candidate("fresh core channel")
    analyze = candidate("core original", kind="analyze", budget="model")
    review = candidate("noncore claim", kind=kind, gap="g2", budget="model")
    items = [collect, analyze, review]
    scopes = [
        scope(evidence_balance="support_observed"),
        scope("h2", core=False, gap="g2"),
    ]
    signals = {
        collect["id"]: signal(source_seen=False, has_other_source=True),
        analyze["id"]: signal(),
        review["id"]: signal("h2"),
    }
    legacy = policy.rank(items, scopes, signals)
    assert legacy["eligible_ids"] == [collect["id"]]
    current = policy.rank(items, scopes, signals, cycle=True)
    assert current["ordered_ids"] == [review["id"], analyze["id"], collect["id"]]
    assert current["eligible_ids"] == [review["id"]]
    assert "cycle_verify_before_redispatch" in assessment(current, review)["reasons"]
    assert assessment(current, collect)["cost"] == assessment(legacy, collect)["cost"]


def test_cycle_analyzes_even_duplicate_noncore_original_before_core_collection():
    collect = candidate("fresh core channel")
    analyze = candidate("existing original", kind="analyze", gap="g2", budget="model")
    result = policy.rank(
        [collect, analyze],
        [scope(evidence_balance="support_observed"), scope("h2", core=False, gap="g2")],
        {
            collect["id"]: signal(source_seen=False, has_other_source=True),
            analyze["id"]: signal("h2", duplicate_original=True),
        },
        cycle=True,
    )
    assert result["eligible_ids"] == [analyze["id"]]
    assert "cycle_analyze_available_original" in assessment(result, analyze)["reasons"]
    assert "overlapping_original_content" in assessment(result, analyze)["reasons"]


@pytest.mark.parametrize(
    ("balance", "reason"),
    [
        ("support_observed", "counterevidence_gap"),
        ("support_and_oppose", "unresolved_disagreement"),
    ],
)
def test_cycle_redispatch_uses_new_audited_support_and_opposition(balance, reason):
    first, second = candidate("first scope"), candidate("second scope", gap="g2")
    items = [first, second]
    scopes = [scope(), scope("h2", gap="g2")]
    signals = {first["id"]: signal(), second["id"]: signal("h2")}
    before = policy.rank(items, scopes, signals, cycle=True)
    assert set(before["eligible_ids"]) == {first["id"], second["id"]}
    scopes[1].update(evidence_balance=balance, reviewed_refs=["audited-claim:0"])
    after = policy.rank(items, scopes, signals, cycle=True)
    assert after["eligible_ids"] == [second["id"]]
    assert reason in assessment(after, second)["reasons"]
    assert assessment(after, second)["evidence_refs"] == ["audited-claim:0"]
    assert after["basis_hash"] != before["basis_hash"]


def test_cycle_pending_flags_cannot_create_work_or_block_after_isolated_failure():
    remaining = candidate("remaining approved collection")
    result = policy.rank(
        [remaining],
        [scope(pending_analysis=True, pending_review=True, truncated=True)],
        {remaining["id"]: signal()},
        cycle=True,
    )
    assert result["ordered_ids"] == result["eligible_ids"] == [remaining["id"]]
    assert result["assessments"][0]["evidence_refs"] == []
    assert "bounded_observation" in result["assessments"][0]["uncertainty"]


@pytest.mark.parametrize("cycle", [None, 0, 1, "research-investigation-cycle-v1"])
def test_cycle_flag_requires_an_explicit_boolean(cycle):
    with pytest.raises(ValueError, match="flags must be booleans"):
        policy.rank([], [], {}, cycle=cycle)


@pytest.mark.django_db
def test_builder_cycle_opt_in_is_bound_even_when_only_collection_is_available():
    run, state, _ = create_run()
    state.update(agent_policy.initial_state({"orchestration_mode": "agent"}))
    state["agentControl"].pop("cycle", None)
    choices = controller.candidates(run, state)
    before = policy.build(run, state, choices)
    assert "cycle" not in before
    state["agentControl"]["cycle"] = policy.CYCLE_PROTOCOL
    after = policy.build(run, state, controller.candidates(run, state))
    assert after["cycle"] == policy.CYCLE_PROTOCOL
    assert after["basis_hash"] != before["basis_hash"]
    assert after["ordered_ids"] == before["ordered_ids"]
    assert after["assessments"] == before["assessments"]
