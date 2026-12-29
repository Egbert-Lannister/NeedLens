"""Offline accounting cannot reclassify quotations or mutate the frozen decision."""

import json
from copy import deepcopy

import pytest
from test_agent_actions import TARGET
from test_analysis_admission import admitted_run, extract_all
from test_investigation_evaluation import commit
from test_investigation_progress import saved_for

from need2code.research import evaluation, evidence_trace, runtime_baseline


@pytest.mark.django_db
@pytest.mark.parametrize("empty", [True, False])
def test_verified_admission_connects_units_to_claims_and_decisions(empty):
    run, state, plan = admitted_run(text="Researchers lose notes. " * 3000)
    units = extract_all(run, state, plan, empty=empty)
    run.currentStage = "evaluating"
    source = evaluation.inputs(run, state)
    state["pythonEvaluationScopes"] = saved_for(source, answered={"audience"})
    row = commit(run, state, evaluation.prepare(run, state, TARGET))
    result = json.loads(row.data)
    reading = runtime_baseline._reading(result, run.pk, row.revision, row.round)
    trail = reading["evidence_trace"]
    groups = [trail[k]["counts"] for k in ("core", "supporting")]
    assert sum(g["admitted_windows"] for g in groups) == len(units)
    assert sum(g["claims"] for g in groups) == (0 if empty else len(units))
    assert sum(g["windows_without_claim"] for g in groups) == (
        len(units) if empty else 0
    )
    assert sum(g["available"] for g in groups) == len(source["observations"])
    assert sum(g["assigned"] + g["omitted"] for g in groups) == len(
        source["observations"]
    )
    assert len(trail["core"]["by_gap_kind"]) == 7
    assert "Researchers" not in json.dumps(trail)


def test_stage_counts_separate_citations_scope_and_gap_approval():
    core = {"id": "h", "importance": "core"}
    extra = {"id": "alt", "importance": "supporting"}
    background = {
        "ref": "c:0",
        "role": "context",
        "hypothesisId": "h",
        "audienceFit": "match",
    }
    direction = {**background, "ref": "c:1", "role": "support"}
    other = {**direction, "ref": "d:0", "hypothesisId": "alt"}
    claim = {
        "hypothesisId": "h",
        "analysisWorkKey": "w",
        "stance": "context",
        "semanticReview": {"citations": [{"role": "support"}] * 3},
        "quoteFidelity": {
            "citations": [{"hypothesisFit": "contextual", "audienceFit": "match"}]
        },
        "citations": [{}, {}, {}],
    }
    result: dict = {
        "opportunity": "mixed",
        "inputSnapshot": {
            "plan": {"hypotheses": [core, extra]},
            "analysisAdmission": {
                "units": [
                    {
                        "key": "w",
                        "admitted": True,
                        "hypothesisId": "h",
                        "evidenceId": "a",
                    }
                ]
            },
            "claims": [{"id": "c", "data": claim}],
            "observations": [background, direction, other],
        },
        "scopes": [
            {
                "hypothesis": core,
                "reviewAccepted": False,
                "observations": [background, direction],
            },
            {"hypothesis": extra, "reviewAccepted": True, "observations": [other]},
        ],
        "gaps": [
            {
                "id": "g",
                "hypothesisId": "h",
                "kind": "counterevidence",
                "reviewVerdict": "passed",
                "status": "open",
            }
        ],
        "reviews": {
            "scopes": [
                {
                    "draft": {
                        "judgments": [
                            {
                                "gapId": "g",
                                "status": "open",
                                "proposalStatus": "answered",
                                "observationRefs": ["c:1"],
                            }
                        ]
                    }
                }
            ]
        },
    }
    before = deepcopy(result)
    trial = evidence_trace.trace(result)
    assert result == before
    assert trial["core"]["citation_transitions"] == {
        "support_to_context": 1,
        "support_to_support": 1,
        "support_to_filtered": 1,
    }
    assert trial["core"]["counts"]["assigned"] == 2
    assert trial["core"]["counts"]["in_accepted_scopes"] == 0
    assert trial["decision_check"]["offline_candidate"] == "unknown"
    assert trial["core"]["direction_to_background_fit"] == {"contextual_match": 1}
    assert trial["supporting"]["by_gap_kind"] == {}
    assert trial["core"]["by_gap_kind"]["counterevidence"] == {
        "proposal_answered": 1,
        "draft_open": 1,
        "review_passed": 1,
        "final_open": 1,
        "no_opposition": 1,
    }
    result["scopes"][0]["reviewAccepted"] = True
    assert (
        evidence_trace.trace(result)["decision_check"]["offline_candidate"] == "mixed"
    )
    result["scopes"][0]["observations"] = [background]
    assert (
        evidence_trace.trace(result)["decision_check"]["offline_candidate"] == "unknown"
    )
    claim["analysisWorkKey"] = "outside"
    with pytest.raises(ValueError, match="not bound"):
        evidence_trace.trace(result)
