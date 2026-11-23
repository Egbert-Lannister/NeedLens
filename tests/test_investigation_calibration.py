"""Policy tuning stays bounded, explicit, frozen, and independently evaluated."""

import copy
import json

import pytest
from test_agent_actions import TARGET, add_material, create_run
from test_agent_policy import command
from test_investigation_cycle import frozen_analysis_after_response
from test_investigation_evaluation import commit, enabled_fixture, seal
from test_investigation_priority import assessment, candidate, scope, signal

from need2code.core import models as m
from need2code.research import (
    agent_policy,
    controlled_eval,
    controller,
    evaluation,
    foreground,
    quality_eval,
)
from need2code.research import investigation_calibration as calibration
from need2code.research import investigation_priority as priority
from need2code.research.identity import bound_hash, stringify
from need2code.research.persistence import ResearchError


def profile(**values):
    return calibration.normalize_profile({"profile_id": "tested-policy", **values})


def selected_state(value=None):
    return agent_policy.initial_state(
        {"orchestration_mode": "agent", "agent_policy_profile": value or profile()}
    )


@pytest.mark.parametrize(
    "value",
    [
        None,
        {},
        {"profile_id": "unsafe", "permissions": ["all"]},
        {"profile_id": "unsafe", "weights": {"core_gap_bonus": 999}},
        {"profile_id": "unsafe", "weights": {"counterevidence_bonus": 25}},
        {"profile_id": "unsafe", "weights": {"source_diversity_bonus": -1}},
        {"profile_id": "unsafe", "weights": {"source_failure_penalty": True}},
        {"profile_id": "unsafe", "stopping": {"max_rounds": 4}},
        {"profile_id": "unsafe", "stopping": {"no_progress_rounds": 3}},
        {"profile_id": "unsafe", "stopping": {"max_rounds": 1.0}},
        {"profile_id": "unsafe", "profile_hash": "f" * 64},
    ],
)
def test_new_run_rejects_unbounded_or_forged_profiles(value):
    with pytest.raises(ResearchError, match="INVALID_AGENT_POLICY_PROFILE"):
        agent_policy.initial_state(
            {"orchestration_mode": "agent", "agent_policy_profile": value}
        )


def test_profile_is_explicit_normalized_and_does_not_add_budget_or_authority():
    original = agent_policy.initial_state({"orchestration_mode": "agent"})
    assert "policyProfile" not in original["agentControl"]
    with pytest.raises(ResearchError, match="INVALID_AGENT_POLICY_PROFILE"):
        agent_policy.initial_state({"agent_policy_profile": profile()})
    selected = selected_state({"profile_id": "tested-policy"})
    copied = copy.deepcopy(selected)
    value = copied["agentControl"].pop("policyProfile")
    assert copied == original
    assert value == profile()
    assert calibration.normalize_profile(value) == value
    assert value["profile_hash"] == bound_hash(
        {key: item for key, item in value.items() if key != "profile_hash"}
    )


def test_rank_profile_changes_eligible_actions_and_seals_exact_parameters():
    old, new = candidate("old"), candidate("new")
    facts = {
        old["id"]: signal(source_seen=True),
        new["id"]: signal(source_seen=False, has_other_source=True),
    }
    legacy = priority.rank([old, new], [scope()], facts)
    assert legacy["eligible_ids"] == [new["id"]]
    result = priority.rank(
        [old, new],
        [scope()],
        facts,
        profile=profile(weights={"source_diversity_bonus": 0}),
    )
    assert set(result["eligible_ids"]) == {new["id"], old["id"]}
    assert result["basis_hash"] != legacy["basis_hash"]
    assert (
        assessment(result, new)["policy_profile_hash"]
        == result["policy_profile"]["profile_hash"]
    )
    assert "policy_profile" not in legacy
    assert "policy_profile_hash" not in assessment(legacy, new)
    assert legacy == priority.rank([old, new], [scope()], facts, profile=None)


