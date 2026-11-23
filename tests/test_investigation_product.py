"""Investigation explanations stay distinct from audited progress and usage."""

from copy import deepcopy
from types import SimpleNamespace

import pytest
from django.template.loader import render_to_string
from django.utils.html import strip_tags
from test_agent_actions import add_material, create_run
from test_investigation_progress import fixture, measure

from need2code.research import agent_policy, controller
from need2code.research.persistence import ResearchError

pytestmark = pytest.mark.django_db


def render_status(run, agent, *, language="zh"):
    return render_to_string(
        "research/agent_status.html",
        {
            "run": {"status": run.status},
            "agent": agent,
            "request": SimpleNamespace(session={"language": language}),
        },
    )


def selected_action(run, state):
    choices = controller.candidates(run, state)
    investigation = controller.investigation_for(run, state, choices)
    candidate = next(
        item for item in choices if item["id"] in investigation["eligible_ids"]
    )
    action = {
        "candidate": candidate,
        "summary": "Investigate the approved evidence gap",
        "gap_ids": candidate["gap_ids"],
        "decision_sequence": 0,
        **controller.investigation_receipt(investigation, candidate["id"]),
    }
    state["agentControl"]["pendingAction"] = action
    return action


@pytest.mark.parametrize("completed", [False, True])
@pytest.mark.parametrize("language", ["zh", "en"])
def test_current_or_completed_action_shows_gap_and_cost_explanation(
    completed, language
):
    run, state, _ = create_run("analyzing")
    add_material(run)
    state.update(agent_policy.initial_state({"orchestration_mode": "agent"}))
    action = selected_action(run, state)
    assessment = action["investigation"]["assessment"]
    assert assessment["expected_gain"] == "interpret_existing_original"
    assert assessment["target_gap_ids"]
    if completed:
        controller.completed(state, {"agentAction": action}, {"attemptId": None})
    else:
        state["agentControl"]["lastReceipt"] = {
            "label": "Prior work",
            "status": "completed",
            "investigation": {
                "assessment": {
                    **assessment,
                    "target_gap_ids": ["prior-assessment-must-not-be-shown"],
                }
            },
        }
    agent = agent_policy.public_state(run, state)
    public_action = agent["last_receipt" if completed else "current_action"]
    assert public_action["investigation"] == assessment
    assert agent["used"] == {"actions": 0, "model_calls": 0, "source_pages": 0}
    assert agent["verified_progress"] is None
    html = render_status(run, agent, language=language)
    text = " ".join(strip_tags(html).split())
    assert html.count("data-investigation-assessment") == 1
    assert "data-investigation-progress" not in html
    assert "prior-assessment-must-not-be-shown" not in html
    assert all(gap in html for gap in assessment["target_gap_ids"])
    if language == "en":
        assert "Target gaps for this task" in text
        assert "Analyze existing originals to produce claims for review" in text
        assert "Minimum expected calls: model 1 · source pages 0" in text
        assert "Actual usage is recorded in the call ledger." in text
        assert "not a resolved gap or an approved conclusion" in text
    else:
        assert "本次目标缺口" in text
        assert "分析已有原文，形成待核验的判断" in text
        assert "最低预计调用: 模型 1 · 来源页 0" in text
        assert "实际用量按调用账本记录" in text
        assert "不表示缺口已解决或结论已获批准" in text
    assert action["investigation"]["basis_hash"] not in html
    assert "Private source prose" not in html


def test_tools_collection_cost_is_a_lower_bound_separate_from_actual_ledger():
    run, state, _ = create_run()
    state.update(
        agent_policy.initial_state(
            {"orchestration_mode": "agent", "agent_runtime": "tools"}
        )
    )
    action = selected_action(run, state)
    assert action["investigation"]["assessment"]["cost"] == {
        "model_calls_min": 2,
        "source_pages_min": 1,
        "availability": "lower_bound",
    }
    agent = agent_policy.public_state(run, state)
    text = " ".join(strip_tags(render_status(run, agent, language="en")).split())
    assert "Minimum expected calls: model 2 · source pages 1" in text
    assert "Model calls (including unknown outcomes) 0/100" in text
    assert "Source pages 0/100" in text
    assert "Actual usage is recorded in the call ledger." in text


