"""Full-corpus decision prompts stay compact and old decisions stay frozen."""

import copy
import json

import pytest
from test_agent_actions import TARGET, add_material, create_run

from need2code.research import (
    agent_observation,
    agent_policy,
    controller,
    investigation_priority,
)
from need2code.research.identity import bound_hash, stringify
from need2code.research.persistence import ResearchError

pytestmark = pytest.mark.django_db


def research():
    run, state, _ = create_run()
    add_material(run)
    state.update(agent_policy.initial_state({"orchestration_mode": "agent"}))
    run.researchState = stringify(state)
    run.save()
    return run, state


def test_complete_dependency_manifest_is_frozen_but_not_expanded_in_model_prompt():
    run, state = research()
    prepared = controller.prepare(run, state, TARGET)
    context = prepared["context"]
    observed = context["observation"]
    dependencies = context["investigationDependencies"]
    assert dependencies and observed["feedback"]["protocol"] == "research-feedback-v2"
    assert observed["investigation"]["dependency_manifest"] == {
        "count": len(dependencies),
        "sha256": bound_hash(dependencies),
    }
    payload = json.loads(prepared["request"]["messages"][1]["content"])
    assert payload == observed
    assert "dependencies" not in payload["investigation"]
    assert dependencies[0]["versionId"] not in stringify(payload)
    controller.authorize(run, state, prepared)
    for missing in (False, True):
        changed = copy.deepcopy(prepared)
        if missing:
            changed["context"].pop("investigationDependencies")
        else:
            changed["context"]["investigationDependencies"] = []
        with pytest.raises(ResearchError, match="AGENT_INVESTIGATION_CHANGED"):
            controller.authorize(run, state, changed)


@pytest.mark.parametrize("observation_version", [2, 3])
def test_frozen_legacy_feedback_and_ranking_use_their_original_algorithms(
    monkeypatch, observation_version
):
    run, state = research()
    # Recreate the retained pre-corpus observation contract, including full
    # dependency references in V3 and no corpus protocol marker.
    observed = controller.prepare(run, state, TARGET)["context"]["observation"]
    observed["feedback"] = agent_observation.build(run, state)
    observed["observation_version"] = observation_version
    observed["truncated"] = observed["feedback"]["truncated"]
    if observation_version == 3:
        observed["investigation"] = investigation_priority.build(
            run, state, observed["candidates"], feedback=observed["feedback"]
        )
    else:
        observed.pop("investigation")
    work = {"context": {"protocol": controller.DECISION, "observation": observed}}
    frozen = stringify(work)
    real_feedback, real_priority = agent_observation.build, investigation_priority.build
    visited = []

    def legacy_feedback(*args, full_corpus=False, **kwargs):
        assert full_corpus is False
        visited.append("feedback")
        return real_feedback(*args, full_corpus=False, **kwargs)

    def legacy_priority(*args, full_corpus=False, **kwargs):
        assert full_corpus is False
        visited.append("priority")
        return real_priority(*args, full_corpus=False, **kwargs)

    monkeypatch.setattr(agent_observation, "build", legacy_feedback)
    monkeypatch.setattr(investigation_priority, "build", legacy_priority)
    controller.authorize(run, state, work)
    assert stringify(work) == frozen and "feedback" in visited
    assert ("priority" in visited) is (observation_version == 3)
