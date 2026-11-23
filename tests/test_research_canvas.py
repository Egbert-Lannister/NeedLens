"""The graph displays observed work and respects the existing read boundary."""

import copy
import json
from types import SimpleNamespace

import pytest

from need2code.core.models import AgentStep, Project, User, ValidationRun
from need2code.research.canvas import build_canvas_snapshot, saved_step_metadata


def run_snapshot(**research):
    return {
        "id": "run-1",
        "objective": "A research idea",
        "status": "running",
        "current_stage": "planning",
        "updated_at": "2026-11-06T12:00:00.000Z",
        "research": {"revision": 2, "tasks": [], "evidence": [], **research},
    }


def test_initial_graph_has_no_predicted_sources_or_future_agent_rounds():
    run = run_snapshot(plan={"tasks": [{"sourceId": "future-source"}]})
    graph = build_canvas_snapshot(run)
    assert [node["id"] for node in graph["nodes"]] == ["idea", "stage:planning"]
    assert graph["result"] is None
    assert graph["completed"] is False
    assert "future-source" not in json.dumps(graph)


def test_arbitrary_sources_rounds_and_identity_survive_growth():
    run = run_snapshot(
        tasks=[
            {"id": f"task-{i}", "sourceId": f"custom-{i}", "status": "pending"}
            for i in range(9)
        ],
        evidence=[
            {"id": f"e-{i}", "sourceId": f"custom-{i}", "text": f"Evidence {i}"}
            for i in range(9)
        ],
        canvasSteps=[
            {"id": f"s-{i}", "stage": "analyzing", "status": "completed"}
            for i in range(7)
        ],
    )
    run["current_stage"] = "analyzing"
    before = copy.deepcopy(run)
    graph = build_canvas_snapshot(run)
    assert run == before
    assert len([node for node in graph["nodes"] if node["kind"] == "evidence"]) == 9
    assert len([node for node in graph["nodes"] if node["kind"] == "retrieval"]) == 9
    assert len([node for node in graph["nodes"] if node["kind"] == "agent"]) == 7
    assert graph["nodes"][1]["source"] == "custom-0"
    old_ids = {node["id"] for node in graph["nodes"]}
    run["research"]["canvasSteps"].append(
        {"id": "new-round", "stage": "analyzing", "status": "running"}
    )
    grown = build_canvas_snapshot(run)
    assert {node["id"] for node in grown["nodes"]} - old_ids == {"step:new-round"}
    assert len([edge for edge in grown["edges"] if edge["relation"] == "sequence"]) == 8


def test_only_saved_provenance_creates_data_edges():
    material = {
        "id": "e-1",
        "sourceId": "custom",
        "url": "https://example.invalid/a",
        "kind": "discussion",
        "text": "Original material",
    }
    run = run_snapshot(
        tasks=[
            {
                "id": "matching",
                "sourceId": "custom",
                "result": {"evidence": [material]},
            },
            {
                "id": "same-platform",
                "sourceId": "custom",
                "result": {
                    "evidence": [
                        {**material, "id": "different", "text": "Different material"}
                    ]
                },
            },
        ],
        evidence=[material],
        canvasSteps=[
            {"id": "collect", "stage": "executing", "taskId": "matching"},
            {
                "id": "consume",
                "stage": "analyzing",
                "evidenceIds": ["e-1", "unavailable"],
            },
            {"id": "unrelated", "stage": "analyzing", "evidenceIds": []},
        ],
    )
    links = {
        (edge["from"], edge["to"], edge["relation"])
        for edge in build_canvas_snapshot(run)["edges"]
    }
    assert ("task:matching", "evidence:e-1", "data") in links
    assert ("task:same-platform", "evidence:e-1", "data") not in links
    assert ("evidence:e-1", "step:consume", "data") in links
    assert ("evidence:e-1", "step:unrelated", "data") not in links
    assert ("step:collect", "step:consume", "sequence") in links
    assert not any("unavailable" in edge for edge in links)


@pytest.mark.parametrize(
    "block", [{"purged": True}, {"contentBlock": "MEMORY_ACCESS_REVOKED"}]
)
def test_blocked_sources_remove_stale_nodes_and_results(block):
    run = run_snapshot(
        **block,
        tasks=[{"id": "secret-task", "query": "secret"}],
        evidence=[{"id": "secret-material", "text": "secret"}],
        canvasSteps=[{"id": "secret-step", "stage": "secret"}],
        evaluation={"score": 99},
        artifacts={"report": "secret"},
    )
    graph = build_canvas_snapshot(run)
    assert graph["contentBlocked"] is True
    assert [node["id"] for node in graph["nodes"]] == ["idea"]
    assert not graph["edges"]
    assert graph["result"] is None
    assert "secret" not in json.dumps(graph)


def test_excluded_material_is_not_redisclosed_and_unsafe_urls_are_not_links():
    run = run_snapshot(
        evidence=[
            {"id": "excluded", "text": "secret", "metadata": {"excluded": True}},
            {
                "id": "visible",
                "text": "<script>alert(1)</script>",
                "url": "javascript:alert(1)",
            },
            {"id": "credential-url", "url": "https://user:password@example.invalid/a"},
        ]
    )
    graph = build_canvas_snapshot(run)
    assert "secret" not in json.dumps(graph)
    assert not any(node.get("url") for node in graph["nodes"])
    # Rendering code must use textContent; the backend preserves original text.
    assert (
        next(node for node in graph["nodes"] if node["id"] == "evidence:visible")[
            "snippet"
        ]
        == "<script>alert(1)</script>"
    )


