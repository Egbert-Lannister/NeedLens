"""Explicit plan approval, with the task/gap/material boundary in one transaction."""

import json

from django.db import transaction
from django.utils import timezone

from need2code.core.models import (
    AgentDecision,
    ResearchGapV3,
    ResearchPlan,
    ResearchTask,
)

from . import evidence, graph
from .foreground import _locked_run
from .identity import bound_hash, stringify
from .persistence import ResearchError, next_timestamp
from .plans import parse_plan, task_key

GAP_KINDS = (
    "audience",
    "pain_intensity",
    "counterevidence",
    "alternatives",
    "switching_cost",
    "market_difference",
    "payment_behavior",
)


def gaps(plan):
    for hypothesis in plan["hypotheses"]:
        for market in plan["markets"]:
            for kind in GAP_KINDS:
                yield {
                    "id": bound_hash(
                        [
                            hypothesis["id"],
                            kind,
                            market["language"],
                            market.get("region") or "",
                        ]
                    )[:24],
                    "hypothesisId": hypothesis["id"],
                    "kind": kind,
                    "language": market["language"],
                    **({"region": market["region"]} if market.get("region") else {}),
                    "question": hypothesis["question"],
                    "expectedInformation": f"{kind}: {hypothesis['question']}",
                    "status": "open",
                }


def enqueue(run, state, tasks):
    for spec in tasks:
        row, created = ResearchTask.objects.get_or_create(
            runId=run,
            revision=state["revision"],
            taskKey=task_key(spec),
            defaults={"spec": stringify(spec), "round": state["round"]},
        )
        if not created:
            old = json.loads(row.spec)
            old["hypothesisIds"] = list(
                dict.fromkeys([*old["hypothesisIds"], *spec["hypothesisIds"]])
            )
            row.spec = stringify(old)
            row.save(update_fields=["spec"])


def approve_plan(owner, project_id, run_id, body):
    from . import legacy_approval, legacy_recovery

    if legacy_recovery.applies(owner, project_id, run_id):
        return legacy_approval.command(owner, project_id, run_id, body, "approve-plan")

    def perform():
        with transaction.atomic():
            run, state, operation, replayed = _locked_run(
                owner, project_id, run_id, body, "approve-plan"
            )
            if replayed:
                return
            if run.status != "awaiting_plan" or state.get("foregroundWork"):
                raise ResearchError("INVALID_STATE")
            row = (
                ResearchPlan.objects.filter(runId=run, revision=state["revision"])
                .order_by("-version")
                .first()
            )
            if (
                not row
                or type(body.get("version")) not in (int, float)
                or row.version != body["version"]
                or row.version != state["planVersion"]
                or row.approvedAt
            ):
                raise ResearchError("STALE_PLAN")
            plan = parse_plan(json.loads(row.data))
            enqueue(run, state, plan["tasks"])
            evidence.store(
                run,
                state["revision"],
                list(evidence.project_materials(run)),
                [h["id"] for h in plan["hypotheses"]],
            )
            # A newly approved plan supplies NEW hypotheses for all retained
            # originals. Prior-revision associations do not silently omit a
            # supplement or authorize claims under an obsolete question ID.
            from need2code.core.models import ResearchEvidence

            ResearchEvidence.objects.filter(
                runId=run, revision=state["revision"]
            ).update(hypothesisIds=stringify([h["id"] for h in plan["hypotheses"]]))
            for gap in gaps(plan):
                ResearchGapV3.objects.get_or_create(
                    runId=run.pk,
                    revision=state["revision"],
                    gapKey=gap["id"],
                    defaults={
                        "hypothesisId": gap["hypothesisId"],
                        "kind": gap["kind"],
                        "language": gap["language"],
                        "region": gap.get("region"),
                        "data": stringify(gap),
                    },
                )
            row.approvedAt = timezone.now()
            row.save(update_fields=["approvedAt"])
            from . import inquiries

            inquiries.approve(run, state, row)
            run.status, run.currentStage, run.error = "running", "executing", None
            from need2code.compat import iso_milliseconds

            from . import memory_query

            candidates = memory_query.candidates(run)
            if candidates:
                state["memoryQuery"] = {
                    "asOf": iso_milliseconds(row.createdAt),
                    "candidates": candidates,
                }
                run.currentStage = "memory"
            run.researchState = stringify(state)
            run.updatedAt = next_timestamp(run.updatedAt)
            run.save(
                update_fields=[
                    "status",
                    "currentStage",
                    "updatedAt",
                    "error",
                    "researchState",
                ]
            )
            AgentDecision.objects.create(
                runId=run,
                decision="PLAN_APPROVED",
                rationale=f"User approved plan version {row.version}, research revision {state['revision']}.",
            )
            operation.result = stringify({"runId": run_id, "status": "completed"})
            operation.save(update_fields=["result"])

    return graph.command(run_id, "plan_confirmation", perform)


