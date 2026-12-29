"""A change in the reference question must never authorize a role upgrade."""

import json
from copy import deepcopy
from types import SimpleNamespace

import pytest
from test_review_projection import review_input

from need2code.research import (
    agent_policy,
    analysis,
    delivery_policy,
)
from need2code.research import (
    prediction_assessment as policy,
)
from need2code.research.identity import bound_hash
from need2code.research.persistence import ResearchError

TARGET = SimpleNamespace(model="synthetic-model")


@pytest.mark.parametrize("phase", ["semantic", "fidelity"])
def test_relative_role_is_explicit_and_leaves_the_wire_vote_contract_unchanged(phase):
    payload = review_input()
    hypothesis = payload["hypothesis"]
    claim = payload["claim"]
    if phase == "fidelity":
        claim["semanticReview"] = {
            "citations": [
                {
                    "citationIndex": i,
                    "grounding": "explicit",
                    "role": "oppose",
                    "groundedStatement": item["quote"],
                    "limitations": claim["limitations"],
                }
                for i, item in enumerate(claim["citations"])
            ]
        }
    context = {
        "phase": phase,
        "plan": {
            "objective": "Evaluate the procedure",
            "hypotheses": [hypothesis],
            "targetUsers": payload["targetUsers"],
        },
        "corrections": [],
        "claim": claim,
        "materials": payload["sourceContext"],
        "analysisAdmission": {
            "profile": "adaptive-evidence-v20",
            "deliveryContract": delivery_policy.V6_PROTOCOL,
        },
    }

    def prepared(mode):
        return analysis.prepare_review_work(
            deepcopy(context), {"propositionReview": mode}, TARGET
        )

    def request(mode):
        return prepared(mode)["request"]

    assert request(policy.BOUNDED) == request(policy.RELATIVE)
    assert prepared(policy.BOUNDED)["context"] == prepared(policy.RELATIVE)["context"]
    with pytest.raises(ResearchError, match="ANALYSIS_CONTEXT_CHANGED"):
        analysis.prepare_review_work(dict(context, reviewDirection=None), {}, TARGET)
    hypothesis["evidenceTest"] = {
        "expected": "Network required",
        "contrary": "Offline completion",
        "rival": "Export works offline",
    }
    for question in ("Does export require a network?", "Does export work offline?"):
        hypothesis["question"] = question
        old = request(policy.BOUNDED)
        new = request(policy.RELATIVE)
        original = prepared(policy.BOUNDED)["context"]
        updated = prepared(policy.RELATIVE)["context"]
        assert "reviewDirection" not in original
        assert updated == dict(original, reviewDirection=policy.RELATIVE)
        assert bound_hash(original) != bound_hash(updated)
        with pytest.raises(ResearchError, match="ANALYSIS_CONTEXT_CHANGED"):
            analysis.prepare_review_work(
                updated, {"propositionReview": policy.BOUNDED}, TARGET
            )
        assert old == request(policy.SHARED)
        assert old["messages"][1:] == new["messages"][1:]
        assert new["messages"][0]["content"].startswith(
            analysis._RELATIVE_INSTRUCTIONS[phase]
        )
        expected_schema = old["messages"][0]["content"].split("Schema: ")[-1]
        assert new["messages"][0]["content"].endswith(expected_schema)
        material = json.loads(new["messages"][1]["content"])
        assert material["hypothesis"] == hypothesis
        if phase == "fidelity":
            assert "passed_direct_support_" not in new["messages"][1]["content"]
            assert "passed_direct_oppose_" in new["messages"][1]["content"]


def test_relative_reviews_never_silently_degrade_to_old_profiles():
    args = {
        "agent_runtime": "tools",
        "orchestration_mode": "agent",
        "agent_research": True,
        "agent_delivery_policy": delivery_policy.V6_PROTOCOL,
        "agent_dispatch": "approved-first-v1",
        "agent_proposition_review": policy.RELATIVE,
        "agent_evidence_planning": "competing-predictions-v1",
    }
    for profile in delivery_policy.PROCESS_VERSIONS:
        body = dict(args, agent_reading=profile)
        if profile in delivery_policy.SCENE_PRIORITY_VERSIONS:
            assert (
                agent_policy.initial_state(body)["propositionReview"] == policy.RELATIVE
            )
        else:
            with pytest.raises(ResearchError, match="INVALID_DELIVERY_POLICY"):
                agent_policy.initial_state(body)
            body["agent_proposition_review"] = policy.BOUNDED
            assert (
                agent_policy.initial_state(body)["propositionReview"] == policy.BOUNDED
            )