def test_saved_qualitative_evaluation_does_not_become_a_fake_score_or_completion():
    run = run_snapshot(
        evaluation={"sufficiency": "insufficient", "opportunity": "mixed"}
    )
    run["status"] = "awaiting_approval"
    graph = build_canvas_snapshot(run, "en")
    assert graph["completed"] is False
    assert graph["result"]["score"] is None
    assert graph["result"]["scoreLabel"] == "No numeric score supplied"
    assert [row[:2] for row in graph["result"]["rows"]] == [
        ["Evidence sufficiency", "Insufficient"],
        ["Opportunity", "Mixed"],
    ]
    run["research"]["evaluation"].update(score=54, scoreLabel="Saved model rating")
    run["status"] = "completed"
    graph = build_canvas_snapshot(run, "en")
    assert graph["completed"] is True
    assert graph["result"]["score"] == 54
    assert graph["result"]["scoreLabel"] == "Saved model rating"


def test_prepared_running_and_paused_work_keep_their_real_execution_states():
    run = run_snapshot(
        tasks=[{"id": "collect", "status": "running"}],
        canvasSteps=[
            {"id": "prepared", "stage": "analyzing", "status": "pending"},
            {"id": "active", "stage": "analyzing", "status": "running"},
        ],
    )
    run["current_stage"] = "analyzing"
    states = {
        node["id"]: node["status"] for node in build_canvas_snapshot(run)["nodes"]
    }
    assert states["step:prepared"] == "queued"
    assert states["step:active"] == "running"
    run["status"] = "paused"
    run["research"]["canvasSteps"][1]["status"] = "interrupted"
    states = {
        node["id"]: node["status"] for node in build_canvas_snapshot(run)["nodes"]
    }
    assert states["step:prepared"] == "paused"
    assert states["step:active"] == "paused"
    assert states["task:collect"] == "paused"


@pytest.mark.parametrize("score", [float("inf"), float("nan"), True, "76"])
def test_invalid_numeric_scores_are_not_displayed(score):
    graph = build_canvas_snapshot(run_snapshot(evaluation={"score": score}))
    assert graph["result"]["score"] is None


def test_legacy_graph_uses_real_saved_steps_without_exposing_raw_work():
    graph = build_canvas_snapshot(
        {
            "id": "legacy",
            "objective": "Historical research",
            "status": "completed",
            "steps": [
                {
                    "id": "old-step",
                    "stage": "custom-legacy-stage",
                    "status": "completed",
                    "input": "secret",
                    "output": "secret",
                }
            ],
            "result": {"score": 20, "scoreLabel": "Historical rating"},
        }
    )
    assert [node["id"] for node in graph["nodes"]] == [
        "idea",
        "step:old-step",
        "result",
    ]
    assert graph["result"]["score"] == 20
    assert "secret" not in json.dumps(graph)


def step(sequence, work):
    return SimpleNamespace(
        pk=f"step-{sequence}",
        sequence=sequence,
        input=json.dumps(work),
        stage="analyzing",
        status="running",
        retryCount=1,
        output="sensitive raw output",
        error="sensitive raw error",
    )


def test_step_metadata_scopes_revision_and_filters_unauthorized_references():
    work = {
        "revision": 2,
        "request": {"messages": ["sensitive prompt"]},
        "target": {"endpoint": "sensitive endpoint"},
        "context": {
            "phase": "semantic",
            "taskId": "allowed-task",
            "materials": [
                {"id": "allowed", "text": "sensitive raw source"},
                {"id": "excluded"},
            ],
            "claim": {"evidenceIds": ["allowed", "revoked"]},
        },
    }
    values = saved_step_metadata(
        [
            step(1, {**work, "revision": 1}),
            step(2, work),
            step(3, {}),
            step(4, {**work, "revision": True}),
        ],
        2,
        {"allowed"},
        {"allowed-task"},
    )
    assert values == [
        {
            "id": "step-2",
            "sequence": 2,
            "stage": "analyzing",
            "status": "running",
            "phase": "semantic",
            "attempt": 2,
            "taskId": "allowed-task",
            "evidenceIds": ["allowed"],
        }
    ]
    assert "sensitive" not in json.dumps(values)


@pytest.mark.django_db
def test_run_detail_adds_only_safe_current_revision_metadata():
    from need2code.research import reads

    owner = User.objects.create(email="canvas-read@example.invalid")
    project = Project.objects.create(
        userId=owner, title="Canvas", ideaDescription="Idea"
    )
    run = ValidationRun.objects.create(
        projectId=project,
        objective="Idea",
        engineVersion=3,
        researchState=json.dumps(
            {"revision": 2, "foregroundProtocol": "python-foreground-v1"}
        ),
    )
    for sequence, revision in enumerate((1, 2), 1):
        AgentStep.objects.create(
            runId=run,
            sequence=sequence,
            stage="analyzing",
            tool="research_analyzing",
            input=json.dumps(
                {
                    "revision": revision,
                    "context": {
                        "phase": "semantic",
                        "materials": [{"id": "not-authorized", "text": "hidden body"}],
                    },
                    "request": {"messages": ["hidden prompt"]},
                }
            ),
            output="hidden response",
        )
    detail = reads.run_detail(owner.pk, project.pk, run.pk)
    steps = detail["research"]["canvasSteps"]
    assert len(steps) == 1
    assert steps[0]["sequence"] == 2
    assert steps[0]["evidenceIds"] == []
    assert "hidden" not in json.dumps(detail)
    run.researchState = json.dumps({"revision": 2, "purged": True})
    run.save(update_fields=["researchState"])
    assert (
        reads.run_detail(owner.pk, project.pk, run.pk)["research"]["canvasSteps"] == []
    )
