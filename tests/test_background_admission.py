"""Route background at extraction without widening the evidence boundary."""

from types import SimpleNamespace

import pytest

from need2code.research import analysis, analysis_budget, delivery_policy
from need2code.research.identity import bound_hash, stringify
from need2code.research.persistence import ResearchError


def _context(profile=delivery_policy.FOCUSED):
    return {
        "work": {
            "passages": [{"ref": "p0", "quote": "Example.", "start": 0, "end": 8}]
        },
        "phase": "analysis",
        "analysisAdmission": {"profile": profile},
        "priorCoverage": {"backgroundTopics": ["catalog"]},
    }


def _output(contribution, **kwargs):
    candidate = {
        "semanticKey": "catalog",
        "statement": "The catalog is local.",
        "stance": "context",
        "passageRefs": ["p0"],
        "limitations": [],
        "relation": "new",
        **kwargs,
    }
    return {
        "claims": [candidate],
        "reviewedPassageRefs": ["p0"],
        "contribution": contribution,
    }


@pytest.mark.parametrize(
    "label", ["illustration", "off_scope", "redundant", "no_finding"]
)
def test_background_without_a_contribution_cannot_enter_reviews(label):
    raw = _output(label)
    assert analysis.validate(stringify(raw), _context()) == {
        "claims": [],
        "reviewedPassageRefs": ["p0"],
    }
    with pytest.raises(ResearchError, match="ANALYSIS_COVERAGE_MISMATCH"):
        analysis.validate(stringify({**raw, "reviewedPassageRefs": []}), _context())
    with pytest.raises(ResearchError, match="UNREGISTERED_QUOTE"):
        analysis.validate(stringify(_output(label, passageRefs=["p1"])), _context())


@pytest.mark.parametrize(
    ("label", "attrs"),
    [
        ("constraint", {}),
        ("requested_example", {}),
        ("illustration", {"stance": "oppose"}),
        ("off_scope", {"stance": "support"}),
        ("redundant", {"relation": "corroboration"}),
        ("no_finding", {"relation": "contradiction"}),
    ],
)
def test_material_findings_keep_all_review_requirements(label, attrs):
    value = _output(label, **attrs)
    result = analysis.validate(stringify(value), _context())
    assert result["claims"] == value["claims"]
    assert "contribution" not in result


def test_duplication_needs_prior_background_and_preserves_historical_runs():
    value = _output("redundant", relation="duplicate")
    raw = stringify(value)
    assert not analysis.validate(raw, _context())["claims"]
    assert analysis.validate(raw, {**_context(), "priorCoverage": {}})["claims"]
    legacy = _context("adaptive-evidence-v14")
    with pytest.raises(ResearchError, match="INVALID_ANALYSIS_OUTPUT"):
        analysis.validate(raw, legacy)
    del value["contribution"]
    assert analysis.validate(stringify(value), legacy) == value


def test_coverage_is_scoped_verified_and_excludes_unfinished_work():
    pending = {"hypothesis": {"id": "h"}, "market": {"language": "en"}}
    unit = {"hypothesisId": "h", "market": pending["market"]}
    units = [
        {**unit, "key": "a"},
        {**unit, "key": "b", "hypothesisId": "different"},
        {**unit, "key": "c", "market": {"language": "en", "region": "US"}},
        {**unit, "key": "d"},
        {**unit, "key": "e"},
    ]
    claims = [
        {"id": i, "data": {"analysisWorkKey": i, "semanticKey": i}} for i in "abcde"
    ]
    rows = [SimpleNamespace(pk=r["id"], data=stringify(r["data"])) for r in claims]
    manifest = {
        "units": units,
        "rounds": [{"keys": list("abcd")}, {"keys": ["e"]}],
        "checkpoints": [
            {"outcomes": []},
            {
                "outcomes": [
                    {
                        "roles": ["support" if i == 3 else "context"],
                        "claimHash": bound_hash(r),
                    }
                    for i, r in enumerate(claims[:4])
                ]
            },
        ],
    }
    assert analysis._coverage(manifest, pending, rows) == {
        "missingDirections": ["oppose"],
        "backgroundTopics": ["a"],
    }
    rows[0].data = stringify({**claims[0]["data"], "semanticKey": "changed"})
    with pytest.raises(ResearchError, match="ANALYSIS_CLAIM_CHANGED"):
        analysis._coverage(manifest, pending, rows)


@pytest.mark.django_db
def test_prior_coverage_is_bound_and_empty_extraction_schedules_no_review():
    from test_agent_actions import TARGET
    from test_agent_observation import commit_analysis
    from test_analysis_admission import admitted_run

    run, state, _ = admitted_run(text="Researchers lost notes.", closed=False)
    state["deliveryPolicy"] = delivery_policy.initial(
        delivery_policy.V6_PROTOCOL,
        adaptive=True,
        reading_version=delivery_policy.FOCUSED,
    )
    state["deliveryPolicy"]["closure"] = {"reason": "no_ready_source_work"}
    analysis_budget.freeze(run, state)
    work = analysis.prepare(run, state, TARGET)
    context = work["context"]
    assert context["priorCoverage"]["backgroundTopics"] == []
    context["priorCoverage"]["backgroundTopics"].append("unverified")
    with pytest.raises(ResearchError, match="ANALYSIS_CONTEXT_CHANGED"):
        analysis.authorize(run, state, work)
    context["priorCoverage"]["backgroundTopics"].clear()
    analysis.authorize(run, state, work)
    commit_analysis(run, state, work, _output("illustration"))
    assert not analysis.claim_rows(run, state)


def test_reading_goal_selects_only_an_applicable_approved_subquestion():
    goal = "Which renewal requests fail when a loan expires?"
    task = {
        "sourceId": "web",
        "hypothesisIds": ["catalog"],
        "language": "en",
        "region": "US",
        "intent": "context",
        "expectedInformation": goal,
    }
    work = {
        "hypothesis": {"id": "catalog"},
        "market": {"language": "en", "region": "us"},
        "passages": [{"quote": "Renewal requests fail after the loan expires."}],
    }
    source = {"sourceId": "web"}
    other = {**task, "expectedInformation": "Supported export formats and fees"}
    for change in [
        {"hypothesisIds": ["other"]},
        {"sourceId": "manual"},
        {"region": "CA"},
        {"language": "fr"},
        {"intent": "challenge"},
        {"intent": "support"},
    ]:
        plan = {"tasks": [other, {**task, **change}]}
        assert analysis._reading_goal(plan, work, source) is None
    assert analysis._reading_goal({"tasks": [other, task]}, work, source) == goal
    doc = {
        **task,
        "expectedInformation": "What renewal requests fail under the user manual?",
    }
    context = {
        **_context("adaptive-evidence-v15"),
        "work": {**_context()["work"], **work},
        "material": source,
        "plan": {"tasks": [doc]},
    }
    context["work"]["passages"] = [
        {
            **_context()["work"]["passages"][0],
            "quote": "Renewal requests fail.",
            "end": 22,
        }
    ]
    for label in ("general_advice", "constraint"):
        assert not analysis.validate(stringify(_output(label)), context)["claims"]
    for label in ("issuer_record", "observation"):
        assert analysis.validate(stringify(_output(label)), context)["claims"]
    assert analysis.validate(
        stringify(_output("constraint", relation="contradiction")), context
    )["claims"]
    context["plan"] = {"tasks": [task]}
    assert analysis.validate(stringify(_output("constraint")), context)["claims"]
    assert (
        analysis._reading_goal({"tasks": [task]}, work, {"sourceId": "manual"}) is None
    )
