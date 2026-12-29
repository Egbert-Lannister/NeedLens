import json
from copy import deepcopy

import pytest
from test_agent_actions import TARGET
from test_analysis_admission import admitted_run, extract_all
from test_investigation_evaluation import commit as commit_evaluation
from test_investigation_progress import saved_for

from need2code.core import models as m
from need2code.research import (
    analysis_budget,
    delivery_policy,
    evaluation,
    optional_failure,
    reporting,
)
from need2code.research.identity import bound_hash, stringify
from need2code.research.persistence import ResearchError

pytestmark = pytest.mark.django_db


def with_failure():
    run, state, plan = admitted_run(text="Researchers lose notes. " * 3000)
    state["deliveryPolicy"] = delivery_policy.initial(delivery_policy.V2_PROTOCOL)
    state["deliveryPolicy"]["closure"] = {"reason": "fixture_closed"}
    record = {
        "protocol": optional_failure.PROTOCOL,
        "runId": run.pk,
        "revision": 1,
        "logicalTaskKey": "a" * 64,
        "workHash": "b" * 64,
        "purpose": "agent_decision",
        "errorCode": "MODEL_INVALID_JSON",
        "attemptIds": ["synthetic-known-response"],
        "failedResponseHash": "c" * 64,
        "missionId": None,
        "missionStatusBefore": None,
        "missionVersionBefore": None,
        "missionSegmentBefore": None,
        "readToolCount": 0,
        "sourcePagesAtFailure": 1,
        "originalCountAtFailure": 1,
        "isolatedAt": "2026-11-29T00:00:00.000Z",
    }
    record["receiptHash"] = bound_hash(record)
    scope = optional_failure.scope(run.pk, 1)
    m.ResearchMemoryOperation.objects.create(
        userId=run.projectId.userId_id,
        scope=scope,
        key=record["logicalTaskKey"],
        requestHash=record["receiptHash"],
        result=stringify(record),
    )
    state["deliveryPolicy"]["optionalFailures"] = [
        {
            "scope": scope,
            "key": record["logicalTaskKey"],
            "receiptHash": record["receiptHash"],
        }
    ]
    state["deliveryPolicy"]["optionalFailureClosure"] = {
        "reason": "optional_planner_contract_failed",
        "receiptHash": record["receiptHash"],
    }
    state.pop("analysisAdmission")
    analysis_budget.freeze(run, state)
    run.researchState = stringify(state)
    run.save()
    return run, state, plan


def test_optional_failure_is_disclosed_only_after_all_real_analysis_and_reviews():
    run, state, plan = with_failure()
    with pytest.raises(ResearchError, match="ANALYSIS_INCOMPLETE"):
        evaluation.inputs(run, state)
    assert not m.ResearchSnapshot.objects.filter(runId=run).exists()
    extract_all(run, state, plan)
    run.currentStage = "evaluating"
    source = evaluation.inputs(run, state)
    state["pythonEvaluationScopes"] = saved_for(source, answered={"audience"})
    compiled = commit_evaluation(run, state, evaluation.prepare(run, state, TARGET))
    value = json.loads(compiled.data)
    assert value["optionalFailureReport"] == source["optionalFailureReport"]
    assert evaluation.verify(value, plan, source["evidence"]) == value
    work = reporting.prepare(run, state, TARGET)
    reporting.authorize(run, state, work)
    step = m.AgentStep.objects.create(
        runId=run,
        sequence=m.AgentStep.objects.filter(runId=run).count() + 1,
        stage="reporting",
        tool="report",
        input=stringify(work),
    )
    state["foregroundWork"] = {"stepId": step.pk}
    reporting.commit(run, state, None)
    snapshot = m.ResearchSnapshot.objects.get(runId=run)
    assert run.status == "awaiting_approval" and snapshot.approvedAt is None
    assert "Technical limitations during investigation" in snapshot.report
    assert (
        "MODEL_INVALID_JSON" in snapshot.report
        and "Exploration closed early" in snapshot.report
    )
    altered = deepcopy(value)
    altered.pop("optionalFailureReport")
    altered["compileHash"] = bound_hash(
        {key: item for key, item in altered.items() if key != "compileHash"}
    )
    with pytest.raises(ResearchError):
        evaluation.verify(altered, plan, source["evidence"])
    erased = deepcopy(value)
    erased.pop("optionalFailureReport")
    erased["inputSnapshot"].pop("optionalFailureReport")
    erased["inputHash"] = bound_hash(erased["inputSnapshot"])
    erased["reviews"]["inputHash"] = erased["inputHash"]
    erased["compileHash"] = bound_hash(
        {key: item for key, item in erased.items() if key != "compileHash"}
    )
    with pytest.raises(ResearchError, match="EVALUATION_OPTIONAL_FAILURE_CHANGED"):
        evaluation.verify(erased, plan, source["evidence"])


