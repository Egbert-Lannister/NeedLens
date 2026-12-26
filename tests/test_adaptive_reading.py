"""Exercise real receipts across dynamic batch boundaries, without a model."""

import json
from copy import deepcopy

import pytest
from test_agent_actions import TARGET
from test_agent_observation import commit_analysis, material, review
from test_analysis_admission import admitted_run
from test_investigation_evaluation import commit as commit_evaluation
from test_investigation_progress import saved_for

from need2code.research import (
    adaptive_reading,
    analysis,
    analysis_budget,
    delivery_policy,
    evaluation,
    evaluation_audit,
    reporting,
)
from need2code.research.identity import bound_hash
from need2code.research.persistence import ResearchError

pytestmark = pytest.mark.django_db


def sample(count, model_calls=100):
    run, state, plan = admitted_run(closed=False)
    state["deliveryPolicy"] = delivery_policy.initial(adaptive=True)
    state["agentControl"]["limits"]["model_calls"] = model_calls
    state["deliveryPolicy"]["closure"] = {"reason": "no_ready_source_work"}
    for i in range(count):
        material(
            run,
            marker=f"item-{i}",
            text=(
                f"Interview {i}. Some synthetic researchers lose notes. "
                f"Their research workflow needs improvement in evidence collection for study {i}."
            ),
        )
    analysis_budget.freeze(run, state)
    return run, state, plan


def process(run, state, *, empty=False, review_now=True):
    for key in state["analysisAdmission"]["rounds"][-1]["keys"]:
        work = analysis.prepare(
            run, state, TARGET, selection={"kind": "analyze", "ref": key}
        )
        analysis.authorize(run, state, work)
        commit_analysis(
            run,
            state,
            work,
            {
                "claims": []
                if empty
                else [
                    {
                        "semanticKey": "support",
                        "statement": "Some synthetic researchers lose notes.",
                        "stance": "support",
                        "passageRefs": ["p0"],
                        "limitations": ["Interview"],
                        "relation": "new",
                    }
                ],
                "reviewedPassageRefs": [
                    item["ref"] for item in work["context"]["work"]["passages"]
                ],
            },
        )
    if review_now:
        for row in analysis.claim_rows(run, state):
            if "quoteFidelity" not in json.loads(row.data):
                review(run, state, row)


def finish(run, state, *, empty=False):
    while not state["analysisAdmission"]["stopReason"]:
        before = deepcopy(state["analysisAdmission"])
        process(run, state, empty=empty)
        delivery_policy.advance(run, state)
        assert before != state["analysisAdmission"]
    return state["analysisAdmission"]


def test_empty_fail_closed_and_no_calls_when_only_completion_budget_remains():
    for n, calls, code in [
        (0, 100, "no_relevant_material"),
        (4, 12, "budget_reserved"),
    ]:
        run, state, plan = sample(n, calls)
        manifest = state["analysisAdmission"]
        assert manifest["stopReason"] == code
        assert manifest["admittedKeys"] == []
        assert manifest["omittedUnits"] == n * len(plan["hypotheses"])
        evaluation_audit.verify_claims(evaluation.inputs(run, state))


def test_more_than_eight_without_useful_direction_and_no_duplicate_passages():
    run, state, _ = sample(12)
    manifest = finish(run, state, empty=True)
    assert len(manifest["rounds"]) > 1
    assert len(manifest["admittedKeys"]) == 12
    assert len({u["evidenceId"] for u in manifest["units"] if u["admitted"]}) == 12
    assert manifest["omittedUnits"] == manifest["totalUnits"] - 12
    evaluation_audit.verify_claims(evaluation.inputs(run, state))


def test_unrelated_project_imports_back_off_and_refuse_trailing_checkpoints():
    run, state, plan = sample(0)
    del state["analysisAdmission"]
    for n in range(24):
        material(run, marker=str(n), text=f"Orange marmalade recipe {n}.")
    analysis_budget.freeze(run, state)
    manifest = finish(run, state, empty=True)
    assert len(manifest["admittedKeys"]) <= 2 * len(plan["hypotheses"])
    assert manifest["stopReason"] == "diminishing_returns"
    assert "继续阅读" in adaptive_reading.report_note(manifest, True)[0]
    assert "Further reading" in adaptive_reading.report_note(manifest, False)[0]
    with pytest.raises(ResearchError, match="ANALYSIS_ADMISSION_CHANGED"):
        analysis_budget.build(
            plan,
            analysis.originals(run, state),
            selection=delivery_policy.ADAPTIVE,
            checkpoints=[*manifest["checkpoints"], {"capacity": 4, "outcomes": []}],
        )


def test_stop_when_independent_evidence_repeats_and_verify_old_rounds():
    run, state, plan = sample(12)
    first = deepcopy(state["analysisAdmission"])
    process(run, state, review_now=False)
    delivery_policy.advance(run, state)
    assert state["analysisAdmission"] == first
    with pytest.raises(ResearchError, match="REVIEW_INCOMPLETE"):
        evaluation.inputs(run, state)
    for row in analysis.claim_rows(run, state):
        review(run, state, row)
    with pytest.raises(ResearchError, match="ANALYSIS_INCOMPLETE"):
        evaluation.inputs(run, state)
    delivery_policy.advance(run, state)
    manifest = finish(run, state)
    assert 1 < len(manifest["rounds"]) < 5
    assert len(manifest["admittedKeys"]) < 8
    assert manifest["stopReason"] == "evidence_sufficient"
    assert analysis_budget.binding(
        manifest, first["admittedKeys"][0]
    ) == analysis_budget.binding(first)
    source = evaluation.inputs(run, state)
    evaluation_audit.verify_claims(source)
    state["pythonEvaluationScopes"] = saved_for(source, answered={"audience"})
    run.currentStage = "evaluating"
    prepared = evaluation.prepare(run, state, TARGET)
    compiled = commit_evaluation(run, state, prepared)
    value = json.loads(compiled.data)
    assert value["sufficiency"] == "insufficient"
    assert (
        evaluation.verify(value, plan, source["evidence"], expected_admission=manifest)
        == value
    )
    reporting.authorize(run, state, reporting.prepare(run, state, TARGET))


def test_tampering_stale_receipt_or_removed_original_is_rejected():
    run, state, plan = sample(4)
    manifest = finish(run, state)
    source = evaluation.inputs(run, state)
    changed = deepcopy(manifest)
    changed["rounds"][0]["keys"].reverse()
    changed["manifestHash"] = bound_hash(
        {k: v for k, v in changed.items() if k != "manifestHash"}
    )
    with pytest.raises(ResearchError, match="ANALYSIS_ADMISSION_CHANGED"):
        analysis_budget.verify(changed, plan, source["evidence"])
    with pytest.raises(ResearchError, match="ANALYSIS_ADMISSION_CHANGED"):
        analysis_budget.verify(manifest, plan, source["evidence"][1:])
    # Even a re-sealed last checkpoint must replay the original review outcomes.
    steps = deepcopy(manifest["checkpoints"])
    steps[-1]["outcomes"][0]["claimHash"] = "0" * 64
    source["analysisAdmission"] = analysis_budget.build(
        plan,
        source["evidence"],
        selection=delivery_policy.ADAPTIVE,
        checkpoints=steps,
    )
    with pytest.raises(ResearchError, match="ANALYSIS_ADMISSION_CHANGED"):
        evaluation_audit.verify_claims(source)
