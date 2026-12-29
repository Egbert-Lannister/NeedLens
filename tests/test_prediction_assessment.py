"""Scope-local decisions do not alter protected gap or authority semantics."""

from copy import deepcopy

import pytest

from need2code.research import agent_policy, evaluation_choices
from need2code.research import prediction_assessment as assessment
from need2code.research.persistence import ResearchError
from need2code.research.report_v4 import _proposition


def context(*roles):
    return {
        "phase": "draft",
        "inputs": {
            "propositionReview": assessment.VERSION,
            "plan": {
                "hypotheses": [
                    {"id": "H1", "evidenceTest": {"rival": "Change of scope"}}
                ]
            },
        },
        "available": [
            {
                "ref": f"r{i}",
                "role": role,
                "hypothesisFit": "direct",
                "audienceFit": "match",
                "statement": "One result.",
                "limitations": [],
                "citation": {"evidenceId": f"id{i}", "quote": "Verifiable quotation."},
            }
            for i, role in enumerate(roles, 1)
        ],
        "gaps": [{"hypothesisId": "H1"}],
    }


def answer(direction="support", refs=("e1",)):
    return {
        "direction": direction,
        "refs": list(refs),
        "answer": "Only the local observation applies.",
        "limit": "No direct evidence of prevalence.",
    }


def test_explicit_opt_in_does_not_change_scheduling_or_caps():
    body = {
        "agent_runtime": "tools",
        "orchestration_mode": "agent",
        "agent_research": True,
        "agent_delivery_policy": "research-delivery-v6",
        "agent_dispatch": "approved-first-v1",
        "agent_reading": "adaptive-evidence-v20",
        "agent_evidence_planning": "competing-predictions-v1",
    }
    original = agent_policy.initial_state(body)
    with_flag = dict(body, agent_proposition_review=assessment.VERSION)
    later = agent_policy.initial_state(with_flag)
    assert later.pop("propositionReview") == assessment.VERSION
    assert original == later
    for wrong in ("", None, True, "unknown"):
        with pytest.raises(ResearchError):
            agent_policy.initial_state(dict(with_flag, agent_proposition_review=wrong))
    del with_flag["agent_evidence_planning"]
    with pytest.raises(ResearchError):
        agent_policy.initial_state(with_flag)


def test_never_lose_an_objection_or_claim_a_direction_from_context():
    ctx = context("support", "oppose", "context")

    def allowed(direction, *refs):
        return assessment.checked(answer(direction, refs), ctx, wire=True)

    assert not allowed("support", "e1")
    assert not allowed("support", "e1", "e2")
    assert not allowed("unresolved", "e1")
    assert not allowed("conflict", "e2")
    assert not allowed("unresolved", "e2", "e2")
    assert not allowed("unresolved", "e2", "e4")
    assert allowed("conflict", "e1", "e2")["refs"] == ["r1", "r2"]
    assert allowed("unresolved", "e2", "e3")
    ctx = context("context")
    assert not allowed("oppose", "e1")
    assert not allowed("conflict", "e1")
    assert allowed("unresolved", "e1")
    ctx = context("support")
    ctx["available"][0]["audienceFit"] = "uncertain"
    assert not allowed("support", "e1")


