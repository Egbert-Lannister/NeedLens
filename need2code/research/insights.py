"""Corrections and experiments create explicit revisions; history is immutable."""

import json
import re
import uuid
from typing import Literal

from django.db import transaction
from django.db.models import F
from django.utils import timezone
from pydantic import Field, TypeAdapter, ValidationError

from need2code.compat import iso_milliseconds, utf16_length
from need2code.core.http import row_data
from need2code.core.models import (
    CollectionCheckpointV3,
    ResearchClaimV3,
    ResearchCorrectionV3,
    ResearchEvaluation,
    ResearchEvidence,
    ResearchEvidenceLink,
    ResearchExperimentResultV3,
    ResearchExperimentV3,
    ResearchExperimentVersionV3,
    ResearchGapV3,
    ResearchMemoryOperation,
    ResearchPlan,
    ResearchRevisionV3,
    ResearchSnapshot,
    ResearchTask,
    ValidationRun,
)

from . import approval, evidence, experiments, foreground
from .access import authorize_evidence
from .analysis import Strict
from .identity import bound_hash, stringify
from .persistence import ResearchError, next_timestamp
from .policies import assert_foreground
from .reads import evidence_data, owned_run


class Correction(Strict):
    kind: Literal[
        "interpretation",
        "audience",
        "marketing",
        "repost",
        "outdated",
        "irrelevant",
        "restore",
    ]
    hypothesisId: str = Field(min_length=1)
    evidenceId: str | None = None
    reason: str = Field(min_length=1, max_length=4000)


def context(run, state):
    plan = (
        ResearchPlan.objects.filter(
            runId=run, revision=state["revision"], approvedAt__isnull=False
        )
        .order_by("-version")
        .first()
    )
    snapshot = ResearchSnapshot.objects.filter(
        runId=run, revision=state["revision"]
    ).first()
    if not plan or not snapshot:
        raise ResearchError("STATE_CONFLICT")
    if not state.get("foregroundProtocol"):
        from . import legacy_recovery

        # A withdrawn source may be excluded, but its saved snapshot must still
        # pass the original seal, scope and current-plan checks.
        verified, _, _ = legacy_recovery.snapshot(run, state, authorize=False)
        if verified.pk != snapshot.pk:
            raise ResearchError("STALE_SNAPSHOT")
    return plan, json.loads(plan.data), snapshot


def parse_corrections(items, run, state, plan):
    try:
        values = [
            item.model_dump(exclude_none=True)
            for item in TypeAdapter(list[Correction]).validate_python(items)
        ]
    except (ValueError, ValidationError):
        raise ResearchError("INVALID_INPUT", 400) from None
    if len(values) > 100:
        raise ResearchError("INVALID_INPUT", 400)
    for item in values:
        if (
            not item["reason"].strip()
            or utf16_length(item["reason"].strip()) > 4000
            or item["hypothesisId"] not in {h["id"] for h in plan["hypotheses"]}
            or item["kind"] != "interpretation"
            and not item.get("evidenceId")
        ):
            raise ResearchError("INVALID_INPUT", 400)
        item["reason"] = item["reason"].strip()
        if item.get("evidenceId"):
            row = ResearchEvidence.objects.filter(
                pk=item["evidenceId"], runId=run, revision=state["revision"]
            ).first()
            if not row or item["hypothesisId"] not in json.loads(row.hypothesisIds):
                raise ResearchError("INVALID_REFERENCE", 400)
    return values