def test_maximal_profile_cannot_put_collection_ahead_of_cycle_prerequisites():
    collect, analyze, review = (
        candidate("collect"),
        candidate("analyze", kind="analyze", gap="g2", budget="model"),
        candidate("review", kind="semantic", gap="g2", budget="model"),
    )
    result = priority.rank(
        [collect, analyze, review],
        [scope(evidence_balance="support_observed"), scope("h2", core=False, gap="g2")],
        {
            collect["id"]: signal(source_seen=False, has_other_source=True),
            analyze["id"]: signal("h2", duplicate_original=True),
            review["id"]: signal("h2"),
        },
        cycle=True,
        profile=profile(
            weights={
                "counterevidence_bonus": 24,
                "disagreement_bonus": 24,
                "source_diversity_bonus": 32,
                "duplicate_collection_penalty": 0,
                "source_failure_penalty": 0,
            }
        ),
    )
    assert result["ordered_ids"] == [review["id"], analyze["id"], collect["id"]]


@pytest.mark.parametrize("remove", [False, True])
def test_new_work_cannot_switch_profiles_during_resume(remove):
    state = selected_state()
    work = {**calibration.work_marker(state), "context": {"keep": "original"}}
    calibration.authorize_work(state, work)
    if remove:
        state["agentControl"].pop("policyProfile")
    else:
        state["agentControl"]["policyProfile"] = profile(
            stopping={"no_progress_rounds": 1}
        )
    with pytest.raises(ResearchError, match="AGENT_POLICY_PROFILE_CHANGED"):
        calibration.authorize_work(state, work)
    calibration.authorize_work(
        agent_policy.initial_state({"orchestration_mode": "agent"}),
        {"context": {"legacy": True}},
    )


def test_mutated_profile_cannot_be_used_even_before_a_decision_is_frozen():
    state = selected_state()
    state["agentControl"]["policyProfile"]["weights"]["counterevidence_bonus"] += 1
    with pytest.raises(ResearchError, match="AGENT_POLICY_PROFILE_CHANGED"):
        agent_policy.control(state)


@pytest.mark.django_db
def test_production_decision_rechecks_profile_identity():
    run, state, _ = create_run("analyzing")
    add_material(run)
    state.update(selected_state())
    run.researchState = stringify(state)
    run.save()
    prepared = controller.prepare(run, state, TARGET)
    observed = prepared["context"]["observation"]["investigation"]
    assert observed["policy_profile"] == profile()
    controller.authorize(run, state, prepared)
    state["agentControl"]["policyProfile"] = profile(
        weights={"counterevidence_bonus": 16}
    )
    with pytest.raises(ResearchError, match="AGENT_INVESTIGATION_CHANGED"):
        controller.authorize(run, state, prepared)


@pytest.mark.django_db
def test_shorter_stop_policy_runs_only_after_a_complete_verified_evaluation():
    run, state, _, _ = enabled_fixture(optional=True, hypotheses=["h2"])
    state.update(selected_state(profile(stopping={"no_progress_rounds": 1})))
    approval = run.approvalStatus
    row = commit(run, state, seal(run, state, suggest=True))
    result = json.loads(row.data)
    assert state["round"] == 1 and state["noProgressRounds"] == 1
    assert run.currentStage == "reporting"
    assert state["stopReason"] == "no_verified_progress"
    assert result["investigationPolicy"] == {
        "profileHash": state["agentControl"]["policyProfile"]["profile_hash"],
        "stopping": {"max_rounds": 3, "no_progress_rounds": 1},
    }
    assert run.approvalStatus == approval
    assert not m.ResearchUsage.objects.filter(runId=run).exists()
    assert not m.ResearchTask.objects.filter(runId=run, round=2).exists()


@pytest.mark.django_db
def test_profile_bound_evaluation_rejects_changed_stopping_policy():
    run, state, _, _ = enabled_fixture()
    state.update(selected_state())
    work = seal(run, state)
    state["agentControl"]["policyProfile"] = profile(stopping={"max_rounds": 1})
    with pytest.raises(ResearchError, match="INVESTIGATION_PROGRESS_CHANGED"):
        evaluation.authorize(run, state, work)


