"""Complete a sealed v3 revision with a reviewed brief and immutable snapshot."""

import json
import sys

from django.utils import timezone

from need2code.compat import iso_milliseconds
from need2code.core.models import (
    AgentDecision,
    AgentStep,
    CollectionCheckpointV3,
    ResearchEvaluation,
    ResearchSnapshot,
    ResearchTask,
)

from . import legacy_evaluation, legacy_execution, legacy_planning, model_client
from .identity import bound_hash, stringify, text_hash
from .legacy_bound import (
    brief_model,
    collection_disclosure,
    evaluation,
    experiment_model,
    report,
)
from .persistence import ResearchError

PROTOCOL = "python-executor-legacy-reporting-v1"
MARKER = "pythonLegacyReportingWork"
NODE = "reporting"
MAX_ORDINALS = 4
sequence = brief_model.sequence


def contract(run, state):
    legacy_planning.protocol_contract(run, state)
    if run.currentStage != NODE or state.get("snapshotId"):
        raise ResearchError("LEGACY_REPORTING_CHECKPOINT_CHANGED")


def build(run, state):
    source, pending, boundary, _ = legacy_evaluation.inputs(run, state)
    latest = (
        ResearchEvaluation.objects.filter(runId=run, revision=state["revision"])
        .order_by("-round")
        .first()
    )
    if pending or latest is None or source.get("previous") is None:
        raise ResearchError("CURRENT_EVALUATION_REQUIRED")
    source = {
        "userId": run.projectId.userId_id,
        "plan": source["plan"],
        "evaluation": source["previous"],
        "evidence": source["evidence"],
        **experiment_model.project(state, "textPolicy"),
    }
    evaluation.verify(source["evaluation"], source["plan"], source["evidence"])
    tasks = [
        {
            "id": t.pk,
            "spec": t.spec,
            "status": t.status,
            "attempts": t.attempts,
            "result": t.result,
            "startedAt": iso_milliseconds(t.startedAt) if t.startedAt else None,
        }
        for t in ResearchTask.objects.filter(
            runId=run, revision=state["revision"]
        ).order_by("createdAt", "id")
    ]
    checkpoints = [
        {
            "id": c.pk,
            "sourceId": c.sourceId,
            "request": c.request,
            "status": c.status,
            "pagesRead": c.pagesRead,
        }
        for c in CollectionCheckpointV3.objects.filter(
            runId=run.pk, revision=state["revision"], status="available"
        ).order_by("createdAt", "id")
    ]
    disclosure = collection_disclosure.build(
        {
            **source,
            "tasks": tasks,
            "checkpoints": checkpoints,
            "sourceStatuses": state.get("sourceStatuses", []),
            "stopReason": state.get("stopReason"),
        }
    )
    outputs = report.artifacts(source, disclosure)
    ctx = brief_model.context(source) if source["plan"].get("decisionFrame") else None
    target = model_client.configured_target(run.projectId.userId_id) if ctx else None
    work = {
        "protocol": PROTOCOL,
        "ownerId": run.projectId.userId_id,
        "runId": run.pk,
        "revision": state["revision"],
        "inputHash": bound_hash(
            {
                "evaluation": boundary,
                "tasks": tasks,
                "checkpoints": checkpoints,
                "disclosure": disclosure,
            }
        ),
        "source": source,
        "context": ctx,
        "policy": state.get("textPolicy"),
        "artifacts": outputs,
        "collectionDisclosure": disclosure,
        "logicalTaskKey": experiment_model.artifact_task_key(
            state,
            "decision_brief",
            {
                "protocol": "decision-brief-v1",
                "synthesisRevision": brief_model.SYNTHESIS,
                **experiment_model.project(source, "plan evaluation evidence"),
            },
        ),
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
        raise ResearchError("LEGACY_REPORTING_STEP_AMBIGUOUS")
    work.update(
        sourceStepId=candidates[0].pk if candidates else None,
        sourceStepInputHash=text_hash(candidates[0].input) if candidates else None,
        generatedAt=iso_milliseconds(timezone.now()),
    )
    return work, target


def authorize(run, state, work):
    contract(run, state)
    rebuilt, target = build(run, state)
    if any(bound_hash(work.get(k)) != bound_hash(v) for k, v in rebuilt.items()):
        raise ResearchError("FROZEN_REPORTING_CONTEXT_CHANGED")
    if work.get("sourceStepId"):
        row = AgentStep.objects.filter(
            pk=work["sourceStepId"], runId=run, stage=NODE
        ).first()
        if row is None or text_hash(row.input) != work["sourceStepInputHash"]:
            raise ResearchError("LEGACY_REPORTING_STEP_CHANGED")
    return target


def commit(run, state, work, result):
    outputs = dict(work["artifacts"])
    if result is not None:
        generated = brief_model.bind(
            work["source"],
            result["content"],
            result["checks"],
            work["target"]["model"],
            work["generatedAt"],
        )
        outputs.update(
            decisionBrief=generated,
            decisionBriefMarkdown=brief_model.render(generated, work["source"]),
        )
    outputs["collectionDisclosure"] = work["collectionDisclosure"]
    source = work["source"]
    contents = {
        "plan": stringify(source["plan"]),
        "evidence": stringify(source["evidence"]),
        "evaluation": stringify(source["evaluation"]),
        "report": outputs["report"],
        "artifacts": stringify(outputs),
    }
    snapshot, created = ResearchSnapshot.objects.get_or_create(
        runId=run, revision=state["revision"], defaults=contents
    )
    if not created and any(getattr(snapshot, k) != v for k, v in contents.items()):
        raise ResearchError("LEGACY_SNAPSHOT_INPUT_CHANGED")
    if created:
        AgentDecision.objects.create(
            runId=run,
            decision=source["evaluation"]["opportunity"].upper(),
            rationale=source["evaluation"]["summary"],
            confidence=source["evaluation"]["sufficiency"],
            evidenceIds=stringify([e["id"] for e in source["evidence"]]),
            requiresApproval=True,
        )
    state["snapshotId"] = snapshot.pk
    run.status, run.approvalStatus = "awaiting_approval", "requested"
    run.result = stringify(
        {"snapshot_id": snapshot.pk, "evaluation": source["evaluation"]}
    )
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
