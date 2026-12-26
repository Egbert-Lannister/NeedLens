"""Finite sampling still requires every admitted analysis and review receipt."""

import json
from copy import deepcopy

import pytest
from django.db import transaction
from test_agent_actions import TARGET, create_run
from test_agent_observation import commit_analysis, material, review
from test_investigation_evaluation import commit as commit_evaluation
from test_investigation_progress import saved_for

from need2code.core import models as m
from need2code.research import (
    agent_actions,
    agent_policy,
    analysis,
    analysis_budget,
    delivery_policy,
    evaluation,
    evaluation_audit,
    reporting,
)
from need2code.research.identity import bound_hash, stringify
from need2code.research.persistence import ResearchError

pytestmark = pytest.mark.django_db


def test_new_analysis_selection_covers_originals_and_recognizes_han_tokens():
    run, state, plan = admitted_run(closed=False)
    for index, text in enumerate(["前台", "登记", "晚班", "申请", "门店退款遗漏"]):
        material(run, text=text, marker=str(index))
    originals = analysis.originals(run, state)
    for hypothesis in plan["hypotheses"]:
        hypothesis["question"] = "退款遗漏是否减少？"
    legacy = analysis_budget.build(plan, originals)
    assert "selection" not in legacy
    analysis_budget.verify(legacy, plan, originals)
    selected = analysis_budget.build(
        plan, originals, selection=analysis_budget.COVERAGE_SELECTION
    )
    analysis_budget.verify(selected, plan, originals)
    order = {unit["key"]: unit["evidenceId"] for unit in selected["units"]}
    reads = [order[k] for k in selected["admittedKeys"]]
    assert reads[0] == next(item["id"] for item in originals if "退款" in item["text"])
    assert len(set(reads[:5])) == 5
    assert len(reads) == len(legacy["admittedKeys"]) == analysis_budget.MAX_UNITS
    selected.pop("selection")
    with pytest.raises(ResearchError, match="ANALYSIS_ADMISSION_CHANGED"):
        analysis_budget.verify(selected, plan, originals)


def admitted_run(*, text=None, closed=True):
    run, state, plan = create_run("executing", tasks=False)
    state.update(agent_policy.initial_state({"orchestration_mode": "agent"}))
    state["deliveryPolicy"] = delivery_policy.initial()
    if text is not None:
        material(run, text=text)
    if closed:
        state["deliveryPolicy"]["closure"] = {"reason": "synthetic_budget_boundary"}
        analysis_budget.freeze(run, state)
    run.researchState = stringify(state)
    run.save()
    return run, state, plan


def extract_all(run, state, plan, *, empty=False, alternate=False):
    units = list(analysis.works(run, state, plan, analysis.originals(run, state)))
    counts = {}
    for unit in units:
        hypothesis = unit["hypothesis"]["id"]
        counts[hypothesis] = counts.get(hypothesis, 0) + 1
        role = "oppose" if alternate and counts[hypothesis] % 2 == 0 else "support"
        prepared = analysis.prepare(
            run, state, TARGET, selection={"kind": "analyze", "ref": unit["key"]}
        )
        value = {
            "claims": []
            if empty
            else [
                {
                    "semanticKey": role,
                    "statement": "Some synthetic researchers lose notes."
                    if role == "support"
                    else "Other synthetic researchers do not lose notes.",
                    "stance": role,
                    "passageRefs": [unit["passages"][0]["ref"]],
                    "limitations": [
                        "Bounded synthetic passage; other windows can contain counterevidence."
                    ],
                    "relation": "new",
                }
            ],
            "reviewedPassageRefs": [item["ref"] for item in unit["passages"]],
        }
        with transaction.atomic():
            analysis.authorize(run, state, prepared)
            commit_analysis(run, state, prepared, value)
    for row in analysis.claim_rows(run, state):
        review(run, state, row)
    return units


