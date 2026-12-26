"""R5's document offset of 771 was mistakenly copied into a quote-local span."""

import json
from copy import deepcopy

import pytest
from test_agent_actions import TARGET
from test_analysis_admission import admitted_run, extract_all

from need2code.compat import utf16_length
from need2code.research import agent_policy, analysis, analysis_budget, delivery_policy
from need2code.research.identity import stringify
from need2code.research.persistence import ResearchError


def test_absolute_document_offset_is_never_repaired_as_a_valid_quote_span():
    # The first words and document start of R5 habit step 119, second citation.
    quote = " The difference is usally design."
    citation = {
        "evidenceId": "original",
        "quote": quote,
        "start": 771,
        "end": 771 + len(quote),
    }
    claim = {
        "citations": [citation],
        "semanticReview": {"citations": [{"grounding": "explicit", "role": "context"}]},
    }
    state = {"deliveryPolicy": delivery_policy.initial(delivery_policy.V3_PROTOCOL)}
    projected, contract = analysis.fidelity_input(state, claim)
    assert projected["citations"] == [
        {
            "evidenceId": "original",
            "quote": quote,
            "quoteStartUtf16": 0,
            "quoteEndUtf16": len(quote),
        }
    ]
    for policy in [
        None,
        delivery_policy.initial(),
        delivery_policy.initial(delivery_policy.V2_PROTOCOL),
    ]:
        assert analysis.fidelity_input({"deliveryPolicy": policy}, claim) == (
            claim,
            analysis.Fidelity,
        )
    item = {
        "citationIndex": 0,
        "verdict": "passed",
        "effectiveRole": "context",
        "audienceFit": "uncertain",
        "hypothesisFit": "contextual",
        "reason": "The cited passage discusses design.",
        "quoteSpans": [{"start": 771, "end": 771 + len(quote), "text": quote}],
    }
    context = {"phase": "fidelity", "claim": claim}
    with pytest.raises(ResearchError, match="QUOTE_LOCATOR_MISMATCH"):
        analysis.validate(stringify({"citations": [item]}), context)
    item["quoteSpans"][0].update(start=0, end=len(quote))
    assert analysis.validate(stringify({"citations": [item]}), context) == {
        "citations": [item]
    }
    assert (
        "from zero"
        in contract.model_json_schema()["properties"]["citations"]["description"]
    )


@pytest.mark.django_db
@pytest.mark.parametrize(
    "protocol",
    [
        delivery_policy.PROTOCOL,
        delivery_policy.V2_PROTOCOL,
        delivery_policy.V3_PROTOCOL,
    ],
)
def test_prepared_request_replays_same_evidence_with_quote_relative_coordinates(
    protocol,
):
    run, state, plan = admitted_run(
        text="Researchers lose notes. 🗒️ " * 950, closed=False
    )
    if protocol != delivery_policy.V3_PROTOCOL:
        state["agentControl"]["dispatchPolicy"] = agent_policy.APPROVED_FIRST
    state["deliveryPolicy"] = delivery_policy.initial(protocol)
    state["deliveryPolicy"]["closure"] = {"reason": "fixture"}
    analysis_budget.freeze(run, state)
    extract_all(run, state, plan)
    row = next(
        row
        for row in analysis.claim_rows(run, state)
        if json.loads(row.data)["citations"][0]["start"] > 0
    )
    claim = json.loads(row.data)
    del claim["quoteFidelity"]
    row.data = stringify(claim)
    row.save(update_fields=["data"])
    selection = {"kind": "fidelity", "ref": row.pk}
    request = analysis.prepare(run, state, TARGET, selection=selection)
    assert analysis.prepare(run, state, TARGET, selection=selection) == request
    assert request["context"]["claim"] == claim
    analysis.authorize(run, state, request)
    messages = request["request"]["messages"]
    citation = json.loads(messages[-1]["content"])["claim"]["citations"][0]
    assert citation["quote"] == claim["citations"][0]["quote"]
    assert "start" not in citation and "end" not in citation
    assert citation["quoteStartUtf16"] == 0
    assert (
        citation["quoteEndUtf16"]
        == utf16_length(citation["quote"])
        > len(citation["quote"])
    )
    changed = deepcopy(request)
    changed["context"]["claim"]["citations"][0]["start"] += 1
    with pytest.raises(ResearchError, match="ANALYSIS_CLAIM_CHANGED"):
        analysis.authorize(run, state, changed)