@pytest.mark.django_db
def test_old_frozen_evaluation_retains_its_original_stopping_policy():
    run, state, _, _ = enabled_fixture(optional=True, hypotheses=["h2"])
    work = seal(run, state, suggest=True)
    state.update(selected_state(profile(stopping={"no_progress_rounds": 1})))
    row = commit(run, state, work)
    assert state["round"] == 2 and run.currentStage == "executing"
    assert "investigationPolicy" not in json.loads(row.data)


@pytest.mark.django_db
def test_shorter_round_limit_does_not_convert_missing_feedback_to_sufficient():
    run, state, _, _ = enabled_fixture(direct=True)
    state.update(selected_state(profile(stopping={"max_rounds": 1})))
    work = seal(
        run,
        state,
        answered={
            "audience",
            "pain_intensity",
            "counterevidence",
            "alternatives",
            "switching_cost",
            "market_difference",
            "payment_behavior",
        },
        suggest=True,
    )
    row = commit(run, state, work)
    result = json.loads(row.data)
    assert result["sufficiency"] == "insufficient"
    assert result["needsUserEvidence"]
    assert run.currentStage == "reporting" and state["round"] == 1
    assert state["stopReason"] == "foreground_round_limit"


def replay_cases():
    """Complete round one, then offer two explicitly empty follow-up rounds."""
    cases = [
        case
        for case in quality_eval._read(controlled_eval.DEFAULT_REPLAY)["cases"]
        if case["baseline"]["cycle"] != case["candidate"]["cycle"]
    ][:2]
    for case in cases:
        case["baseline"] = {"cycle": True, "profile": None}
        case["candidate"] = {
            "cycle": True,
            "profile": profile(stopping={"no_progress_rounds": 1}),
        }
        case["common"]["budgets"] = {
            "actions": 100,
            "model_calls": 100,
            "source_pages": 100,
        }
        originals = copy.deepcopy(case["actions"])
        for number in (2, 3):
            remap = {
                item["candidate"]["id"]: bound_hash([item["candidate"]["id"], number])
                for item in originals
            }
            for previous in originals:
                action = copy.deepcopy(previous)
                action["candidate"]["id"] = remap[previous["candidate"]["id"]]
                action["requires"] = [remap[key] for key in previous["requires"]]
                action["round"] = number
                action["findings"] = []
                action["observations"] = []
                case["actions"].append(action)
    return cases


def comparisons():
    return [controlled_eval.replay_case(case) for case in replay_cases()]


def reseal(report):
    report["deltas"] = {
        key: report["arms"]["candidate"]["score"]["metrics"][key] - value
        if value is not None
        and report["arms"]["candidate"]["score"]["metrics"][key] is not None
        else None
        for key, value in report["arms"]["baseline"]["score"]["metrics"].items()
    }
    report["report_sha256"] = quality_eval._hash(
        {key: value for key, value in report.items() if key != "report_sha256"}
    )
    return report


def test_controlled_stopping_calibration_uses_dev_and_distinct_holdout_without_calls():
    reports = comparisons()
    for report in reports:
        assert (
            report["arms"]["candidate"]["usage"]["model_calls"]
            < report["arms"]["baseline"]["usage"]["model_calls"]
        )
        assert (
            report["arms"]["candidate"]["score"] == report["arms"]["baseline"]["score"]
        )
    result = calibration.calibrate(
        reports, min_development_cases=1, min_holdout_cases=1
    )
    assert result["status"] == "synthetic_replay_candidate"
    assert result["recommended_profile"] == profile(stopping={"no_progress_rounds": 1})
    assert result["selection"]["basis"] == "development_only"
    assert result["holdout"]["status"] == "passed"
    assert result["real_controlled_benefit"] == "not_measured"
    assert result["automatic_application"] is False
    assert result["quality_status"] == "synthetic_only"
    assert calibration.calibrate(reports)["recommended_profile"] is None
    assert calibration.calibrate([])["quality_status"] == "not_measured"