@pytest.mark.parametrize(
    "protocol", [delivery_policy.V4_PROTOCOL, delivery_policy.V5_PROTOCOL]
)
def test_admission_binds_delivery_contract_and_rejects_downgrade(protocol):
    run, state, plan = admitted_run(closed=False)
    state["deliveryPolicy"] = delivery_policy.initial(protocol)
    state["deliveryPolicy"]["closure"] = {"reason": "synthetic_budget_boundary"}
    sealed = analysis_budget.freeze(run, state)
    assert analysis_budget.binding(sealed)["deliveryContract"] == protocol
    state["analysisAdmission"] = analysis_budget.build(
        plan,
        analysis.originals(run, state),
        optional_failure_report=sealed["optionalFailureReport"],
        delivery_contract=delivery_policy.V4_PROTOCOL
        if protocol == delivery_policy.V5_PROTOCOL
        else None,
    )
    with pytest.raises(ResearchError, match="ANALYSIS_ADMISSION_CHANGED"):
        analysis_budget.freeze(run, state)


def test_admission_is_frozen_core_balanced_and_retains_unread_units():
    run, state, plan = admitted_run(text="Researchers lose notes. " * 3000)
    manifest = state["analysisAdmission"]
    assert manifest["totalUnits"] > 8
    assert len(manifest["admittedKeys"]) == 8
    assert manifest["omittedUnits"] == manifest["totalUnits"] - 8
    assert {unit["hypothesisId"] for unit in manifest["units"] if unit["admitted"]} == {
        "h1",
        "h2",
    }
    assert all(item["unreadUnits"] > 0 for item in manifest["scopes"])
    assert analysis_budget.freeze(run, state) == manifest
    changed = deepcopy(manifest)
    changed["admittedKeys"] = changed["admittedKeys"][:-1]
    changed["manifestHash"] = bound_hash(
        {k: v for k, v in changed.items() if k != "manifestHash"}
    )
    with pytest.raises(ResearchError, match="ANALYSIS_ADMISSION_CHANGED"):
        analysis_budget.verify(changed, plan, analysis.originals(run, state))


def test_exploration_does_not_prepare_analysis_before_admission():
    run, state, plan = admitted_run(text="Researchers lose notes.", closed=False)
    assert list(analysis.works(run, state, plan, analysis.originals(run, state))) == []
    assert agent_actions._analysis_candidates(run, state, []) == []
    with pytest.raises(ResearchError, match="ANALYSIS_ADMISSION_NOT_CLOSED"):
        analysis_budget.freeze(run, state)


def test_one_claim_schema_rejects_instead_of_clipping_and_old_schema_survives():
    run, state, _plan = admitted_run(text="Researchers lose notes.")
    prepared = analysis.prepare(run, state, TARGET)
    unit = prepared["context"]["work"]
    claim = {
        "semanticKey": "one",
        "statement": "Researchers lose notes.",
        "stance": "support",
        "passageRefs": [unit["passages"][0]["ref"]],
        "limitations": [],
        "relation": "new",
    }
    value = {
        "claims": [claim, {**claim, "semanticKey": "two"}],
        "reviewedPassageRefs": [p["ref"] for p in unit["passages"]],
    }
    with pytest.raises(ResearchError, match="INVALID_ANALYSIS_OUTPUT"):
        analysis.validate(stringify(value), prepared["context"])
    old = {
        key: value
        for key, value in prepared["context"].items()
        if key not in {"analysisAdmission", "domainResponseRepair"}
    }
    assert len(analysis.validate(stringify(value), old)["claims"]) == 2
    assert '"maxItems":1' in prepared["request"]["messages"][0]["content"]


def test_source_identity_change_rejects_frozen_admission_without_reselection():
    run, state, _plan = admitted_run(text="Researchers lose notes.")
    original_manifest = deepcopy(state["analysisAdmission"])
    row = m.ResearchEvidence.objects.get(runId=run)
    row.hypothesisIds = stringify(["h1"])
    row.save(update_fields=["hypothesisIds"])
    with pytest.raises(ResearchError, match="ANALYSIS_ADMISSION_CHANGED"):
        analysis_budget.freeze(run, state)
    assert state["analysisAdmission"] == original_manifest


def test_missing_admitted_work_and_review_cannot_be_bypassed():
    run, state, plan = admitted_run(text="Researchers lose notes. " * 3000)
    with pytest.raises(ResearchError, match="ANALYSIS_INCOMPLETE"):
        evaluation.inputs(run, state)
    unit = next(analysis.works(run, state, plan, analysis.originals(run, state)))
    m.ResearchProcessedEvidenceV3.objects.create(
        runId=run.pk, revision=1, evidenceId=unit["key"]
    )
    with pytest.raises(ResearchError, match="ANALYSIS_INCOMPLETE"):
        evaluation.inputs(run, state)


