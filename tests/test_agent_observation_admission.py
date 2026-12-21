"""Bounded admission feedback uses the same full manifest and review seals."""

from copy import deepcopy

import pytest
from test_agent_observation import material, reviewed_fixture
from test_analysis_admission import admitted_run, extract_all

from need2code.research import agent_observation, analysis_budget
from need2code.research.persistence import ResearchError

pytestmark = pytest.mark.django_db


@pytest.mark.parametrize("full_corpus", [False, True])
def test_admitted_reviews_project_without_false_invalid_claims(full_corpus):
    run, state, plan = admitted_run(closed=False)
    material(run, text="Some synthetic researchers lose notes. " * 1200, marker="one")
    material(run, text="Some synthetic researchers lose notes. " * 1200, marker="two")
    state["deliveryPolicy"]["closure"] = {"reason": "synthetic_boundary"}
    analysis_budget.freeze(run, state)
    extract_all(run, state, plan)
    assert state["analysisAdmission"]["omittedUnits"] > 0
    feedback = agent_observation.build(run, state, full_corpus=full_corpus)
    assert sum(scope["reviewed_claims"] for scope in feedback["scopes"]) == 8
    assert not any(scope["invalid_claims"] for scope in feedback["scopes"])
    assert any(scope["findings"] for scope in feedback["scopes"])


def test_legacy_review_projection_is_unchanged():
    run, state, _, _ = reviewed_fixture()
    feedback = agent_observation.build(run, state)
    assert sum(scope["reviewed_claims"] for scope in feedback["scopes"]) == 4
    assert not any(scope["invalid_claims"] for scope in feedback["scopes"])


def test_projection_does_not_trust_a_resigned_changed_admission():
    run, state, plan = admitted_run(text="Some synthetic researchers lose notes.")
    extract_all(run, state, plan)
    state["analysisAdmission"] = deepcopy(state["analysisAdmission"])
    state["analysisAdmission"]["omittedUnits"] += 1
    from need2code.research.identity import bound_hash

    state["analysisAdmission"]["manifestHash"] = bound_hash(
        {
            key: value
            for key, value in state["analysisAdmission"].items()
            if key != "manifestHash"
        }
    )
    with pytest.raises(ResearchError, match="ANALYSIS_ADMISSION_CHANGED"):
        agent_observation.build(run, state)
