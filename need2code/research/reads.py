"""Read saved research without running a model, recrawling, or resealing hashes."""

import json

from django.db import connection, transaction

from need2code.compat import iso_milliseconds
from need2code.core.http import row_data
from need2code.core.models import (
    AgentDecision,
    AgentStep,
    ResearchEvaluation,
    ResearchEvidence,
    ResearchPlan,
    ResearchSnapshot,
    ResearchTask,
    ResearchUsage,
    ValidationRun,
)

from . import agent_policy
from .access import authorize_evidence
from .evidence_coverage import evidence_coverage
from .persistence import ResearchError
from .session_store import MESSAGE_TOOL, SESSION_TOOL, TURN_TOOL


def owned_run(owner_id, project_id, run_id):
    run = ValidationRun.objects.filter(
        pk=run_id, projectId_id=project_id, projectId__userId_id=owner_id
    ).first()
    if run is None:
        raise ResearchError("NOT_FOUND", 404)
    return run


def summary(run):
    return {
        "id": run.pk,
        "project_id": run.projectId_id,
        "engine_version": run.engineVersion,
        "status": run.status,
        "current_stage": run.currentStage,
        "approval_status": run.approvalStatus,
        "server_advance": False,
        "created_at": iso_milliseconds(run.createdAt),
        "updated_at": iso_milliseconds(run.updatedAt),
        "error": run.error,
    }


def evidence_data(row):
    return {
        **json.loads(row.data),
        "id": row.pk,
        "dedupeKey": row.dedupeKey,
        "contentHash": row.contentHash,
        "independentKey": row.independentKey,
        "hypothesisIds": json.loads(row.hypothesisIds),
    }


def usage_data(run, owner_id):
    rows = list(ResearchUsage.objects.filter(runId=run))
    prefix = f"research-model:v1:{run.pk}:"
    with connection.cursor() as cursor:
        cursor.execute(
            """
            WITH scoped AS (
                SELECT scope, key, json_valid(result) AS valid,
                    CASE WHEN json_valid(result) THEN result ELSE '{}' END AS data
                FROM ResearchMemoryOperation
                WHERE userId = %s AND scope >= %s AND scope < %s
                    AND substr(scope, 1, length(%s)) = %s
            )
            SELECT
                COALESCE(SUM(CASE WHEN json_extract(data, '$.status') = 'started' THEN 1 ELSE 0 END), 0),
                COALESCE(SUM(CASE WHEN json_extract(data, '$.status') = 'inherited_unknown' THEN 1 ELSE 0 END), 0),
                COALESCE(SUM(CASE WHEN valid != 1
                    OR json_extract(data, '$.protocol') IS NOT 'persistent-model-attempts-v1'
                    OR json_extract(data, '$.runId') IS NOT %s
                    OR scope IS NOT ('research-model:v1:' || json_extract(data, '$.runId') || ':' || json_extract(data, '$.revision') || ':' || json_extract(data, '$.logicalTaskKey') || ':' || json_extract(data, '$.ordinal'))
                    OR key IS NOT CAST(json_extract(data, '$.physicalAttempt') AS TEXT)
                    OR json_extract(data, '$.status') IS NULL
                    OR json_extract(data, '$.status') NOT IN ('started','inherited_unknown','inherited_retry','response','response_discarded','transport_failed')
                    OR (json_extract(data, '$.status') IN ('started','inherited_unknown') AND (
                        json_extract(data, '$.unknownOutcomePossible') IS NOT 1
                        OR json_type(data, '$.response') IS NOT NULL
                        OR json_type(data, '$.usageId') IS NOT NULL
                        OR json_type(data, '$.finishedAt') IS NOT NULL
                    )) THEN 1 ELSE 0 END), 0)
            FROM scoped
        """,
            [owner_id, prefix, prefix + "\uffff", prefix, prefix, run.pk],
        )
        started, inherited, invalid = cursor.fetchone()
    if invalid:
        raise ResearchError("MODEL_RECOVERY_USAGE_CORRUPT_LEDGER")
    unknown = started + inherited
    unpriced = sum(row.estimatedCostUsd is None for row in rows) + unknown
    known_cost = sum(row.estimatedCostUsd or 0 for row in rows)
    result = {
        "calls": len(rows) + unknown,
        "modelCalls": sum(not r.model.startswith("source/") for r in rows) + unknown,
        "toolCalls": sum(r.model.startswith("source/") for r in rows),
        "unknownCalls": unknown,
        "unknownOutcomeModelCalls": unknown,
        "recordedCalls": len(rows),
        "actualCallsLowerBound": len(rows),
        "actualModelCallsLowerBound": sum(
            not r.model.startswith("source/") for r in rows
        ),
        "callCountAvailability": "unknown" if unknown else "recorded",
        "modelAttemptLedger": {
            "protocol": "persistent-model-attempts-v1",
            "startedAttempts": started,
            "inheritedUnknownAttempts": inherited,
            "unsettledAttempts": unknown,
        },
        "unpricedCalls": unpriced,
        "knownCostUsd": known_cost,
        "estimatedCostUsd": None if unpriced or unknown else known_cost,
        "durationMs": sum(r.durationMs for r in rows),
    }
    model_rows = [row for row in rows if not row.model.startswith("source/")]
    for field in ("inputTokens", "outputTokens", "totalTokens"):
        result[field] = (
            None
            if unknown or any(getattr(r, field) is None for r in model_rows)
            else sum(getattr(r, field) for r in model_rows)
        )
    return result


