"""Profiled plans retain the existing approval, review and evidence boundaries."""

import json
from copy import deepcopy
from types import SimpleNamespace
from typing import get_args

import pytest
from django.template.loader import render_to_string
from test_agent_actions import TARGET
from test_analysis_admission import admitted_run, extract_all
from test_gap_evidence_choices import draft_reply, review_reply
from test_investigation_evaluation import commit

from need2code.compat import iso_milliseconds
from need2code.core import models
from need2code.core.research_views import structured_plan
from need2code.research import (
    analysis_budget,
    approval,
    delivery_policy,
    evaluation,
    evaluation_choices,
    gap_search,
    inquiries,
    plans,
    report_datasets,
    report_v4,
)
from need2code.research import (
    evidence_needs as needs,
)
from need2code.research.identity import bound_hash, stringify
from need2code.research.persistence import ResearchError


def plan_for(name="effect-v1"):
    return plans.parse_plan(
        {
            "objective": "How does an intervention affect a measured outcome?",
            "targetUsers": "Operators",
            "markets": [{"language": "en", "priority": 1}],
            "sourceIds": ["web"],
            "tasks": [],
            "assumptions": [],
            "hypotheses": [
                {
                    "id": "h",
                    "importance": "core",
                    "question": "Is the rate lower?",
                    "requiresDirectFeedback": True,
                    "evidenceProfile": name,
                }
            ],
        }
    )


@pytest.mark.parametrize("name", list(needs.PROFILES))
def test_approved_requirements_bind_profiles_and_markets(name):
    plan = plan_for(name)
    h = plan["hypotheses"][0]
    business = {k: v for k, v in h.items() if k != "evidenceProfile"}
    old = list(approval.gaps({**plan, "hypotheses": [business]}))
    assert tuple(g["kind"] for g in old) == approval.GAP_KINDS
    assert old[0]["id"] == bound_hash(["h", "audience", "en", ""])[:24]
    typed = list(approval.gaps(plan))
    assert not {g["id"] for g in old} & {g["id"] for g in typed}
    assert tuple(g["kind"] for g in typed) == needs.PROFILES[name]
    assert all(
        g["kind"] in get_args(needs.GapKind)
        and g["kind"] in report_datasets.CHECK_ACTIONS
        and g["kind"] in report_v4.GAPS
        for g in typed
    )
    assert all(g["expectedInformation"] != h["question"] for g in typed)
    assert inquiries._question(h, plan["markets"][0])["gap_ids"] == sorted(
        g["id"] for g in typed
    )
    assert "evidenceProfile" not in plans.Hypothesis.model_json_schema()["properties"]
    with pytest.raises(ResearchError, match="EVIDENCE_PROFILE_NOT_SUPPORTED"):
        approval.check_need_contract(
            plan, {"deliveryPolicy": delivery_policy.initial()}
        )
    with pytest.raises(ResearchError, match="INVALID_PLAN"):
        plan_for("anything")
    kinds = set(needs.kinds(h))
    context = {"inputs": {"plan": plan}, "gaps": typed, "phase": "draft"}
    draft = evaluation_choices.contract(context)
    reply = {**draft_reply({}), "gapStatus": dict.fromkeys(kinds, "open")}
    assert draft.model_validate(reply).model_dump() == reply
    for wrong in (
        dict(reply["gapStatus"], payment_behavior="answered"),
        {},
        dict.fromkeys(approval.GAP_KINDS, "open"),
    ):
        with pytest.raises(ValueError):
            draft.model_validate({**reply, "gapStatus": wrong})
    with pytest.raises(ValueError):
        draft.model_validate(
            {
                **reply,
                "evidenceUse": {"e1": {"gaps": ["payment_behavior"], "reason": "bad"}},
            }
        )


