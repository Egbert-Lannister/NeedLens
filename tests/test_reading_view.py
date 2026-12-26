"""Offline regression checks for research reading disclosures."""

from types import SimpleNamespace

import pytest
from django.template.loader import render_to_string
from test_agent_actions import create_run
from test_agent_observation import material

from need2code.core.models import ResearchProcessedEvidenceV3
from need2code.research import agent_policy, analysis_budget, delivery_policy, reads
from need2code.research.identity import stringify


def render(name, agent, language="zh"):
    return render_to_string(
        f"research/{name}.html",
        {
            "request": SimpleNamespace(session={"language": language}),
            "agent": agent,
            "run": {
                "research": {
                    "agent": agent,
                    "visualReport": {
                        "sections": [{"dataset": "decision", "chart": "callout"}]
                    },
                }
            },
            "standalone": True,
        },
    )


@pytest.mark.django_db
def test_adaptive_progress_counts_committed_units_from_current_revision_only():
    run, state, _ = create_run(tasks=False)
    state.update(agent_policy.initial_state({"orchestration_mode": "agent"}))
    state["deliveryPolicy"] = delivery_policy.initial(adaptive=True)
    state["deliveryPolicy"]["closure"] = {"reason": "fixture"}
    material(run)
    material(run, marker="other", text="Another report on research workflow.")
    manifest = analysis_budget.freeze(run, state)
    key = manifest["admittedKeys"][0]
    ResearchProcessedEvidenceV3.objects.create(runId=run.pk, revision=2, evidenceId=key)
    run.researchState = stringify(state)
    run.save()

    def current_agent():
        detail = reads.run_detail(run.projectId.userId_id, run.projectId_id, run.pk)
        return detail["research"]["agent"]

    before = current_agent()["reading"]
    assert before["covered"] == before["completed_units"] == 0
    assert before["pending_units"] == len(manifest["admittedKeys"])
    ResearchProcessedEvidenceV3.objects.create(runId=run.pk, revision=1, evidenceId=key)
    agent = current_agent()
    reading = agent["reading"]
    assert reading["covered"] == reading["completed_units"] == 1
    assert reading["originals"] == 2 and reading["batches"] == 1
    assert reading["sources"] == [{"source": "manual", "covered": 1, "originals": 2}]
    assert key not in stringify(reading)
    assert reading["rounds"][0][0]["completed"]
    assert "批次 1" in render("visual_report", agent)
    assert "项目提供的材料" in render("agent_status", agent)
    assert "Project material" in render("agent_status", agent, "en")
    assert "已深读原文" in render("agent_status", agent)
    assert "Reading stopped" not in render("agent_status", agent, "en")
    assert "data-reading-coverage" in render("visual_report", agent)
    assert "模型调用上限" in render("approval_scope", agent)
    assert "最多分析" not in render("approval_scope", agent)
    assert "最多分析 8" not in render("agent_status", agent)
    assert "8 original" not in render("agent_status", agent, "en")


@pytest.mark.django_db
def test_an_original_used_twice_counts_once_and_unavailable_content_stays_private():
    state = {
        "revision": 1,
        "analysisAdmission": {
            "selection": delivery_policy.ADAPTIVE,
            "rounds": [{"keys": ["a"]}, {"keys": ["b"]}],
            "admittedKeys": ["a", "b"],
            "units": [{"key": key, "evidenceId": "same"} for key in ["a", "b", "c"]],
            "totalUnits": 3,
            "maxUnits": 3,
            "omittedUnits": 1,
            "stopReason": "diminishing_returns",
        },
    }
    for key in ["a", "b", "other"]:
        ResearchProcessedEvidenceV3.objects.create(
            runId="reading-run", revision=1, evidenceId=key
        )
    evidence = [{"id": "same", "sourceId": "web", "text": "private text"}]
    result = reads.reading_summary("reading-run", state, evidence)
    assert result["completed_units"] == result["batches"] == 2
    assert result["covered"] == result["originals"] == 1
    assert result["unselected_units"] == 1 and result["pending_units"] == 0
    assert "private text" not in stringify(result)
    evidence[0]["metadata"] = {"excluded": True}
    assert reads.reading_summary("reading-run", state, evidence) is None


@pytest.mark.parametrize(
    "stop",
    [
        "budget_reserved",
        "diminishing_returns",
        "candidates_exhausted",
        "no_relevant_material",
        "evidence_sufficient",
    ],
)
def test_reading_stop_labels_are_localized(stop):
    agent = {
        "delivery_policy": delivery_policy.initial(adaptive=True),
        "reading": {"stop": stop, "covered": 0, "originals": 0},
    }
    for page in ("visual_report", "agent_status"):
        zh = render(page, agent)
        en = render(page, agent, "en")
        assert "停止深读" in zh and "Reading stopped" in en
        assert stop not in zh + en


def test_existing_research_keeps_its_fixed_reading_limit():
    agent = {"delivery_policy": delivery_policy.initial()}
    assert "最多分析 8" in render("agent_status", agent)
    assert "最多分析 8" in render("approval_scope", agent)
    assert "data-reading-coverage" not in render("visual_report", agent)