def copy_evidence(run, previous, revision, corrections=()):
    mapping = {}
    for row in ResearchEvidence.objects.filter(runId=run, revision=previous).order_by(
        "id"
    ):
        item = json.loads(row.data)
        metadata = {**item.get("metadata", {})}
        for correction in corrections:
            if (
                correction.get("evidenceId") != row.pk
                or correction["kind"] == "interpretation"
            ):
                continue
            if correction["kind"] == "restore" and (
                metadata.get("deleted") or metadata.get("superseded")
            ):
                raise ResearchError("DELETED_EVIDENCE")
            metadata.update(
                excluded=correction["kind"] != "restore",
                exclusionReason=correction["reason"]
                if correction["kind"] != "restore"
                else None,
                exclusionKind=correction["kind"]
                if correction["kind"] != "restore"
                else None,
            )
        item["metadata"] = metadata
        if metadata.get("excluded") is not True:
            authorize_evidence(
                run.projectId.userId_id, run.projectId_id, [{**item, "id": row.pk}]
            )
        copied = ResearchEvidence.objects.create(
            runId=run,
            revision=revision,
            dedupeKey=row.dedupeKey,
            contentHash=row.contentHash,
            independentKey=row.independentKey,
            sourceId=row.sourceId,
            kind=row.kind,
            url=row.url,
            data=stringify(item),
            hypothesisIds=row.hypothesisIds,
            createdAt=row.createdAt,
        )
        mapping[row.pk] = copied.pk
        link = ResearchEvidenceLink.objects.filter(evidenceId=row.pk).first()
        if link:
            ResearchEvidenceLink.objects.create(
                evidenceId=copied.pk,
                versionId_id=link.versionId_id,
                projectId=link.projectId,
            )
    return mapping


def new_revision(
    run, state, *, kind, reason_id, corrections=None, new_material=None, hypotheses=None
):
    if not state.get("foregroundProtocol"):
        from . import legacy_revisions

        return legacy_revisions.create(
            run,
            state,
            kind=kind,
            reason_id=reason_id,
            corrections=corrections,
            new_material=new_material,
            hypotheses=hypotheses,
        )
    plan_row, plan, snapshot = context(run, state)
    previous, revision = state["revision"], state["revision"] + 1
    corrections = corrections or []
    mapping = copy_evidence(run, previous, revision, corrections)
    checkpoint_map = {}
    for checkpoint in CollectionCheckpointV3.objects.filter(
        runId=run.pk, revision=previous
    ):
        old_checkpoint_id = checkpoint.pk
        checkpoint.pk = uuid.uuid4().hex
        checkpoint.revision = revision
        checkpoint.save(force_insert=True)
        checkpoint_map[old_checkpoint_id] = checkpoint.pk
    for task in ResearchTask.objects.filter(runId=run, revision=previous):
        spec = json.loads(task.spec)
        if isinstance(spec.get("checkpointId"), str):
            old_checkpoint_id = spec.pop("checkpointId")
            if old_checkpoint_id in checkpoint_map:
                spec["checkpointId"] = checkpoint_map[old_checkpoint_id]
        task.spec = stringify(spec)
        task.pk = uuid.uuid4().hex
        task.revision = revision
        task.save(force_insert=True)
    if new_material:
        evidence.store(
            run,
            revision,
            [new_material],
            hypotheses or [h["id"] for h in plan["hypotheses"]],
        )
    ResearchPlan.objects.create(
        runId=run,
        revision=revision,
        version=plan_row.version,
        data=plan_row.data,
        approvedAt=plan_row.approvedAt,
    )
    for gap in approval.gaps(plan):
        ResearchGapV3.objects.create(
            runId=run.pk,
            revision=revision,
            gapKey=gap["id"],
            hypothesisId=gap["hypothesisId"],
            kind=gap["kind"],
            language=gap["language"],
            region=gap.get("region"),
            data=stringify(gap),
        )
    prior = state.get("corrections", [])
    remapped = [
        {
            **item,
            **(
                {"evidenceId": mapping.get(item["evidenceId"], item["evidenceId"])}
                if item.get("evidenceId")
                else {}
            ),
        }
        for item in [*prior, *corrections]
    ]
    # New Python revisions explicitly recheck interpretations, while saved source
    # pages, physical-call budgets and all old conclusions remain immutable.
    for key in (
        "foregroundWork",
        "pythonEvaluationScopes",
        "artifactDraft",
        "artifactReview",
        "artifactMode",
        "artifactPipeline",
        "contentBlock",
        "experimentDesign",
        "evaluationWork",
        "snapshotId",
        "scopeReuseParent",
        "baseEvaluation",
        "investigationProgress",
    ):
        state.pop(key, None)
    state.update(
        revision=revision,
        round=1,
        noProgressRounds=0,
        lastEvidenceCount=0,
        stopReason=None,
        allowedUnknownAttemptIds=[],
        corrections=remapped,
        questions=[],
        dirtyHypothesisIds=[h["id"] for h in plan["hypotheses"]],
    )
    if state.get("orchestrationProtocol") == "research-agent-v1":
        state["agentControl"].update(pendingAction=None, lastReceipt=None, wait=None)
    ResearchRevisionV3.objects.create(
        runId=run.pk,
        revision=revision,
        parentRevision=previous,
        baseSnapshotId=snapshot.pk,
        kind=kind,
        changedHypothesisIds=stringify(state["dirtyHypothesisIds"]),
        data=stringify(
            {
                "reasonId": reason_id,
                "sourceRevision": previous,
                "sameApprovedScope": True,
                "planVersion": plan_row.version,
                "evidenceIdMap": mapping,
                "interpretationPolicy": "python-fresh-revision-v1",
                "sourceResponsesPreserved": True,
            }
        ),
    )
    run.researchState, run.updatedAt = stringify(state), next_timestamp(run.updatedAt)
    run.currentStage, run.status, run.approvalStatus = "analyzing", "running", "pending"
    run.completedAt = run.result = run.error = None
    run.leaseToken = run.leaseUntil = None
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