def test_challenge_needs_an_independent_witness_and_preserves_opposition():
    plan = plan_for()
    gaps = list(approval.gaps(plan))
    ctx: dict = {
        "inputs": {"plan": plan, "evidence": []},
        "gaps": gaps,
        "phase": "draft",
        "analysisAdmission": {"deliveryContract": delivery_policy.V6_PROTOCOL},
        "available": [
            {"ref": f"r{i}", "role": role, "citation": {"quote": "Test record."}}
            for i, role in enumerate(["support", "oppose"])
        ],
    }
    wire = {
        **draft_reply([]),
        "gapStatus": {g["kind"]: "open" for g in gaps},
        "evidenceUse": {
            "e1": {"gaps": ["challenge_test"], "reason": "tested"},
            "e2": {"gaps": [], "reason": "ignored"},
        },
    }
    for status in ("open", "user_required", "answered"):
        wire["gapStatus"]["challenge_test"] = status
        with pytest.raises(ResearchError, match="COUNTEREVIDENCE_NOT_COLLECTED"):
            evaluation.validate(stringify(wire), ctx)
    wire["evidenceUse"]["e2"]["gaps"] = ["challenge_test"]
    draft = evaluation.validate(stringify(wire), ctx)
    verdict = {"verdict": "accept_all_listed", "reason": "Opposing result in original."}
    reviewer = {
        **review_reply(),
        "gapDecisions": {g["kind"]: verdict for g in gaps},
        "challengeBasis": "opposition",
    }
    review_ctx = {**ctx, "phase": "review", "draft": draft}
    checked = evaluation.validate(stringify(reviewer), review_ctx)
    assert len(checked["judgments"][-1]["witnesses"]) == 2
    with pytest.raises(ResearchError, match="EVALUATION_CHALLENGE_CHANGED"):
        evaluation.validate_canonical(
            {**checked, "challengeBasis": "direct_test"}, review_ctx
        )
    checked["judgments"][-1]["witnesses"].pop()
    with pytest.raises(ResearchError, match="UNWITNESSED_GAP_ANSWER"):
        evaluation.validate_canonical(checked, review_ctx)

    # No contrary outcome. A documented falsification test still needs a
    # direct witness and an explicit independent review of the test.
    ctx["available"] = ctx["available"][:1]
    wire["evidenceUse"].pop("e2")
    draft = evaluation.validate(stringify(wire), ctx)
    review_ctx = {**ctx, "phase": "review", "draft": draft}
    with pytest.raises(ResearchError, match="EVALUATION_CHALLENGE_CHANGED"):
        evaluation.validate(stringify(reviewer), review_ctx)
    reviewer["challengeBasis"] = "direct_test"
    verdict["reason"] = "A recorded test of the competing explanation."
    checked = evaluation.validate(stringify(reviewer), review_ctx)
    assert checked["judgments"][-1]["witnesses"][0]["ref"] == "r0"
    ctx["available"][0]["role"] = "context"
    draft = evaluation.validate(stringify(wire), ctx)
    assert draft["judgments"][-1]["status"] == "open"
    with pytest.raises(ResearchError, match="EVALUATION_CHALLENGE_CHANGED"):
        evaluation.validate(stringify(reviewer), {**review_ctx, "draft": draft})


def test_search_routes_to_the_correct_approved_need():
    plan = plan_for()
    rows = [
        SimpleNamespace(
            gapKey=g["id"], hypothesisId="h", kind=g["kind"], region="", language="en"
        )
        for g in approval.gaps(plan)
    ]
    allowed = {g.gapKey: "question" for g in rows}
    query = {"query": "measure rates", "hypothesisIds": ["h"], "language": "en"}
    assert gap_search._gap(query, allowed, rows, plan)[0].kind == "comparison"
    assert (
        gap_search._gap({**query, "intent": "challenge"}, allowed, rows, plan)[0].kind
        == "challenge_test"
    )
    assert gap_search._gap({**query, "gapId": "unknown"}, allowed, rows, plan) is None
    assert (
        gap_search._gap(
            {**query, "searchPivot": {"gapKind": "payment_behavior"}},
            allowed,
            rows,
            plan,
        )
        is None
    )


