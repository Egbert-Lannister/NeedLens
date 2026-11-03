"""One original bound evaluation task per foreground request, with durable replay."""

import json
import sys

from django.utils import timezone

from need2code.compat import iso_milliseconds
from need2code.core.models import (
    AgentStep,
    ResearchEvaluation,
    ResearchGapV3,
    ResearchMemoryOperation,
    ResearchSnapshot,
    ResearchUsage,
)

from . import ledger, legacy_analysis, legacy_execution, legacy_planning, model_client
from .identity import bound_hash, stringify, text_hash
from .legacy_bound import (
    analysis_scope,
    bound_model,
    bound_tasks,
    bound_transition,
    bound_work,
    experiment_model,
    fidelity_model,
    progress,
    semantic_model,
)
from .persistence import ResearchError

PROTOCOL = "python-executor-legacy-evaluation-v1"
MARKER = "pythonLegacyEvaluationWork"
NODE = "evaluating"
MAX_ORDINALS = 2
sequence = bound_model.sequence
validate = bound_model.validate


def contract(run, state):
    legacy_planning.protocol_contract(run, state)
    if (
        run.currentStage != "evaluating"
        or state.get("snapshotId")
        or state.get("evaluationProtocol") != bound_work.PROTOCOL
    ):
        raise ResearchError("LEGACY_EVALUATION_CHECKPOINT_CHANGED")


def parent(run, state):
    ref = state.get("scopeReuseParent")
    if not ref:
        return None
    if (
        state.get("scopeReusePolicy") != "confirmed-scope-reuse-v1"
        or ref.get("revision") != state["revision"] - 1
    ):
        raise ResearchError("STALE_EXECUTION")
    row = ResearchSnapshot.objects.filter(
        pk=ref["snapshotId"],
        runId=run,
        revision=ref["revision"],
        approvedAt__isnull=False,
    ).first()
    if row is None:
        raise ResearchError("STALE_EXECUTION")
    assert row.approvedAt is not None
    # Prisma's declared model field order and millisecond Date.toJSON precision.
    raw = {
        "id": row.pk,
        "runId": run.pk,
        "revision": row.revision,
        "plan": row.plan,
        "evidence": row.evidence,
        "evaluation": row.evaluation,
        "report": row.report,
        "artifacts": row.artifacts,
        "approvedAt": iso_milliseconds(row.approvedAt),
        "createdAt": iso_milliseconds(row.createdAt),
    }
    if bound_hash(raw) != ref["snapshotHash"]:
        raise ResearchError("STALE_EXECUTION")
    evidence = json.loads(row.evidence)
    # Parent bytes are immutable verification context only. Current originals
    # were authorized by inputs(); withdrawn/excluded parent dependencies cannot
    # pass the current-scope census or enter a model task.
    return {
        "ownerId": run.projectId.userId_id,
        "runId": run.pk,
        "revision": row.revision,
        "snapshotId": row.pk,
        "snapshotHash": ref["snapshotHash"],
        "plan": json.loads(row.plan),
        "evidence": evidence,
        "evaluation": json.loads(row.evaluation),
        "evidenceIdMap": ref["evidenceIdMap"],
    }


