"""New progress is frozen and atomic; old evaluation work keeps its policy."""

import json
import uuid
from copy import deepcopy

import pytest
from django.db import transaction
from test_agent_actions import TARGET
from test_agent_observation import material
from test_investigation_progress import finish_analysis, fixture, measure, saved_for

from need2code.compat import iso_milliseconds, utf16_length
from need2code.core import models as m
from need2code.research import (
    agent_policy,
    evaluation,
    investigation_progress,
    revisions,
)
from need2code.research.identity import bound_hash, stringify
from need2code.research.persistence import ResearchError

pytestmark = pytest.mark.django_db


def enabled_fixture(**kwargs):
    run, state, plan, original = fixture(**kwargs)
    state.update(agent_policy.initial_state({"orchestration_mode": "agent"}))
    run.currentStage = "evaluating"
    run.researchState = stringify(state)
    run.save()
    return run, state, plan, original


def seal(run, state, *, answered=(), suggest=False, marked=True):
    source = evaluation.inputs(run, state)
    saved = saved_for(source, answered=answered)
    if suggest:
        for entry in saved["scopes"]:
            entry["draft"]["suggestedTasks"] = [
                {
                    "id": f"followup-{state['round']}-{entry['scope']['hypothesis']['id']}",
                    "kind": "discover",
                    "sourceId": "hackernews",
                    "query": f"Find original feedback round {state['round']}",
                    "language": "en",
                    "hypothesisIds": [entry["scope"]["hypothesis"]["id"]],
                    "rationale": "Investigate an unresolved evidence gap",
                }
            ]
    state["pythonEvaluationScopes"] = saved
    work = evaluation.prepare(run, state, TARGET)
    assert work["context"]["phase"] == "compile"
    if not marked:
        work["context"].pop("investigation", None)
    return work


def commit(run, state, work):
    with transaction.atomic():
        evaluation.authorize(run, state, work)
        step = m.AgentStep.objects.create(
            runId=run,
            sequence=m.AgentStep.objects.filter(runId=run).count() + 1,
            stage="evaluating",
            tool="synthetic-compile",
            input=stringify(work),
        )
        state["foregroundWork"] = {"stepId": step.pk}
        evaluation.commit(run, state, {})
        state.pop("foregroundWork")
        run.researchState = stringify(state)
        run.save()
    return m.ResearchEvaluation.objects.filter(runId=run).latest("round")


def test_new_prepare_freezes_progress_policy_and_prior_hash():
    run, state, _, _ = enabled_fixture()
    prepared = evaluation.prepare(run, state, TARGET)
    assert prepared["context"]["phase"] == "draft"
    assert prepared["context"]["investigation"] == {
        "protocol": agent_policy.INVESTIGATION_PROTOCOL,
        "priorProgressHash": bound_hash(None),
    }
    evaluation.authorize(run, state, prepared)
    state["investigationProgress"] = {"tampered": True}
    with pytest.raises(ResearchError, match="INVESTIGATION_PROGRESS_CHANGED"):
        evaluation.authorize(run, state, prepared)


def test_saved_policy_cannot_disappear_during_resume():
    run, state, _, _ = enabled_fixture()
    prepared = evaluation.prepare(run, state, TARGET)
    state["agentControl"].pop("strategy")
    state["agentControl"].pop("cycle", None)
    with pytest.raises(ResearchError, match="INVESTIGATION_PROGRESS_CHANGED"):
        evaluation.authorize(run, state, prepared)


def test_old_frozen_work_does_not_acquire_new_stop_policy():
    run, state, _, _ = enabled_fixture()
    state["agentControl"].pop("strategy")
    state["agentControl"].pop("cycle", None)
    work = seal(run, state)
    assert "investigation" not in work["context"]
    state["agentControl"]["strategy"] = agent_policy.INVESTIGATION_PROTOCOL
    before_approval = run.approvalStatus
    row = commit(run, state, work)
    value = json.loads(row.data)
    assert "investigationProgress" not in value
    assert "investigationProgress" not in state
    assert row.newEvidenceCount == 1 and state["noProgressRounds"] == 0
    assert run.approvalStatus == before_approval