def test_form_never_changes_an_unedited_profile_or_an_old_protocol():
    p = plan_for()

    def form(protocol):
        return render_to_string(
            "research/plan_form.html",
            {
                "structured_plan": p,
                "run": {
                    "research": {"agent": {"delivery_policy": {"protocol": protocol}}}
                },
            },
        )

    assert 'value="effect-v1" selected' in form(delivery_policy.V6_PROTOCOL)
    assert "plan_evidence_profile_" not in form(delivery_policy.V4_PROTOCOL)
    assert structured_plan({}, p) == p
    original = structured_plan({"plan_evidence_profile_0": ""}, p)
    assert "evidenceProfile" not in original["hypotheses"][0]
    assert structured_plan({"plan_evidence_profile_0": "effect-v1"}, original) == p


@pytest.mark.django_db
def test_profiled_and_original_scopes_share_one_verified_evaluation():
    run, state, plan = admitted_run(text="A synthetic original.", closed=False)
    state["deliveryPolicy"] = delivery_policy.initial(delivery_policy.V6_PROTOCOL)
    state["deliveryPolicy"]["closure"] = {"reason": "fixture"}
    plan["hypotheses"][0]["evidenceProfile"] = "effect-v1"
    models.ResearchPlan.objects.filter(runId=run).update(
        data=stringify(plan), approvedAt=None
    )
    models.ResearchGapV3.objects.filter(runId=run.pk).delete()
    run.status, run.researchState = "awaiting_plan", stringify(state)
    run.save()
    approval.approve_plan(
        run.projectId.userId_id,
        run.projectId_id,
        run.pk,
        {
            "expectedRevision": 1,
            "expectedUpdatedAt": iso_milliseconds(run.updatedAt),
            "idempotencyKey": "typed-and-legacy-plan",
            "version": 1,
        },
    )
    run.refresh_from_db()
    state = json.loads(run.researchState)
    assert set(
        models.ResearchGapV3.objects.filter(runId=run.pk).values_list(
            "gapKey", flat=True
        )
    ) == {g["id"] for g in approval.gaps(plan)}
    analysis_budget.freeze(run, state)
    extract_all(run, state, plan, empty=True)
    run.currentStage = "evaluating"
    for _ in range(5):
        work = evaluation.prepare(run, state, TARGET)
        ctx = work["context"]
        if ctx["phase"] == "compile":
            break
        payload = json.loads(work["request"]["messages"][1]["content"])
        kinds = needs.kinds(ctx["scope"]["hypothesis"])
        assert list(payload["questions"]) == list(kinds)
        if ctx["phase"] == "draft":
            wire = {
                **draft_reply([]),
                "gapStatus": dict.fromkeys(kinds, "open"),
                "opportunity": "mixed",
            }
        else:
            wire = review_reply()
            if "challenge_test" in kinds:
                wire["gapDecisions"] = dict.fromkeys(
                    kinds, wire["gapDecisions"]["audience"]
                )
                wire["challengeBasis"] = "unresolved"
        evaluation.authorize(run, state, work)
        value = evaluation.validate(stringify(wire), ctx)
        step = models.AgentStep.objects.create(
            runId=run,
            sequence=1 + models.AgentStep.objects.filter(runId=run).count(),
            stage="evaluating",
            tool="fixture-evaluation",
            input=stringify(work),
        )
        state["foregroundWork"] = {"stepId": step.pk}
        evaluation.commit(run, state, value)
        state.pop("foregroundWork")
    assert ctx["phase"] == "compile"
    result = json.loads(commit(run, state, work).data)
    assert len(result["gaps"]) == 12
    assert result["sufficiency"] == "insufficient"
    assert "denominators" in report_v4.validation_plan(plan, result)
    assert [s["opportunity"] for s in result["scopes"]] == ["unknown", "mixed"]
    assert result["opportunity"] == "unknown"
    assert "可比对照" not in report_v4.render(plan, result)
    assert "comparison" in report_v4.render(plan, result)
    evaluation.verify(
        result,
        plan,
        result["inputSnapshot"]["evidence"],
        expected_admission=state["analysisAdmission"],
    )
    altered = deepcopy(result)
    altered["reviews"]["scopes"][0]["draft"]["judgments"].pop()
    with pytest.raises(ResearchError):
        evaluation.verify(
            altered,
            plan,
            result["inputSnapshot"]["evidence"],
            expected_admission=state["analysisAdmission"],
        )