def inputs(run, state):
    context, claims, _, boundary = legacy_analysis.inputs(run, state)
    review = {
        "plan": context["plan"],
        "evidence": context["evidence"],
        "claims": claims,
        **experiment_model.project(
            state,
            "corrections audiencePolicy textPolicy reviewFailurePolicy scopeBatchPolicy",
        ),
        "reviewScope": {"runId": run.pk, "revision": state["revision"]},
    }
    pending = bool(
        analysis_scope.select(context)
        or semantic_model.select(review)
        or fidelity_model.select(review)
    )
    prior = (
        ResearchEvaluation.objects.filter(runId=run, revision=state["revision"])
        .order_by("-round")
        .first()
    )
    previous = json.loads(prior.data) if prior else state.get("baseEvaluation")
    gaps = sorted(
        ResearchGapV3.objects.filter(runId=run.pk, revision=state["revision"]),
        key=lambda g: g.gapKey.encode("utf-16-be", "surrogatepass"),
    )
    statuses = sorted(
        (
            {k: v for k, v in s.items() if k != "checkedAt"}
            for s in state.get("sourceStatuses", [])
        ),
        key=lambda s: s["sourceId"].encode("utf-16-be", "surrogatepass"),
    )
    reuse = parent(run, state)
    source = {
        "userId": run.projectId.userId_id,
        "plan": context["plan"],
        "evidence": context["evidence"],
        **({"previous": previous} if previous else {}),
        "sourceStatuses": statuses,
        "claims": claims,
        **experiment_model.project(state, "corrections dirtyHypothesisIds"),
        "gaps": [json.loads(g.data) for g in gaps],
        "reviewScope": review["reviewScope"],
        **experiment_model.project(state, bound_work.POLICY_KEYS),
        "reviewProtocol": state.get("boundReviewProtocol", "legacy-v1"),
        "processedKeys": context["processedKeys"],
        **({"reuseParent": reuse} if reuse else {}),
    }
    boundary = bound_hash(
        {
            "analysis": boundary,
            "previousId": prior.pk if prior else None,
            "previousText": prior.data if prior else None,
            "baseEvaluation": state.get("baseEvaluation"),
            "gaps": [[g.pk, g.data, g.status] for g in gaps],
            "source": source,
            "evaluationWork": state.get("evaluationWork"),
            "information": experiment_model.project(
                state,
                "informationProgress informationKeys lastEvidenceCount noProgressRounds",
            ),
            "scopeReuseParent": state.get("scopeReuseParent"),
        }
    )
    return source, pending, boundary, bool(previous)


def build(run, state):
    source, pending, boundary, has_prior = inputs(run, state)
    checkpoint, ctx = None, None
    if not pending:
        prepared = bound_work.prepare(source)
        saved = state.get("evaluationWork")
        checkpoint = (
            saved
            if saved and saved.get("inputFingerprint") == prepared["inputFingerprint"]
            else prepared
        )
        bound_work.verify(source, checkpoint)
        if checkpoint["status"] == "blocked":
            raise ResearchError("BOUND_EVALUATION_BLOCKED", 422)
        ctx = bound_tasks.context(source, checkpoint)
    target = model_client.configured_target(run.projectId.userId_id) if ctx else None
    identity = (
        {
            "inputFingerprint": checkpoint["inputFingerprint"],
            "task": next(
                (t["id"] for t in checkpoint["tasks"] if t["status"] == "pending"),
                checkpoint["status"],
            ),
        }
        if checkpoint
        else {"analysisPending": True, "inputHash": boundary}
    )
    work = {
        "protocol": PROTOCOL,
        "ownerId": run.projectId.userId_id,
        "runId": run.pk,
        "revision": state["revision"],
        "inputHash": boundary,
        "source": source,
        "checkpoint": checkpoint,
        "hasPriorEvaluation": has_prior,
        "analysisPending": pending,
        "context": ctx,
        "policy": state.get("textPolicy"),
        "logicalTaskKey": experiment_model.artifact_task_key(
            state, "bound_evaluation", identity
        ),
        "request": bound_tasks.request(target.model, ctx) if target else None,
        "target": {"endpoint": target.endpoint, "model": target.model}
        if target
        else None,
        "targetLabel": target.label if target else None,
    }
    return work, target


def prepare(run, state):
    contract(run, state)
    work, target = build(run, state)
    candidates = []
    for step in AgentStep.objects.filter(
        runId=run, stage=NODE, status__in=("running", "failed", "interrupted")
    ):
        original = json.loads(step.input or "{}")
        if (
            original.get("revision") == state["revision"]
            and original.get("round") == state["round"]
        ):
            candidates.append(step)
    if len(candidates) > 1:
        raise ResearchError("LEGACY_EVALUATION_STEP_AMBIGUOUS")
    work.update(
        sourceStepId=candidates[0].pk if candidates else None,
        sourceStepInputHash=text_hash(candidates[0].input) if candidates else None,
    )
    return work, target


def authorize(run, state, work):
    contract(run, state)
    rebuilt, target = build(run, state)
    if any(
        bound_hash(work.get(key)) != bound_hash(value) for key, value in rebuilt.items()
    ):
        raise ResearchError("FROZEN_EVALUATION_CONTEXT_CHANGED")
    if work.get("sourceStepId"):
        row = AgentStep.objects.filter(
            pk=work["sourceStepId"], runId=run, stage=NODE
        ).first()
        if row is None or text_hash(row.input) != work["sourceStepInputHash"]:
            raise ResearchError("LEGACY_EVALUATION_STEP_CHANGED")
    return target