def test_audited_progress_projection_displays_zero_gain_and_stale_rounds():
    run, state, _, _ = fixture()
    state.update(agent_policy.initial_state({"orchestration_mode": "agent"}))
    first, _, _ = measure(run, state, answered={"audience"})
    state["investigationProgress"] = first
    first_public = agent_policy.public_state(run, state)["verified_progress"]
    assert first_public == {
        "round": 1,
        "new_core_milestones": len(first["newCoreMilestoneKeys"]),
        "no_progress_rounds": 0,
    }
    assert first_public["new_core_milestones"] > 0
    state["round"] = 2
    second, _, _ = measure(run, state, first, answered={"audience"})
    state["investigationProgress"] = second
    agent = agent_policy.public_state(run, state)
    assert agent["verified_progress"] == {
        "round": 2,
        "new_core_milestones": 0,
        "no_progress_rounds": 1,
    }
    html = render_status(run, agent, language="en")
    text = " ".join(strip_tags(html).split())
    assert "data-investigation-progress" in html
    assert "New verified milestones for core questions this round: 0" in text
    assert "Consecutive rounds without these milestones: 1" in text
    assert "More source pages do not by themselves answer a research question." in text
    assert second["checkpointHash"] not in html
    assert "observationBindings" not in html
    assert "data-investigation-assessment" not in html


def test_public_progress_rejects_a_corrupt_checkpoint_instead_of_showing_counts():
    run, state, _, _ = fixture()
    state.update(agent_policy.initial_state({"orchestration_mode": "agent"}))
    progress, _, _ = measure(run, state)
    state["investigationProgress"] = deepcopy(progress)
    state["investigationProgress"]["noProgressRounds"] = 0xFFFF
    with pytest.raises(ResearchError, match="INVESTIGATION_PROGRESS_CHANGED"):
        agent_policy.public_state(run, state)


def test_legacy_agent_without_strategy_still_renders_its_action_and_human_gate():
    run, state, _ = create_run()
    state.update(agent_policy.initial_state({"orchestration_mode": "agent"}))
    state["agentControl"].pop("strategy")
    state["agentControl"].pop("cycle", None)
    candidate = controller.candidates(run, state)[0]
    state["agentControl"]["pendingAction"] = {
        "candidate": candidate,
        "summary": "Existing saved research action",
        "gap_ids": candidate["gap_ids"],
        "decision_sequence": 0,
    }
    state["agentControl"]["wait"] = {
        "reason": "plan_revision",
        "message": "Please review the requested research plan change",
        "gap_ids": candidate["gap_ids"],
    }
    agent = agent_policy.public_state(run, state)
    assert agent["strategy"] is None
    assert agent["verified_progress"] is None
    assert agent["current_action"]["investigation"] is None
    html = render_status(run, agent, language="en")
    assert "Existing saved research action" in html
    assert "Plan revision needs your confirmation" in html
    assert "Related research gaps" in html
    assert "Model calls (including unknown outcomes)" in html
    assert "data-investigation-assessment" not in html
    assert "data-investigation-progress" not in html
    assert "Prioritize follow-up tasks" not in html


def test_assessment_gap_labels_are_escaped():
    html = render_to_string(
        "research/investigation.html",
        {
            "assessment": {
                "expected_gain": "request_plan_revision",
                "target_gap_ids": ["<script>unsafe()</script>"],
                "cost": {"model_calls_min": 0, "source_pages_min": 0},
            }
        },
    )
    assert "<script>unsafe()</script>" not in html
    assert "&lt;script&gt;unsafe()&lt;/script&gt;" in html
    assert "请用户确认研究计划修订" in html