def run_detail(owner_id, project_id, run_id):
    with transaction.atomic():
        run = owned_run(owner_id, project_id, run_id)
        state = json.loads(run.researchState)
        result = {**summary(run), "objective": run.objective}
        if run.engineVersion == 1:
            if state.get("purged"):
                raise ResearchError("SOURCE_PURGED", 410)
            result.update(
                result=json.loads(run.result) if run.result else None,
                steps=[
                    row_data(s)
                    for s in AgentStep.objects.filter(runId=run)
                    .exclude(tool__in=(SESSION_TOOL, TURN_TOOL, MESSAGE_TOOL))
                    .order_by("sequence")
                ],
                decisions=[
                    row_data(d)
                    for d in AgentDecision.objects.filter(runId=run).order_by(
                        "createdAt"
                    )
                ],
            )
            return result
        scope = {"runId": run, "revision": state.get("revision", 1)}
        plan = ResearchPlan.objects.filter(**scope).order_by("-version").first()
        evaluation = (
            ResearchEvaluation.objects.filter(**scope).order_by("-round").first()
        )
        snapshot = ResearchSnapshot.objects.filter(**scope).first()
        purged = state.get("purged") is True
        evidence = (
            []
            if purged
            else [
                evidence_data(row)
                for row in ResearchEvidence.objects.filter(**scope).order_by(
                    "createdAt"
                )
            ]
        )
        authorize_evidence(
            owner_id,
            project_id,
            [
                item
                for item in evidence
                if item.get("metadata", {}).get("excluded") is not True
            ],
        )
        # Excluded bodies are never disclosed by the current-run projection.
        evidence = [
            {
                "id": item["id"],
                "sourceId": "excluded",
                "kind": "excluded",
                "url": "",
                "text": "",
                "contentHash": item["contentHash"],
                "hypothesisIds": item["hypothesisIds"],
                "metadata": {"excluded": True},
            }
            if item.get("metadata", {}).get("excluded") is True
            else item
            for item in evidence
        ]
        artifacts = (
            None
            if purged or snapshot is None
            else json.loads(snapshot.artifacts)
            if snapshot.artifacts
            else {"report": snapshot.report, "actionPlan": ""}
        )
        presentation_warnings = []
        if artifacts and snapshot:
            saved_evidence = json.loads(snapshot.evidence)
            authorize_evidence(owner_id, project_id, saved_evidence)
            if artifacts.get("decisionBrief"):
                from .legacy_bound.brief import verify as verify_brief

                if (
                    isinstance(artifacts["decisionBrief"], dict)
                    and artifacts["decisionBrief"].get("protocol")
                    == "python-reviewed-decision-brief-v1"
                ):
                    from .decision_brief import verify as verify_brief

                try:
                    verify_brief(
                        artifacts["decisionBrief"],
                        json.loads(snapshot.plan),
                        json.loads(snapshot.evaluation),
                        saved_evidence,
                    )
                except ResearchError as error:
                    presentation_warnings.append(error.code)
                    artifacts = {
                        k: v for k, v in artifacts.items() if k != "decisionBrief"
                    }
            # Render the validated structured brief in an escaped template. The
            # stored Markdown is an export, not part of the brief's review seal.
            artifacts = {
                k: v for k, v in artifacts.items() if k != "decisionBriefMarkdown"
            }
            from . import experiments, legacy_experiment_execution

            if artifacts.get("boundHandoff"):
                try:
                    legacy_experiment_execution.verify_handoff(snapshot, artifacts)
                except ResearchError as error:
                    presentation_warnings.append(error.code)
                    artifacts = {
                        k: v for k, v in artifacts.items() if k not in ("prd", "prompt")
                    }

            if artifacts.get("protocol") == experiments.HANDOFF_PROTOCOL:
                try:
                    experiments.verify_handoff(snapshot, artifacts)
                except ResearchError as error:
                    presentation_warnings.append(error.code)
                    artifacts = {
                        k: v for k, v in artifacts.items() if k not in ("prd", "prompt")
                    }
        history = list(
            ResearchSnapshot.objects.filter(runId=run)
            .order_by("-revision")
            .values("id", "revision", "createdAt")
        )
        research = {
            k: state.get(k, default)
            for k, default in (
                ("revision", 1),
                ("inputKind", "idea"),
                ("questions", []),
                ("answers", {}),
                ("messages", []),
                ("round", 1),
                ("noProgressRounds", 0),
                ("stopReason", None),
                ("sourceStatuses", []),
            )
        }
        research.update(
            executionSupported=state.get("foregroundProtocol")
            == "python-foreground-v1",
            needsResume=run.status in ("paused", "failed")
            or bool(state.get("foregroundWork"))
            and not AgentStep.objects.filter(
                pk=(state.get("foregroundWork") or {}).get("stepId"),
                runId=run,
                status="pending",
            ).exists(),
            contentBlock=state.get("contentBlock"),
            plan=json.loads(plan.data) if plan and not purged else None,
            planVersion=plan.version if plan else 0,
            planApproved=bool(plan and plan.approvedAt),
            tasks=[]
            if purged
            else [
                {
                    **json.loads(t.spec),
                    "id": t.pk,
                    "key": t.taskKey,
                    "status": t.status,
                    "attempts": t.attempts,
                    "round": t.round,
                    "error": t.error,
                    "result": json.loads(t.result) if t.result else None,
                    "nextAttemptAt": iso_milliseconds(t.nextAttemptAt)
                    if t.nextAttemptAt
                    else None,
                }
                for t in ResearchTask.objects.filter(**scope).order_by("createdAt")
            ],
            evidence=evidence,
            evaluation=json.loads(evaluation.data)
            if evaluation and not purged
            else None,
            snapshotId=snapshot.pk if snapshot else None,
            artifacts=artifacts,
            history=[
                {
                    "revision": h["revision"],
                    "snapshotId": h["id"],
                    "createdAt": iso_milliseconds(h["createdAt"]),
                }
                for h in history
            ],
            usage=usage_data(run, owner_id),
            agent=agent_policy.public_state(run, state) if not purged else None,
            purged=purged,
        )
        if not purged and state.get("deliveryPolicy"):
            from . import delivery

            try:
                research["delivery"] = delivery.current(owner_id, project_id, run_id)
            except ResearchError as error:
                presentation_warnings.append(error.code)
        if not purged and not research["executionSupported"] and run.engineVersion == 3:
            from . import legacy_recovery

            legacy_work = (
                state.get("pythonLegacyExperimentWork")
                or state.get("pythonLegacyHandoffWork")
                or state.get("pythonLegacyPlanningWork")
                or state.get("pythonLegacyApprovalWork")
                or state.get("pythonLegacyCollectionWork")
                or state.get("pythonLegacyAnalysisWork")
                or state.get("pythonLegacyEvaluationWork")
                or state.get("pythonLegacyReplanningWork")
                or state.get("pythonLegacyReportingWork")
                or state.get("pythonLegacyExperimentDesignWork")
            )
            if (
                legacy_work
                and not AgentStep.objects.filter(
                    pk=legacy_work.get("stepId"), runId=run, status="pending"
                ).exists()
            ):
                research["needsResume"] = True

            try:
                legacy_row, _, _ = legacy_recovery.snapshot(run, state)
                research["legacyReportSupported"] = True
                from .legacy_bound import handoff_model

                try:
                    handoff_model.basis(
                        json.loads(legacy_row.plan),
                        json.loads(legacy_row.evaluation),
                        json.loads(legacy_row.evidence),
                        state.get("textPolicy"),
                    )
                    research["legacyMvpSupported"] = True
                except ResearchError:
                    pass
                research["legacyExperimentSupported"] = (
                    state.get("modelRecoveryPolicy") == "persistent-model-attempts-v1"
                )
                try:
                    legacy_recovery.saved_cards(run, state, legacy_row)
                    research["legacyExperimentSupported"] = True
                except ResearchError:
                    pass
            except ResearchError as error:
                research["legacyRecoveryError"] = error.code
            if (
                run.currentStage
                in (
                    "planning",
                    "executing",
                    "analyzing",
                    "evaluating",
                    "replanning",
                    "experiment_design",
                )
                or run.currentStage == "reporting"
                and not state.get("snapshotId")
            ):
                from . import (
                    legacy_analysis,
                    legacy_collection,
                    legacy_evaluation,
                    legacy_experiment_design,
                    legacy_planning,
                    legacy_replanning,
                    legacy_reporting,
                )

                try:
                    handler = {
                        "planning": legacy_planning,
                        "executing": legacy_collection,
                        "analyzing": legacy_analysis,
                        "evaluating": legacy_evaluation,
                        "replanning": legacy_replanning,
                        "reporting": legacy_reporting,
                        "experiment_design": legacy_experiment_design,
                    }[run.currentStage]
                    handler.contract(run, state)
                    research["legacyPlanningSupported"] = True
                    if run.currentStage == "planning" and plan and not plan.approvedAt:
                        from . import legacy_approval

                        if legacy_approval.saved_attempts(run, state):
                            research["needsResume"] = True
                    research.pop("legacyRecoveryError", None)
                    if (
                        not legacy_work
                        and AgentStep.objects.filter(
                            runId=run,
                            stage=run.currentStage,
                            status__in=("running", "failed", "interrupted"),
                        ).exists()
                    ):
                        research["needsResume"] = True
                except ResearchError as error:
                    research["legacyRecoveryError"] = error.code
        if presentation_warnings:
            research["presentationWarnings"] = presentation_warnings
        if purged:
            research.update(questions=[], answers={}, messages=[], sourceStatuses=[])
        # Only metadata from this revision reaches the interactive canvas.
        # Frozen work contains prompts, source bodies and model configuration;
        # never serialize those inputs/outputs as a shortcut for graph history.
        from .canvas import saved_step_metadata
        from .workspace_view import GRAPH_STEPS, step_page

        canvas_rows, canvas_cursor = ([], None)
        if not purged and not research.get("contentBlock"):
            # Preserve the original evaluation and its compileHash verbatim.
            research["evidenceCoverage"] = evidence_coverage(research["evaluation"])
            canvas_rows, canvas_cursor = step_page(
                run.pk, research["revision"], limit=GRAPH_STEPS
            )

        research["canvasSteps"] = (
            []
            if purged or research.get("contentBlock")
            else saved_step_metadata(
                reversed(canvas_rows),
                research["revision"],
                {
                    item["id"]
                    for item in evidence
                    if item.get("metadata", {}).get("excluded") is not True
                },
                {task["id"] for task in research["tasks"]},
            )
        )
        research["canvasWindow"] = {
            "limit": GRAPH_STEPS,
            "has_earlier": canvas_cursor is not None,
            "before": canvas_cursor,
        }
        if (
            state.get("inquiryProtocol")
            and not purged
            and not research.get("contentBlock")
        ):
            from .inquiries import public_projection

            research["inquiry"] = public_projection(run, state)
        result["research"] = research
        return result


