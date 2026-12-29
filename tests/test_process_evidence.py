"""A local operational fact is useful even if the effect is unknown."""

import pytest
from test_background_admission import _context, _output

from need2code.research import analysis, delivery_policy, process_evidence
from need2code.research.identity import stringify
from need2code.research.persistence import ResearchError


def _priority(question, lines, topics=(), tasks=()):
    work = {
        "hypothesis": {"question": question},
        "passages": [{"ref": str(i), "quote": s} for i, s in enumerate(lines)],
    }
    return process_evidence.priority_refs(work, tasks, {"backgroundTopics": topics})


def test_partial_mechanism_and_prior_topics_are_soft_hints():
    question = "Does automating library renewal reduce overdue loans?"
    lines = [
        "Library renewal dashboard",
        "Library renewal logs are visible to staff.",
        "Library renewal records must be audited before submission.",
    ]
    assert _priority(question, lines) == ["2"]
    assert _priority(
        question, lines, ["renewal records must be audited before submission"]
    ) == ["1"]
    assert _priority(question, lines[1:2]) == []
    assert (
        _priority(
            question, ["Renewal dashboard\nPayroll records are deleted.", "Hours"]
        )
        == []
    )


def test_question_specific_task_can_supply_the_missing_link():
    lines = ["固件更新", "校准日志仅保留当前设备的数据，重新配对后删除。"]
    question = "升级能否提升传感器精度？"
    assert not _priority(question, lines)
    task = {"expectedInformation": "校准日志如何复核？"}
    assert _priority(question, lines, tasks=[task]) == ["1"]


def test_complementary_issuer_step_is_a_hint_only_for_process_searches():
    from need2code.research.primary_leads import by_record

    leads = [
        {
            "sourceId": "web",
            "title": "Library membership",
            "url": "https://book.org/opinion",
            "snippet": "Library reader reviews.",
        },
        {
            "sourceId": "web",
            "title": "Renewal",
            "url": "https://blog.library.org/kb/renewal",
            "snippet": "Select renewal before the cutoff.",
        },
        {
            "sourceId": "web",
            "title": "Documentation",
            "url": "https://docs.catalog.org/manual/logs",
            "snippet": "Reservation records are deleted after 10 days.",
        },
    ]
    specs = [{"url": lead["url"], "id": i} for i, lead in enumerate(leads)]
    seed = {
        "intent": "context",
        "query": "renewal reservation guide",
        "searchPivot": {"focus": "renewal reservation", "gapKind": "alternatives"},
    }

    def rank(task, enabled):
        return by_record(
            task,
            specs,
            {"candidates": leads},
            scene_records=True,
            process_context=enabled,
        )

    ordered, strong = rank(seed, True)
    assert sorted(ordered, key=lambda x: x["id"]) == specs
    assert {r["id"] for r in ordered[:2]} == {1, 2}
    assert ordered[1]["url"] in strong
    for change in (
        {"intent": "challenge"},
        {"intent": "support"},
        {"query": "renewal reservation control group"},
    ):
        assert rank({**seed, **change}, True) == rank({**seed, **change}, False)


def test_control_must_specify_the_record_and_consequence_in_one_instruction():
    item = {"title": "Warehouse inventory", "url": "https://warehouse.org/features"}
    check = process_evidence.configuration
    terms = {"warehouse"}
    target = {"inventory": "inventory"}
    assert check(
        item, [("enable only visible records with permission", set())], terms, target
    )
    assert not check(
        item,
        [("enable access with permission. only visible records", set())],
        terms,
        target,
    )
    assert not check(
        item, [("enable only visible records with permission", set())], terms, {}
    )


def test_a_document_request_can_admit_a_firsthand_constraint_without_relaxing_checks():
    context = _context()
    quote = "Renewal records are deleted after 30 days."
    context.update(
        material={"sourceId": "web"},
        plan={
            "tasks": [
                {
                    "sourceId": "web",
                    "intent": "context",
                    "language": "en",
                    "hypothesisIds": ["h"],
                    "expectedInformation": "User manual for renewal records",
                }
            ]
        },
    )
    context["work"].update(
        market={"language": "en"},
        hypothesis={"id": "h"},
        passages=[{"ref": "p0", "quote": quote, "start": 0, "end": len(quote)}],
    )
    raw = _output("constraint", statement=quote)
    result = analysis.validate(stringify(raw), context)
    assert result["claims"] == raw["claims"]
    assert result["claims"][0]["stance"] == "context"
    for label in ("general_advice", "illustration", "off_scope", "no_finding"):
        assert not analysis.validate(
            stringify({**raw, "contribution": label}), context
        )["claims"]
    with pytest.raises(ResearchError, match="UNREGISTERED_QUOTE"):
        analysis.validate(stringify(_output("constraint", passageRefs=["p1"])), context)
    context["analysisAdmission"]["profile"] = "adaptive-evidence-v15"
    assert not analysis.validate(stringify(raw), context)["claims"]


@pytest.mark.django_db
@pytest.mark.parametrize("profile", ["adaptive-evidence-v15", delivery_policy.FOCUSED])
def test_one_pass_guidance_is_versioned_without_new_requests(profile):
    from test_agent_actions import TARGET
    from test_analysis_admission import admitted_run

    from need2code.research import analysis_budget

    run, state, _ = admitted_run(text="Researchers lost notes.", closed=False)
    state["deliveryPolicy"] = delivery_policy.initial(
        delivery_policy.V6_PROTOCOL, adaptive=True, reading_version=profile
    )
    state["deliveryPolicy"]["closure"] = {"reason": "no_ready_source_work"}
    analysis_budget.freeze(run, state)
    work = analysis.prepare(run, state, TARGET)
    analysis.authorize(run, state, work)
    messages = work["request"]["messages"]
    instruction = (
        "can fill part of a gap as context without proving the outcome"
        if profile in delivery_policy.FLOW_VERSIONS
        else "partial answer"
    )
    assert (instruction in messages[-1]["content"]) == (
        profile == delivery_policy.FOCUSED
    )
    assert work["context"]["analysisAdmission"]["profile"] == profile


def test_background_only_has_no_direction_and_cannot_create_a_mixed_decision():
    from need2code.research import decision_basis

    reading = {"profile": delivery_policy.FOCUSED}
    facts = [{"role": "context"}]
    hypothesis = {"importance": "core"}
    for proposed in ("mixed", "promising", "unpromising"):
        assert (
            decision_basis.opportunity(hypothesis, proposed, facts, reading=reading)
            == "unknown"
        )
    assert (
        decision_basis.opportunity(
            hypothesis, "mixed", facts, reading={"profile": "adaptive-evidence-v15"}
        )
        == "mixed"
    )
    both = [{"role": "oppose"}, {"role": "support"}]
    assert (
        decision_basis.opportunity(hypothesis, "mixed", both, reading=reading)
        == "mixed"
    )
    scopes = [
        {"hypothesis": hypothesis, "observations": facts, "opportunity": "unknown"},
        {
            "hypothesis": hypothesis,
            "observations": both[1:],
            "opportunity": "promising",
        },
    ]
    assert decision_basis.aggregate(scopes, "mixed", reading=reading) == "unknown"
