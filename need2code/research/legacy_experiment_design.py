"""Explicit legacy experiment design with a durable, foreground model journal."""

import json
import sys

from need2code.core.models import (
    ResearchExperimentV3,
    ResearchMemoryOperation,
    ResearchSnapshot,
)

from . import (
    experiments,
    legacy_execution,
    legacy_experiment_execution,
    legacy_planning,
    model_client,
)
from .access import authorize_evidence
from .identity import bound_hash, stringify
from .legacy_bound import evaluation, experiment_model
from .persistence import ResearchError

PROTOCOL = "python-executor-legacy-insight-experiments-v1"
MARKER = "pythonLegacyExperimentDesignWork"
NODE = "experiment_design"
MAX_ORDINALS = 2


def contract(run, state):
    legacy_planning.protocol_contract(run, state)
    reference = state.get("experimentDesign")
    if (
        run.currentStage != NODE
        or not isinstance(reference, dict)
        or reference.get("returnStatus") not in ("awaiting_approval", "completed")
        or reference.get("returnStage") not in ("reporting", "complete")
    ):
        raise ResearchError("LEGACY_EXPERIMENT_DESIGN_NOT_REQUESTED")


def build(run, state):
    contract(run, state)
    ref = state["experimentDesign"]
    row = ResearchSnapshot.objects.filter(
        pk=ref["snapshotId"], runId=run, revision=state["revision"]
    ).first()
    operation = ResearchMemoryOperation.objects.filter(
        pk=ref["operationId"],
        userId=run.projectId.userId_id,
        scope=f"research-insights:{run.pk}",
    ).first()
    if (
        row is None
        or operation is None
        or json.loads(operation.result)
        != {"revision": state["revision"], "status": "accepted"}
    ):
        raise ResearchError("LEGACY_EXPERIMENT_DESIGN_CONTEXT_CHANGED")
    plan, result, materials = (
        json.loads(row.plan),
        json.loads(row.evaluation),
        json.loads(row.evidence),
    )
    authorize_evidence(run.projectId.userId_id, run.projectId_id, materials)
    evaluation.verify(result, plan, materials)
    target = model_client.configured_target(run.projectId.userId_id)
    payload = experiment_model.model_input(plan, result)
    work = {
        "protocol": PROTOCOL,
        "ownerId": run.projectId.userId_id,
        "runId": run.pk,
        "revision": state["revision"],
        "reference": ref,
        "input": payload,
        "policy": state.get("textPolicy"),
        "snapshotHash": bound_hash(
            [row.plan, row.evaluation, row.evidence, row.artifacts, row.report]
        ),
        "operationHash": bound_hash([operation.requestHash, operation.result]),
        "logicalTaskKey": experiment_model.artifact_task_key(
            state,
            "insight_experiment_draft",
            {
                "operationId": operation.pk,
                "snapshotId": row.pk,
                "plan": row.plan,
                "evaluation": row.evaluation,
            },
        ),
        "target": {"endpoint": target.endpoint, "model": target.model},
        "targetLabel": target.label,
    }
    return work, target


prepare = build


def authorize(run, state, work):
    current, target = build(run, state)
    if bound_hash(current) != bound_hash(work):
        raise ResearchError("LEGACY_EXPERIMENT_DESIGN_CONTEXT_CHANGED")
    return target


def sequence(work):
    return (
        yield from legacy_experiment_execution.model_sequence(
            {**work, "protocol": legacy_experiment_execution.PROTOCOL}
        )
    )


def commit(run, state, work, cards):
    ids = []
    for card in cards:
        row = ResearchExperimentV3.objects.create(
            runId=run.pk, revision=state["revision"], data=stringify(card)
        )
        experiments.save_version(row, False)
        ids.append(row.pk)
    ResearchMemoryOperation.objects.filter(pk=work["reference"]["operationId"]).update(
        result=stringify({"revision": state["revision"], "experimentIds": ids})
    )
    run.status, run.currentStage = (
        work["reference"]["returnStatus"],
        work["reference"]["returnStage"],
    )
    state.pop("experimentDesign")


def command(owner, project, run_id, body, action):
    if action not in ("advance", "resume"):
        raise ResearchError("INVALID_ACTION", 400)
    return getattr(legacy_execution, action)(
        owner, project, run_id, body, sys.modules[__name__]
    )
