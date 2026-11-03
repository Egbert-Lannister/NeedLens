"""Append-only original v3 correction and experiment-result revisions."""

import json
import uuid
from typing import Any

from need2code.compat import iso_milliseconds
from need2code.core.models import (
    CollectionCheckpointV3,
    ResearchClaimV3,
    ResearchEvidence,
    ResearchGapV3,
    ResearchPlan,
    ResearchProcessedEvidenceV3,
    ResearchRevisionV3,
    ResearchTask,
)

from . import evidence, insights, ledger, legacy_materials
from .identity import bound_hash, stringify
from .legacy_bound import claims_model, experiment_model, semantic_model
from .legacy_bound import revision as transfer
from .persistence import ResearchError, next_timestamp


def snapshot_hash(row):
    return bound_hash(
        {
            "id": row.pk,
            "runId": row.runId_id,
            "revision": row.revision,
            "plan": row.plan,
            "evidence": row.evidence,
            "evaluation": row.evaluation,
            "report": row.report,
            "artifacts": row.artifacts,
            "approvedAt": iso_milliseconds(row.approvedAt) if row.approvedAt else None,
            "createdAt": iso_milliseconds(row.createdAt),
        }
    )


def clone(row, revision, **changes):
    data = {
        field.attname: getattr(row, field.attname)
        for field in row._meta.concrete_fields
        if not field.primary_key
    }
    return type(row).objects.create(
        **{**data, "id": uuid.uuid4().hex, "revision": revision, **changes}
    )