def test_independent_review_must_bind_the_precise_draft_and_local_refs():
    ctx = context("support", "context")
    wire = {"proposition": answer(), "gapStatus": {"custom": "open"}}
    rest, draft = assessment.detach(wire, ctx, wire=True)
    assert rest == {"gapStatus": {"custom": "open"}}
    assert assessment.detach(draft, ctx, wire=False) == ({}, draft)
    review_ctx = dict(ctx, phase="review", draft=draft)
    payload: dict = {}
    schema, _ = assessment.extend(review_ctx, payload, evaluation_choices.Review, "")
    assert payload["proposal"] == answer()
    assert "proposition" in schema.model_json_schema()["required"]
    for reject in (
        {},
        {"proposition": {"accept": False, "reason": "not supported"}},
        {"proposition": {"accept": "yes"}},
    ):
        _, review = assessment.detach(reject, review_ctx, wire=True)
        assert not assessment.result(draft, review)
    _, vote = assessment.detach(
        {"proposition": {"accept": True, "reason": "The qualification is preserved."}},
        review_ctx,
        wire=True,
    )
    assert assessment.detach(vote, review_ctx, wire=False) == ({}, vote)
    assert assessment.result(draft, vote) == draft
    altered = deepcopy(draft)
    altered["proposition"]["answer"] = "An unsupported generalization"
    with pytest.raises(ResearchError):
        assessment.detach(vote, dict(review_ctx, draft=altered), wire=False)
    with pytest.raises(ResearchError):
        assessment.result(altered, vote)
    with pytest.raises(ResearchError):
        assessment.detach({}, ctx, wire=False)
    poisoned = deepcopy(draft)
    poisoned["proposition"]["refs"] = ["foreign"]
    with pytest.raises(ResearchError):
        assessment.detach(poisoned, ctx, wire=False)


def test_omitted_or_legacy_assessments_cannot_change_existing_contracts():
    ctx = context("support")
    wire = {"proposition": answer()}
    for which in ("protocol", "test", "empty"):
        local = deepcopy(ctx)
        if which == "test":
            del local["inputs"]["plan"]["hypotheses"][0]["evidenceTest"]
        elif which == "protocol":
            del local["inputs"]["propositionReview"]
        else:
            local["available"] = []
        assert assessment.extend(local, {}, evaluation_choices.Draft, "base") == (
            evaluation_choices.Draft,
            "base",
        )
        assert assessment.detach(wire, local, wire=True) == (wire, {})
    assert not assessment.result({}, {})


def test_shared_statement_preserves_both_parts_within_the_same_total():
    ctx = context("support")
    for a, b in [(326, 216), (224, 416), (639, 1), (1, 639)]:
        candidate = dict(answer(), answer="a" * a, limit="b" * b)
        for saved in (assessment.VERSION, assessment.ROUTED):
            ctx["inputs"]["propositionReview"] = saved
            assert not assessment.checked(candidate, ctx, wire=True)
        ctx["inputs"]["propositionReview"] = assessment.SHARED
        accepted = assessment.checked(candidate, ctx, wire=True)
        assert accepted == dict(candidate, refs=["r1"])
        assert assessment.checked(accepted, ctx, wire=False) == accepted
        for bad in (
            {"answer": "a" * (641 - b)},
            {"limit": ""},
            {"refs": ["e8"]},
            {"direction": "conflict"},
        ):
            assert not assessment.checked(dict(candidate, **bad), ctx, wire=True)
    assert not assessment.result({"proposition": accepted}, {})