def mutate(owner, project_id, run_id, body, *, defer_execution=False):
    key, revision, action = (
        body.get("idempotencyKey"),
        body.get("expectedRevision"),
        body.get("action"),
    )
    allowed = {
        "draftCorrections": {"items"},
        "applyCorrections": {"draftId"},
        "draftExperiments": set(),
        "retryQuoteChecks": set(),
        "saveExperiment": {
            "experimentId",
            "expectedExperimentVersion",
            "card",
            "thresholdsConfirmed",
        },
        "submitExperimentResult": {
            "experimentId",
            "experimentVersion",
            "language",
            "region",
            "directObservationConfirmed",
            "result",
        },
    }
    if (
        not isinstance(key, str)
        or not 8 <= utf16_length(key) <= 200
        or type(revision) not in (int, float)
        or revision < 1
        or isinstance(revision, float)
        and not revision.is_integer()
        or not isinstance(action, str)
        or action not in allowed
        or set(body)
        - {"action", "idempotencyKey", "expectedRevision", "expectedUpdatedAt"}
        - allowed[action]
    ):
        raise ResearchError("INVALID_INPUT", 400)
    start_design = False
    draft: ResearchCorrectionV3 | None
    with transaction.atomic():
        ValidationRun.objects.filter(
            pk=run_id, projectId_id=project_id, projectId__userId_id=owner
        ).update(status=F("status"))
        run = owned_run(owner, project_id, run_id)
        if run.engineVersion != 3:
            raise ResearchError("LEGACY_READ_ONLY")
        state = json.loads(run.researchState)
        legacy = not state.get("foregroundProtocol")
        if legacy:
            from . import legacy_planning

            legacy_planning.protocol_contract(run, state)
        else:
            assert_foreground(state)
        prior = ResearchMemoryOperation.objects.filter(
            userId=owner, scope=f"research-insights:{run_id}", key=key
        ).first()
        if prior:
            if prior.requestHash != bound_hash(body):
                raise ResearchError("IDEMPOTENCY_CONFLICT")
            return json.loads(prior.result)
        if (
            state["revision"] != revision
            or body.get("expectedUpdatedAt")
            and body["expectedUpdatedAt"] != iso_milliseconds(run.updatedAt)
        ):
            raise ResearchError("REVISION_CONFLICT")
        if (
            run.status not in ("awaiting_approval", "completed")
            or state.get("foregroundWork")
            or run.leaseUntil
            and run.leaseUntil > timezone.now()
        ):
            raise ResearchError("STATE_CONFLICT")
        _, plan, snapshot = context(run, state)
        output = {"revision": revision}
        if action == "draftCorrections":
            items = parse_corrections(body.get("items"), run, state, plan)
            draft = ResearchCorrectionV3.objects.create(
                runId=run_id,
                revision=revision,
                baseSnapshotId=snapshot.pk,
                data=stringify(items),
                operationKey=key,
            )
            output["draftId"] = draft.pk
        elif action == "applyCorrections":
            draft = ResearchCorrectionV3.objects.filter(
                pk=body.get("draftId"),
                runId=run_id,
                revision=revision,
                status="draft",
                baseSnapshotId=snapshot.pk,
            ).first()
            if not draft:
                raise ResearchError("REVISION_CONFLICT")
            items = parse_corrections(json.loads(draft.data), run, state, plan)
            if not items:
                raise ResearchError("INVALID_INPUT", 400)
            output.update(
                revision=new_revision(
                    run, state, kind="correction", reason_id=draft.pk, corrections=items
                ),
                draftId=draft.pk,
            )
            draft.status, draft.appliedRevision, draft.updatedAt = (
                "applied",
                output["revision"],
                timezone.now(),
            )
            draft.save(update_fields=["status", "appliedRevision", "updatedAt"])
        elif action == "saveExperiment":
            authorize_evidence(owner, project_id, json.loads(snapshot.evidence))
            card = card_for(state, body.get("card"), plan, editing=True)
            if type(body.get("thresholdsConfirmed")) is not bool:
                raise ResearchError("INVALID_INPUT", 400)
            expected = body.get("expectedExperimentVersion", 0)
            if (
                type(expected) not in (int, float)
                or int(expected) != expected
                or expected < 0
            ):
                raise ResearchError("EXPERIMENT_VERSION_CONFLICT")
            existing = (
                ResearchExperimentV3.objects.filter(
                    pk=body.get("experimentId"), runId=run_id, revision__lte=revision
                ).first()
                if body.get("experimentId")
                else None
            )
            if (
                body.get("experimentId")
                and (not existing or existing.version != expected)
                or not body.get("experimentId")
                and expected != 0
            ):
                raise ResearchError("EXPERIMENT_VERSION_CONFLICT")
            if existing and legacy:
                card_for(state, json.loads(existing.data), plan)
            if (
                existing
                and not ResearchExperimentVersionV3.objects.filter(
                    experimentId=existing.pk, version=existing.version
                ).exists()
            ):
                experiments.save_version(existing, existing.status == "ready")
            row = existing or ResearchExperimentV3(runId=run_id)
            row.revision, row.version = revision, row.version + 1 if existing else 1
            row.data, row.status, row.updatedAt = (
                stringify(card),
                "ready" if body["thresholdsConfirmed"] else "draft",
                timezone.now(),
            )
            row.save()
            experiments.save_version(row, body["thresholdsConfirmed"])
            output.update(experimentId=row.pk, version=row.version)
        elif action == "submitExperimentResult":
            output.update(submit_result(run, state, plan, body))
        elif action == "draftExperiments":
            authorize_evidence(owner, project_id, json.loads(snapshot.evidence))
            start_design = True
            output["status"] = "accepted"
        elif action == "retryQuoteChecks":
            if legacy:
                from . import legacy_analysis
                from .legacy_bound import fidelity_model, semantic_model

                source, claims, _, _ = legacy_analysis.inputs(run, state)
                review = {
                    **source,
                    "claims": claims,
                    "reviewScope": {"runId": run.pk, "revision": revision},
                    **{
                        k: state[k]
                        for k in ("audiencePolicy", "textPolicy", "reviewFailurePolicy")
                    },
                }
                failed_units = [
                    u
                    for u in semantic_model.units(review)
                    if fidelity_model.current_failure(u, review)
                ]
                if not failed_units:
                    raise ResearchError("NO_RETRYABLE_QUOTE_CHECKS")
                output["revision"] = new_revision(
                    run,
                    state,
                    kind="quote_check_retry",
                    reason_id=key,
                    hypotheses=list(
                        dict.fromkeys(u["claim"]["hypothesisId"] for u in failed_units)
                    ),
                )
            else:
                output["revision"] = retry_checks(run, state, revision, key)
        else:
            raise ResearchError("NO_RETRYABLE_QUOTE_CHECKS")
        operation = ResearchMemoryOperation.objects.create(
            userId=owner,
            scope=f"research-insights:{run_id}",
            key=key,
            requestHash=bound_hash(body),
            result=stringify(output),
        )
        if start_design:
            state["experimentDesign"] = {
                "operationId": operation.pk,
                "snapshotId": snapshot.pk,
                "returnStatus": run.status,
                "returnStage": run.currentStage,
            }
            run.researchState, run.status, run.currentStage, run.updatedAt = (
                stringify(state),
                "running",
                "experiment_design",
                next_timestamp(run.updatedAt),
            )
            run.save(
                update_fields=["researchState", "status", "currentStage", "updatedAt"]
            )
            advance_body = {
                "expectedRevision": revision,
                "expectedUpdatedAt": iso_milliseconds(run.updatedAt),
                "idempotencyKey": "experiment-design:"
                + bound_hash([operation.pk, key]),
            }
    if start_design and not defer_execution:
        foreground.advance(owner, project_id, run_id, advance_body)
        operation.refresh_from_db()
        return json.loads(operation.result)
    return output


