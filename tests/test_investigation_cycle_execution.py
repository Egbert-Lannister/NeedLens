"""Full interleaved foreground execution and changed-original retirement."""

import json

import pytest
from django.db import transaction
from test_agent_actions import create_run
from test_agent_observation import GROUNDED, ORIGINAL, material, review
from test_agent_policy import command
from test_investigation_cycle import (
    cycle_run,
    extract_unit,
    fake_extraction_transport,
    original_claims,
    original_units,
)

from need2code.agent_runs import services
from need2code.compat import utf16_length
from need2code.core import models as m
from need2code.research import (
    agent_observation,
    agent_policy,
    collection,
    controller,
    evaluation,
    evaluation_audit,
    evidence,
    foreground,
    session_store,
)
from need2code.research.identity import stringify


def source_original():
    return {
        "sourceId": "hackernews",
        "kind": "comment",
        "url": "https://news.ycombinator.com/item?id=123456",
        "externalId": "123456",
        "title": "Synthetic source",
        "text": ORIGINAL
        + " We are researchers and we keep our notes in this workflow. "
        "The notes are useful because we need them for our work, but they can be lost. "
        "This is a synthetic account and it is only used for this test.",
        "language": "en",
        "method": "source_detail",
        "completeness": "full",
        "metadata": {},
    }


def source_result():
    return {
        "status": "available",
        "coverage": {},
        "evidence": [source_original()],
        "candidates": [],
        "warnings": [],
    }


@pytest.mark.django_db(transaction=True)
def test_foreground_collects_analyzes_verifies_and_redispatches_with_ledger(
    monkeypatch,
):
    run, state, _ = create_run()
    state.update(agent_policy.initial_state({"orchestration_mode": "agent"}))
    run.researchState = stringify(state)
    run.save()
    source_calls = []

    def collect(*_args, **_kwargs):
        source_calls.append(True)
        if len(source_calls) == 2:
            run.refresh_from_db()
            current = json.loads(run.researchState)
            assert run.currentStage == "executing"
            feedback = agent_observation.build(run, current)
            assert any(scope["findings"] for scope in feedback["scopes"]), stringify(
                feedback
            )
        return source_result()

    def reply(payload):
        if "candidates" in payload:
            candidate = next(
                item
                for item in payload["candidates"]
                if item["id"] in payload["investigation"]["eligible_ids"]
            )
            return {
                "candidate_id": candidate["id"],
                "summary": "Follow the approved gap priority",
                "gap_ids": candidate["gap_ids"],
            }
        if "passages" in payload:
            refs = [item["ref"] for item in payload["passages"]]
            return {
                "claims": [
                    {
                        "semanticKey": "support",
                        "statement": "Unreviewed support",
                        "stance": "support",
                        "passageRefs": refs[:1],
                        "limitations": [],
                        "relation": "new",
                    }
                ],
                "reviewedPassageRefs": refs,
            }
        claim = payload["claim"]
        if "semanticReview" not in claim:
            return {
                "citations": [
                    {
                        "citationIndex": index,
                        "audienceFit": "not_required",
                        "grounding": "explicit",
                        "role": "support",
                        "groundedStatement": GROUNDED["support"],
                        "reason": "Synthetic review",
                        "limitations": [],
                    }
                    for index, _ in enumerate(claim["citations"])
                ]
            }
        return {
            "citations": [
                {
                    "citationIndex": index,
                    "verdict": "passed",
                    "effectiveRole": "support",
                    "audienceFit": "not_required",
                    "hypothesisFit": "direct",
                    "reason": "Synthetic review",
                    "quoteSpans": [
                        {
                            "start": 0,
                            "end": utf16_length(cite["quote"]),
                            "text": cite["quote"],
                        }
                    ],
                }
                for index, cite in enumerate(claim["citations"])
            ]
        }

    model_calls = fake_extraction_transport(monkeypatch, reply=reply)
    monkeypatch.setattr(
        collection.configuration, "collector", lambda *_args, **_kwargs: None
    )
    monkeypatch.setattr(collection.deep, "collect_page", collect)
    for _ in range(20):
        foreground.advance(
            run.projectId.userId_id, run.projectId_id, run.pk, command(run)
        )
        if len(source_calls) == 2:
            break
    assert len(source_calls) == 2
    usages = list(m.ResearchUsage.objects.filter(runId=run).order_by("createdAt", "id"))
    purposes = [row.purpose for row in usages]
    start = purposes.index("source_page")
    end = len(purposes) - 1
    assert purposes[end] == "source_page"
    assert (
        start
        < purposes.index("research_analysis")
        < purposes.index("research_semantic")
        < purposes.index("research_fidelity")
        < end
    )
    assert len(usages) == len(model_calls) + 2
    assert all(
        row.stage == "executing" for row in m.AgentStep.objects.filter(runId=run)
    )
    assert not m.ResearchEvaluation.objects.filter(runId=run).exists()


