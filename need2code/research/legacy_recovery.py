"""Resume verified legacy terminal work without changing the saved protocol.

Only paths with an exact Python implementation may pass this boundary. A saved
report can be approved and completed without a model call; other stages keep
their original checkpoints and quota ledger until their executor is available.
"""

import json

from django.db import transaction
from django.utils import timezone

from need2code.core.models import (
    AgentDecision,
    AiOutput,
    ResearchEvaluation,
    ResearchExperimentV3,
    ResearchMemoryOperation,
    ResearchPlan,
    ResearchSnapshot,
)

from . import graph
from .access import authorize_evidence
from .identity import bound_hash, stringify
from .legacy_bound import brief, evaluation, experiments
from .persistence import ResearchError, next_timestamp
from .policies import assert_policies
from .reads import owned_run


def applies(owner, project_id, run_id):
    run = owned_run(owner, project_id, run_id)
    state = json.loads(run.researchState)
    return (
        run.engineVersion == 3
        and state.get("executionPolicyBundle")
        in ("research-execution-v3", "research-execution-v4")
        and not state.get("foregroundProtocol")
    )


def terminal_contract(run, state):
    assert_policies(state)
    if state.get("purged"):
        raise ResearchError("SOURCE_PURGED", 410)
    if state.get("foregroundProtocol") or state.get("executionPolicyBundle") not in (
        "research-execution-v3",
        "research-execution-v4",
    ):
        raise ResearchError("RESEARCH_EXECUTION_POLICY_BUNDLE_MISMATCH")
    if state.get("inflightWork"):
        raise ResearchError("INFLIGHT_WORK_REQUIRES_LEGACY_VERIFIER")
    if type(state.get("revision")) is not int or state["revision"] < 1:
        raise ResearchError("INVALID_RESEARCH_REVISION")
    if not state.get("snapshotId") or run.currentStage not in (
        "reporting",
        "artifacts",
        "complete",
    ):
        raise ResearchError("LEGACY_CHECKPOINT_EXECUTOR_NOT_VERIFIED")


def snapshot(run, state, *, authorize=True):
    terminal_contract(run, state)
    row = ResearchSnapshot.objects.filter(
        pk=state["snapshotId"], runId=run, revision=state["revision"]
    ).first()
    if row is None:
        raise ResearchError("STALE_SNAPSHOT")
    plan, result, evidence = (
        json.loads(value) for value in (row.plan, row.evaluation, row.evidence)
    )
    if authorize:
        authorize_evidence(run.projectId.userId_id, run.projectId_id, evidence)
    evaluation.verify(result, plan, evidence)
    seal = result["boundEvaluation"]
    policy_keys = (
        "audiencePolicy",
        "scopeReusePolicy",
        "sufficiencyPolicy",
        "textPolicy",
        "reviewFailurePolicy",
        "citationRolePolicy",
        "counterevidencePolicy",
        "statementSemanticPolicy",
        "reviewContractPolicy",
        "qualificationDraftPolicy",
        "reportPresentationPolicy",
    )
    if any(state.get(key) != seal.get(key) for key in policy_keys) or state.get(
        "boundReviewProtocol"
    ) != seal.get("reviewProtocol"):
        raise ResearchError("RESEARCH_EXECUTION_POLICY_BUNDLE_MISMATCH")
    if any(
        receipt.get("ownerId") != run.projectId.userId_id
        or receipt.get("runId") != run.pk
        or receipt.get("revision") != state["revision"]
        for receipt in seal.get("scopeReceipts", [])
    ):
        raise ResearchError("BOUND_REUSE_SCOPE_IDENTITY")
    latest_plan = (
        ResearchPlan.objects.filter(runId=run, revision=state["revision"])
        .order_by("-version")
        .first()
    )
    latest_evaluation = (
        ResearchEvaluation.objects.filter(runId=run, revision=state["revision"])
        .order_by("-round")
        .first()
    )
    if (
        not latest_plan
        or not latest_plan.approvedAt
        or not latest_evaluation
        or bound_hash(json.loads(latest_plan.data)) != bound_hash(plan)
        or bound_hash(json.loads(latest_evaluation.data)) != bound_hash(result)
    ):
        raise ResearchError("LEGACY_SNAPSHOT_INPUT_CHANGED")
    work = state.get("evaluationWork")
    if work is not None:
        if (
            not isinstance(work, dict)
            or work.get("status") != "completed"
            or any(task.get("status") != "completed" for task in work.get("tasks", []))
            or work.get("checkpointHash")
            != bound_hash({k: v for k, v in work.items() if k != "checkpointHash"})
            or work.get("inputFingerprint")
            != result["boundEvaluation"]["inputFingerprint"]
        ):
            raise ResearchError("BOUND_EVALUATION_CHECKPOINT_CHANGED")
        for key in (
            "scopes",
            "selections",
            "statements",
            "reviews",
            "scopeAssessments",
            "gapReviews",
        ):
            if bound_hash(work.get(key)) != bound_hash(
                result["boundEvaluation"].get(key)
            ):
                raise ResearchError("BOUND_EVALUATION_CHECKPOINT_CHANGED")
    artifacts = json.loads(row.artifacts) if row.artifacts else {"report": row.report}
    if artifacts.get("decisionBrief"):
        brief.verify(artifacts["decisionBrief"], plan, result, evidence)
    # Stored accounting is validated but never reset or interpreted as zero.
    from .reads import usage_data

    usage_data(run, run.projectId.userId_id)
    return row, result, artifacts