def test_bounded_answer_changes_guidance_only_and_needs_an_independent_vote():
    from need2code.research import delivery_policy

    ctx = context("support", "oppose")
    args = {
        "agent_runtime": "tools",
        "orchestration_mode": "agent",
        "agent_research": True,
        "agent_delivery_policy": "research-delivery-v6",
        "agent_dispatch": "approved-first-v1",
        "agent_reading": "adaptive-evidence-v20",
        "agent_evidence_planning": "competing-predictions-v1",
    }
    for mode in assessment.SHARED_VERSIONS:
        state = agent_policy.initial_state(dict(args, agent_proposition_review=mode))
        assert delivery_policy.authority(state)["propositionReview"] == mode
        ctx["inputs"]["propositionReview"] = mode
        _, draft_text = assessment.extend(ctx, {}, evaluation_choices.Review, "")
        bounded = mode in (assessment.BOUNDED, assessment.RELATIVE)
        assert (assessment.BOUNDED_DRAFT in draft_text) == bounded
        assert (assessment.SUCCINCT_DRAFT in draft_text) == (
            mode == assessment.SUCCINCT
        )
        long = dict(
            answer("unresolved", ("e1", "e2")), answer="x" * 321, limit="y" * 319
        )
        assert assessment.checked(long, ctx, wire=True)
        assert not assessment.checked(dict(long, limit="y" * 320), ctx, wire=True)
        assert not assessment.checked(answer("support"), ctx, wire=True)
        assert not assessment.checked(answer("unresolved"), ctx, wire=True)
        proposal = answer("unresolved", ("e1", "e2"))
        _, draft = assessment.detach({"proposition": proposal}, ctx, wire=True)
        review = dict(ctx, phase="review", draft=draft)
        payload: dict = {}
        _, instructions = assessment.extend(
            review, payload, evaluation_choices.Review, ""
        )
        assert payload["proposal"] == proposal
        assert (assessment.BOUNDED_REVIEW in instructions) == bounded
        assert (assessment.SUCCINCT_REVIEW in instructions) == (
            mode == assessment.SUCCINCT
        )
        for allow, length in ((True, 321), (False, 310), (False, 338), (True, 200)):
            _, vote = assessment.detach(
                {"proposition": {"accept": allow, "reason": "x" * length}},
                review,
                wire=True,
            )
            assert bool(assessment.result(draft, vote)) == (allow and length <= 320)
            assert bool(vote["proposition"]) == (length <= 320)


def test_reviewed_local_fact_retains_citation_and_never_executes_markup():
    ctx = context("support")
    _, scope = assessment.detach(
        {"proposition": dict(answer(), answer="[bad](url)\n<strong>only</strong>")},
        ctx,
        wire=True,
    )
    seen: set[str] = set()
    text = "\n".join(
        _proposition(
            scope,
            {"r1": ctx["available"][0]},
            {"id1": {"sourceId": "web"}},
            False,
            seen,
        )
    )
    assert "[evidence:id1]" in text and "Verifiable quotation." in text
    assert "[bad](url)" not in text and "<strong>" not in text
    assert seen == {"r1"}


def test_gap_omission_cannot_hide_a_scoped_citation_from_the_reviewer():
    from need2code.research import material_routes
    from need2code.research.identity import bound_hash

    market = {"language": "en"}
    entry = {"hypothesisId": "H1", "market": market}
    scope = {"hypothesis": {"id": "H1"}, "market": market}
    source = {
        "analysisAdmission": {
            "scopes": [entry, dict(entry, hypothesisId="H2")],
            "units": [dict(entry, evidenceId="a", key="win", admitted=True)],
        },
        "processedKeys": ["win"],
        "claims": [{"id": "c", "data": {"analysisWorkKey": "win"}}],
        "evidence": [{"id": "a", "kind": "article", "sourceId": "web"}],
        "observations": [{"ref": "r1", "claimId": "c"}],
    }
    claim = answer(refs=("r1",))
    current = {
        "scope": scope,
        "draft": {"proposition": claim, "omitted": [{"ref": "r1"}]},
    }
    reviews = {"scopes": [current]}

    def cells():
        return material_routes.summary(source, reviews, scope)["routes"][0]["statuses"]

    assert cells() == ["omitted", "not_eligible"]
    source["propositionReview"] = assessment.VERSION
    assert cells() == ["omitted", "not_eligible"]
    source["propositionReview"] = assessment.ROUTED
    assert cells() == ["omitted+proposition_assigned", "not_eligible"]
    current["review"] = {
        "omissionsAccepted": False,
        "decisionAccepted": False,
        "judgments": [],
    }
    assert cells() == ["omitted+proposition_rejected", "not_eligible"]
    current["review"]["proposition"] = {"accept": True, "draftHash": bound_hash(claim)}
    assert cells() == ["omitted+proposition_retained", "not_eligible"]
    cell = material_routes.rows(source, reviews)[0]["scopes"][0]
    assert cell["propositionUsed"] == cell["omitted"] == 1
    assert cell["retained"] == cell["used"] == 0
    claim["limit"] = "different"
    with pytest.raises(ResearchError):
        cells()