def snapshot_export(owner_id, project_id, run_id, snapshot_id):
    with transaction.atomic():
        run = owned_run(owner_id, project_id, run_id)
        snapshot = ResearchSnapshot.objects.filter(pk=snapshot_id, runId=run).first()
        if snapshot is None:
            raise ResearchError("NOT_FOUND", 404)
        evaluation = json.loads(snapshot.evaluation)
        if json.loads(run.researchState).get("purged") or evaluation.get("purged"):
            raise ResearchError("SOURCE_PURGED", 410)
        evidence = json.loads(snapshot.evidence)
        authorize_evidence(owner_id, project_id, evidence)
        seal = evaluation.get("boundEvaluation")
        verified = False
        verification_error = None
        if evaluation.get("protocol") == "python-bound-evaluation-v1":
            from .evaluation import verify

            verify(evaluation, json.loads(snapshot.plan), evidence)
            verified = True
        elif seal:
            from .legacy_bound.evaluation import verify as verify_legacy

            try:
                verify_legacy(evaluation, json.loads(snapshot.plan), evidence)
                verified = True
            except ResearchError as error:
                # Historical data remains exportable verbatim. An invalid
                # contract is explicit and does not become execution permission.
                verification_error = error.code
        artifacts = json.loads(snapshot.artifacts) if snapshot.artifacts else None
        artifact_checks = {}
        if isinstance(artifacts, dict):
            from . import decision_brief, experiments, legacy_experiment_execution
            from .legacy_bound import brief as legacy_brief

            if artifacts.get("boundHandoff"):
                try:
                    legacy_experiment_execution.verify_handoff(snapshot, artifacts)
                    artifact_checks["boundHandoff"] = {"status": "verified"}
                except ResearchError as error:
                    artifact_checks["boundHandoff"] = {
                        "status": "unverified",
                        "error": error.code,
                    }

            if artifacts.get("decisionBrief"):
                value = artifacts["decisionBrief"]
                verifier = (
                    decision_brief.verify
                    if isinstance(value, dict)
                    and value.get("protocol") == decision_brief.PROTOCOL
                    else legacy_brief.verify
                )
                try:
                    verifier(value, json.loads(snapshot.plan), evaluation, evidence)
                    artifact_checks["decisionBrief"] = {"status": "verified"}
                except ResearchError as error:
                    artifact_checks["decisionBrief"] = {
                        "status": "unverified",
                        "error": error.code,
                    }
            if artifacts.get("protocol") == experiments.HANDOFF_PROTOCOL:
                try:
                    experiments.verify_handoff(snapshot, artifacts)
                    artifact_checks["experimentHandoff"] = {"status": "verified"}
                except ResearchError as error:
                    artifact_checks["experimentHandoff"] = {
                        "status": "unverified",
                        "error": error.code,
                    }
        return {
            "protocol": "research-snapshot-export-v1",
            "runId": run.pk,
            "projectId": project_id,
            "snapshotId": snapshot.pk,
            "revision": snapshot.revision,
            "createdAt": iso_milliseconds(snapshot.createdAt),
            "approvedAt": iso_milliseconds(snapshot.approvedAt)
            if snapshot.approvedAt
            else None,
            "plan": json.loads(snapshot.plan),
            "evidence": evidence,
            "evaluation": evaluation,
            "report": snapshot.report,
            "artifacts": artifacts,
            "artifactVerification": artifact_checks,
            "audit": {
                "protocol": "separate-research-audit-v1",
                "compileHash": seal.get("compileHash"),
                "boundEvaluation": seal,
                "semanticReviewSummary": evaluation.get("semanticReviewSummary"),
            }
            if seal
            else None,
            "verification": {
                "evaluation": "verified" if verified else "unverified",
                "error": verification_error,
            },
            "notice": "Saved snapshot evaluation contract and current material authorization verified. Revoking local material does not delete previous exports."
            if verified
            else "Saved snapshot exported verbatim. Historical verification seals have not been independently revalidated by the Python rewrite. Revoking local material does not delete previous exports.",
        }