def saved_cards(run, state, row):
    # stableRecoverySet uses JavaScript string comparison, not localeCompare.
    records = sorted(
        ResearchExperimentV3.objects.filter(runId=run.pk, revision=state["revision"]),
        key=lambda item: item.pk.encode("utf-16-be", "surrogatepass"),
    )
    if not records:
        raise ResearchError("LEGACY_EXPERIMENT_CARDS_REQUIRED")
    return [
        experiments.parse(
            json.loads(item.data),
            json.loads(row.plan),
            policy_check=True,
            policy=state.get("textPolicy"),
        )
        for item in records
    ]


def command(owner, project_id, run_id, body, action):
    from . import legacy_experiment_execution
    from .foreground import _locked_run
    from .memory import save_conclusion

    candidate = owned_run(owner, project_id, run_id)
    from .request import mutation_identity

    _, _, key = mutation_identity(body)
    receipt = ResearchMemoryOperation.objects.filter(
        userId=owner,
        scope=f"research-run:{run_id}:/api/projects/{project_id}/agent/runs/{run_id}/{action}",
        key=key,
    ).first()
    if receipt:
        if receipt.requestHash != bound_hash(body):
            raise ResearchError("IDEMPOTENCY_CONFLICT")
        if json.loads(receipt.result).get("status") == "completed":
            return
    if action == "resume":
        if any(
            type(body[key]) is not bool
            for key in (
                "research_again",
                "retry_failed",
                "upgrade_execution_policy",
                "direct_feedback_confirmed",
            )
            if key in body
        ) or ("supplement" in body and not isinstance(body["supplement"], str)):
            raise ResearchError("INVALID_INPUT", 400)
        if body.get("upgrade_execution_policy"):
            raise ResearchError("POLICY_UPGRADE_NOT_VERIFIED")
        state = json.loads(candidate.researchState)
        if (
            body.get("research_again")
            or body.get("supplement")
            or body.get("direct_feedback_confirmed")
            or candidate.status == "completed"
            or body.get("retry_failed")
            and state.get("snapshotId")
        ):
            from .revisions import replan

            return replan(owner, project_id, run_id, body, legacy=True)
        if body.get("retry_failed"):
            from . import legacy_source_retry

            return legacy_source_retry.command(owner, project_id, run_id, body)
    if json.loads(candidate.researchState).get("pythonLegacyApprovalWork"):
        from . import legacy_approval

        return legacy_approval.command(owner, project_id, run_id, body, action)
    if candidate.currentStage == "planning":
        from . import legacy_approval, legacy_planning

        state = json.loads(candidate.researchState)
        if not state.get("pythonLegacyPlanningWork") and legacy_approval.saved_attempts(
            candidate, state
        ):
            plan = (
                ResearchPlan.objects.filter(runId=candidate, revision=state["revision"])
                .order_by("-version")
                .first()
            )
            if plan and not plan.approvedAt:
                return legacy_approval.command(owner, project_id, run_id, body, action)

        return legacy_planning.command(owner, project_id, run_id, body, action)
    if candidate.currentStage == "executing":
        from . import legacy_collection

        return legacy_collection.command(owner, project_id, run_id, body, action)
    if candidate.currentStage == "analyzing":
        from . import legacy_analysis

        return legacy_analysis.command(owner, project_id, run_id, body, action)
    if candidate.currentStage == "evaluating":
        from . import legacy_evaluation

        return legacy_evaluation.command(owner, project_id, run_id, body, action)
    if candidate.currentStage == "replanning":
        from . import legacy_replanning

        return legacy_replanning.command(owner, project_id, run_id, body, action)
    if candidate.currentStage == "experiment_design":
        from . import legacy_experiment_design

        return legacy_experiment_design.command(owner, project_id, run_id, body, action)
    if candidate.currentStage == "reporting" and not json.loads(
        candidate.researchState
    ).get("snapshotId"):
        from . import legacy_reporting

        return legacy_reporting.command(owner, project_id, run_id, body, action)
    if action == "advance" and legacy_experiment_execution.needed(
        candidate, json.loads(candidate.researchState)
    ):
        return legacy_experiment_execution.advance(owner, project_id, run_id, body)

    def perform():
        with transaction.atomic():
            run, state, operation, replayed = _locked_run(
                owner, project_id, run_id, body, action, legacy_terminal=True
            )
            if replayed:
                return
            row, result, artifacts = snapshot(run, state)
            now = timezone.now()
            if action == "approve":
                if (
                    run.status != "awaiting_approval"
                    or body.get("snapshotId") != row.pk
                ):
                    raise ResearchError("STALE_SNAPSHOT")
                if body.get("approved") is not True or body.get("mode") not in (
                    "report",
                    "mvp",
                    "experiment",
                ):
                    raise ResearchError("INVALID_INPUT", 400)
                if body["mode"] == "mvp" and (
                    result["sufficiency"] != "sufficient"
                    or result["opportunity"] != "promising"
                ):
                    raise ResearchError("EVIDENCE_GATE")
                if body["mode"] == "mvp":
                    from .legacy_bound import handoff_model

                    handoff_model.basis(
                        json.loads(row.plan),
                        result,
                        json.loads(row.evidence),
                        state.get("textPolicy"),
                    )
                row.approvedAt = now
                row.save(update_fields=["approvedAt"])
                save_conclusion(owner, project_id, row)
                state["artifactMode"] = body["mode"]
                run.approvalStatus, run.status, run.currentStage = (
                    "approved",
                    "running",
                    "artifacts",
                )
                AgentDecision.objects.create(
                    runId=run,
                    decision="APPROVED",
                    rationale=f"User confirmed legacy snapshot {row.pk} and chose {body['mode']} materials.",
                    evidenceIds=stringify([row.pk]),
                )
            elif action == "resume":
                if any(
                    body.get(key)
                    for key in (
                        "research_again",
                        "retry_failed",
                        "upgrade_execution_policy",
                        "supplement",
                        "direct_feedback_confirmed",
                    )
                ):
                    raise ResearchError("LEGACY_REVISION_EXECUTOR_NOT_VERIFIED")
                if run.status not in ("paused", "failed", "running"):
                    raise ResearchError("INVALID_STATE")
                if run.currentStage == "reporting" and not row.approvedAt:
                    run.status = "awaiting_approval"
                elif (
                    run.currentStage == "artifacts"
                    and row.approvedAt
                    and state.get("artifactMode", "report")
                    in ("report", "experiment", "mvp")
                ):
                    if state.get("artifactMode") in ("experiment", "mvp"):
                        if legacy_experiment_execution.needed(run, state):
                            legacy_experiment_execution.resume(run, state)
                        else:
                            saved_cards(run, state, row)
                    run.status = "running"
                else:
                    raise ResearchError("LEGACY_ARTIFACT_EXECUTOR_NOT_VERIFIED")
                run.error = None
            elif action == "advance":
                if (
                    run.status != "running"
                    or run.currentStage != "artifacts"
                    or not row.approvedAt
                    or run.approvalStatus != "approved"
                ):
                    raise ResearchError("INVALID_STATE")
                mode = state.get("artifactMode", "report")
                if mode not in ("report", "experiment"):
                    raise ResearchError("LEGACY_ARTIFACT_EXECUTOR_NOT_VERIFIED")
                if not isinstance(artifacts.get("actionPlan"), str):
                    bullets = lambda values: (
                        "\n".join("- " + item for item in values)
                        if values
                        else "- 暂无已记录条目 / None recorded"
                    )
                    artifacts["actionPlan"] = (
                        "# 验证行动 / Validation actions\n\n"
                        + bullets(result["nextActions"])
                        + "\n\n所有阈值待用户确认；未执行外联、发布、购买或代码。\n\n"
                        + bullets(result["unknowns"])
                    )
                if mode == "experiment":
                    generated = experiments.render(
                        json.loads(row.plan), saved_cards(run, state, row)
                    )
                    limits = (
                        "\n\n## 尚未解决 / Unresolved\n\n"
                        + (
                            "\n".join("- " + item for item in result["unknowns"])
                            or "- 暂无已记录条目 / None recorded"
                        )
                        + "\n\n原文证据与正反结论见完整研究报告；上述实验设计不是新证据。"
                    )
                    artifacts.update(
                        {key: value + limits for key, value in generated.items()}
                    )
                artifacts.update(report=row.report, mode=mode)
                row.artifacts = stringify(artifacts)
                row.save(update_fields=["artifacts"])
                for kind, markdown in (
                    ("research_report", row.report),
                    ("action_plan", artifacts["actionPlan"]),
                    ("prd", artifacts.get("prd")),
                    ("coding_prompt", artifacts.get("prompt")),
                ):
                    if markdown:
                        AiOutput.objects.get_or_create(
                            pk=f"research-{row.pk}-{kind}",
                            defaults={
                                "projectId_id": project_id,
                                "type": kind,
                                "content": stringify(
                                    {
                                        "markdown": markdown,
                                        "snapshot_id": row.pk,
                                        "research_revision": state["revision"],
                                        "mode": mode,
                                    }
                                ),
                                "modelName": "research-v3",
                                "promptVersion": "research-v3",
                            },
                        )
                run.status, run.currentStage, run.completedAt = (
                    "completed",
                    "complete",
                    now,
                )
            else:
                raise ResearchError("INVALID_ACTION", 400)
            run.researchState, run.updatedAt, run.serverAdvance = (
                stringify(state),
                next_timestamp(run.updatedAt, now),
                False,
            )
            run.leaseToken, run.leaseUntil = None, None
            run.save(
                update_fields=[
                    "status",
                    "currentStage",
                    "completedAt",
                    "approvalStatus",
                    "researchState",
                    "updatedAt",
                    "serverAdvance",
                    "error",
                    "leaseToken",
                    "leaseUntil",
                ]
            )
            operation.result = stringify({"runId": run_id, "status": "completed"})
            operation.save(update_fields=["result"])

    node = {
        "approve": "conclusion_confirmation",
        "advance": "artifacts",
        "resume": "resume",
    }.get(action, action)
    return graph.command(run_id, node, perform)