def test_holdout_never_breaks_development_ties_or_selects_another_profile():
    reports = comparisons()
    alternate = copy.deepcopy(reports[0])
    alternate["arms"]["candidate"]["profile"] = profile(
        weights={"counterevidence_bonus": 9}, stopping={"no_progress_rounds": 1}
    )
    result = calibration.calibrate(
        [*reports, reseal(alternate)], min_development_cases=1, min_holdout_cases=1
    )
    assert result["selected_development_profile"] is None
    assert result["recommended_profile"] is None
    assert len(result["selection"]["tied_profile_hashes"]) == 2
    assert result["holdout"]["ignored_other_profile_reports"] == 1


@pytest.mark.parametrize("missing", [True, False])
def test_holdout_quality_regression_or_missing_metric_cannot_be_hidden_by_savings(
    missing,
):
    reports = comparisons()
    reports[1]["arms"]["candidate"]["score"]["metrics"]["citation_accuracy"] = (
        None if missing else 0.5
    )
    reseal(reports[1])
    result = calibration.calibrate(
        reports, min_development_cases=1, min_holdout_cases=1
    )
    assert result["selected_development_profile"] is not None
    assert result["recommended_profile"] is None
    assert result["holdout"]["status"] == "failed"
    assert result["holdout"]["summary"]["failures"][0]["reason"] == (
        "unmeasured_quality" if missing else "quality_regression"
    )


def test_reused_originals_across_splits_are_rejected_even_with_different_case_ids():
    reports = comparisons()
    reports[1]["common"]["pool_sha256"] = reports[0]["common"]["pool_sha256"]
    reseal(reports[1])
    with pytest.raises(ValueError, match="may not reuse"):
        calibration.calibrate(reports)


def test_partial_original_overlap_cannot_be_hidden_by_adding_holdout_material():
    reports = comparisons()
    assert reports[0]["common"]["pool_sha256"] != reports[1]["common"]["pool_sha256"]
    reports[1]["common"]["evidence_content_sha256s"] = sorted(
        {
            *reports[1]["common"]["evidence_content_sha256s"],
            reports[0]["common"]["evidence_content_sha256s"][0],
        }
    )
    reseal(reports[1])
    with pytest.raises(ValueError, match="any original content"):
        calibration.calibrate(reports)


@pytest.mark.parametrize("field", ["runtime", "model_id", "budgets", "parallelism"])
def test_calibration_cannot_pool_different_execution_conditions(field):
    reports = comparisons()
    reports[1]["common"][field] = {
        "runtime": "tools",
        "model_id": "another-model",
        "budgets": {"actions": 99, "model_calls": 99, "source_pages": 99},
        "parallelism": 2,
    }[field]
    reseal(reports[1])
    with pytest.raises(ValueError, match="separately"):
        calibration.calibrate(reports)


def test_artifact_hashes_deltas_provenance_and_sample_identity_are_checked():
    reports = comparisons()
    with pytest.raises(ValueError, match="Duplicate"):
        calibration.calibrate([*reports, reports[0]])
    forged = copy.deepcopy(reports[0])
    forged["arms"]["candidate"]["profile"]["stopping"]["max_rounds"] = 2
    with pytest.raises(ValueError, match="sealed"):
        calibration.calibrate([forged])
    forged = copy.deepcopy(reports[0])
    forged["deltas"]["critical_fact_recall"] = 1
    forged["report_sha256"] = quality_eval._hash(
        {key: value for key, value in forged.items() if key != "report_sha256"}
    )
    with pytest.raises(ValueError, match="deltas"):
        calibration.calibrate([forged])
    forged = copy.deepcopy(reports[0])
    forged["provenance"] = "real_controlled_benefit_verified"
    with pytest.raises(ValueError, match="provenance"):
        calibration.calibrate([reseal(forged)])


