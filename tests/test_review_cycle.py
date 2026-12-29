"""A reviewed finding must precede the coordinator and the next web action."""

import json
from copy import deepcopy

import pytest
from test_agent_actions import TARGET
from test_agent_observation import GROUNDED, commit_analysis
from test_analysis_admission import admitted_run
from test_gap_search_authority import _commit

from need2code.compat import iso_milliseconds
from need2code.core.models import (
    ResearchGapV3,
    ResearchPlan,
    ResearchProcessedEvidenceV3,
    ResearchTask,
)
from need2code.research import (
    agent_actions,
    agent_policy,
    analysis,
    analysis_budget,
    approval,
    collection,
    controller,
    delivery_policy,
    evaluation,
    evaluation_audit,
    evidence,
    inquiries,
    query_planning,
)
from need2code.research.identity import stringify
from need2code.research.persistence import ResearchError
from need2code.research.plans import ResearchAutonomy, parse_plan

pytestmark = pytest.mark.django_db


def _approved_review(
    *, extra=(), manual=True, source_pages=100, version=delivery_policy.REVIEW_LOOP
):
    run, state, plan = admitted_run(closed=False)
    state.update(
        agent_policy.initial_state(
            {
                "orchestration_mode": "agent",
                "agent_runtime": "tools",
                "agent_research": True,
                "agent_budgets": {
                    "actions": 100,
                    "model_calls": 100,
                    "source_pages": source_pages,
                },
                "agent_dispatch": agent_policy.APPROVED_FIRST,
                "agent_delivery_policy": delivery_policy.V6_PROTOCOL,
                "agent_reading": delivery_policy.FOCUSED,
                "agent_evidence_planning": query_planning.VERSION,
                "agent_review_loop": version,
                "source_ids": ["web"],
            }
        )
    )
    hypothesis = {
        **plan["hypotheses"][0],
        "question": "Do researchers lose notes during export?",
        "evidenceProfile": "experience-v1",
        "evidenceTest": {
            "expected": "Researchers report missing notes after export",
            "rival": "An old view temporarily hides notes",
            "contrary": "All notes reappear after refresh",
        },
    }
    task = {
        "id": "exports",
        "sourceId": "web",
        "kind": "discover",
        "language": "en",
        "hypothesisIds": ["h1"],
        "query": "Researcher notes missing after export",
        "intent": "challenge",
        "rationale": "Check recovered notes in firsthand accounts",
        "searchPivot": {
            "gapKind": "counterevidence",
            "publisher": "",
            "focus": "researcher export notes",
            "alternative": "Researcher recovered missing notes after refresh",
        },
    }
    plan = parse_plan(
        {
            **plan,
            "sourceIds": ["web"],
            "hypotheses": [hypothesis],
            "tasks": [task, *extra],
            "autonomy": ResearchAutonomy(maxDerivedQueries=1).model_dump(),
        }
    )
    # Replace the fixture's generic plan before authorizing this inquiry.
    ResearchGapV3.objects.filter(runId=run.pk).delete()
    ResearchPlan.objects.filter(runId=run).update(data=stringify(plan), approvedAt=None)
    state.update(sourceIds=plan["sourceIds"], markets=plan["markets"])
    run.status, run.currentStage = "awaiting_plan", "planning"
    run.researchState = stringify(state)
    run.save()
    approval.approve_plan(
        run.projectId.userId_id,
        run.projectId_id,
        run.pk,
        {
            "version": 1,
            "idempotencyKey": "approve-reviewed-probes",
            "expectedRevision": 1,
            "expectedUpdatedAt": iso_milliseconds(run.updatedAt),
        },
    )
    run.refresh_from_db()
    state = json.loads(run.researchState)
    assert (
        inquiries.approved_scope(run, state)["deliveryPolicy"]["config"]["reviewLoop"]
        == version
    )
    if not manual:
        return run, state
    evidence.store(
        run,
        state["revision"],
        [
            {
                "sourceId": "manual",
                "kind": "manual",
                "url": "manual://synthetic/interview",
                "title": "Export interview",
                "text": GROUNDED["support"],
                "language": "en",
                "method": "existing_project_import",
                "completeness": "full",
                "metadata": {},
            }
        ],
        ["h1"],
    )
    return run, state


