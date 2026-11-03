"""Continue legacy planning under its original frozen model contract."""

import json
import sys

from django.utils import timezone

from need2code.core.models import AgentStep, ResearchPlan

from . import analysis, model_client, planning
from .identity import stringify, text_hash
from .legacy_bound import experiment_model, planning_model
from .persistence import ResearchError
from .policies import assert_policies

PROTOCOL = "python-executor-legacy-planning-v1"
MARKER = "pythonLegacyPlanningWork"
MAX_ORDINALS = 4
PREFERENCE_PREFIX = "Explicitly confirmed research preferences (cannot expand scope): "
sequence = planning_model.sequence


def protocol_contract(run, state):
    assert_policies(state)
    if state.get("purged"):
        raise ResearchError("SOURCE_PURGED", 410)
    if (
        run.engineVersion != 3
        or state.get("foregroundProtocol")
        or state.get("executionPolicyBundle")
        not in ("research-execution-v3", "research-execution-v4")
        or state.get("modelRecoveryPolicy") != "persistent-model-attempts-v1"
    ):
        raise ResearchError("LEGACY_PLANNING_PROTOCOL_NOT_VERIFIED")
    if state.get("inflightWork"):
        from .legacy_bound import inflight

        inflight.owner(
            state["inflightWork"], run.projectId.userId_id, run.pk, state["revision"]
        )
        if run.currentStage != "analyzing":
            raise ResearchError("INFLIGHT_WORK_PHASE_CHANGED")
        if state["inflightWork"]["status"] != "ready":
            raise ResearchError("INFLIGHT_WORK_NOT_READY_OR_CHANGED")
    if (
        any(
            type(state.get(key)) is not int or state[key] < minimum
            for key, minimum in (("revision", 1), ("round", 1), ("planVersion", 0))
        )
        or not isinstance(state.get("answers"), dict)
        or not isinstance(state.get("messages"), list)
    ):
        raise ResearchError("INVALID_CHECKPOINT")


def contract(run, state):
    protocol_contract(run, state)
    if run.currentStage != "planning" or state.get("snapshotId"):
        raise ResearchError("LEGACY_PLANNING_CHECKPOINT_CHANGED")


def project_input(run):
    return {
        key: getattr(run.projectId, key)
        for key in (
            "title",
            "ideaDescription",
            "targetUsers",
            "problemStatement",
            "keyQuestions",
        )
    }


def preferences(run):
    return sorted(
        [
            {key: row[key] for key in ("id", "kind", "text", "revision")}
            for row in planning.preferences(run.projectId.userId_id, run.projectId_id)
        ],
        key=lambda row: experiment_model.ascii_key(row["id"]),
    )


def prepare(run, state):
    contract(run, state)
    source = None
    saved_input = None
    for row in AgentStep.objects.filter(
        runId=run, stage="planning", status__in=("running", "failed", "interrupted")
    ).order_by("-sequence"):
        try:
            raw = json.loads(row.input or "{}")
        except ValueError:
            raise ResearchError("LEGACY_PLANNING_INPUT_CORRUPT") from None
        if (
            raw.get("revision") != state["revision"]
            or raw.get("round") != state["round"]
        ):
            continue
        if "planningInput" not in raw:
            raise ResearchError("LEGACY_PLANNING_INPUT_MISSING")
        if source is not None:
            raise ResearchError("LEGACY_PLANNING_INPUT_AMBIGUOUS")
        source, saved_input = row, raw["planningInput"]
    if saved_input is None:
        saved_input = {
            "userId": run.projectId.userId_id,
            "project": project_input(run),
            "objective": run.objective,
            "answers": state["answers"],
            "markets": state["markets"],
            "sourceIds": state["sourceIds"],
            "sourceStatuses": planning.readiness(
                state["sourceIds"], run.projectId.userId_id
            ),
            **({"textPolicy": state["textPolicy"]} if "textPolicy" in state else {}),
            **(
                {"decisionBriefEnabled": True}
                if state.get("decisionBriefPolicy")
                else {}
            ),
            "history": [
                *state["messages"],
                {
                    "role": "user",
                    "content": PREFERENCE_PREFIX + stringify(preferences(run)),
                },
            ],
        }
    target = model_client.configured_target(run.projectId.userId_id)
    work = {
        "protocol": PROTOCOL,
        "ownerId": run.projectId.userId_id,
        "runId": run.pk,
        "revision": state["revision"],
        "input": saved_input,
        "policy": state.get("textPolicy"),
        "logicalTaskKey": experiment_model.artifact_task_key(
            state, "planning", saved_input
        ),
        "target": {"endpoint": target.endpoint, "model": target.model},
        "targetLabel": target.label,
        "request": planning_model.request(target.model, saved_input),
        "sourceStepId": source.pk if source else None,
        "sourceStepInputHash": text_hash(source.input) if source else None,
    }
    return work, target