def test_new_compile_keeps_page_metric_and_seals_verified_progress_separately():
    run, state, plan, _ = enabled_fixture()
    approval_status = run.approvalStatus
    row = commit(run, state, seal(run, state, answered={"audience"}))
    value = json.loads(row.data)
    progress = value["investigationProgress"]
    assert row.newEvidenceCount == 1 and state["lastEvidenceCount"] == 1
    assert progress == state["investigationProgress"]
    assert progress["ownerId"] == run.projectId.userId_id
    assert progress["runId"] == run.pk and progress["revision"] == 1
    assert progress["madeProgress"] and state["noProgressRounds"] == 0
    assert evaluation.verify(value, plan, value["inputSnapshot"]["evidence"]) == value
    assert run.status == "running" and run.currentStage == "reporting"
    assert run.approvalStatus == approval_status
    assert not m.ResearchUsage.objects.filter(runId=run).exists()
    assert not m.ResearchMemoryOperation.objects.filter(
        scope__startswith=f"research-model:v1:{run.pk}:"
    ).exists()


def test_new_documents_without_core_gain_stop_followups_after_two_rounds():
    run, state, _, _ = enabled_fixture(optional=True, hypotheses=["h2"])
    first = commit(run, state, seal(run, state, suggest=True))
    assert first.newEvidenceCount == 1 and state["noProgressRounds"] == 1
    assert state["round"] == 2 and run.currentStage == "executing"
    task_count = m.ResearchTask.objects.filter(runId=run).count()
    new_id = material(
        run,
        marker="more-optional",
        text="Some synthetic researchers lose notes again. Other synthetic researchers do not lose notes.",
    )
    m.ResearchEvidence.objects.filter(pk=new_id).update(hypothesisIds=stringify(["h2"]))
    run.currentStage = "analyzing"
    finish_analysis(run, state, ("support", "oppose"))
    run.currentStage = "evaluating"
    second = commit(run, state, seal(run, state, suggest=True))
    assert second.newEvidenceCount == 1 and state["lastEvidenceCount"] == 2
    assert not state["investigationProgress"]["madeProgress"]
    assert state["noProgressRounds"] == 2
    assert state["stopReason"] == "no_verified_progress"
    assert run.currentStage == "reporting" and state["round"] == 2
    assert m.ResearchTask.objects.filter(runId=run).count() == task_count


def test_rephrased_core_pages_do_not_reset_stop_counter():
    run, state, _, _ = enabled_fixture()
    commit(run, state, seal(run, state, suggest=True))
    for index in (2, 3):
        assert state["round"] == index
        material(
            run,
            marker=f"rewrite-{index}",
            text=f"Some synthetic researchers lose notes on day {index}. Other synthetic researchers do not lose notes.",
        )
        run.currentStage = "analyzing"
        finish_analysis(run, state, ("support", "oppose"))
        run.currentStage = "evaluating"
        row = commit(run, state, seal(run, state, suggest=True))
        assert row.newEvidenceCount == 1
        assert state["noProgressRounds"] == index - 1
    assert state["stopReason"] == "no_verified_progress"
    assert run.currentStage == "reporting"


@pytest.mark.parametrize("corrupt", ["marker", "owner", "review"])
def test_failure_rolls_back_gap_writes_and_evaluation_atomically(corrupt):
    run, state, _, _ = enabled_fixture()
    work = seal(run, state, answered={"audience"})
    before = list(
        m.ResearchGapV3.objects.filter(runId=run.pk)
        .order_by("gapKey")
        .values("status", "data")
    )
    if corrupt == "marker":
        work["context"]["investigation"]["priorProgressHash"] = "f" * 64
    elif corrupt == "owner":
        old, _, _ = measure(run, state)
        old["ownerId"] = "wrong-owner"
        old["checkpointHash"] = bound_hash(
            {key: value for key, value in old.items() if key != "checkpointHash"}
        )
        state["investigationProgress"] = old
        work["context"]["investigation"]["priorProgressHash"] = bound_hash(old)
    else:
        state["pythonEvaluationScopes"]["scopes"][0]["review"]["judgments"][0][
            "witnesses"
        ] = []
        work["context"]["priorScopesHash"] = bound_hash(state["pythonEvaluationScopes"])
    with pytest.raises(ResearchError), transaction.atomic():
        evaluation.compile_result(
            run,
            state,
            work["context"]["inputs"],
            state["pythonEvaluationScopes"],
            investigation=work["context"]["investigation"],
        )
    after = list(
        m.ResearchGapV3.objects.filter(runId=run.pk)
        .order_by("gapKey")
        .values("status", "data")
    )
    assert before == after
    assert not m.ResearchEvaluation.objects.filter(runId=run).exists()
    assert not m.ResearchUsage.objects.filter(runId=run).exists()


