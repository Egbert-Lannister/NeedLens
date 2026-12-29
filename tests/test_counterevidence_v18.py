"""Opposition is a checked, scope-specific finding even on unresolved gaps."""

from copy import deepcopy

import pytest
from test_evaluation_compact_wire import _context
from test_evidence_needs import plan_for
from test_gap_evidence_choices import draft_reply, review_reply

from need2code.research import approval, delivery_policy, evaluation
from need2code.research import evaluation_choices as choices
from need2code.research.identity import stringify
from need2code.research.persistence import ResearchError


def scope(*roles, profiled=False):
    context = _context()
    plan = plan_for()
    hypothesis = plan["hypotheses"][0]
    if not profiled:
        hypothesis.pop("evidenceProfile")
    hypothesis["question"] = (
        "Do blind assessments reduce grading discrepancies across classrooms?"
    )
    context["inputs"]["plan"] = plan
    context["gaps"] = list(approval.gaps(plan))
    context["scope"] = {"hypothesis": hypothesis, "market": plan["markets"][0]}
    context["analysisAdmission"]["profile"] = delivery_policy.FOCUSED
    context["evaluationDraftProtocol"] = delivery_policy.EVALUATION_DRAFT_KEYS
    context["available"] = context["available"][: len(roles)]
    for item, role in zip(context["available"], roles, strict=True):
        item.update(
            role=role,
            hypothesisFit="contextual" if role == "context" else "direct",
            audienceFit="match",
        )
    wire = draft_reply(choices.payload(context)["evidence"])
    wire["gapStatus"] = {gap["kind"]: "open" for gap in context["gaps"]}
    return context, wire


def judgment(context, result, kind):
    index = [g["kind"] for g in context["gaps"]].index(kind)
    return result["judgments"][index]


@pytest.mark.parametrize("status", ["answered", "open", "user_required"])
def test_context_remains_citable_without_implying_an_opposing_result(status):
    context, wire = scope("context", "context")
    wire["gapStatus"]["counterevidence"] = status
    wire["opportunity"] = "mixed"
    wire["evidenceUse"]["e1"]["gaps"] = ["counterevidence", "alternatives"]
    wire["evidenceUse"]["e2"]["gaps"] = ["counterevidence"]
    draft = evaluation.validate(stringify(wire), context)
    gap = judgment(context, draft, "counterevidence")
    assert gap["observationRefs"] == [] and gap["proposalStatus"] == status
    assert gap["status"] == ("open" if status == "answered" else status)
    assert draft["opportunity"] == "unknown"
    assert judgment(context, draft, "alternatives")["observationRefs"] == ["item-0:0"]
    assert [row["ref"] for row in draft["omitted"]] == ["item-1:0"]
    review = {**context, "phase": "review", "draft": draft}
    view = choices.payload(review)
    assert view["questions"]["counterevidence"]["listedEvidence"] == []
    assert view["questions"]["alternatives"]["listedEvidence"] == ["e1"]
    assert view["draftOmissions"][0]["evidence"] == "e2"
    assert set(view["evidence"]) == {"e1", "e2"}
    reply = review_reply()
    reply["omissionsAccepted"] = False
    reply["gapDecisions"]["alternatives"]["verdict"] = "reject"
    checked = evaluation.validate(stringify(reply), review)
    assert not checked["omissionsAccepted"]
    assert judgment(context, checked, "alternatives")["witnesses"] == []


def test_direction_requires_fit_and_the_reviewer_only_witnesses_admitted_refs():
    context, wire = scope("support", "oppose", "oppose", "oppose", "context")
    context["available"][1]["audienceFit"] = "not_required"
    context["available"][2]["audienceFit"] = "mismatch"
    context["available"][3]["hypothesisFit"] = "uncertain"
    for assignment in wire["evidenceUse"].values():
        assignment["gaps"] = ["counterevidence", "audience"]
    wire["opportunity"] = "mixed"
    wire["gapStatus"]["counterevidence"] = "answered"
    draft = evaluation.validate(stringify(wire), context)
    gap = judgment(context, draft, "counterevidence")
    assert gap["observationRefs"] == ["item-1:0"]
    assert gap["status"] == "answered" and draft["opportunity"] == "mixed"
    review = {**context, "phase": "review", "draft": draft}
    checked = evaluation.validate(stringify(review_reply()), review)
    witnesses = judgment(context, checked, "counterevidence")["witnesses"]
    assert [entry["text"] for entry in witnesses] == [
        context["available"][1]["citation"]["quote"]
    ]
    gap["observationRefs"].append("item-4:0")
    with pytest.raises(ResearchError, match="EVALUATION_ADJUDICATION_CHANGED"):
        evaluation.validate_canonical(draft, context)


def test_mixed_requires_both_directions_in_selected_evidence_and_on_replay():
    context, wire = scope("support", "oppose")
    wire["opportunity"] = "mixed"
    wire["evidenceUse"]["e2"]["gaps"] = []
    draft = evaluation.validate(stringify(wire), context)
    assert draft["opportunity"] == "unknown"
    with pytest.raises(ResearchError, match="EVALUATION_ADJUDICATION_CHANGED"):
        evaluation.validate_canonical({**draft, "opportunity": "mixed"}, context)
    wire["evidenceUse"]["e1"]["gaps"] = ["counterevidence", "counterevidence"]
    with pytest.raises(ResearchError, match="INVALID_EVALUATION_OUTPUT"):
        evaluation.validate(stringify(wire), context)


