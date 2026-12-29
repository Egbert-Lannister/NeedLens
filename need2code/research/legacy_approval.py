"""Original plan confirmation with frozen, recoverable memory applicability."""

import json
import sys

from django.db import connection
from django.utils import timezone

from need2code.compat import iso_milliseconds, js_trim
from need2code.core.models import (
    AgentDecision,
    ResearchDocumentVersion,
    ResearchEvidence,
    ResearchGapV3,
    ResearchMemoryOperation,
    ResearchMemoryUsage,
    ResearchPlan,
)

from . import approval, evidence, legacy_execution, legacy_planning, model_client
from .access import accessible_documents, authorize_version
from .identity import bound_hash, stringify, text_hash
from .legacy_bound import experiment_model, memory_model
from .memory import memory_tokens
from .persistence import ResearchError
from .plans import parse_plan

PROTOCOL = "python-executor-legacy-plan-approval-v1"
MARKER = "pythonLegacyApprovalWork"
NODE = "plan_confirmation"
MAX_ORDINALS = 2
RESUME_STATUSES = ("paused", "failed", "running", "awaiting_plan")
sequence = memory_model.sequence


def saved_attempts(run, state):
    return [
        (row, json.loads(row.result))
        for row in ResearchMemoryOperation.objects.filter(
            userId=run.projectId.userId_id,
            scope__startswith=f"research-model:v1:{run.pk}:{state['revision']}:",
        )
        if json.loads(row.result).get("purpose") == "memory_applicability"
    ]


def contract(run, state):
    legacy_planning.protocol_contract(run, state)
    if run.currentStage not in ("planning", "executing") or state.get("snapshotId"):
        raise ResearchError("LEGACY_APPROVAL_CHECKPOINT_CHANGED")


def plan_row(run, state):
    row = (
        ResearchPlan.objects.filter(runId=run, revision=state["revision"])
        .order_by("-version")
        .first()
    )
    if row is None or row.version != state["planVersion"] or row.approvedAt:
        raise ResearchError("STALE_PLAN")
    return row


def check_request(run, state, body):
    row = plan_row(run, state)
    if type(body.get("version")) not in (int, float) or body["version"] != row.version:
        raise ResearchError("STALE_PLAN")


def candidates(run):
    tokens = memory_tokens(run.objective)[:32]
    if not tokens:
        return []
    docs = accessible_documents(run.projectId.userId_id, run.projectId_id).filter(
        kind="evidence", currentVersionId__isnull=False
    )
    permitted = ResearchDocumentVersion.objects.filter(
        pk__in=docs.values("currentVersionId")
    ).values("id")
    sql, parameters = permitted.query.sql_with_params()
    expression = " OR ".join('"' + token.replace('"', '""') + '"' for token in tokens)
    with connection.cursor() as cursor:
        cursor.execute(
            'SELECT versionId FROM "ResearchMemoryFts" WHERE "ResearchMemoryFts" MATCH %s AND versionId IN ('
            + sql
            + ") ORDER BY rank LIMIT 30",
            [expression, *parameters],
        )
        ids = [row[0] for row in cursor.fetchall()]
    selected = []
    for version in ResearchDocumentVersion.objects.filter(pk__in=ids).select_related(
        "documentId"
    ):
        item = json.loads(version.data)
        if (
            not isinstance(item.get("text"), str)
            or not js_trim(item["text"])
            or any(
                (item.get("metadata") or {}).get(key) is True
                for key in ("deleted", "superseded")
            )
        ):
            continue
        selected.append(
            {
                "id": version.pk,
                "documentId": version.documentId_id,
                "originProjectId": version.documentId.originProjectId,
                "contentHash": version.contentHash,
                "data": version.data,
            }
        )
    return sorted(selected, key=lambda row: experiment_model.ascii_key(row["id"]))


def prepare(run, state):
    contract(run, state)
    row = plan_row(run, state)
    plan = json.loads(row.data)
    # Validate against the manually editable v3 contract but preserve the exact
    # stored plan string in the frozen identity and commit.
    if parse_plan(plan) != plan or any(
        {"evidenceProfile", "evidenceTest", "readingStrategy"}.intersection(h)
        for h in plan["hypotheses"]
    ):
        raise ResearchError("LEGACY_PLAN_NORMALIZATION_CHANGED")
    versions = candidates(run)
    as_of = iso_milliseconds(row.createdAt)
    payload = memory_model.payload(run.objective, plan["markets"], as_of, versions)
    identity = memory_model.identity(
        run.projectId.userId_id,
        run.projectId_id,
        run.pk,
        state.get("textPolicy"),
        payload,
        versions,
    )
    target = (
        model_client.configured_target(run.projectId.userId_id) if versions else None
    )
    work = {
        "protocol": PROTOCOL,
        "ownerId": run.projectId.userId_id,
        "runId": run.pk,
        "revision": state["revision"],
        "planId": row.pk,
        "version": row.version,
        "planText": row.data,
        "asOf": as_of,
        "candidates": versions,
        "payload": payload,
        "materials": list(evidence.project_materials(run, legacy=True)),
        "policy": state.get("textPolicy"),
        "logicalTaskKey": experiment_model.artifact_task_key(
            state, "memory_applicability", identity
        ),
        "target": {"endpoint": target.endpoint, "model": target.model}
        if target
        else None,
        "targetLabel": target.label if target else None,
        "request": memory_model.request(target.model, payload, state.get("textPolicy"))
        if target
        else None,
    }
    # Old approval had no separate AgentStep. Its physical-attempt identity is
    # the recovery authority: changed candidate sets cannot start a new budget.
    if any(
        attempt.get("logicalTaskKey") != work["logicalTaskKey"]
        for _, attempt in saved_attempts(run, state)
    ):
        raise ResearchError("LEGACY_MEMORY_APPLICABILITY_CONTEXT_CHANGED")
    return work, target