def test_direct_feedback_gate_stays_required_for_sufficiency():
    run, state, _, _ = enabled_fixture(direct=True)
    row = commit(
        run,
        state,
        seal(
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
        ),
    )
    value = json.loads(row.data)
    assert value["sufficiency"] == "insufficient"
    assert all(item["sufficiency"] == "insufficient" for item in value["scopes"])
    assert all(
        item["kind"] != "answered_gap"
        for item in value["investigationProgress"]["milestones"]
    )


def test_explicit_revision_resets_progress_and_still_requires_new_plan():
    run, state, _, _ = enabled_fixture()
    row = commit(run, state, seal(run, state))
    archived = row.data
    state["agentControl"]["pendingAction"] = None
    run.status, run.researchState = "paused", stringify(state)
    run.save()
    body = {
        "expectedRevision": 1,
        "expectedUpdatedAt": iso_milliseconds(run.updatedAt),
        "idempotencyKey": uuid.uuid4().hex,
        "research_again": True,
    }
    revisions.replan(run.projectId.userId_id, run.projectId_id, run.pk, body)
    run.refresh_from_db()
    current = json.loads(run.researchState)
    assert current["revision"] == 2 and current["round"] == 1
    assert current["noProgressRounds"] == 0 and current["lastEvidenceCount"] == 0
    assert "investigationProgress" not in current
    assert current["agentControl"]["strategy"] == agent_policy.INVESTIGATION_PROTOCOL
    assert run.currentStage == "planning" and run.approvalStatus == "not_requested"
    assert not m.ResearchPlan.objects.filter(
        runId=run, revision=2, approvedAt__isnull=False
    ).exists()
    row.refresh_from_db()
    assert row.data == archived
    with pytest.raises(ResearchError):
        investigation_progress.checked(
            json.loads(archived)["investigationProgress"],
            owner_id=run.projectId.userId_id,
            run_id=run.pk,
            revision=2,
            plan=json.loads(archived)["inputSnapshot"]["plan"],
        )


def test_revision_owner_boundary_keeps_progress_and_history_unchanged():
    run, state, _, _ = enabled_fixture()
    row = commit(run, state, seal(run, state))
    original = deepcopy(state["investigationProgress"])
    run.status = "paused"
    run.save()
    stranger = m.User.objects.create(email=f"stranger-{uuid.uuid4().hex}@example.test")
    body = {
        "expectedRevision": 1,
        "expectedUpdatedAt": iso_milliseconds(run.updatedAt),
        "idempotencyKey": uuid.uuid4().hex,
        "research_again": True,
    }
    with pytest.raises(ResearchError, match="NOT_FOUND"):
        revisions.replan(stranger.pk, run.projectId_id, run.pk, body)
    run.refresh_from_db()
    assert json.loads(run.researchState)["investigationProgress"] == original
    assert m.ResearchEvaluation.objects.get(pk=row.pk).data == row.data


def _review_case(quote, citation_start, citation_end, witness):
    gaps = [{"id": f"gap-{index}"} for index in range(7)]
    context = {
        "phase": "review",
        "gaps": gaps,
        "available": [
            {
                "ref": "observation-1",
                "role": "support",
                "citation": {
                    "quote": quote,
                    "start": citation_start,
                    "end": citation_end,
                },
            }
        ],
        "draft": {
            "judgments": [
                {
                    "gapId": gap["id"],
                    "status": "open",
                    "observationRefs": ["observation-1"] if index == 0 else [],
                }
                for index, gap in enumerate(gaps)
            ]
        },
    }
    raw = json.dumps(
        {
            "judgments": [
                {
                    "gapId": gap["id"],
                    "verdict": "uncertain",
                    "witnesses": [witness] if index == 0 else [],
                    "reason": "Checked the registered quotation.",
                }
                for index, gap in enumerate(gaps)
            ],
            "omissionsAccepted": True,
            "decisionAccepted": True,
            "reason": "Checked the registered quotation.",
        }
    )
    return context, raw