def create(
    run, state, *, kind, reason_id, corrections=None, new_material=None, hypotheses=None
):
    row: Any
    if (
        state.get("inflightWork")
        or any(k.startswith("pythonLegacy") and state[k] for k in state)
        or ledger.pending_unknown_ids(
            run.projectId.userId_id, run.pk, state["revision"], unresolved_only=True
        )
    ):
        raise ResearchError("REVISION_REQUIRES_RESOLVED_INFLIGHT_WORK")
    plan_row, plan, snapshot = insights.context(run, state)
    previous, revision = state["revision"], state["revision"] + 1
    corrections = corrections or []
    old_rows = list(
        ResearchEvidence.objects.filter(runId=run, revision=previous).order_by(
            "createdAt", "id"
        )
    )
    source_claims = list(
        ResearchClaimV3.objects.filter(runId=run.pk, revision=previous).order_by(
            "createdAt", "id"
        )
    )
    dirty = list(dict.fromkeys(hypotheses or [c["hypothesisId"] for c in corrections]))

    def invalidate(hypothesis=None):
        for key in (
            [hypothesis] if hypothesis else [h["id"] for h in plan["hypotheses"]]
        ):
            if key not in dirty:
                dirty.append(key)

    for row in source_claims:
        if not claims_model.current_identity(json.loads(row.data)):
            invalidate(row.hypothesisId)
    for c in corrections:
        if c["kind"] != "interpretation" and c.get("evidenceId"):
            old = next((r for r in old_rows if r.pk == c["evidenceId"]), None)
            for h in json.loads(old.hypothesisIds if old else "[]"):
                invalidate(h)
    mapping = insights.copy_evidence(run, previous, revision, corrections)
    remapped, invalid = transfer.evaluation(json.loads(snapshot.evaluation), mapping)
    for h in invalid:
        invalidate(h)
    gaps = []
    for row in ResearchGapV3.objects.filter(runId=run.pk, revision=previous).order_by(
        "gapKey"
    ):
        gap = json.loads(row.data)
        limitation = None
        if gap["hypothesisId"] not in dirty and "limitation" in gap:
            invalid_gap: list[bool] = []
            limitation = transfer.narrative(
                gap["limitation"],
                mapping,
                lambda invalid_gap=invalid_gap: invalid_gap.append(True),
            )
            if invalid_gap:
                invalidate(gap["hypothesisId"])
                notice = f"Prior gap interpretation for hypothesis {gap['hypothesisId']} referenced unavailable evidence; it was cleared and the hypothesis reopened for reassessment."
                if notice not in remapped["unknowns"]:
                    remapped["unknowns"].append(notice)
        gaps.append((row, gap, limitation))
    remapped_corrections = [
        {
            **c,
            **(
                {"evidenceId": mapping.get(c["evidenceId"], c["evidenceId"])}
                if c.get("evidenceId")
                else {}
            ),
        }
        for c in [*state.get("corrections", []), *corrections]
    ]
    copied_rows = list(
        ResearchEvidence.objects.filter(runId=run, revision=revision).order_by(
            "createdAt", "id"
        )
    )
    originals, copied = (
        legacy_materials.read_rows(old_rows),
        legacy_materials.read_rows(copied_rows),
    )
    retry = kind == "quote_check_retry"
    retained = [h["id"] for h in plan["hypotheses"] if retry or h["id"] not in dirty]
    processed = list(
        ResearchProcessedEvidenceV3.objects.filter(
            runId=run.pk, revision=previous
        ).values_list("evidenceId", flat=True)
    )
    base = {"userId": run.projectId.userId_id, "runId": run.pk, "plan": plan}
    moved = transfer.analysis_completions(
        {
            **base,
            "revision": previous,
            "evidence": originals,
            "processedKeys": processed,
            "corrections": state.get("corrections", []),
        },
        {
            **base,
            "revision": revision,
            "evidence": copied,
            "processedKeys": [],
            "corrections": remapped_corrections,
            "hypothesisIds": retained,
        },
        mapping,
    )
    copied_by_id = {r.pk: r for r in copied_rows}
    for item in moved["evidence"]:
        row = copied_by_id[item["id"]]
        raw = json.loads(row.data)
        if raw.get("metadata") != item.get("metadata"):
            row.data = stringify({**raw, "metadata": item["metadata"]})
            row.save(update_fields=["data"])
    for key in moved["keys"]:
        ResearchProcessedEvidenceV3.objects.create(
            runId=run.pk, revision=revision, evidenceId=key
        )
    retained_rows = [
        r
        for r in source_claims
        if retry
        and claims_model.current_identity(json.loads(r.data))
        or r.hypothesisId not in dirty
    ]
    retained_claims = [json.loads(r.data) for r in retained_rows]
    review_input = {
        "plan": plan,
        "evidence": originals,
        "claims": retained_claims,
        "corrections": state.get("corrections", []),
        **experiment_model.project(
            state, "audiencePolicy textPolicy reviewFailurePolicy"
        ),
    }
    units = semantic_model.units(review_input)
    for index, row in enumerate(retained_rows):
        claim = retained_claims[index]
        id = uuid.uuid4().hex
        next_claim = {
            **claim,
            "id": id,
            "evidenceIds": [mapping[e] for e in claim["evidenceIds"]],
            "citations": [
                {**c, "evidenceId": mapping[c["evidenceId"]]}
                for c in claim["citations"]
            ],
        }
        old_units = [u for u in units if u["claimIndex"] == index]
        verified = [u["review"] for u in old_units if u.get("review")]
        fingerprint = semantic_model.fingerprint(
            {
                **review_input,
                "evidence": moved["evidence"],
                "claims": [next_claim],
                "corrections": remapped_corrections,
            },
            next_claim,
        )
        if (
            claim.get("semanticReview")
            and len(old_units) == len(claim["citations"])
            and verified
            and old_units[0]["fingerprint"] == fingerprint
        ):
            next_claim["semanticReview"] = {
                **claim["semanticReview"],
                "fingerprint": fingerprint,
                "citations": verified,
            }
        else:
            next_claim.pop("semanticReview", None)
        clone(row, revision, id=id, data=stringify(next_claim))
    for row, gap, limitation in gaps:
        updated = {
            **gap,
            "status": "open" if row.hypothesisId in dirty else gap["status"],
        }
        updated.pop("limitation", None)
        if row.hypothesisId not in dirty and limitation is not None:
            updated["limitation"] = limitation
        clone(row, revision, status=updated["status"], data=stringify(updated))
    checkpoint_map = {}
    for row in CollectionCheckpointV3.objects.filter(runId=run.pk, revision=previous):
        checkpoint_map[row.pk] = clone(row, revision).pk
    for row in ResearchTask.objects.filter(runId=run, revision=previous):
        spec = json.loads(row.spec)
        if isinstance(spec.get("checkpointId"), str):
            old_id = spec.pop("checkpointId")
            if old_id in checkpoint_map:
                spec["checkpointId"] = checkpoint_map[old_id]
        clone(row, revision, spec=stringify(spec))
    if new_material:
        evidence.store(run, revision, [new_material], dirty)
    ResearchPlan.objects.create(
        runId=run,
        revision=revision,
        version=plan_row.version,
        data=plan_row.data,
        approvedAt=plan_row.approvedAt,
    )
    for key in (
        "snapshotId",
        "artifactMode",
        "evaluationWork",
        "contentBlock",
        "scopeReuseParent",
    ):
        state.pop(key, None)
    state.update(
        revision=revision,
        round=1,
        noProgressRounds=0,
        stopReason=None,
        dirtyHypothesisIds=dirty,
        corrections=remapped_corrections,
        baseEvaluation=remapped,
        questions=[],
        informationKeys=state.get("informationKeys", []),
        allowedUnknownAttemptIds=[],
    )
    if (
        state.get("scopeReusePolicy") == "confirmed-scope-reuse-v1"
        and snapshot.approvedAt
        and json.loads(snapshot.evaluation)
        .get("boundEvaluation", {})
        .get("scopeReusePolicy")
        == "confirmed-scope-reuse-v1"
    ):
        state["scopeReuseParent"] = {
            "snapshotId": snapshot.pk,
            "snapshotHash": snapshot_hash(snapshot),
            "revision": previous,
            "evidenceIdMap": [{"from": old, "to": new} for old, new in mapping.items()],
        }
    if state.get("informationProgress"):
        state["informationProgress"] = {
            **state["informationProgress"],
            "observedNoProgressRounds": 0,
        }
    ResearchRevisionV3.objects.create(
        runId=run.pk,
        revision=revision,
        parentRevision=previous,
        baseSnapshotId=snapshot.pk,
        kind=kind,
        changedHypothesisIds=stringify(dirty),
        data=stringify(
            {
                "reasonId": reason_id,
                "sourceRevision": previous,
                "sameApprovedScope": True,
                "planVersion": plan_row.version,
                "hypothesisIds": [h["id"] for h in plan["hypotheses"]],
            }
        ),
    )
    run.researchState, run.updatedAt = stringify(state), next_timestamp(run.updatedAt)
    run.currentStage, run.status, run.approvalStatus = "analyzing", "running", "pending"
    run.completedAt = run.result = run.error = run.leaseToken = run.leaseUntil = None
    run.save(
        update_fields=[
            "researchState",
            "updatedAt",
            "currentStage",
            "status",
            "approvalStatus",
            "completedAt",
            "result",
            "error",
            "leaseToken",
            "leaseUntil",
        ]
    )
    return revision