def authorize(run, state, work):
    contract(run, state)
    inputs = work["input"]
    if (
        not isinstance(inputs, dict)
        or any(
            inputs.get(key) != value
            for key, value in {
                "userId": run.projectId.userId_id,
                "project": project_input(run),
                "objective": run.objective,
                "answers": state["answers"],
                "markets": state["markets"],
                "sourceIds": state["sourceIds"],
            }.items()
        )
        or inputs.get("textPolicy") != state.get("textPolicy")
        or bool(inputs.get("decisionBriefEnabled"))
        != bool(state.get("decisionBriefPolicy"))
    ):
        raise ResearchError("FROZEN_PLANNING_CONTEXT_CHANGED")
    history = inputs.get("history")
    if (
        not isinstance(history, list)
        or not history
        or history[:-1] != state["messages"]
        or history[-1].get("role") != "user"
        or not history[-1].get("content", "").startswith(PREFERENCE_PREFIX)
    ):
        raise ResearchError("FROZEN_PLANNING_CONTEXT_CHANGED")
    try:
        used = json.loads(history[-1]["content"][len(PREFERENCE_PREFIX) :])
        current = {row["id"]: row for row in preferences(run)}
        if not isinstance(used, list) or any(
            current.get(row["id"]) != row for row in used
        ):
            raise ResearchError("MEMORY_ACCESS_REVOKED", 403)
    except (ValueError, KeyError, TypeError):
        raise ResearchError("LEGACY_PLANNING_PREFERENCES_CORRUPT") from None
    target = model_client.configured_target(run.projectId.userId_id)
    if (
        work["target"] != {"endpoint": target.endpoint, "model": target.model}
        or work["targetLabel"] != target.label
        or work["request"] != planning_model.request(target.model, inputs)
        or work["logicalTaskKey"]
        != experiment_model.artifact_task_key(state, "planning", inputs)
    ):
        raise ResearchError("FROZEN_WORK_CHANGED")
    if work.get("sourceStepId"):
        row = AgentStep.objects.filter(
            pk=work["sourceStepId"], runId=run, stage="planning"
        ).first()
        if (
            row is None
            or text_hash(row.input) != work["sourceStepInputHash"]
            or json.loads(row.input)["planningInput"] != inputs
        ):
            raise ResearchError("LEGACY_PLANNING_INPUT_CHANGED")
    # Carried evidence remains subject to current grants even during planning.
    analysis.originals(run, state)
    return target


def commit(run, state, work, result):
    state["questions"] = result["questions"]
    state["sourceStatuses"] = work["input"]["sourceStatuses"]
    if result["plan"]:
        state["planVersion"] += 1
        ResearchPlan.objects.create(
            runId=run,
            revision=state["revision"],
            version=state["planVersion"],
            data=stringify(result["plan"]),
        )
    state["messages"].append(
        {
            "role": "assistant",
            "content": "\n".join(q["question"] for q in result["questions"])
            if result["questions"]
            else "Research plan ready for review.",
        }
    )
    run.status = "awaiting_plan" if result["plan"] else "clarifying"
    run.error = None
    if work.get("sourceStepId"):
        # The original input/output/error are retained; the new step owns the
        # replay receipt. This status prevents a later clarification finding it
        # again as unfinished work.
        AgentStep.objects.filter(pk=work["sourceStepId"], runId=run).update(
            status="recovered", completedAt=timezone.now()
        )


def command(owner, project, run_id, body, action):
    from . import legacy_execution

    if action not in ("advance", "resume"):
        raise ResearchError("INVALID_ACTION", 400)
    return getattr(legacy_execution, action)(
        owner, project, run_id, body, sys.modules[__name__]
    )