def test_cycle_comparison_is_not_a_profile_calibration():
    suite = controlled_eval.run_replay()
    comparisons = [
        row for row in suite["comparisons"] if row["changed_factor"] == "cycle"
    ]
    result = calibration.calibrate(comparisons)
    assert result["status"] == "inconclusive"
    assert result["recommended_profile"] is None
    assert len(result["excluded_reports"]) == len(comparisons)
    assert all(
        item["reason"] == "cycle_comparison_is_not_profile_calibration"
        for item in result["excluded_reports"]
    )


def test_canonical_json_roundtrip_preserves_artifact_hashes_and_profile_identity():
    reports = controlled_eval.run_replay()["comparisons"]
    roundtripped = json.loads(json.dumps(reports, sort_keys=True))
    before, after = calibration.calibrate(reports), calibration.calibrate(roundtripped)
    assert before == after
    assert after["recommended_profile"] is not None
    serialized = json.loads(json.dumps(after, sort_keys=True))
    assert serialized["calibration_sha256"] == quality_eval._hash(
        {key: value for key, value in serialized.items() if key != "calibration_sha256"}
    )
    assert (
        calibration.normalize_profile(serialized["recommended_profile"])
        == before["recommended_profile"]
    )


def freeze_profiled_response(monkeypatch):
    original = agent_policy.initial_state

    def with_profile(body):
        return original(
            {**body, "agent_policy_profile": profile()}
            if body.get("orchestration_mode") == "agent"
            else body
        )

    monkeypatch.setattr(agent_policy, "initial_state", with_profile)
    result = frozen_analysis_after_response(monkeypatch)
    monkeypatch.setattr(agent_policy, "initial_state", original)
    return result


@pytest.mark.django_db(transaction=True)
@pytest.mark.parametrize("selected", [False, True])
def test_profile_and_legacy_foreground_replay_reuse_the_same_frozen_request(
    monkeypatch, selected
):
    run, _state, step, work, calls, _ = (
        freeze_profiled_response(monkeypatch)
        if selected
        else frozen_analysis_after_response(monkeypatch)
    )
    original_input = step.input
    assert work.get("agentPolicyProfileHash") == (
        profile()["profile_hash"] if selected else None
    )
    assert "agentPolicyProfileHash" not in work["context"]
    approval = run.approvalStatus
    foreground.resume(run.projectId.userId_id, run.projectId_id, run.pk, command(run))
    foreground.advance(run.projectId.userId_id, run.projectId_id, run.pk, command(run))
    run.refresh_from_db()
    step.refresh_from_db()
    assert step.input == original_input and step.status == "completed"
    assert len(calls) == 1
    assert m.ResearchUsage.objects.filter(runId=run).count() == 1
    assert run.approvalStatus == approval
    assert m.ResearchProcessedEvidenceV3.objects.filter(runId=run.pk).count() == 1


@pytest.mark.django_db(transaction=True)
@pytest.mark.parametrize(
    "change", ["marker_removed", "profile_removed", "profile_changed"]
)
def test_foreground_rejects_profile_downgrade_before_reusing_cached_response(
    monkeypatch, change
):
    run, state, step, work, calls, _ = freeze_profiled_response(monkeypatch)
    if change == "marker_removed":
        work.pop("agentPolicyProfileHash")
        step.input = stringify(work)
        step.save(update_fields=["input"])
        state["foregroundWork"]["workHash"] = bound_hash(work)
    elif change == "profile_removed":
        state["agentControl"].pop("policyProfile")
    else:
        state["agentControl"]["policyProfile"] = profile(stopping={"max_rounds": 1})
    run.researchState = stringify(state)
    run.save(update_fields=["researchState"])
    with pytest.raises(ResearchError, match="AGENT_POLICY_PROFILE_CHANGED"):
        foreground.resume(
            run.projectId.userId_id, run.projectId_id, run.pk, command(run)
        )
    assert len(calls) == 1
    assert m.ResearchUsage.objects.filter(runId=run).count() == 1
    assert not m.ResearchProcessedEvidenceV3.objects.filter(runId=run.pk).exists()