def authorize(run, state, work):
    contract(run, state)
    row = plan_row(run, state)
    if (
        row.pk != work["planId"]
        or row.version != work["version"]
        or row.data != work["planText"]
        or iso_milliseconds(row.createdAt) != work["asOf"]
        or state.get("textPolicy") != work["policy"]
        or run.objective != work["payload"]["query"]
    ):
        raise ResearchError("FROZEN_APPROVAL_PLAN_CHANGED")
    if bound_hash(list(evidence.project_materials(run, legacy=True))) != bound_hash(
        work["materials"]
    ):
        raise ResearchError("PROJECT_MATERIALS_CHANGED")
    for item in work["candidates"]:
        current = authorize_version(
            run.projectId.userId_id, run.projectId_id, item["id"]
        )
        if (
            current.documentId_id != item["documentId"]
            or current.documentId.originProjectId != item["originProjectId"]
            or current.contentHash != item["contentHash"]
            or text_hash(current.data) != text_hash(item["data"])
        ):
            raise ResearchError("MEMORY_VERSION_CHANGED")
    plan = json.loads(row.data)
    payload = memory_model.payload(
        run.objective, plan["markets"], work["asOf"], work["candidates"]
    )
    identity = memory_model.identity(
        run.projectId.userId_id,
        run.projectId_id,
        run.pk,
        work["policy"],
        payload,
        work["candidates"],
    )
    if (
        payload != work["payload"]
        or experiment_model.artifact_task_key(state, "memory_applicability", identity)
        != work["logicalTaskKey"]
    ):
        raise ResearchError("FROZEN_WORK_CHANGED")
    legacy_planning.analysis.originals(run, state)
    if not work["candidates"]:
        if work["request"] is not None or work["target"] is not None:
            raise ResearchError("FROZEN_WORK_CHANGED")
        return None
    target = model_client.configured_target(run.projectId.userId_id)
    if (
        work["target"] != {"endpoint": target.endpoint, "model": target.model}
        or work["targetLabel"] != target.label
        or work["request"]
        != memory_model.request(target.model, payload, work["policy"])
    ):
        raise ResearchError("FROZEN_WORK_CHANGED")
    return target


def commit(run, state, work, value):
    row = plan_row(run, state)
    plan = json.loads(row.data)
    memories = memory_model.selected(
        work["candidates"],
        value["results"],
        plan["markets"],
        work["policy"],
        work["asOf"],
        iso_milliseconds(timezone.now()),
    )
    hypotheses = [h["id"] for h in plan["hypotheses"]]
    from .legacy_materials import enqueue

    enqueue(run, state, plan, plan["tasks"])
    evidence.store(run, state["revision"], [*work["materials"], *memories], hypotheses)
    for item in memories:
        reference = item["metadata"]["memory"]
        ResearchMemoryUsage.objects.get_or_create(
            userId=work["ownerId"],
            documentId=reference["documentId"],
            versionId=reference["versionId"],
            targetProjectId=run.projectId_id,
            runId=run.pk,
            rationale=reference["applicability"],
        )
    for gap in approval.gaps(plan):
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
    ResearchEvidence.objects.filter(
        runId=run, revision=state["revision"], hypothesisIds="[]"
    ).update(hypothesisIds=stringify(hypotheses))
    row.approvedAt = timezone.now()
    row.save(update_fields=["approvedAt"])
    AgentDecision.objects.create(
        runId=run,
        decision="PLAN_APPROVED",
        rationale=f"User approved plan version {row.version}, research revision {state['revision']}.",
    )
    run.status, run.currentStage, run.error = "running", "executing", None


def command(owner, project, run_id, body, action):
    handler = sys.modules[__name__]
    if action == "resume":
        return legacy_execution.resume(owner, project, run_id, body, handler)
    if action in ("advance", "approve-plan"):
        return legacy_execution.advance(
            owner, project, run_id, body, handler, action=action
        )
    raise ResearchError("INVALID_ACTION", 400)
