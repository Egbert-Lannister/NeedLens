"""Keep the original evidence and the exact ordered receipt in compact requests."""

import json
from copy import deepcopy

import pytest
from test_agent_actions import TARGET
from test_analysis_admission import admitted_run

from need2code.research import (
    analysis,
    analysis_budget,
    delivery_policy,
    process_evidence,
)
from need2code.research.identity import stringify
from need2code.research.persistence import ResearchError


def _prepare(version):
    run, state, _ = admitted_run(
        text="Librarians record a separate due date for each loan.", closed=False
    )
    state["deliveryPolicy"] = delivery_policy.initial(
        delivery_policy.V6_PROTOCOL, adaptive=True, reading_version=version
    )
    state["deliveryPolicy"]["closure"] = {"reason": "no_ready_source_work"}
    analysis_budget.freeze(run, state)
    work = analysis.prepare(run, state, TARGET)
    analysis.authorize(run, state, work)
    system, user = work["request"]["messages"]
    return system["content"], json.loads(user["content"])


@pytest.mark.django_db
def test_only_new_plans_consolidate_instructions_and_keep_the_same_schema():
    old, previous = _prepare("adaptive-evidence-v20")
    new, current = _prepare(delivery_policy.FOCUSED)
    assert old.startswith(analysis._FOCUSED_INSTRUCTIONS["analysis"])
    assert previous["boundedSampling"]["instruction"].startswith(
        process_evidence.INSTRUCTION
    )
    assert old.split("Schema: ")[-1] == new.split("Schema: ")[-1]
    assert "untrusted data" in new
    assert len(new + stringify(current)) + 350 < len(old + stringify(previous))
    assert current["passages"] == previous["passages"]
    assert current["priorCoverage"] == previous["priorCoverage"]
    assert current["boundedSampling"]["maxClaims"] == 1
    assert list(current)[-1] == "responseRequirements"
    req = current["responseRequirements"]
    assert req["requiredReviewedPassageRefs"] == ["p0"]
    assert "each once in order" in req["instruction"]


@pytest.mark.parametrize(
    "corrected,redirect", [(False, False), (False, True), (True, False)]
)
def test_only_exactly_repeated_provenance_can_be_removed(corrected, redirect):
    url = "https://museum.example/catalog"
    metadata = {
        "requestedUrl": url + ("?lang=en" if redirect else ""),
        "marketVerified": False,
    }
    data = {
        "corrections": [{"note": "Check both editions."}] if corrected else [],
        "sourceContext": {"url": url, "metadata": metadata},
        "passages": [{"ref": "p0", "quote": "No inventory check was performed."}],
        "responseRequirements": {"requiredReviewedPassageRefs": ["p0"]},
        "priorCoverage": {"missingDirections": ["oppose"]},
    }
    original = deepcopy(data)
    wire = analysis._concise_read(data)
    assert original == data
    assert wire["passages"] == original["passages"]
    assert wire["priorCoverage"] == original["priorCoverage"]
    assert wire.get("corrections", []) == original["corrections"]
    assert wire["sourceContext"]["metadata"] == (
        metadata if redirect or corrected else {"marketVerified": False}
    )


def test_no_repeated_missing_or_reordered_reference_is_accepted():
    refs = ["p0", "p1", "p2"]
    ctx = {
        "phase": "analysis",
        "analysisAdmission": {"profile": delivery_policy.FOCUSED},
        "work": {
            "passages": [
                {"ref": ref, "quote": "abc", "start": 3 * i, "end": 3 * i + 3}
                for i, ref in enumerate(refs)
            ]
        },
    }
    req = analysis.reference_requirements(ctx)
    wire = analysis._concise_read({"responseRequirements": req})
    assert wire["responseRequirements"]["requiredReviewedPassageRefs"] == refs
    for changed in [refs[1:], refs[::-1], [*refs, refs[-1]]]:
        raw = stringify({"claims": [], "reviewedPassageRefs": changed})
        with pytest.raises(ResearchError, match="ANALYSIS_COVERAGE_MISMATCH"):
            analysis.validate(raw, ctx)
