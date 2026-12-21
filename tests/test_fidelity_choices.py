import json
from copy import deepcopy

import pytest

from need2code.compat import utf16_length
from need2code.research import analysis, fidelity_choices
from need2code.research.identity import stringify
from need2code.research.persistence import ResearchError


def fixture():
    quote = "🗒 This is the beginning of the original account. The owner finished the weekly review."
    claim = {
        "statement": "An owner finished their weekly review.",
        "stance": "support",
        "limitations": [],
        "citations": [
            {
                "evidenceId": "one",
                "quote": quote,
                "start": 1289,
                "end": 1289 + utf16_length(quote),
            }
        ],
        "semanticReview": {"citations": [{"role": "support", "grounding": "explicit"}]},
    }
    context = {
        "phase": "fidelity",
        "claim": claim,
        "analysisAdmission": {"deliveryContract": "research-delivery-v4"},
    }
    reply = {
        "citations": [
            {
                "citationIndex": 0,
                "decision": "passed_direct_support_match",
                "witnessIds": ["c0s1"],
                "reason": "The original covers the weekly review.",
            }
        ]
    }
    return context, reply


def test_reviewer_selects_which_exact_segment_supports_which_claim():
    context, reply = fixture()
    projected = fidelity_choices.project(context["claim"])["citations"][0]
    assert (
        "start" not in projected
        and projected["originalSegments"]["c0s1"]
        == "The owner finished the weekly review."
    )
    value = analysis.validate(stringify(reply), context)
    quoted = context["claim"]["citations"][0]["quote"]
    (span,) = value["citations"][0]["quoteSpans"]
    assert span == {
        "start": utf16_length(projected["originalSegments"]["c0s0"]),
        "end": utf16_length(quoted),
        "text": "The owner finished the weekly review.",
    }
    assert value["citations"][0]["effectiveRole"] == "support"
    assert analysis.validate_canonical(stringify(value), context) == value
    with pytest.raises(ResearchError, match="INVALID_ANALYSIS_OUTPUT"):
        analysis.validate(stringify(value), context)


def test_direction_can_only_be_confirmed_for_a_supported_prior_proposal():
    context, reply = fixture()
    semantic = context["claim"]["semanticReview"]["citations"][0]
    semantic["role"] = "context"
    choices = fidelity_choices.project(context["claim"])["citations"][0]
    assert all("direct_" not in key for key in choices["allowedDecisions"])
    with pytest.raises(ResearchError, match="REVIEW_ROLE_ESCALATION"):
        analysis.validate(stringify(reply), context)
    reply["citations"][0]["decision"] = "passed_context_mismatch"
    checked = analysis.validate(stringify(reply), context)["citations"][0]
    assert (checked["verdict"], checked["effectiveRole"], checked["audienceFit"]) == (
        "passed",
        "context",
        "mismatch",
    )
    semantic["grounding"] = "unsupported"
    with pytest.raises(ResearchError, match="REVIEW_ROLE_ESCALATION"):
        analysis.validate(stringify(reply), context)
    reply["citations"][0].update(decision="rejected", witnessIds=[])
    assert (
        analysis.validate(stringify(reply), context)["citations"][0]["verdict"]
        == "rejected"
    )


def test_witnesses_cannot_move_between_citations_or_be_invented():
    context, reply = fixture()
    for ids, error in [
        ([], "UNWITNESSED_REVIEW"),
        (["c1s1"], "QUOTE_LOCATOR_MISMATCH"),
        (["c0s0", "c0s0"], "QUOTE_LOCATOR_MISMATCH"),
    ]:
        changed = deepcopy(reply)
        changed["citations"][0]["witnessIds"] = ids
        with pytest.raises(ResearchError, match=error):
            analysis.validate(stringify(changed), context)


@pytest.mark.django_db
def test_v4_live_preparation_and_sealed_claim_replay_use_same_original():
    from test_agent_actions import TARGET
    from test_agent_observation import commit_analysis
    from test_analysis_admission import admitted_run

    from need2code.research import (
        analysis_budget,
        delivery_policy,
        evaluation,
        evaluation_audit,
    )

    run, state, plan = admitted_run(
        text="Researchers lose their original notes. 📝", closed=False
    )
    state["deliveryPolicy"] = delivery_policy.initial(delivery_policy.V4_PROTOCOL)
    state["deliveryPolicy"]["closure"] = {"reason": "fixture"}
    analysis_budget.freeze(run, state)
    for unit in list(analysis.works(run, state, plan, analysis.originals(run, state))):
        work = analysis.prepare(
            run, state, TARGET, selection={"kind": "analyze", "ref": unit["key"]}
        )
        analysis.authorize(run, state, work)
        refs = [p["ref"] for p in unit["passages"]]
        commit_analysis(
            run,
            state,
            work,
            {
                "claims": [
                    {
                        "semanticKey": "lost-notes",
                        "statement": "Researchers lose notes.",
                        "stance": "support",
                        "passageRefs": refs[:1],
                        "limitations": [],
                        "relation": "new",
                    }
                ],
                "reviewedPassageRefs": refs,
            },
        )
    for row in analysis.claim_rows(run, state):
        work = analysis.prepare(
            run, state, TARGET, selection={"kind": "semantic", "ref": row.pk}
        )
        analysis.authorize(run, state, work)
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
                        "role": "support",
                        "groundedStatement": "Researchers lose notes.",
                        "reason": "Original account.",
                        "limitations": [],
                    }
                ]
            },
        )
        select = {"kind": "fidelity", "ref": row.pk}
        work = analysis.prepare(run, state, TARGET, selection=select)
        assert work == analysis.prepare(run, state, TARGET, selection=select)
        analysis.authorize(run, state, work)
        payload = json.loads(work["request"]["messages"][-1]["content"])
        cite = payload["claim"]["citations"][0]
        assert (
            "passed_direct_support_match" in cite["allowedDecisions"]
            and "c0s0" in cite["originalSegments"]
        )
        commit_analysis(
            run,
            state,
            work,
            {
                "citations": [
                    {
                        "citationIndex": 0,
                        "decision": "passed_direct_support_match",
                        "witnessIds": ["c0s0"],
                        "reason": "The original account mentions notes.",
                    }
                ]
            },
        )
    source = evaluation.inputs(run, state)
    assert source["observations"] and all(
        x["role"] == "support" for x in source["observations"]
    )
    evaluation_audit.verify_claims(source)
