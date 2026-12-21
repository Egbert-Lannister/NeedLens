import json
from copy import deepcopy

import pytest
from test_agent_actions import TARGET
from test_analysis_admission import admitted_run, extract_all
from test_investigation_evaluation import commit as compile_evaluation

from need2code.compat import utf16_length
from need2code.core import models
from need2code.research import (
    analysis_budget,
    delivery_policy,
    evaluation,
    evaluation_choices,
)
from need2code.research.approval import GAP_KINDS
from need2code.research.identity import stringify
from need2code.research.persistence import ResearchError


def review_reply():
    return {
        "gapDecisions": {
            k: {
                "verdict": "accept_all_listed",
                "reason": "Checked the supplied original and its scope.",
            }
            for k in GAP_KINDS
        },
        "omissionsAccepted": True,
        "decisionAccepted": True,
        "reason": "Insufficiency is disclosed.",
    }


def draft_reply(evidence):
    return {
        "gapStatus": {k: "open" for k in GAP_KINDS},
        "evidenceUse": {
            k: {"gaps": ["audience"], "reason": "Relevant background only."}
            for k in evidence
        },
        "opportunity": "unknown",
        "optionId": "",
        "needsPublicEvidence": False,
        "needsUserEvidence": True,
    }


def test_reviewer_sees_bound_evidence_and_cannot_cross_assign_or_submit_positions():
    ref, other = "claim:0", "other:1"
    quote = "A user 🗒 described a reminder."
    source = {
        "id": "document",
        "sourceId": "web",
        "kind": "page",
        "title": "Article",
        "url": "https://example.org",
    }
    observation = {
        "ref": ref,
        "statement": "One self-report.",
        "role": "context",
        "audienceFit": "uncertain",
        "hypothesisFit": "contextual",
        "limitations": ["One comment."],
        "independentKeys": ["conversation"],
        "citation": {
            "evidenceId": source["id"],
            "start": 1289,
            "end": 1289 + utf16_length(quote),
            "quote": quote,
        },
    }
    gaps = [{"kind": k, "id": f"id-{k}", "expectedInformation": k} for k in GAP_KINDS]
    context = {
        "analysisAdmission": {"deliveryContract": "research-delivery-v4"},
        "available": [observation, {**observation, "ref": other}],
        "gaps": gaps,
        "scope": {"hypothesis": {"id": "h"}, "market": {"language": "en"}},
        "inputs": {
            "analysisAdmission": {"scopes": [], "limitations": []},
            "plan": {"objective": "Read the originals.", "targetUsers": "Operators"},
            "technicalReviewFailures": [],
            "corrections": [],
            "sourceStatuses": [],
            "evidence": [source],
        },
        "phase": "review",
        "draft": {
            "judgments": [
                {
                    "gapId": g["id"],
                    "status": "open",
                    "observationRefs": [ref] if g["kind"] == "audience" else [],
                }
                for g in gaps
            ],
            "omitted": [{"ref": other, "reason": "Duplicate report."}],
            "opportunity": "unknown",
            "optionId": "",
            "needsPublicEvidence": False,
            "needsUserEvidence": True,
        },
    }
    view = evaluation_choices.payload(context)
    assert view["questions"]["audience"]["listedEvidence"] == ["e1"]
    assert view["questions"]["alternatives"]["listedEvidence"] == []
    assert view["draftOmissions"] == [{"evidence": "e2", "reason": "Duplicate report."}]
    assert "1289" not in stringify(view) and ref not in stringify(view)
    reply = review_reply()
    result = evaluation.validate(stringify(reply), context)
    assert result["judgments"][0]["witnesses"] == [
        {"ref": ref, "start": 0, "end": utf16_length(quote), "text": quote}
    ]
    assert all(not g["witnesses"] for g in result["judgments"][1:])
    reply["gapDecisions"]["audience"]["verdict"] = "reject"
    rejected = evaluation.validate(stringify(reply), context)["judgments"][0]
    assert rejected["verdict"] == "rejected" and rejected["witnesses"] == []
    reply["gapDecisions"]["alternatives"]["witnesses"] = [{"ref": other}]
    with pytest.raises(ResearchError, match="INVALID_EVALUATION_OUTPUT"):
        evaluation.validate(stringify(reply), context)
    result["judgments"][0]["witnesses"][0]["start"] = 1289
    with pytest.raises(ResearchError, match="QUOTE_LOCATOR_MISMATCH"):
        evaluation.validate_canonical(result, context)


@pytest.mark.django_db
def test_v4_draft_and_review_freeze_then_compile_through_canonical_verifier():
    run, state, plan = admitted_run(text="One synthetic original.", closed=False)
    state["deliveryPolicy"] = delivery_policy.initial(delivery_policy.V4_PROTOCOL)
    state["deliveryPolicy"]["closure"] = {"reason": "fixture"}
    analysis_budget.freeze(run, state)
    extract_all(run, state, plan, empty=True)
    run.currentStage = "evaluating"
    while True:
        work = evaluation.prepare(run, state, TARGET)
        context = work["context"]
        if context["phase"] == "compile":
            break
        wire = json.loads(work["request"]["messages"][1]["content"])
        assert set(wire["questions"]) == set(GAP_KINDS)
        if context["phase"] == "draft":
            reply = draft_reply(wire["evidence"])
            bad = deepcopy(reply)
            bad["evidenceUse"]["unseen"] = {
                "gaps": ["audience"],
                "reason": "Not supplied",
            }
            with pytest.raises(ResearchError, match="INVALID_EVALUATION_OUTPUT"):
                evaluation.validate(stringify(bad), context)
            ungrounded = deepcopy(reply)
            ungrounded["gapStatus"]["audience"] = "answered"
            with pytest.raises(ResearchError, match="EVALUATION_UNGROUNDED_ANSWER"):
                evaluation.validate(stringify(ungrounded), context)
        else:
            reply = review_reply()
            reply["gapDecisions"]["switching_cost"]["verdict"] = "uncertain"
        evaluation.authorize(run, state, work)
        value = evaluation.validate(stringify(reply), context)
        step = models.AgentStep.objects.create(
            runId=run,
            sequence=models.AgentStep.objects.filter(runId=run).count() + 1,
            stage="evaluating",
            tool="fixture-evaluation",
            input=stringify(work),
        )
        state["foregroundWork"] = {"stepId": step.pk}
        evaluation.commit(run, state, value)
        state.pop("foregroundWork")
    row = compile_evaluation(run, state, work)
    result = json.loads(row.data)
    assert result["sufficiency"] == "insufficient" and not any(
        s["reviewAccepted"] for s in result["scopes"]
    )
    evaluation.verify(
        result,
        plan,
        result["inputSnapshot"]["evidence"],
        expected_admission=state["analysisAdmission"],
    )