@pytest.mark.parametrize("status", ["open", "user_required", "answered"])
def test_canonical_replay_requires_complete_ordered_witnesses_per_gap(status):
    context, wire = scope("oppose", "oppose")
    for assignment in wire["evidenceUse"].values():
        assignment["gaps"] = ["counterevidence", "audience"]
    wire["gapStatus"]["counterevidence"] = status
    draft = evaluation.validate(stringify(wire), context)
    review = {**context, "phase": "review", "draft": draft}
    checked = evaluation.validate(stringify(review_reply()), review)
    assert evaluation.validate_canonical(checked, review) == checked
    gap = judgment(context, checked, "counterevidence")
    first, second = gap["witnesses"]
    for invalid in ([], [first], [second, first], [first, first]):
        gap["witnesses"] = invalid
        with pytest.raises(ResearchError, match="UNWITNESSED_GAP_ANSWER"):
            evaluation.validate_canonical(checked, review)
    # A matching substring is insufficient even with valid UTF-16 positions.
    gap["witnesses"] = [{**first, "text": first["text"][:3], "end": 3}, second]
    with pytest.raises(ResearchError, match="QUOTE_LOCATOR_MISMATCH"):
        evaluation.validate_canonical(checked, review)


def test_unregistered_or_rejected_quotes_cannot_reappear_during_replay():
    context, wire = scope("context")
    wire["gapStatus"]["counterevidence"] = "user_required"
    draft = evaluation.validate(stringify(wire), context)
    review = {**context, "phase": "review", "draft": draft}
    checked = evaluation.validate(stringify(review_reply()), review)
    audience = judgment(context, checked, "audience")
    counter = judgment(context, checked, "counterevidence")
    counter["witnesses"] = audience["witnesses"]
    with pytest.raises(ResearchError, match="UNREGISTERED_REVIEW_WITNESS"):
        evaluation.validate_canonical(checked, review)
    counter["witnesses"] = []
    for verdict in ("rejected", "uncertain"):
        audience["verdict"] = verdict
        with pytest.raises(ResearchError, match="UNREGISTERED_REVIEW_WITNESS"):
            evaluation.validate_canonical(checked, review)


def test_open_background_replay_is_stricter_only_after_v17():
    context, wire = scope("context")
    draft = evaluation.validate(stringify(wire), context)
    review = {**context, "phase": "review", "draft": draft}
    checked = evaluation.validate(stringify(review_reply()), review)
    historical = deepcopy(review)
    historical["analysisAdmission"]["profile"] = "adaptive-evidence-v17"
    assert checked == evaluation.validate(stringify(review_reply()), historical)
    judgment(context, checked, "audience")["witnesses"] = []
    assert evaluation.validate_canonical(checked, historical) == checked
    with pytest.raises(ResearchError, match="UNWITNESSED_GAP_ANSWER"):
        evaluation.validate_canonical(checked, review)


def test_profiled_rival_test_still_requires_independent_adjudication():
    context, wire = scope("support", "context", profiled=True)
    wire["gapStatus"]["challenge_test"] = "answered"
    for assignment in wire["evidenceUse"].values():
        assignment["gaps"] = ["challenge_test", "comparison"]
    draft = evaluation.validate(stringify(wire), context)
    assert judgment(context, draft, "challenge_test")["observationRefs"] == ["item-0:0"]
    review = {**context, "phase": "review", "draft": draft}
    reply = review_reply()
    reply["gapDecisions"] = {
        gap["kind"]: reply["gapDecisions"]["audience"] for gap in context["gaps"]
    }
    reply["challengeBasis"] = "direct_test"
    evaluation.validate(stringify(reply), review)
    reply["challengeBasis"] = "opposition"
    with pytest.raises(ResearchError, match="EVALUATION_CHALLENGE_CHANGED"):
        evaluation.validate(stringify(reply), review)


def test_historical_request_and_draft_stay_intact_and_only_exact_repeats_shrink():
    context, wire = scope("context")
    wire["evidenceUse"]["e1"]["gaps"] = ["counterevidence", "alternatives"]
    wire["opportunity"] = "mixed"
    previous = deepcopy(context)
    previous["analysisAdmission"]["profile"] = "adaptive-evidence-v17"
    old = evaluation.validate(stringify(wire), previous)
    assert old["opportunity"] == "mixed"
    assert judgment(previous, old, "counterevidence")["observationRefs"] == ["item-0:0"]
    original = choices.payload(previous)
    view = choices.payload(context)
    assert view["questions"] == list(original["questions"])
    assert view["evidence"] == original["evidence"]
    assert len(stringify(view)) + len(choices.instructions(context, view)) < len(
        stringify(original)
    ) + len(choices.instructions(previous, original))
    context["gaps"][0]["expectedInformation"] = "Check actual graders."
    assert choices.payload(context)["questions"]["audience"] == "Check actual graders."
