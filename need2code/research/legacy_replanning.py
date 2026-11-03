"""Gap-directed legacy replanning, fenced against changes to approved originals."""

import json
import sys
from datetime import UTC, datetime

from django.utils import timezone

from need2code.core.models import AgentStep, CollectionCheckpointV3, ResearchTask

from . import (
    legacy_evaluation,
    legacy_execution,
    legacy_materials,
    legacy_planning,
    model_client,
)
from .identity import bound_hash, text_hash
from .legacy_bound import evaluation, experiment_model, replanning_model
from .persistence import ResearchError
from .plans import task_key

PROTOCOL = "python-executor-legacy-replanning-v1"
MARKER = "pythonLegacyReplanningWork"
NODE = "replanning"
MAX_ORDINALS = 2
sequence = replanning_model.sequence


def contract(run, state):
    legacy_planning.protocol_contract(run, state)
    if run.currentStage != NODE or state.get("snapshotId"):
        raise ResearchError("LEGACY_REPLANNING_CHECKPOINT_CHANGED")


def inputs(run, state):
    source, pending, boundary, _ = legacy_evaluation.inputs(run, state)
    previous = source.get("previous")
    if not previous or pending:
        raise ResearchError("CURRENT_EVALUATION_REQUIRED")
    evaluation.verify(previous, source["plan"], source["evidence"])
    source = {
        "userId": run.projectId.userId_id,
        "plan": source["plan"],
        "evaluation": previous,
        "evidence": source["evidence"],
        "sourceStatuses": source["sourceStatuses"],
        "completedTaskKeys": sorted(
            ResearchTask.objects.filter(
                runId=run, revision=state["revision"]
            ).values_list("taskKey", flat=True),
            key=lambda key: key.encode("utf-16-be", "surrogatepass"),
        ),
        "gaps": source["gaps"],
        **experiment_model.project(state, "textPolicy"),
    }
    continuations = list(
        CollectionCheckpointV3.objects.filter(
            runId=run.pk, revision=state["revision"], status="available"
        ).order_by("createdAt", "id")
    )
    frozen = [
        {
            "id": c.pk,
            "request": c.request,
            "status": c.status,
            "sourceId": c.sourceId,
            "pagesRead": c.pagesRead,
            "state": c.state,
        }
        for c in continuations
    ]
    return (
        source,
        frozen,
        bound_hash({"evaluation": boundary, "source": source, "continuations": frozen}),
    )


def build(run, state):
    source, checkpoints, boundary = inputs(run, state)
    unresolved = {
        h["hypothesisId"]
        for h in source["evaluation"]["hypotheses"]
        if h["status"] in ("insufficient", "conflicted") or h["gaps"]
    }
    useful = next(
        (
            c
            for c in checkpoints
            if unresolved.intersection(json.loads(c["request"])["hypothesisIds"])
        ),
        None,
    )
    tasks, ctx, next_attempt = None, None, None
    if useful:
        spec = json.loads(useful["request"])
        next_attempt = spec.pop("notBefore", None)
        tasks = [
            {
                **spec,
                "id": "continue-" + useful["id"],
                "checkpointId": useful["id"],
                "rationale": "Continue original thread/page to address unresolved information: "
                + spec["rationale"],
            }
        ]
    else:
        suggested = replanning_model.selected_tasks(
            source, source["evaluation"]["suggestedTasks"]
        )
        if suggested:
            tasks = replanning_model.finish(source, suggested)
        else:
            ctx = replanning_model.context(source)
    target = model_client.configured_target(run.projectId.userId_id) if ctx else None
    identity = experiment_model.project(
        source, "plan evaluation evidence sourceStatuses completedTaskKeys gaps"
    )
    work = {
        "protocol": PROTOCOL,
        "ownerId": run.projectId.userId_id,
        "runId": run.pk,
        "revision": state["revision"],
        "round": state["round"],
        "inputHash": boundary,
        "source": source,
        "tasks": tasks,
        "context": ctx,
        "notBefore": next_attempt,
        "policy": state.get("textPolicy"),
        "logicalTaskKey": experiment_model.artifact_task_key(
            state, "replanning", identity
        ),
        "request": experiment_model.request(
            target.model, ctx["payload"], ctx["policy"], system=ctx["system"]
        )
        if target and ctx
        else None,
        "target": {"endpoint": target.endpoint, "model": target.model}
        if target
        else None,
        "targetLabel": target.label if target else None,
    }
    return work, target


def prepare(run, state):
    contract(run, state)
    work, target = build(run, state)
    candidates = [
        s
        for s in AgentStep.objects.filter(
            runId=run, stage=NODE, status__in=("running", "failed", "interrupted")
        )
        if all(
            json.loads(s.input or "{}").get(k) == state[k]
            for k in ("revision", "round")
        )
    ]
    if len(candidates) > 1:
        raise ResearchError("LEGACY_REPLANNING_STEP_AMBIGUOUS")
    work.update(
        sourceStepId=candidates[0].pk if candidates else None,
        sourceStepInputHash=text_hash(candidates[0].input) if candidates else None,
    )
    return work, target


def authorize(run, state, work):
    contract(run, state)
    rebuilt, target = build(run, state)
    if any(bound_hash(work.get(k)) != bound_hash(v) for k, v in rebuilt.items()):
        raise ResearchError("FROZEN_REPLANNING_CONTEXT_CHANGED")
    if work.get("sourceStepId"):
        row = AgentStep.objects.filter(
            pk=work["sourceStepId"], runId=run, stage=NODE
        ).first()
        if row is None or text_hash(row.input) != work["sourceStepInputHash"]:
            raise ResearchError("LEGACY_REPLANNING_STEP_CHANGED")
    return target


def commit(run, state, work, tasks):
    state["round"] += 1
    before = ResearchTask.objects.filter(runId=run, revision=state["revision"]).count()
    legacy_materials.enqueue(run, state, work["source"]["plan"], tasks)
    added = (
        ResearchTask.objects.filter(runId=run, revision=state["revision"]).count()
        - before
    )
    if work["notBefore"]:
        ResearchTask.objects.filter(
            runId=run, revision=state["revision"], taskKey=task_key(tasks[0])
        ).update(nextAttemptAt=datetime.fromtimestamp(work["notBefore"] / 1000, UTC))
    if not added:
        state["stopReason"] = "actionable_sources_exhausted"
    run.currentStage = "executing" if added else "reporting"
    if work.get("sourceStepId"):
        AgentStep.objects.filter(pk=work["sourceStepId"], runId=run).update(
            status="recovered", completedAt=timezone.now()
        )


def command(owner, project, run_id, body, action):
    if action not in ("advance", "resume"):
        raise ResearchError("INVALID_ACTION", 400)
    return getattr(legacy_execution, action)(
        owner, project, run_id, body, sys.modules[__name__]
    )