def test_missing_receipt_is_reported_as_a_conflict():
    run, state, _ = with_failure()
    m.ResearchMemoryOperation.objects.filter(
        scope=optional_failure.scope(run.pk, 1)
    ).delete()
    with pytest.raises(
        ResearchError, match="OPTIONAL_FAILURE_RECEIPT_CHANGED"
    ) as error:
        optional_failure.report(run, state)
    assert error.value.status == 409


def test_changed_optional_failure_receipt_cannot_enter_evaluation():
    run, state, plan = with_failure()
    extract_all(run, state, plan)
    row = m.ResearchMemoryOperation.objects.get(scope=optional_failure.scope(run.pk, 1))
    changed = json.loads(row.result)
    changed["errorCode"] = "invented"
    row.result = stringify(changed)
    row.save()
    with pytest.raises(ResearchError, match="OPTIONAL_FAILURE_RECEIPT_CHANGED"):
        evaluation.inputs(run, state)
    assert not m.ResearchSnapshot.objects.filter(runId=run).exists()


def test_closed_draft_keeps_open_gaps_and_rejects_r5_collection_proposal():
    run, state, plan = with_failure()
    extract_all(run, state, plan, empty=True)
    run.currentStage = "evaluating"
    work = evaluation.prepare(run, state, TARGET)
    context = work["context"]
    draft = saved_for(context["inputs"])["scopes"][0]["draft"]
    draft["needsPublicEvidence"] = True
    assert evaluation.validate(stringify(draft), context) == draft
    # One verbatim task from the four rejected in the R5 habit evaluation.
    draft["suggestedTasks"] = [
        {
            "sourceId": "web",
            "action": "discover",
            "query": 'English habit tracker "quit" OR "abandoned" streak guilt friction public discussion',
            "focus": "Find public English-language self-reports of abandonment reasons and differentiated low-guilt/low-friction demand; do not infer payment or actual retention from posts.",
        }
    ]
    with pytest.raises(ResearchError, match="INVALID_EVALUATION_OUTPUT") as rejected:
        evaluation.validate(stringify(draft), context)
    assert rejected.value.status == 422
    old_context = deepcopy(context)
    del old_context["inputs"]["analysisAdmission"]["optionalFailureReport"]
    with pytest.raises(ResearchError, match="INVALID_PLAN") as historical:
        evaluation.validate(stringify(draft), old_context)
    assert historical.value.status == 400
    draft["suggestedTasks"] = []
    draft["judgments"][0]["status"] = "answered"
    with pytest.raises(ResearchError, match="EVALUATION_UNGROUNDED_ANSWER"):
        evaluation.validate(stringify(draft), context)


def test_zero_claim_current_report_uses_frozen_admission_despite_full_rehash():
    run, state, plan = with_failure()
    extract_all(run, state, plan, empty=True)
    run.currentStage = "evaluating"
    source = evaluation.inputs(run, state)
    state["pythonEvaluationScopes"] = saved_for(source)
    row = commit_evaluation(run, state, evaluation.prepare(run, state, TARGET))
    value = json.loads(row.data)
    altered = value["inputSnapshot"]
    assert altered["claims"] == []
    altered.pop("optionalFailureReport")
    value.pop("optionalFailureReport")
    manifest = altered["analysisAdmission"]
    manifest.pop("optionalFailureReport")
    manifest.pop("manifestHash")
    manifest["manifestHash"] = bound_hash(manifest)
    value["analysisCoverage"] = manifest
    value["reviews"]["inputHash"] = value["inputHash"] = bound_hash(altered)
    value.pop("compileHash")
    value["compileHash"] = bound_hash(value)
    row.data = stringify(value)
    row.save(update_fields=["data"])
    with pytest.raises(ResearchError, match="EVALUATION_ADMISSION_CHANGED"):
        reporting.prepare(run, state, TARGET)
    assert not m.ResearchSnapshot.objects.filter(runId=run).exists()