def retry_checks(run, state, revision, key):
    failed = [
        row
        for row in ResearchClaimV3.objects.filter(runId=run.pk, revision=revision)
        if any(
            json.loads(row.data).get(field, {}).get("status") == "technical_failed"
            for field in ("semanticReview", "quoteFidelity")
        )
    ]
    if not failed:
        raise ResearchError("NO_RETRYABLE_QUOTE_CHECKS")
    return new_revision(run, state, kind="quote_check_retry", reason_id=key)


def card_for(state, raw, plan, *, editing=False):
    if state.get("foregroundProtocol"):
        return experiments.parse_card(raw, plan)
    from .legacy_bound import experiments as legacy_cards

    if not isinstance(raw, dict) or raw.get(
        "textPolicy", state.get("textPolicy")
    ) != state.get("textPolicy"):
        raise ResearchError("EXPERIMENT_VERSION_CONFLICT")
    return legacy_cards.parse(
        {
            **raw,
            **(
                {"textPolicy": state["textPolicy"]}
                if editing and state.get("textPolicy")
                else {}
            ),
        },
        plan,
        policy_check=True,
        policy=state.get("textPolicy"),
    )


def submit_result(run, state, plan, body):
    if (
        not isinstance(body.get("experimentId"), str)
        or type(body.get("experimentVersion")) is not int
        or body["experimentVersion"] < 1
    ):
        raise ResearchError("INVALID_INPUT", 400)
    try:
        if state.get("foregroundProtocol"):
            result = experiments.Result.model_validate(body.get("result")).model_dump(
                exclude_none=True
            )
        else:
            from .legacy_bound import experiment_result

            result = experiment_result.parse(body.get("result"))
    except (ValueError, ValidationError):
        raise ResearchError("INVALID_INPUT", 400) from None
    if (
        not result["observations"].strip()
        or utf16_length(result["observations"]) > 100000
    ):
        raise ResearchError("INVALID_INPUT", 400)
    confirmed = body.get("directObservationConfirmed", False)
    if type(confirmed) is not bool or confirmed and result["kind"] != "observed":
        raise ResearchError("INVALID_PROVENANCE", 400)
    row = ResearchExperimentV3.objects.filter(
        pk=body.get("experimentId"),
        runId=run.pk,
        version=body.get("experimentVersion"),
        revision__lte=state["revision"],
        status="ready",
    ).first()
    version = (
        ResearchExperimentVersionV3.objects.filter(
            experimentId=row.pk,
            version=row.version,
            thresholdsConfirmedAt__isnull=False,
        ).first()
        if row
        else None
    )
    if not row or not version:
        raise ResearchError("EXPERIMENT_NOT_CONFIRMED")
    if (
        version.runId != run.pk
        or version.revision != row.revision
        or version.status != "ready"
        or version.data != row.data
    ):
        raise ResearchError("EXPERIMENT_CONFIRMED_VERSION_CHANGED")
    card = card_for(state, json.loads(row.data), plan)
    language = body.get("language") or (
        "zh" if re.search(r"[\u3400-\u9fff]", result["observations"]) else "en"
    )
    region = body.get("region")
    if (
        language not in ("zh", "en")
        or region is not None
        and (not isinstance(region, str) or not region.strip())
        or not any(
            m["language"] == language and (not region or m.get("region") == region)
            for m in plan["markets"]
        )
    ):
        raise ResearchError("SCOPE_CHANGE_REQUIRED")
    owner = run.projectId.userId_id
    data = {
        **result,
        "language": language,
        **({"region": region} if region else {}),
        "directObservationConfirmed": confirmed,
        "independentlyVerified": False,
        "paymentVerified": False,
    }
    saved = ResearchExperimentResultV3.objects.create(
        experimentId=row.pk,
        runId=run.pk,
        revision=state["revision"],
        experimentVersion=row.version,
        kind=result["kind"],
        data=stringify(data),
        operationKey=body["idempotencyKey"],
    )
    now = iso_milliseconds(timezone.now())
    material = {
        "sourceId": "manual",
        "externalId": saved.pk,
        "parentId": row.pk,
        "url": f"experiment:{row.pk}/results/{saved.pk}",
        "title": card["title"],
        "text": result["observations"],
        "kind": "manual",
        "language": language,
        **({"market": region} if region else {}),
        "retrievedAt": now,
        "method": "user_submitted_experiment",
        "completeness": "partial",
        "metadata": {
            "experimentId": row.pk,
            "experimentVersion": row.version,
            "resultId": saved.pk,
            "resultKind": result["kind"],
            "userAttested": True,
            "marketVerified": bool(region),
            "marketAttribution": "user_attested" if region else "unknown",
            "marketIndependentlyVerified": False,
            **(
                {
                    "marketAttestation": {
                        "region": region,
                        "language": language,
                        "attestedBy": owner,
                        "attestedAt": now,
                        "basis": "explicit_experiment_result_region",
                    }
                }
                if region
                else {}
            ),
            "directFeedbackVerified": confirmed and result["kind"] == "observed",
            "provenanceAttestation": "first_hand_observation_confirmed_by_user"
            if confirmed and result["kind"] == "observed"
            else "not_confirmed_as_first_hand",
            "independentlyVerified": False,
            "paymentVerified": False,
            "private": True,
            "metrics": result["metrics"],
            "sources": result["sources"],
            "limitations": [
                *result["limitations"],
                "User-submitted evidence; payment and source authenticity have not been independently verified.",
                "Market attribution is explicitly attested by the submitting user, not independently verified; it does not establish participant identity, demand or payment."
                if region
                else "No geographic market was supplied; language and the approved plan do not establish a region.",
            ],
        },
    }
    revision = new_revision(
        run,
        state,
        kind="experiment_result",
        reason_id=saved.pk,
        new_material=material,
        hypotheses=card["hypothesisIds"],
    )
    saved.appliedRevision = revision
    saved.save(update_fields=["appliedRevision"])
    return {"revision": revision, "experimentId": row.pk, "resultId": saved.pk}