def test_document_coordinates_for_a_whole_quote_become_quote_coordinates():
    quote = "Unread Pocket articles pile up."
    context, raw = _review_case(
        quote,
        2214,
        2214 + utf16_length(quote),
        {
            "ref": "observation-1",
            "start": 2214,
            "end": 2214 + utf16_length(quote),
            "text": quote,
        },
    )
    result = evaluation.validate(raw, context)
    assert result["judgments"][0]["witnesses"] == [
        {
            "ref": "observation-1",
            "start": 0,
            "end": utf16_length(quote),
            "text": quote,
        }
    ]


def test_quote_relative_witness_keeps_its_coordinates():
    quote = "Unread Pocket articles pile up."
    witness = {"ref": "observation-1", "start": 0, "end": 6, "text": "Unread"}
    context, raw = _review_case(quote, 2214, 2214 + utf16_length(quote), witness)
    result = evaluation.validate(raw, context)
    assert result["judgments"][0]["witnesses"] == [witness]


def test_witness_outside_the_quote_and_its_document_span_is_rejected():
    quote = "Unread Pocket articles pile up."
    span = utf16_length(quote)
    outside = {
        "ref": "observation-1",
        "start": 2214,
        "end": 2214 + span + 1,
        "text": quote,
    }
    changed = {
        "ref": "observation-1",
        "start": 2214,
        "end": 2214 + span,
        "text": "A different sentence.",
    }
    for witness in (outside, changed):
        context, raw = _review_case(quote, 2214, 2214 + span, witness)
        with pytest.raises(ResearchError, match="QUOTE_LOCATOR_MISMATCH"):
            evaluation.validate(raw, context)


def _draft_plan():
    return {
        "objective": "Learn whether an unread backlog is painful",
        "targetUsers": "Knowledge workers",
        "markets": [
            {"language": "en", "priority": 1},
            {"language": "zh", "priority": 2},
        ],
        "hypotheses": [
            {
                "id": "H1",
                "question": "Is the unread backlog recurring friction?",
                "importance": "core",
                "requiresDirectFeedback": False,
            }
        ],
        "sourceIds": ["hackernews"],
        "tasks": [],
        "assumptions": [],
    }


def _draft_case(tasks):
    gaps = [{"id": f"gap-{index}", "kind": "pain_intensity"} for index in range(7)]
    context = {
        "phase": "draft",
        "gaps": gaps,
        "available": [],
        "scope": {"hypothesis": {"id": "H1"}, "market": {"language": "en"}},
        "inputs": {"plan": _draft_plan(), "evidence": []},
    }
    raw = json.dumps(
        {
            "judgments": [
                {
                    "gapId": gap["id"],
                    "status": "open",
                    "observationRefs": [],
                }
                for gap in gaps
            ],
            "consideredRefs": [],
            "omitted": [],
            "opportunity": "unknown",
            "optionId": "",
            "needsPublicEvidence": True,
            "needsUserEvidence": True,
            "suggestedTasks": tasks,
        }
    )
    return context, raw


def test_discover_task_key_becomes_a_task_for_the_draft_hypothesis():
    query = "instapaper premium subscription price"
    context, raw = _draft_case(
        [
            {
                "sourceId": "hackernews",
                "taskKey": json.dumps(["discover", "hackernews", "en", "", query]),
                "purpose": "Find public evidence on paid read-later alternatives.",
            }
        ]
    )
    result = evaluation.validate(raw, context)
    task = result["suggestedTasks"][0]
    assert task["kind"] == "discover"
    assert task["sourceId"] == "hackernews"
    assert task["language"] == "en"
    assert task["query"] == query
    assert task["hypothesisIds"] == ["H1"]
    assert task["rationale"] == "Find public evidence on paid read-later alternatives."
    assert "region" not in task
    assert task["id"]


def test_complete_suggested_task_keeps_its_fields():
    original = {
        "id": "followup-h1",
        "kind": "discover",
        "sourceId": "hackernews",
        "query": "Find original feedback",
        "language": "en",
        "hypothesisIds": ["H1"],
        "rationale": "Investigate an unresolved evidence gap",
    }
    context, raw = _draft_case([original])
    result = evaluation.validate(raw, context)
    assert result["suggestedTasks"] == [original]