def _review(run, state):
    for kind in ("analyze", "semantic", "fidelity"):
        module, action = controller.next_unit(run, state)
        assert module is analysis and action["candidate"]["kind"] == kind
        work = agent_actions.prepare(run, state, TARGET, action["candidate"])
        assert not state["deliveryPolicy"]["activeReview"].get("decide")
        if kind == "analyze":
            refs = [p["ref"] for p in analysis._registered(work["context"])]
            reply = {
                "claims": [
                    {
                        "semanticKey": "lost-notes",
                        "statement": "Unreviewed extraction",
                        "stance": "support",
                        "passageRefs": refs[:1],
                        "limitations": ["Single account"],
                        "relation": "new",
                    }
                ],
                "reviewedPassageRefs": refs,
                "contribution": "observation",
            }
        elif kind == "semantic":
            reply = {
                "citations": [
                    {
                        "citationIndex": 0,
                        "audienceFit": "not_required",
                        "grounding": "explicit",
                        "role": "support",
                        "groundedStatement": GROUNDED["support"],
                        "reason": "The speaker reports a loss.",
                        "limitationNote": "Single account",
                    }
                ]
            }
        else:
            reply = {
                "citations": [
                    {
                        "citationIndex": 0,
                        "decision": "passed_direct_support_not_required",
                        "witnessIds": ["c0s0"],
                        "reason": "The quoted account reports lost notes.",
                    }
                ]
            }
        commit_analysis(run, state, work, reply)
        controller.completed(state, {"agentAction": action}, {})


@pytest.mark.parametrize("retire_source", [False, True])
def test_review_first_then_resume_pending_web_task_and_verify_original_claim(
    retire_source,
):
    from need2code.research import research_loop

    run, state = _approved_review()
    pending = ResearchTask.objects.get(runId=run, status="pending")
    if retire_source:
        [old_id] = evidence.store(
            run,
            state["revision"],
            [
                {
                    "sourceId": "web",
                    "kind": "article",
                    "externalId": "export-log",
                    "url": "https://example.org/export/log",
                    "text": "A mutable report on lost researcher notes.",
                    "language": "en",
                    "method": "builtin",
                    "retrievedAt": iso_milliseconds(run.updatedAt),
                    "completeness": "full",
                    "metadata": {},
                }
            ],
            ["h1"],
        )
    delivery_policy.advance(run, state)
    _review(run, state)
    row = analysis.claim_rows(run, state)[0]
    claim = json.loads(row.data)
    assert claim["quoteFidelity"]["citations"][0]["verdict"] == "passed"
    assert controller.next_unit(run, state) == (controller, None)
    work = controller.prepare(run, state, TARGET)
    assert work["purpose"] == "agent_decision"
    controller.authorize(run, state, work)
    context = work["context"]
    findings = context["reviewDecision"]["findings"]
    assert GROUNDED["support"] in stringify(findings)
    assert "Unreviewed extraction" not in stringify(findings)
    decision = {
        "decision": "stop",
        "trigger": findings[0]["ref"],
        "reason": "Check the already approved search before proposing another.",
    }
    assert controller.validate(
        stringify({**decision, "trigger": "fabricated"}), context
    ) == {"decision": "invalid"}
    changed = deepcopy(work)
    changed["context"]["reviewDecision"]["findings"][0]["role"] = "oppose"
    with pytest.raises(ResearchError):
        controller.authorize(run, state, changed)
    value = controller.validate(stringify(decision), context)
    assert value == decision
    research_loop.commit(run, state, context, value)
    with pytest.raises(ResearchError):
        research_loop.commit(run, state, context, value)
    module, action = controller.next_unit(run, state)
    assert module is collection
    assert action["candidate"]["ref"] == pending.pk
    if retire_source:
        # A deletion on the same source must invalidate the legacy marker
        # without destroying the independently verified review of another item.
        ResearchProcessedEvidenceV3.objects.create(
            runId=run.pk, revision=state["revision"], evidenceId=old_id
        )
        source_work = agent_actions.prepare(run, state, TARGET, action["candidate"])
        collection.commit(
            run,
            state,
            {
                "status": "empty",
                "coverage": {},
                "changes": [
                    {
                        "externalId": "export-log",
                        "deleted": True,
                        "observedAt": iso_milliseconds(run.updatedAt),
                    }
                ],
            },
            work=source_work,
        )
        assert set(
            ResearchProcessedEvidenceV3.objects.filter(
                runId=run.pk, revision=state["revision"]
            ).values_list("evidenceId", flat=True)
        ) == {claim["analysisWorkKey"]}
        assert old_id not in {e["id"] for e in analysis.originals(run, state)}
    else:
        _commit(run, state, "blocked", task=pending)
    controller.completed(state, {"agentAction": action}, {})
    delivery_policy.advance(run, state)
    assert delivery_policy.closure_requested(state)
    final = state["analysisAdmission"]
    assert final["stopReason"] and final["admittedKeys"] == [claim["analysisWorkKey"]]
    assert (
        analysis_budget.binding(final, claim["analysisWorkKey"])
        == claim["analysisAdmission"]
    )
    source = evaluation.inputs(run, state)
    evaluation_audit.verify_claims(source)
    assert [o["statement"] for o in source["observations"]] == [GROUNDED["support"]]
    assert agent_policy.usage(run, state)["model_calls"] == 0
