"""Explicit replanning; old inputs, checkpoints and physical attempts stay intact."""

import json
import re

from django.db import transaction
from django.utils import timezone

from need2code.compat import iso_milliseconds, js_trim, utf16_length
from need2code.core.models import (
    AgentStep,
    ResearchMemoryAudit,
    ResearchRevisionV3,
    ResearchSnapshot,
    ResearchTask,
)

from . import evidence, foreground, insights, ledger
from .identity import bound_hash, stringify
from .persistence import ResearchError, next_timestamp


def replan(owner, project_id, run_id, body, *, legacy=False):
    allowed = {
        "supplement",
        "direct_feedback_confirmed",
        "research_again",
        "retry_failed",
        "upgrade_execution_policy",
        "expectedRevision",
        "expectedUpdatedAt",
        "idempotencyKey",
        "step_limit",
    }
    if set(body) - allowed or any(
        type(body[key]) is not bool
        for key in (
            "direct_feedback_confirmed",
            "research_again",
            "retry_failed",
            "upgrade_execution_policy",
        )
        if key in body
    ):
        raise ResearchError("INVALID_INPUT", 400)
    supplement = body.get("supplement", "")
    if not isinstance(supplement, str) or utf16_length(supplement) > 200000:
        raise ResearchError("INVALID_INPUT", 400)
    supplement = js_trim(supplement)
    if body.get("direct_feedback_confirmed") and not supplement:
        raise ResearchError("FIRSTHAND_FEEDBACK_REQUIRED", 400)
    if body.get("upgrade_execution_policy"):
        raise ResearchError("POLICY_UPGRADE_NOT_VERIFIED")
    from . import legacy_planning

    with transaction.atomic():
        run, state, operation, replayed = foreground._locked_run(
            owner,
            project_id,
            run_id,
            body,
            "resume",
            legacy_contract=legacy_planning.protocol_contract if legacy else None,
        )
        if replayed:
            return
        wait = state.get("agentControl", {}).get("wait") or {}
        if wait.get("reason") == "user_input" and not supplement:
            raise ResearchError("AGENT_SUPPLEMENT_REQUIRED", 400)
        if (
            state.get("foregroundWork")
            or state.get("inflightWork")
            or any(
                key.startswith("pythonLegacy") and key.endswith("Work") and value
                for key, value in state.items()
            )
            or ledger.pending_unknown_ids(
                owner, run_id, state["revision"], unresolved_only=True
            )
        ):
            raise ResearchError("REVISION_REQUIRES_RESOLVED_INFLIGHT_WORK")
        if run.status not in (
            "paused",
            "failed",
            "completed",
            "awaiting_approval",
            "cancelled",
            "awaiting_plan",
            "clarifying",
        ) and not (legacy and run.status == "running"):
            raise ResearchError("INVALID_STATE")
        if (
            not supplement
            and not body.get("research_again")
            and not body.get("retry_failed")
            and run.status != "completed"
        ):
            raise ResearchError("REVISION_REASON_REQUIRED", 400)
        previous, revision = state["revision"], state["revision"] + 1
        failed = (
            list(
                ResearchTask.objects.filter(
                    runId=run, revision=previous, status="failed"
                ).values_list("spec", flat=True)
            )
            if body.get("retry_failed")
            else []
        )
        if body.get("retry_failed") and not failed and not legacy:
            raise ResearchError("NO_FAILED_COLLECTION_TASKS")
        prior_hash = bound_hash(state)
        from . import agent_policy, delivery_policy

        if delivery_policy.enabled(state):
            # Only a newly requested plan starts a fresh exploration window.
            # Leave lifetime usage and all historical billing records intact.
            state["deliveryUsageAtRevision"] = agent_policy.usage(run, state)
            state["deliveryPolicy"] = delivery_policy.initial(
                state["deliveryPolicy"]["protocol"],
                adaptive=delivery_policy.adaptive(state),
                reading_version=state["deliveryPolicy"]["config"]["analysisProfile"]
                if delivery_policy.adaptive(state)
                else delivery_policy.ADAPTIVE,
                replacements="maxReplacementReads" in state["deliveryPolicy"]["config"],
                gap_search="gapSearch" in state["deliveryPolicy"]["config"],
                review_loop=state["deliveryPolicy"]["config"].get("reviewLoop"),
                search_version=state["deliveryPolicy"]["config"].get(
                    "gapSearch", delivery_policy.GAP_SEARCH
                ),
            )
            state.pop("analysisAdmission", None)
        mapping = insights.copy_evidence(run, previous, revision)
        progress_reset = None
        if legacy:
            from need2code.core.models import ResearchEvidence

            from .legacy_bound import progress

            # Replanning has no approved hypothesis scope yet. Old associations
            # and completed interpretation keys cannot authorize the new plan.
            ResearchEvidence.objects.filter(runId=run, revision=revision).update(
                hypothesisIds="[]"
            )
            progress_reset = {
                "sourceRevision": previous,
                "informationKeys": state.get("informationKeys", []),
                "informationProgress": progress.checked(state["informationProgress"])
                if state.get("informationProgress")
                else None,
                "lastEvidenceCount": state["lastEvidenceCount"],
                "noProgressRounds": state["noProgressRounds"],
            }
            state["informationProgress"] = {
                "protocol": progress.PROTOCOL,
                "facts": {"credits": [], "seenContentFactKeys": []},
                "milestoneKeys": [],
                "observedNoProgressRounds": 0,
            }
            state["informationKeys"] = []
        snapshot = ResearchSnapshot.objects.filter(runId=run, revision=previous).first()
        for key in (
            "pausedFromStatus",
            "foregroundWork",
            "pythonEvaluationScopes",
            "artifactDraft",
            "artifactReview",
            "artifactMode",
            "contentBlock",
            "experimentDesign",
            "evaluationWork",
            "snapshotId",
            "memoryQuery",
            "dirtyHypothesisIds",
            "baseEvaluation",
            "scopeReuseParent",
            "investigationProgress",
        ):
            state.pop(key, None)
        state.update(
            revision=revision,
            planVersion=0,
            round=1,
            noProgressRounds=0,
            lastEvidenceCount=0,
            questions=[],
            stopReason=None,
            corrections=[],
            allowedUnknownAttemptIds=[],
        )
        if state.get("orchestrationProtocol") == "research-agent-v1":
            state["agentControl"].update(
                pendingAction=None, lastReceipt=None, wait=None, lastSubagents=[]
            )
        if not legacy:
            state["sourceStatuses"] = []
        if legacy and failed:
            state["messages"].append(
                {
                    "role": "user",
                    "content": "Source configuration was corrected. In the new revision, plan retries for these failed in-scope collection tasks: "
                    + stringify([json.loads(row) for row in failed]),
                }
            )
        if supplement:
            state["messages"].append({"role": "user", "content": supplement})
            now = iso_milliseconds(timezone.now())
            evidence.store(
                run,
                revision,
                [
                    {
                        "sourceId": "manual",
                        "url": f"manual:revision-{revision}",
                        "text": supplement,
                        "kind": "manual",
                        "retrievedAt": now,
                        "language": "zh"
                        if re.search(r"[\u3400-\u9fff]", supplement)
                        else "en",
                        "method": "user_supplement",
                        "completeness": "full",
                        "metadata": {
                            "private": True,
                            "directFeedbackVerified": body.get(
                                "direct_feedback_confirmed"
                            )
                            is True,
                            "provenance": "user_attested_firsthand"
                            if body.get("direct_feedback_confirmed")
                            else "unverified_user_context",
                            "attestedBy": owner
                            if body.get("direct_feedback_confirmed")
                            else None,
                            "attestedAt": now
                            if body.get("direct_feedback_confirmed")
                            else None,
                            "paymentVerified": False,
                        },
                    }
                ],
                [],
            )
        if failed and not legacy:
            state["messages"].append(
                {
                    "role": "user",
                    "content": "Source configuration was corrected. Propose retries for these prior failed tasks within the approved scope: "
                    + stringify([json.loads(row) for row in failed]),
                }
            )
        ResearchRevisionV3.objects.create(
            runId=run_id,
            revision=revision,
            parentRevision=previous,
            baseSnapshotId=snapshot.pk if snapshot else None,
            kind="supplement" if supplement or legacy else "research_again",
            data=stringify(
                {
                    "priorStateHash": prior_hash,
                    "evidenceIdMap": mapping,
                    "replanRequiresApproval": True,
                    "priorAttemptsRetained": True,
                    "retriedSourcePlanning": bool(failed),
                    **(
                        {
                            "newPlanApprovalRequired": True,
                            "informationProgressReset": progress_reset,
                        }
                        if legacy
                        else {}
                    ),
                }
            ),
        )
        run.researchState = stringify(state)
        run.status, run.currentStage, run.approvalStatus = (
            "running",
            "planning",
            "not_requested",
        )
        run.completedAt = run.error = run.result = run.leaseToken = run.leaseUntil = (
            None
        )
        run.updatedAt, run.serverAdvance = next_timestamp(run.updatedAt), False
        run.save()
        AgentStep.objects.filter(runId=run, status="running").update(
            status="interrupted",
            error="Explicit new research revision; prior inputs retained",
            completedAt=timezone.now(),
        )
        ResearchMemoryAudit.objects.create(
            userId=owner,
            action="research_revision_requested",
            targetId=run_id,
            data=stringify(
                {
                    "from": previous,
                    "to": revision,
                    "priorStateHash": prior_hash,
                    "originalHashesPreserved": True,
                }
            ),
        )
        operation.result = stringify(
            {"runId": run_id, "status": "completed", "revision": revision}
        )
        operation.save(update_fields=["result"])
