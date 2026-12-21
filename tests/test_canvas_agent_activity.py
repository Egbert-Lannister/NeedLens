"""Canvas agent activity follows public state and saved, revision-bound receipts."""

import copy
import json

import pytest
import test_research_session_store
from test_research_session_store import TARGET, request, response

from need2code.core.models import AgentStep
from need2code.research import reads, session_store, workspace_view
from need2code.research.canvas import build_canvas_snapshot, saved_step_metadata
from need2code.research.identity import stringify

session = test_research_session_store.session


def domain_step(run, work):
    return AgentStep.objects.create(
        runId=run,
        sequence=1,
        stage=run.currentStage,
        tool="research_agent_decision",
        status="running",
        input=stringify(work),
    )


@pytest.mark.django_db
def test_agent_turns_survive_session_changes_but_no_private_content_reaches_canvas(
    session, django_assert_num_queries
):
    run, state, work, call, store, _ = session
    step = domain_step(run, work)
    first = store.freeze_turn(request("SECRET prompt"), TARGET)
    store.save_turn(
        first,
        response(call, first, {"value": "SECRET response"}),
        checkpoint={"messages": ["SECRET checkpoint"]},
        tool_receipts=[
            {"name": "research_read_evidence", "value": "SECRET result"},
            {"name": "SECRET unregistered name"},
        ],
    )
    second = store.freeze_turn(request("SECRET another prompt"), TARGET)
    with django_assert_num_queries(2):
        rows, _ = workspace_view.step_page(run.pk, 1)
    assert [row.pk for row in rows] == [step.pk]
    assert "SECRET" not in str(rows)
    detail = reads.run_detail(call.owner_id, run.projectId_id, run.pk)
    assert len(detail["research"]["canvasSteps"]) == 1
    graph = build_canvas_snapshot(detail)
    assert "SECRET" not in json.dumps(detail) + json.dumps(graph)
    nodes = {node["id"]: node for node in graph["nodes"]}
    assert nodes["step:" + step.pk]["turnCount"] == 2
    assert nodes["step:" + step.pk]["toolCount"] == 2
    assert nodes["step:" + step.pk]["label"] == "选择下一步行动"
    turn1, turn2 = (f"turn:{step.pk}:{n}" for n in (1, 2))
    assert nodes[turn1]["status"] == "succeeded"
    assert nodes[turn1]["toolCount"] == 2
    assert "读取证据" in nodes[turn1]["output"]
    assert nodes[turn2]["status"] == "running"
    assert nodes[turn2]["toolCount"] is None
    assert (turn1, turn2) in {(e["from"], e["to"]) for e in graph["edges"]}
    store.save_turn(second, response(call, second), checkpoint={})
    after = build_canvas_snapshot(
        reads.run_detail(call.owner_id, run.projectId_id, run.pk)
    )
    updated = next(n for n in after["nodes"] if n["id"] == turn2)
    assert updated["status"] == "succeeded"
    assert updated["toolCount"] == 0
    run.researchState = stringify({**state, "revision": 2})
    run.save(update_fields=["researchState"])
    assert not reads.run_detail(call.owner_id, run.projectId_id, run.pk)["research"][
        "canvasSteps"
    ]


@pytest.mark.django_db
def test_turn_window_preserves_totals_and_rejects_wrong_revision_receipts(
    session, monkeypatch
):
    run, _, work, call, store, _ = session
    step = domain_step(run, work)
    monkeypatch.setattr(workspace_view, "GRAPH_TURNS", 1)
    for label in ("first", "second"):
        turn = store.freeze_turn(request(label), TARGET)
        store.save_turn(turn, response(call, turn), checkpoint={})

    def graph():
        rows, _ = workspace_view.step_page(run.pk, 1)
        return build_canvas_snapshot(
            {
                "id": run.pk,
                "status": "running",
                "research": {
                    "revision": 1,
                    "canvasSteps": saved_step_metadata(rows, 1, set(), set()),
                },
            }
        )

    folded = graph()
    assert folded["window"]["earlier_steps"]
    assert folded["nodes"][1]["turnCount"] == 2
    assert [n["id"] for n in folded["nodes"] if "turnNumber" in n] == [
        f"turn:{step.pk}:2"
    ]
    row = AgentStep.objects.get(pk=turn["stepId"])
    row.input = stringify({**json.loads(row.input), "revision": 123})
    row.save(update_fields=["input"])
    assert not any(n.get("turnNumber") == 2 for n in graph()["nodes"])
    AgentStep.objects.filter(tool=session_store.SESSION_TOOL, runId=run).update(
        output="invalid"
    )
    assert "turnCount" not in graph()["nodes"][1]