@pytest.mark.parametrize("empty", [False, True])
def test_all_admitted_work_reaches_real_verified_insufficient_snapshot(empty):
    run, state, plan = admitted_run(text="Researchers lose notes. " * 3000)
    units = extract_all(run, state, plan, empty=empty)
    assert len(units) == 8
    run.currentStage = "evaluating"
    source = evaluation.inputs(run, state)
    evaluation_audit.verify_claims(source)
    state["pythonEvaluationScopes"] = saved_for(source, answered={"audience"})
    prepared = evaluation.prepare(run, state, TARGET)
    assert prepared["context"]["phase"] == "compile"
    compiled = commit_evaluation(run, state, prepared)
    value = json.loads(compiled.data)
    assert run.currentStage == "reporting"
    assert value["sufficiency"] == "insufficient"
    assert value["analysisCoverage"] == state["analysisAdmission"]
    assert evaluation.verify(value, plan, source["evidence"]) == value
    report_work = reporting.prepare(run, state, TARGET)
    reporting.authorize(run, state, report_work)
    step = m.AgentStep.objects.create(
        runId=run,
        sequence=m.AgentStep.objects.filter(runId=run).count() + 1,
        stage="reporting",
        tool="report",
        input=stringify(report_work),
    )
    state["foregroundWork"] = {"stepId": step.pk}
    reporting.commit(run, state, None)
    assert run.status == "awaiting_approval"
    snapshot = m.ResearchSnapshot.objects.get(runId=run)
    assert "insufficient" in snapshot.report
    assert json.loads(snapshot.evaluation)["analysisCoverage"]["omittedUnits"] > 0


def test_old_no_profile_keeps_all_work_and_frozen_identity():
    run, state, plan = create_run("analyzing", tasks=False)
    material(run, text="Researchers lose notes. " * 3000)
    originals = analysis.originals(run, state)
    assert list(analysis.works(run, state, plan, originals)) == list(
        analysis.all_works(plan, originals)
    )
    assert len(list(analysis.works(run, state, plan, originals))) > 8
    assert "analysisAdmission" not in analysis.prepare(run, state, TARGET)["context"]


def test_unread_coverage_remains_insufficient_even_if_every_gap_has_reviewed_witnesses():
    run, state, plan = admitted_run(
        text=(
            "Some synthetic researchers lose notes. Other synthetic researchers do not lose notes. "
            * 1000
        )
    )
    extract_all(run, state, plan, alternate=True)
    run.currentStage = "evaluating"
    source = evaluation.inputs(run, state)
    state["pythonEvaluationScopes"] = saved_for(
        source,
        answered={
            "audience",
            "pain_intensity",
            "counterevidence",
            "alternatives",
            "switching_cost",
            "market_difference",
            "payment_behavior",
        },
    )
    row = commit_evaluation(run, state, evaluation.prepare(run, state, TARGET))
    value = json.loads(row.data)
    assert all(gap["status"] == "answered" for gap in value["gaps"])
    assert all(scope["sufficiency"] == "insufficient" for scope in value["scopes"])
    assert evaluation.verify(value, plan, source["evidence"]) == value
    corrupt = deepcopy(value)
    corrupt["sufficiency"] = "sufficient"
    corrupt["compileHash"] = bound_hash(
        {key: item for key, item in corrupt.items() if key != "compileHash"}
    )
    with pytest.raises(ResearchError, match="EVALUATION_DERIVATION_CHANGED"):
        evaluation.verify(corrupt, plan, source["evidence"])


def test_unreviewed_claims_and_changed_admission_cannot_enter_evaluation():
    run, state, plan = admitted_run(text="Researchers lose notes.")
    extract_all(run, state, plan)
    source = evaluation.inputs(run, state)
    row = analysis.claim_rows(run, state)[0]
    claim = json.loads(row.data)
    claim.pop("quoteFidelity")
    row.data = stringify(claim)
    row.save(update_fields=["data"])
    with pytest.raises(ResearchError, match="REVIEW_INCOMPLETE"):
        evaluation.inputs(run, state)
    source["analysisAdmission"] = deepcopy(source["analysisAdmission"])
    source["analysisAdmission"]["omittedUnits"] += 1
    with pytest.raises(ResearchError, match="ANALYSIS_ADMISSION_CHANGED"):
        evaluation_audit.verify_claims(source)