def usage(run, state, work):
    prefix = f"research-model:v1:{run.pk}:{state['revision']}:{work['logicalTaskKey']}:"
    rows, unknown = [], 0
    operations = ResearchMemoryOperation.objects.filter(
        userId=run.projectId.userId_id, scope__startswith=prefix
    )
    for operation in sorted(
        operations, key=lambda o: (int(o.scope.rsplit(":", 1)[1]), int(o.key))
    ):
        attempt = ledger.contracts.attempt(operation.result)
        row = ResearchUsage.objects.filter(
            pk=attempt.get("usageId"), runId=run, revision=state["revision"]
        ).first()
        if row is None:
            unknown += 1
        else:
            rows.append(row)
    if not rows:
        raise ResearchError("MODEL_RECOVERY_USAGE_CORRUPT_LEDGER")
    last = rows[-1]
    unknown_usage = unknown + sum(r.totalTokens is None for r in rows)
    total = {
        "purpose": last.purpose,
        "model": last.model,
        **{
            key: None
            if unknown or any(getattr(r, key) is None for r in rows)
            else sum(getattr(r, key) for r in rows)
            for key in ("inputTokens", "outputTokens", "totalTokens")
        },
        "durationMs": sum(r.durationMs for r in rows),
        "estimatedCostUsd": None
        if unknown or any(r.estimatedCostUsd is None for r in rows)
        else sum(r.estimatedCostUsd or 0 for r in rows),
        "status": last.status,
        "usageAvailability": "reported"
        if not unknown_usage
        else "partial"
        if unknown_usage < len(rows) + unknown
        else "unknown",
        "requestCount": len(rows) + unknown,
        "unknownUsageCalls": unknown_usage,
    }
    return [total]


def commit(run, state, work, outcome):
    if work["analysisPending"]:
        run.currentStage = "analyzing"
    else:
        result = (
            bound_transition.failed(
                work["source"], work["checkpoint"], outcome["terminalFailure"]
            )
            if "terminalFailure" in outcome
            else bound_transition.apply(
                work["source"],
                work["checkpoint"],
                outcome["data"],
                usage(run, state, work) if work["context"] else None,
                outcome,
            )
        )
        state["evaluationWork"] = result["work"]
        if result["work"]["status"] == "blocked":
            run.status, run.error = "failed", "BOUND_EVALUATION_BLOCKED"
        elif "evaluation" in result:
            evaluation, gaps = result["evaluation"], result["gaps"]
            source = work["source"]
            scopes = [
                {"hypothesisId": h["id"], **m}
                for h in source["plan"]["hypotheses"]
                for m in source["plan"]["markets"]
            ]
            gained = progress.advance(
                state,
                progress.fact_units(source),
                progress.milestones(evaluation, gaps, source["evidence"]),
                work["hasPriorEvaluation"],
                scopes,
            )
            state.update(
                experiment_model.project(
                    gained,
                    "informationProgress informationKeys noProgressRounds lastEvidenceCount",
                )
            )
            evaluation["informationGainAudit"] = gained["audit"]
            evaluation["processNotices"] = [gained["audit"]["limitation"]]
            state.pop("dirtyHypothesisIds", None)
            state.pop("baseEvaluation", None)
            state["stopReason"] = (
                "questions_answered"
                if evaluation["sufficiency"] == "sufficient"
                and not evaluation["needsPublicEvidence"]
                else "user_evidence_required"
                if evaluation["needsUserEvidence"]
                and not evaluation["needsPublicEvidence"]
                and not evaluation["suggestedTasks"]
                else "no_new_evidence"
                if gained["informationProgress"]["observedNoProgressRounds"] >= 2
                else None
            )
            for gap in gaps:
                ResearchGapV3.objects.update_or_create(
                    runId=run.pk,
                    revision=state["revision"],
                    gapKey=gap["id"],
                    defaults={
                        "hypothesisId": gap["hypothesisId"],
                        "kind": gap["kind"],
                        "language": gap["language"],
                        "region": gap.get("region"),
                        "status": gap["status"],
                        "data": stringify(gap),
                        "updatedAt": timezone.now(),
                    },
                )
            ResearchEvaluation.objects.update_or_create(
                runId=run,
                revision=state["revision"],
                round=state["round"],
                defaults={
                    "data": stringify(evaluation),
                    "newEvidenceCount": gained["creditedDelta"],
                },
            )
            run.currentStage = "reporting" if state["stopReason"] else "replanning"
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
