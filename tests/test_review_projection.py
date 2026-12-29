from copy import deepcopy

import pytest

from need2code.compat import utf16_length
from need2code.research import analysis, delivery_policy, fidelity_choices
from need2code.research.identity import stringify
from need2code.research.persistence import ResearchError
from need2code.research.review_projection import compact_review


def review_input():
    source = {
        "id": "a" * 32,
        "url": "https://example.org/manual",
        "kind": "article",
        "completeness": "partial",
        "metadata": {
            "requestedUrl": "https://example.org/manual",
            "marketVerified": False,
            "directFeedbackVerified": False,
        },
    }
    claim = {
        "hypothesisId": "h1",
        "semanticKey": "offline_export",
        "statement": "The manual describes an export that requires connectivity.",
        "stance": "context",
        "relation": "new",
        "language": "en",
        "region": "CA",
        "limitations": ["No measured outcomes."],
        "independentKeys": ["manual:publisher"],
        "evidenceIds": [source["id"]],
        "citations": [
            {
                "evidenceId": source["id"],
                "start": start,
                "end": start + utf16_length(text),
                "quote": text,
            }
            for start, text in [(8, "📂 Export the file.\n"), (95, "Network required.")]
        ],
    }
    return {
        "hypothesis": {"id": "h1", "question": "Does export prevent data loss?"},
        "targetUsers": "Researchers",
        "claim": claim,
        "sourceContext": [source],
        "corrections": [],
    }


def test_semantic_keeps_all_positions_attribution_and_market_restrictions():
    payload = review_input()
    frozen = deepcopy(payload)
    view = compact_review("semantic", payload)
    assert len(stringify(view)) < len(stringify(payload))
    assert payload == frozen
    assert view["claim"] == {
        **{
            k: v
            for k, v in payload["claim"].items()
            if k not in {"evidenceIds", "semanticKey", "hypothesisId", "relation"}
        },
        "citations": [
            {k: v for k, v in c.items() if k != "evidenceId"}
            for c in payload["claim"]["citations"]
        ],
    }
    source = view["sourceContext"][0]
    assert "id" not in source
    assert source["metadata"] == {
        "marketVerified": False,
        "directFeedbackVerified": False,
    }
    assert source["url"] == payload["sourceContext"][0]["url"]


def test_distinct_url_and_contradiction_are_meaningful():
    payload = review_input()
    payload["sourceContext"][0]["metadata"]["requestedUrl"] = "https://other.example"
    payload["claim"]["relation"] = "contradiction"
    view = compact_review("semantic", payload)
    assert (
        view["sourceContext"][0]["metadata"] == payload["sourceContext"][0]["metadata"]
    )
    assert view["claim"]["relation"] == "contradiction"


def test_keep_explicit_bindings_for_corrections_and_nonuniform_sources():
    payload = review_input()
    payload["corrections"] = [{"evidenceId": "a" * 32, "reason": "Check the date."}]
    assert compact_review("semantic", payload) == payload
    payload["corrections"] = []
    payload["claim"]["citations"][1]["evidenceId"] = "second"
    assert compact_review("semantic", payload) == payload
    payload["sourceContext"].append({"id": "second"})
    payload["claim"]["evidenceIds"].append("second")
    assert compact_review("semantic", payload) == payload


def test_fidelity_preserves_each_witness_and_cannot_upgrade_or_swap_sources():
    payload = review_input()
    claim = payload["claim"]
    claim["semanticReview"] = {
        "citations": [
            {
                "citationIndex": index,
                "role": "context",
                "grounding": "qualified",
                "groundedStatement": c["quote"].strip(),
                "limitations": claim["limitations"],
            }
            for index, c in enumerate(claim["citations"])
        ]
    }
    context = {
        "phase": "fidelity",
        "claim": claim,
        "analysisAdmission": {"deliveryContract": delivery_policy.V6_PROTOCOL},
    }
    frozen = deepcopy(context)
    payload["claim"] = fidelity_choices.project(claim)
    payload["responseRequirements"] = analysis.reference_requirements(context)
    view = compact_review("fidelity", payload)
    assert context == frozen
    assert view["responseRequirements"] == payload["responseRequirements"]
    reply = {"citations": []}
    for index, c in enumerate(view["claim"]["citations"]):
        original = payload["claim"]["citations"][index]
        assert c["citationIndex"] == index
        assert "citationIndex" not in c["semanticProposal"]
        assert c["allowedDecisions"] == original["allowedDecisions"]
        assert (
            "".join(c["originalSegments"].values())
            == claim["citations"][index]["quote"]
        )
        reply["citations"].append(
            {
                "citationIndex": index,
                "decision": "passed_context_not_required",
                "witnessIds": list(c["originalSegments"]),
                "reason": "Manual only.",
            }
        )
    result = analysis.validate(stringify(reply), context)
    assert [c["effectiveRole"] for c in result["citations"]] == ["context", "context"]
    first = reply["citations"][0]
    first["witnessIds"] = reply["citations"][1]["witnessIds"]
    with pytest.raises(ResearchError, match="QUOTE_LOCATOR_MISMATCH"):
        analysis.validate(stringify(reply), context)
    first.update(witnessIds=["c0s0"], decision="passed_direct_support_match")
    with pytest.raises(ResearchError, match="REVIEW_ROLE_ESCALATION"):
        analysis.validate(stringify(reply), context)