@pytest.mark.django_db(transaction=True)
def test_model_budget_exhaustion_waits_before_collecting_more_pages(monkeypatch):
    run, state, _, _, _ = cycle_run()
    state["agentControl"]["limits"]["model_calls"] = 1
    candidate = next(
        item for item in controller.candidates(run, state) if item["kind"] == "analyze"
    )
    state["agentControl"]["pendingAction"] = {
        "candidate": candidate,
        "summary": "Analyze the first approved unit",
        "gap_ids": candidate["gap_ids"],
        "decision_sequence": 0,
    }
    run.researchState = stringify(state)
    run.save()

    def reply(payload):
        if "candidates" in payload:
            selected = next(
                item
                for item in payload["candidates"]
                if item["id"] in payload["investigation"]["eligible_ids"]
            )
            return {
                "candidate_id": selected["id"],
                "summary": "Resume local analysis",
                "gap_ids": selected["gap_ids"],
            }
        return {
            "claims": [],
            "reviewedPassageRefs": [p["ref"] for p in payload["passages"]],
        }

    calls = fake_extraction_transport(monkeypatch, reply=reply)
    foreground.advance(run.projectId.userId_id, run.projectId_id, run.pk, command(run))
    assert len(calls) == 1
    run.refresh_from_db()
    current = json.loads(run.researchState)
    assert {"analyze", "collect_page"} <= {
        item["kind"] for item in controller.candidates(run, current)
    }
    foreground.advance(run.projectId.userId_id, run.projectId_id, run.pk, command(run))
    run.refresh_from_db()
    current = json.loads(run.researchState)
    assert (
        run.status == "paused"
        and current["agentControl"]["wait"]["reason"] == "budget_exhausted"
    )
    assert len(calls) == 1
    assert m.ResearchUsage.objects.filter(runId=run).count() == 1
    assert m.ResearchTask.objects.filter(runId=run, status="pending").count() == 2
    assert current["agentControl"]["actionsUsed"] == 1
    assert current["agentControl"]["pendingAction"] is None
    services.extend_budget(
        run.projectId.userId_id,
        run.projectId_id,
        run.pk,
        command(
            run, agent_budgets={**current["agentControl"]["limits"], "model_calls": 3}
        ),
    )
    for _ in range(2):
        foreground.advance(
            run.projectId.userId_id, run.projectId_id, run.pk, command(run)
        )
    run.refresh_from_db()
    current = json.loads(run.researchState)
    assert current["agentControl"]["actionsUsed"] == 2
    assert m.ResearchProcessedEvidenceV3.objects.filter(runId=run.pk).count() == 2
    assert m.ResearchTask.objects.filter(runId=run, status="pending").count() == 2
    assert agent_policy.usage(run, current)["source_pages"] == 0