def test_task_key_outside_the_approved_source_stays_invalid():
    context, raw = _draft_case(
        [
            {
                "sourceId": "reddit",
                "taskKey": json.dumps(
                    ["discover", "reddit", "en", "", "paid read later"]
                ),
                "purpose": "Search a source this plan did not approve.",
            }
        ]
    )
    with pytest.raises(ResearchError, match="INVALID_PLAN"):
        evaluation.validate(raw, context)


def test_scope_coverage_ignores_completion_order():
    from need2code.research.evaluation_audit import scope_coverage

    first = {"hypothesis": {"id": "H1"}, "market": {"language": "zh", "priority": 1}}
    second = {"hypothesis": {"id": "H1"}, "market": {"language": "en", "priority": 1}}
    scope_coverage([second, first], [first, second])
    with pytest.raises(ResearchError, match="EVALUATION_SCOPE_COVERAGE"):
        scope_coverage([first], [first, second])


def test_schema_discover_task_without_an_id_is_completed():
    query = "稍后读 积压 付费 提醒"
    context, raw = _draft_case(
        [
            {
                "kind": "discover",
                "sourceId": "hackernews",
                "query": query,
                "language": "zh",
                "hypothesisIds": ["H9"],
                "rationale": "Look for Chinese evidence of a paid review habit.",
            }
        ]
    )
    context["scope"]["market"] = {"language": "zh"}
    result = evaluation.validate(raw, context)
    task = result["suggestedTasks"][0]
    assert task["language"] == "zh"
    assert task["query"] == query
    assert task["hypothesisIds"] == ["H1"]
    assert task["id"]


def test_draft_schema_names_the_suggested_task_fields():
    schema = evaluation.DraftSchema.model_json_schema()
    required = set(schema["$defs"]["SuggestedTask"]["required"])
    assert {
        "kind",
        "sourceId",
        "query",
        "language",
        "hypothesisIds",
        "rationale",
    } <= required


def _gap_review(status, observation_refs, verdict, witnesses):
    quote = "Unread Pocket articles pile up."
    gaps = [{"id": f"gap-{index}"} for index in range(7)]
    context = {
        "phase": "review",
        "gaps": gaps,
        "available": [
            {
                "ref": "observation-1",
                "role": "support",
                "citation": {"quote": quote, "start": 0, "end": utf16_length(quote)},
            }
        ],
        "draft": {
            "judgments": [
                {
                    "gapId": gap["id"],
                    "status": status if index == 0 else "open",
                    "observationRefs": observation_refs if index == 0 else [],
                }
                for index, gap in enumerate(gaps)
            ]
        },
    }
    raw = json.dumps(
        {
            "judgments": [
                {
                    "gapId": gap["id"],
                    "verdict": verdict if index == 0 else "uncertain",
                    "witnesses": witnesses if index == 0 else [],
                    "reason": "Checked the registered quotation.",
                }
                for index, gap in enumerate(gaps)
            ],
            "omissionsAccepted": True,
            "decisionAccepted": True,
            "reason": "Checked the registered quotation.",
        }
    )
    return context, raw


def test_passed_user_required_gap_drops_a_witness_from_another_gap():
    context, raw = _gap_review(
        "user_required",
        [],
        "passed",
        [
            {
                "ref": "observation-1",
                "start": 0,
                "end": 6,
                "text": "Unread",
            }
        ],
    )
    result = evaluation.validate(raw, context)
    assert result["judgments"][0]["verdict"] == "passed"
    assert result["judgments"][0]["witnesses"] == []


def test_user_required_gap_with_observations_rejects_an_extra_witness():
    quote = "Unread Pocket articles pile up."
    context, raw = _gap_review(
        "user_required",
        ["observation-1"],
        "passed",
        [
            {
                "ref": "observation-1",
                "start": 0,
                "end": utf16_length(quote),
                "text": quote,
            },
            {"ref": "other-gap", "start": 0, "end": 6, "text": "Unread"},
        ],
    )
    with pytest.raises(ResearchError, match="UNREGISTERED_REVIEW_WITNESS"):
        evaluation.validate(raw, context)


def test_answered_gap_rejects_an_unregistered_witness():
    context, raw = _gap_review(
        "answered",
        ["observation-1"],
        "passed",
        [{"ref": "other-gap", "start": 0, "end": 6, "text": "Unread"}],
    )
    with pytest.raises(ResearchError, match="UNREGISTERED_REVIEW_WITNESS"):
        evaluation.validate(raw, context)
