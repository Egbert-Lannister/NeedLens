"""Independent, zero-model delivery receipts; blocked notes are never reports."""

import json
import logging

from django.db import transaction

from need2code.core.models import (
    ResearchClaimV3,
    ResearchMemoryOperation,
    ResearchSnapshot,
    ResearchTask,
)

from . import access, analysis, delivery_policy, evaluation, reporting
from .collection import plan_row
from .identity import bound_hash, stringify, text_hash
from .persistence import ResearchError
from .reads import owned_run, usage_data

PROTOCOL = "research-delivery-receipt-v1"
STOPPED = {"paused", "failed", "cancelled", "awaiting_approval", "completed"}
logger = logging.getLogger(__name__)


def _scope(run, revision):
    return f"research-delivery:v1:{run.pk}:{revision}"


def _build(owner, project_id, run):
    state = json.loads(run.researchState)
    if not delivery_policy.enabled(state):
        return None
    if state.get("purged"):
        raise ResearchError("SOURCE_PURGED", 410)
    if run.status not in STOPPED:
        return None
    revision = state["revision"]
    materials = analysis.originals(run, state)
    access.authorize_evidence(owner, project_id, materials)
    current = {item["id"]: item for item in materials}
    snapshot = (
        ResearchSnapshot.objects.filter(runId=run, revision=revision)
        .order_by("-createdAt", "-id")
        .first()
    )
    report = None
    traces = {}
    assessment = {"status": "not_assessed", "sufficiency": None, "opportunity": None}
    snapshot_ref = None
    if snapshot is not None:
        saved = json.loads(snapshot.evidence)
        access.authorize_evidence(owner, project_id, saved)
        if {item["id"]: item for item in saved} != current:
            raise ResearchError("DELIVERY_EVIDENCE_CHANGED", 409)
        plan, raw = json.loads(snapshot.plan), json.loads(snapshot.evaluation)
        if plan != json.loads(plan_row(run, state).data):
            raise ResearchError("DELIVERY_PLAN_CHANGED", 409)
        value = evaluation.verify(
            raw, plan, saved, expected_admission=state.get("analysisAdmission")
        )
        expected = reporting.report_text(plan, value)
        if state["deliveryPolicy"].get("reviewBatches"):
            from . import probe_trace

            traces["reviewed_probes"] = probe_trace.project(
                state["deliveryPolicy"]["reviewBatches"], value
            )
        if snapshot.report != expected:
            raise ResearchError("DELIVERY_REPORT_CHANGED", 409)
        report = snapshot.report
        snapshot_ref = {
            "id": snapshot.pk,
            "report_sha256": text_hash(report),
            "evaluation_sha256": text_hash(snapshot.evaluation),
        }
        assessment = {
            "status": "evaluated",
            "sufficiency": value["sufficiency"],
            "opportunity": value["opportunity"],
        }
    pending = list(
        ResearchTask.objects.filter(runId=run, revision=revision, status="pending")
        .order_by("id")
        .values_list("id", flat=True)
    )
    claims = ResearchClaimV3.objects.filter(runId=run.pk, revision=revision).count()
    usage = usage_data(run, owner)
    kind = "complete" if report is not None else "blocked"
    summary = (
        None
        if report is not None
        else "\n".join(
            [
                "# Research execution status — not a completed research report",
                "",
                f"Execution status: {run.status}.",
                f"Stopped at: {run.currentStage}.",
                f"Recorded blocker: {run.error or 'Execution stopped before a verified report snapshot was created'}.",
                f"Saved candidate claims: {claims}. Their count does not establish verified findings.",
                f"Pending collection tasks: {len(pending)}.",
                "Research assessment: not assessed. No market conclusion is inferred from missing or failed sources.",
                "This status note is excluded from complete-report delivery and report-quality scores.",
                "A quota extension or checkpoint recovery must follow the existing explicit recovery checks; this note does not resume calls or approve further work.",
            ]
        )
    )
    basis = {
        "runId": run.pk,
        "revision": revision,
        "executionStatus": run.status,
        "stage": run.currentStage,
        "error": run.error,
        "stateHash": bound_hash(state),
        "materialsHash": bound_hash(materials),
        "snapshot": snapshot_ref,
        "pendingTaskIds": pending,
        "candidateClaims": claims,
        "usage": usage,
    }
    return {
        "protocol": PROTOCOL,
        "run_id": run.pk,
        "revision": revision,
        "basis_sha256": bound_hash(basis),
        "delivery_state": kind,
        "full_report_available": report is not None,
        "snapshot": snapshot_ref,
        "research_assessment": assessment,
        **traces,
        "execution_status": run.status,
        "blocker": run.error if report is None else None,
        "stage_summary": summary,
        "pending_task_count": len(pending),
        "candidate_claim_count": claims,
        "usage": usage,
        "stage_summary_counts_as_full_report": False,
    }


def current(owner, project_id, run_id):
    """Rebuild under current authority; never replay a stale disclosure blindly."""
    with transaction.atomic():
        return _build(owner, project_id, owned_run(owner, project_id, run_id))


def finalize(owner, project_id, run_id):
    with transaction.atomic():
        run = owned_run(owner, project_id, run_id)
        value = _build(owner, project_id, run)
        if value is None:
            return None
        scope, key = _scope(run, value["revision"]), value["basis_sha256"]
        row, created = ResearchMemoryOperation.objects.get_or_create(
            userId=owner,
            scope=scope,
            key=key,
            defaults={"requestHash": key, "result": stringify(value)},
        )
        if not created and (row.requestHash != key or json.loads(row.result) != value):
            raise ResearchError("DELIVERY_RECEIPT_CHANGED", 409)
        return value


def finalize_if_stopped(owner, project_id, run_id):
    """Best effort after the authoritative advance transaction, never its cause."""
    try:
        return finalize(owner, project_id, run_id)
    except Exception as error:  # noqa: BLE001 - a disclosure failure must not rewrite execution
        # Only a class/code is logged, never source content or exception messages.
        logger.warning(
            "Delivery receipt unavailable: %s",
            error.code if isinstance(error, ResearchError) else type(error).__name__,
        )
        return None