@pytest.mark.django_db(transaction=True)
def test_executing_analysis_tools_session_yields_and_resumes_with_original_scope(
    monkeypatch,
):
    run, state, _, _, _ = cycle_run()
    state["agentControl"]["runtime"] = "tools"
    candidate = next(
        item for item in controller.candidates(run, state) if item["kind"] == "analyze"
    )
    state["agentControl"]["pendingAction"] = {
        "candidate": candidate,
        "summary": "Analyze before another source page",
        "gap_ids": candidate["gap_ids"],
        "decision_sequence": 0,
    }
    run.researchState = stringify(state)
    run.save()

    def reply(payload):
        assert "passages" in payload
        tools = ["research_state", "research_list_skills", "research_read_skill"]
        if len(calls) <= 3:
            name = tools[len(calls) - 1]
            arguments = (
                {"name": "research-analysis"} if name == "research_read_skill" else {}
            )
            return {"tool": {"name": name, "arguments": arguments}}
        history = json.loads(calls[-1]["messages"][-1]["content"])["conversation"]
        assert any(item.get("name") == "research_read_skill" for item in history)
        return {
            "claims": [],
            "reviewedPassageRefs": [p["ref"] for p in payload["passages"]],
        }

    calls = fake_extraction_transport(monkeypatch, reply=reply)
    foreground.advance(run.projectId.userId_id, run.projectId_id, run.pk, command(run))
    run.refresh_from_db()
    current = json.loads(run.researchState)
    parent = m.AgentStep.objects.get(pk=current["foregroundWork"]["stepId"])
    frozen = parent.input
    assert json.loads(frozen)["stage"] == "executing"
    assert json.loads(frozen)["agentRuntime"]["scope"]["stage"] == "executing"
    assert not m.ResearchProcessedEvidenceV3.objects.filter(runId=run.pk).exists()
    assert len(calls) == 3 and run.status == "running"
    foreground.advance(run.projectId.userId_id, run.projectId_id, run.pk, command(run))
    run.refresh_from_db()
    parent.refresh_from_db()
    current = json.loads(run.researchState)
    assert parent.input == frozen and parent.status == "completed"
    assert run.currentStage == "executing" and "foregroundWork" not in current
    assert len(calls) == 4 and m.ResearchUsage.objects.filter(runId=run).count() == 4
    assert m.ResearchTask.objects.filter(runId=run, status="pending").count() == 2
    saved = json.loads(
        m.AgentStep.objects.get(runId=run, tool=session_store.SESSION_TOOL).output
    )
    assert saved["completed"] and saved["modelTurns"] == 4 and saved["toolCalls"] == 3


@pytest.mark.django_db
def test_later_page_expands_original_scope_and_retires_only_its_old_derivations():
    run, state, plan = create_run()
    state.update(agent_policy.initial_state({"orchestration_mode": "agent"}))
    with transaction.atomic():
        first = evidence.store(
            run, 1, [collection.annotate(source_original())], ["h1"]
        )[0]
        other = material(run, marker="independent")
    for evidence_id in (first, other):
        for unit in original_units(run, state, plan, evidence_id):
            extract_unit(run, state, unit)
        for row in original_claims(run, state, evidence_id):
            review(run, state, row)
    old_first_claims = {row.pk for row in original_claims(run, state, first)}
    assert old_first_claims
    other_claims = {row.pk: row.data for row in original_claims(run, state, other)}
    other_keys = {unit["key"] for unit in original_units(run, state, plan, other)}
    old_first_keys = {unit["key"] for unit in original_units(run, state, plan, first)}
    task = m.ResearchTask.objects.filter(runId=run).first()
    spec = json.loads(task.spec)
    spec["hypothesisIds"] = ["h2"]
    task.spec = stringify(spec)
    task.save(update_fields=["spec"])
    from test_agent_actions import TARGET

    prepared = collection.prepare(
        run, state, TARGET, selection={"kind": "collect_page", "ref": task.pk}
    )
    with transaction.atomic():
        collection.commit(run, state, source_result(), work=prepared)
    assert set(json.loads(m.ResearchEvidence.objects.get(pk=first).hypothesisIds)) == {
        "h1",
        "h2",
    }
    assert not m.ResearchClaimV3.objects.filter(pk__in=old_first_claims).exists()
    processed = set(
        m.ResearchProcessedEvidenceV3.objects.filter(runId=run.pk).values_list(
            "evidenceId", flat=True
        )
    )
    assert other_keys <= processed and not old_first_keys.intersection(processed)
    assert {
        row.pk: row.data for row in original_claims(run, state, other)
    } == other_claims
    for unit in original_units(run, state, plan, first):
        extract_unit(run, state, unit)
    for row in original_claims(run, state, first):
        review(run, state, row)
    evaluation_audit.verify_claims(evaluation.inputs(run, state))