def test_live_sessions_action_wait_and_revocation():
    session = {
        "id": "assistant",
        "label": "Review evidence",
        "turn_count": 1,
        "tool_count": 0,
        "status": "running",
        "pending_messages": 0,
        "inbox": ["SECRET"],
    }
    agent = {"sessions": [session]}
    run = {
        "id": "run",
        "status": "running",
        "research": {"revision": 2, "agent": agent},
    }
    first = build_canvas_snapshot(run)
    assert first["nodes"][-1]["turnCount"] == 1
    session.update(turn_count=4, tool_count=7, pending_messages=1)
    before = copy.deepcopy(run)
    updated = build_canvas_snapshot(run)
    assert before == run
    assert "SECRET" not in json.dumps(updated)
    assert first["nodes"][-1]["id"] == updated["nodes"][-1]["id"]
    assert updated["nodes"][-1]["turnCount"] == 4
    assert updated["nodes"][-1]["toolCount"] == 7
    assert updated["nodes"][-1]["pendingMessages"] == 1
    assert not any("turnNumber" in n for n in updated["nodes"])
    agent.update(
        current_action={"label": "Inspect evidence", "summary": "Review market fit"}
    )
    action = build_canvas_snapshot(run, "en")["nodes"][-1]
    assert action["id"] == "agent:action"
    assert action["label"] == "Inspect evidence"
    run["research"]["canvasSteps"] = [
        {"id": "assistant", "status": "running", "hasAction": True}
    ]
    dispatched = build_canvas_snapshot(run, "en")["nodes"]
    assert [n["id"] for n in dispatched] == ["idea", "step:assistant"]
    assert dispatched[1]["label"] == action["label"]
    assert dispatched[1]["input"] == "Review market fit"
    run["status"] = "paused"
    agent.update(wait={"reason": "user_input", "message": "Request a new original"})
    waiting = build_canvas_snapshot(run, "en")
    assert waiting["nodes"][-1]["label"] == "Waiting for original material"
    assert all(n["status"] != "running" for n in waiting["nodes"])
    run["research"]["contentBlock"] = "MEMORY_ACCESS_REVOKED"
    assert [n["id"] for n in build_canvas_snapshot(run)["nodes"]] == ["idea"]


def test_parallel_assistant_turns_join_without_linking_siblings():
    step = {
        "id": "child",
        "parentStepId": "batch",
        "batchId": "id",
        "round": 2,
        "status": "running",
        "session": {
            "turn_count": 1,
            "tool_count": 1,
            "turns": [
                {
                    "number": 1,
                    "status": "completed",
                    "tool_count": 1,
                    "tools": ["research_state"],
                }
            ],
        },
    }
    graph = build_canvas_snapshot(
        {
            "id": "run",
            "status": "running",
            "research": {
                "canvasSteps": [
                    {
                        "id": "batch",
                        "batchId": "id",
                        "phase": "parallel",
                        "status": "running",
                    },
                    step,
                    {**step, "id": "sibling"},
                    {"id": "after", "status": "pending"},
                ],
                "agent": {
                    "subagents": [
                        {"id": "child", "label": "Review", "status": "response_saved"}
                    ]
                },
            },
        },
        "en",
    )
    nodes = {n["id"]: n for n in graph["nodes"]}
    assert nodes["step:child"]["label"] == "Review"
    assert nodes["step:child"]["status"] == "waiting"
    assert nodes["turn:child:1"]["round"] == 2
    assert "Read state" in nodes["turn:child:1"]["output"]
    edges = {(e["from"], e["to"]) for e in graph["edges"]}
    for key in ("child", "sibling"):
        assert ("step:batch", f"step:{key}") in edges
        assert (f"step:{key}", f"turn:{key}:1") in edges
        assert (f"turn:{key}:1", "step:after") in edges
    assert ("turn:child:1", "step:sibling") not in edges