def approve_conclusion(owner, project_id, run_id, body):
    from need2code.core.models import ResearchSnapshot

    from . import controls, evaluation, experiments
    from .access import authorize_evidence
    from .memory import save_conclusion

    if body.get("approved") is False:
        return controls.stop(owner, project_id, run_id, "pause", body)
    from . import legacy_recovery

    if legacy_recovery.applies(owner, project_id, run_id):
        return legacy_recovery.command(owner, project_id, run_id, body, "approve")
    if body.get("approved") is not True or body.get("mode") not in (
        "report",
        "mvp",
        "experiment",
    ):
        raise ResearchError("INVALID_INPUT", 400)

    def perform():
        with transaction.atomic():
            run, state, operation, replayed = _locked_run(
                owner, project_id, run_id, body, "approve"
            )
            if replayed:
                return
            if run.status != "awaiting_approval" or state.get("foregroundWork"):
                raise ResearchError("INVALID_STATE")
            snapshot = ResearchSnapshot.objects.filter(
                runId=run, revision=state["revision"]
            ).first()
            if not snapshot or snapshot.pk != body.get("snapshotId"):
                raise ResearchError("STALE_SNAPSHOT")
            materials = json.loads(snapshot.evidence)
            authorize_evidence(owner, project_id, materials)
            result = evaluation.verify(
                json.loads(snapshot.evaluation), json.loads(snapshot.plan), materials
            )
            if body["mode"] == "mvp" and (
                result["sufficiency"] != "sufficient"
                or result["opportunity"] != "promising"
            ):
                raise ResearchError("EVIDENCE_GATE")
            snapshot.approvedAt = timezone.now()
            snapshot.save(update_fields=["approvedAt"])
            save_conclusion(owner, project_id, snapshot)
            state["artifactMode"] = body["mode"]
            run.researchState, run.updatedAt = (
                stringify(state),
                next_timestamp(run.updatedAt),
            )
            run.approvalStatus, run.status, run.currentStage = (
                "approved",
                "running",
                "artifacts",
            )
            if body["mode"] == "experiment":
                state["artifactPipeline"] = experiments.HANDOFF_PROTOCOL
                if not experiments.registered_cards(
                    run, state, json.loads(snapshot.plan)
                ):
                    state["experimentDesign"] = {
                        "operationId": operation.pk,
                        "snapshotId": snapshot.pk,
                        "returnStatus": "running",
                        "returnStage": "artifacts",
                    }
                    run.currentStage = "experiment_design"
                run.researchState = stringify(state)
            run.save(
                update_fields=[
                    "researchState",
                    "updatedAt",
                    "approvalStatus",
                    "status",
                    "currentStage",
                ]
            )
            AgentDecision.objects.create(
                runId=run,
                decision="APPROVED",
                rationale=f"User confirmed snapshot {snapshot.pk} and selected {body['mode']} documents.",
                evidenceIds=stringify([snapshot.pk]),
            )
            operation.result = stringify({"runId": run_id, "status": "completed"})
            operation.save(update_fields=["result"])

    return graph.command(run_id, "conclusion_confirmation", perform)