def read(owner, project_id, run_id):
    with transaction.atomic():
        run = owned_run(owner, project_id, run_id)
        state = json.loads(run.researchState)
        revision = state.get("revision", 1)
        empty = {
            "revision": revision,
            "purged": True,
            "claims": [],
            "gaps": [],
            "checkpoints": [],
            "corrections": [],
            "experiments": [],
            "revisions": [],
            "comparison": [],
            "conclusions": [],
            "semanticReviewSummary": None,
        }
        if state.get("purged"):
            return empty
        materials = [
            evidence_data(row)
            for row in ResearchEvidence.objects.filter(runId=run, revision=revision)
        ]
        authorize_evidence(
            owner,
            project_id,
            [
                item
                for item in materials
                if item.get("metadata", {}).get("excluded") is not True
            ],
        )

        def records(model, **scope):
            return [
                {
                    **row_data(row),
                    **({"data": json.loads(row.data)} if hasattr(row, "data") else {}),
                }
                for row in model.objects.filter(runId=run_id, **scope).order_by(
                    "createdAt"
                )
            ]

        # Experiment designs/corrections can quote prior versions. Current-run
        # access alone is insufficient after an original shared grant is revoked.
        readable_revisions = {revision}
        for saved in ResearchSnapshot.objects.filter(runId=run).exclude(
            revision=revision
        ):
            try:
                authorize_evidence(owner, project_id, json.loads(saved.evidence))
                readable_revisions.add(saved.revision)
            except ResearchError as error:
                if error.code not in (
                    "MEMORY_ACCESS_REVOKED",
                    "SOURCE_PURGED",
                    "MEMORY_VERSION_NOT_FOUND",
                ):
                    raise
        cards = records(ResearchExperimentV3)
        cards = [card for card in cards if card["revision"] in readable_revisions]
        versions, results = (
            records(ResearchExperimentVersionV3, revision__in=readable_revisions),
            records(ResearchExperimentResultV3, revision__in=readable_revisions),
        )
        for card in cards:
            card["versions"] = [
                item for item in versions if item["experimentId"] == card["id"]
            ]
            card["results"] = [
                item for item in results if item["experimentId"] == card["id"]
            ]
            card["markdown"] = experiments.markdown(card["data"])
        from . import insight_projection

        revision_rows = [
            {**item, "changedHypothesisIds": json.loads(item["changedHypothesisIds"])}
            for item in records(ResearchRevisionV3)
        ]
        current_evaluation = (
            ResearchEvaluation.objects.filter(runId=run, revision=revision)
            .order_by("-round")
            .first()
        )
        evaluation = json.loads(current_evaluation.data) if current_evaluation else {}
        current_summary = evaluation.get("semanticReviewSummary")
        if (
            not state.get("foregroundProtocol")
            and run.currentStage in ("analyzing", "evaluating")
            and run.status not in ("completed", "cancelled", "awaiting_approval")
        ):
            from . import legacy_analysis
            from .legacy_bound import semantic_model

            source, claims, _, _ = legacy_analysis.inputs(run, state)
            current_summary = semantic_model.summary(
                {
                    **source,
                    "claims": claims,
                    "reviewScope": {"runId": run.pk, "revision": revision},
                    **{
                        key: state[key]
                        for key in (
                            "audiencePolicy",
                            "textPolicy",
                            "reviewFailurePolicy",
                        )
                        if key in state
                    },
                }
            )
        snapshots = []
        for saved in ResearchSnapshot.objects.filter(runId=run).order_by("-revision"):
            # Check each historical snapshot independently; a hidden intermediate
            # revision must not expose its citations through a diff.
            try:
                authorize_evidence(owner, project_id, json.loads(saved.evidence))
            except ResearchError as error:
                if error.code == "MEMORY_ACCESS_REVOKED":
                    continue
                raise
            snapshots.append(
                {
                    "revision": saved.revision,
                    "evaluation": json.loads(saved.evaluation),
                    "evidence": json.loads(saved.evidence),
                }
            )
        return {
            **empty,
            "purged": False,
            "conclusions": insight_projection.conclusions(
                evaluation,
                [
                    e
                    for e in materials
                    if e.get("metadata", {}).get("excluded") is not True
                ],
            ),
            "semanticReviewSummary": current_summary,
            "comparison": insight_projection.comparison(snapshots, revision_rows),
            "claims": [
                {**json.loads(row.data), "id": row.pk}
                for row in ResearchClaimV3.objects.filter(
                    runId=run_id, revision=revision
                )
            ],
            "gaps": [
                json.loads(row.data)
                for row in ResearchGapV3.objects.filter(runId=run_id, revision=revision)
            ],
            "checkpoints": [
                {
                    "id": row.pk,
                    "sourceId": row.sourceId,
                    "status": row.status,
                    "pagesRead": row.pagesRead,
                    "request": json.loads(row.request),
                }
                for row in CollectionCheckpointV3.objects.filter(
                    runId=run_id, revision=revision
                )
            ],
            "corrections": records(
                ResearchCorrectionV3, revision__in=readable_revisions
            ),
            "experiments": cards,
            "revisions": list(reversed(revision_rows)),
        }
