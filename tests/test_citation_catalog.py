"""Finer references are a view over one approved analysis, not a new source."""

import json
from copy import deepcopy

import pytest

from need2code.compat import utf16_length, utf16_slice
from need2code.research import (
    analysis,
    analysis_budget,
    delivery_policy,
    evaluation,
    evaluation_audit,
)
from need2code.research.identity import bound_hash, stringify
from need2code.research.persistence import ResearchError

INTRO = "🗂 Research instruments include recorder bags. " * 7 + "\r\n"
RESULT = "Interviewed researchers lost their original notes before publication. " * 4
TEXT = INTRO + RESULT
PROFILE = delivery_policy.FOCUSED


def catalog(text=TEXT, count=1):
    return [
        {
            "evidenceId": "source",
            "start": 70 + i * utf16_length(text),
            "end": 70 + (i + 1) * utf16_length(text),
            "quote": text,
            "ref": f"p{i}",
        }
        for i in range(count)
    ]


def test_admission_and_legacy_hashes_unchanged_and_all_text_acknowledged():
    work = {"passages": catalog()}
    frozen = deepcopy(work)
    context = {
        "work": work,
        "phase": "analysis",
        "analysisAdmission": {"profile": PROFILE},
    }
    assert analysis.citable_passages(work, "adaptive-evidence-v11") == work["passages"]
    assert analysis.citable_passages(work, None) == work["passages"]
    refs = analysis.reference_requirements(context)["requiredReviewedPassageRefs"]
    assert refs == ["p0a", "p0b"]
    left, right = analysis.citable_passages(work, PROFILE)
    assert left["quote"] + right["quote"] == TEXT
    assert left["end"] == right["start"] == 70 + utf16_length(INTRO)
    assert utf16_slice(" " * 70 + TEXT, right["start"], right["end"]) == RESULT
    assert frozen == work
    claim = {
        "semanticKey": "notes",
        "statement": "Researchers lost notes.",
        "stance": "support",
        "passageRefs": ["p0b"],
        "limitations": [],
        "relation": "new",
    }
    value = {"claims": [claim], "reviewedPassageRefs": refs}
    assert analysis.validate(stringify(value), context) == value
    with pytest.raises(ResearchError, match="ANALYSIS_COVERAGE_MISMATCH"):
        analysis.validate(
            stringify({**value, "reviewedPassageRefs": refs[1:]}), context
        )
    for invalid in [["p0"], ["p0a", "p0a"], ["p1b"]]:
        claim["passageRefs"] = invalid
        with pytest.raises(ResearchError, match="UNREGISTERED_QUOTE"):
            analysis.validate(stringify(value), context)


@pytest.mark.parametrize(
    "text",
    [
        INTRO + "However, independent reviewers found the original files." + RESULT,
        "主办人已清点文件。" * 30 + "\n但是其他人员未核实。" * 30,
        "Unbroken chart data: " + "row\n" * 140,
        "示例。" + TEXT,
    ],
)
def test_qualifications_and_unbounded_tables_stay_attached(text):
    src = catalog(text)
    assert analysis.citable_passages({"passages": src}, PROFILE) == src


def test_splitting_never_exhausts_the_claims_citation_budget():
    for size in (6, 8, 9):
        src = catalog(count=size)
        parts = analysis.citable_passages({"passages": src}, PROFILE)
        assert len(parts) == max(size, 8)
        assert "".join(p["quote"] for p in parts) == TEXT * size
        assert len({p["ref"] for p in parts}) == len(parts)


@pytest.mark.django_db
def test_shorter_original_round_trips_through_both_reviews_and_audit():
    from test_agent_actions import TARGET
    from test_agent_observation import commit_analysis
    from test_analysis_admission import admitted_run

    run, state, _ = admitted_run(text=TEXT, closed=False)
    state["deliveryPolicy"] = delivery_policy.initial(
        delivery_policy.V6_PROTOCOL, adaptive=True, reading_version=PROFILE
    )
    state["deliveryPolicy"]["closure"] = {"reason": "no_ready_source_work"}
    analysis_budget.freeze(run, state)

    def prepare(kind, ref):
        work = analysis.prepare(
            run, state, TARGET, selection={"kind": kind, "ref": ref}
        )
        analysis.authorize(run, state, work)
        return work, json.loads(work["request"]["messages"][-1]["content"])

    while not state["analysisAdmission"]["stopReason"]:
        for key in state["analysisAdmission"]["rounds"][-1]["keys"]:
            work, payload = prepare("analyze", key)
            assert "".join(p["quote"] for p in payload["passages"]) == TEXT
            assert "opening" not in payload
            commit_analysis(
                run,
                state,
                work,
                {
                    "claims": [
                        {
                            "semanticKey": "lost",
                            "statement": "Researchers lost notes.",
                            "stance": "oppose",
                            "passageRefs": ["p0b"],
                            "limitations": ["Interview"],
                            "relation": "new",
                        }
                    ],
                    "reviewedPassageRefs": ["p0a", "p0b"],
                },
            )
        for row in analysis.claim_rows(run, state):
            if "quoteFidelity" in json.loads(row.data):
                continue
            work, payload = prepare("semantic", row.pk)
            assert payload["claim"]["citations"][0]["quote"] == RESULT
            assert INTRO not in stringify(payload)
            commit_analysis(
                run,
                state,
                work,
                {
                    "citations": [
                        {
                            "citationIndex": 0,
                            "audienceFit": "match",
                            "grounding": "explicit",
                            "role": "oppose",
                            "groundedStatement": "Researchers lost notes.",
                            "reason": "Interviews.",
                            "limitationNote": "Interview only.",
                        }
                    ]
                },
            )
            work, payload = prepare("fidelity", row.pk)
            item = payload["claim"]["citations"][0]
            assert (
                "allowedDecisionsByCitationIndex" not in payload["responseRequirements"]
            )
            assert "passed_direct_oppose_match" in item["allowedDecisions"]
            assert "passed_direct_support_match" not in item["allowedDecisions"]
            assert "".join(item["originalSegments"].values()) == RESULT
            commit_analysis(
                run,
                state,
                work,
                {
                    "citations": [
                        {
                            "citationIndex": 0,
                            "decision": "passed_direct_oppose_match",
                            "witnessIds": ["c0s0"],
                            "reason": "Interview.",
                        }
                    ]
                },
            )
        delivery_policy.advance(run, state)
    source = evaluation.inputs(run, state)
    assert source["observations"] and source["observations"][0]["role"] == "oppose"
    evaluation_audit.verify_claims(source)
    # Even an otherwise valid substring and recomputed claim key must be rejected.
    claim = source["claims"][0]["data"]
    claim["citations"][0]["start"] += 1
    claim["citations"][0]["quote"] = RESULT[1:]
    base = {
        k: v
        for k, v in claim.items()
        if k not in ("storageKey", "semanticReview", "quoteFidelity")
    }
    claim["storageKey"] = "python-claim:" + bound_hash(base)
    with pytest.raises(ResearchError, match="CLAIM_QUOTE_BINDING_CHANGED"):
        evaluation_audit.verify_claims(source)
