"""Explicit owner deletion invalidates every stored derivative in one transaction."""

import json

from django.db import connection, transaction
from django.db.models import F
from django.utils import timezone

from need2code.compat import epoch_milliseconds, iso_milliseconds
from need2code.core import models as m

from .identity import bound_hash, stringify
from .memory import (
    audit,
    identifier,
    mutation,
    owned_document,
    owned_project,
    require,
    revision,
)

NOTICE = "Application-stored content and dependent reports are removed. Independent exports, database backups and copies sent to external providers are not deleted."
SUPPLEMENTAL = (
    m.ResearchClaimV3,
    m.ResearchProcessedEvidenceV3,
    m.ResearchGapV3,
    m.ResearchCorrectionV3,
    m.ResearchExperimentV3,
    m.ResearchExperimentVersionV3,
    m.ResearchExperimentResultV3,
    m.ResearchRevisionV3,
    m.CollectionCheckpointV3,
)


def references_versions(raw, version_ids):
    """Read structured references, never match an ID mentioned in source prose."""
    try:
        pending = [json.loads(raw)]
    except (TypeError, ValueError):
        return False
    while pending:
        value = pending.pop()
        if isinstance(value, dict):
            reference = value.get("versionId")
            if isinstance(reference, str) and reference in version_ids:
                return True
            # The legacy applicability contract names candidate versions `id`.
            for key in ("candidates", "candidateVersions"):
                candidates = value.get(key)
                if isinstance(candidates, list) and any(
                    isinstance(candidate, dict)
                    and isinstance(candidate.get("id"), str)
                    and candidate["id"] in version_ids
                    for candidate in candidates
                ):
                    return True
            pending.extend(value.values())
        elif isinstance(value, list):
            pending.extend(value)
    return False


def dependent_run_ids(owner, document_ids, evidence_ids):
    """Include frozen applicability requests even when no reuse was accepted."""
    owned_runs = m.ValidationRun.objects.filter(projectId__userId_id=owner)
    result = set(
        owned_runs.filter(
            pk__in=m.ResearchEvidence.objects.filter(pk__in=evidence_ids).values(
                "runId_id"
            )
        ).values_list("pk", flat=True)
    )
    versions = set(
        m.ResearchDocumentVersion.objects.filter(
            documentId_id__in=document_ids, documentId__userId=owner
        ).values_list("pk", flat=True)
    )
    if not versions:
        return result
    for run_id, state in owned_runs.values_list("pk", "researchState").iterator():
        if run_id not in result and references_versions(state, versions):
            result.add(run_id)
    # Completed applicability steps also retain the request when a candidate was
    # rejected. No EvidenceLink exists in either that case or an interrupted call.
    for run_id, frozen in (
        m.AgentStep.objects.filter(runId__projectId__userId_id=owner)
        .exclude(runId_id__in=result)
        .values_list("runId_id", "input")
        .iterator()
    ):
        if run_id not in result and references_versions(frozen, versions):
            result.add(run_id)
    return result


def preview_purge(owner, document_id):
    with transaction.atomic():
        doc = owned_document(owner, document_id)
        docs = m.ResearchDocument.objects.filter(userId=owner, deletedAt=None)
        docs = (
            docs.filter(sourceUrl=doc.sourceUrl)
            if doc.sourceUrl
            else docs.filter(pk=doc.pk)
        )
        links = m.ResearchEvidenceLink.objects.filter(versionId__documentId__in=docs)
        run_ids = dependent_run_ids(
            owner, docs.values("pk"), links.values("evidenceId")
        )
        projects = set(links.values_list("projectId", flat=True))
        projects.update(
            key for key in docs.values_list("originProjectId", flat=True) if key
        )
        projects.update(
            m.ValidationRun.objects.filter(pk__in=run_ids).values_list(
                "projectId_id", flat=True
            )
        )
        return {
            "documentId": doc.pk,
            "expectedRevision": doc.revision,
            "linkedEvidenceCount": links.count(),
            "sameSourceDocumentIds": list(
                docs.exclude(pk=doc.pk).values_list("pk", flat=True)
            ),
            "affectedProjectIds": list(
                m.Project.objects.filter(pk__in=projects, userId_id=owner)
                .order_by("pk")
                .values_list("pk", flat=True)
            ),
            "affectedRunIds": sorted(run_ids),
            "notice": NOTICE
            + " Copies of the same URL are also removed; project AI outputs are conservatively invalidated.",
        }


def purge_responses(owner, run_ids):
    from . import capability_eval, inquiries

    owned_ids = list(
        m.ValidationRun.objects.filter(
            pk__in=run_ids, projectId__userId_id=owner
        ).values_list("pk", flat=True)
    )
    inquiries.purge_run_content(owned_ids)
    capability_eval.purge_run_content(owner, owned_ids)
    m.ResearchEmbeddingChunk.objects.filter(
        owner_id=owner, run_id__in=owned_ids
    ).delete()
    m.ResearchEmbeddingBatch.objects.filter(
        owner_id=owner, run_id__in=owned_ids
    ).delete()
    for key in owned_ids:
        for protocol in (
            "research-model:v1",
            "research-retrieval:v1",
            "research-planning-repair:v1",
            "research-tool-empty-repair:v1",
            "research-tool-response-repair:v2",
            "research-tool-response-repair:v3",
            "research-tool-response-repair:v4",
            "research-domain-repair:v1",
            "research-delivery:v1",
            "research-optional-failure:v1",
        ):
            # Corrections retain frozen request/context copies independently
            # from the physical-call ledger. Purge both under the same owner.
            m.ResearchMemoryOperation.objects.filter(
                userId=owner, scope__startswith=f"{protocol}:{key}:"
            ).delete()


def purge_project_operations(owner, project_ids):
    """Remove frozen project prompts/pages while retaining non-content usage receipts."""
    require(connection.in_atomic_block, "MEMORY_WRITE_REQUIRES_TRANSACTION", 500)
    for project_id in project_ids:
        for prefix in (f"project-model:{project_id}:", f"project-source:{project_id}:"):
            for row in m.ResearchMemoryOperation.objects.filter(
                userId=owner, scope__startswith=prefix
            ):
                previous = json.loads(row.result)
                row.result = stringify(
                    {
                        "protocol": previous.get("protocol"),
                        "status": "purged",
                        "attempts": [
                            {
                                key: item[key]
                                for key in (
                                    "id",
                                    "physicalAttempt",
                                    "token",
                                    "status",
                                    "usage",
                                    "completedAt",
                                    "error",
                                )
                                if key in item
                            }
                            for item in previous.get("attempts", [])
                        ],
                        "purgedAt": iso_milliseconds(timezone.now()),
                    }
                )
                row.save(update_fields=["result"])
        m.ResearchMemoryOperation.objects.filter(
            userId=owner, scope=f"discovery-checkpoint:{project_id}"
        ).delete()
        m.ResearchMemoryOperation.objects.filter(
            userId=owner, scope="project-source-lock", key=project_id
        ).delete()


def purge_document(owner, document_id):
    require(connection.in_atomic_block, "MEMORY_WRITE_REQUIRES_TRANSACTION", 500)
    root = owned_document(owner, document_id)
    candidates = m.ResearchDocument.objects.filter(userId=owner, deletedAt=None)
    copies = list(
        candidates.filter(sourceUrl=root.sourceUrl)
        if root.sourceUrl
        else candidates.filter(pk=root.pk)
    )
    doc_ids = [doc.pk for doc in copies]
    links = list(
        m.ResearchEvidenceLink.objects.filter(versionId__documentId_id__in=doc_ids)
    )
    evidence_ids = [link.evidenceId for link in links]
    dependent_ids = dependent_run_ids(owner, doc_ids, evidence_ids)
    runs = list(
        m.ValidationRun.objects.filter(
            projectId__userId_id=owner, pk__in=dependent_ids
        ).order_by("pk")
    )
    run_ids = [run.pk for run in runs]
    project_ids = list(
        dict.fromkeys(
            [link.projectId for link in links]
            + [doc.originProjectId for doc in copies if doc.originProjectId]
            + [run.projectId_id for run in runs]
        )
    )
    # Never let a corrupt cross-owner scalar link expand the deletion's scope.
    project_ids = list(
        m.Project.objects.filter(pk__in=project_ids, userId_id=owner).values_list(
            "pk", flat=True
        )
    )
    now = timezone.now()
    tombstone = stringify(
        {
            "purged": True,
            "documentId": document_id,
            "reason": "Explicit owner deletion",
            "deletedAt": iso_milliseconds(now),
        }
    )
    conclusions = m.ResearchDocument.objects.filter(
        userId=owner, kind="conclusion", deletedAt=None
    )
    for doc in conclusions:
        if doc.pk in doc_ids:
            continue
        if any(
            any(key in data for key in evidence_ids)
            for data in m.ResearchDocumentVersion.objects.filter(
                documentId=doc
            ).values_list("data", flat=True)
        ):
            doc_ids.append(doc.pk)
    versions = m.ResearchDocumentVersion.objects.filter(documentId_id__in=doc_ids)
    with connection.cursor() as cursor:
        for key in versions.values_list("pk", flat=True):
            cursor.execute(
                'DELETE FROM "ResearchMemoryFts" WHERE versionId = %s', [key]
            )
    versions.update(data=tombstone)
    m.ResearchMemoryGrant.objects.filter(
        documentId_id__in=doc_ids, userId=owner
    ).update(revokedAt=now, revision=F("revision") + 1, updatedAt=now)
    m.ResearchDocument.objects.filter(pk__in=doc_ids, userId=owner).update(
        deletedAt=now,
        currentVersionId=None,
        sourceUrl="",
        revision=F("revision") + 1,
        updatedAt=now,
    )
    m.ResearchEvidence.objects.filter(
        pk__in=evidence_ids, runId__projectId__userId_id=owner
    ).update(
        data=tombstone,
        url="",
        independentKey=f"purged:{document_id}",
        hypothesisIds="[]",
    )
    purge_responses(owner, run_ids)
    empty_plan = stringify(
        {
            "objective": "Source material deleted; plan invalidated",
            "targetUsers": "",
            "markets": [],
            "hypotheses": [],
            "sourceIds": [],
            "tasks": [],
            "assumptions": [],
        }
    )
    m.ResearchSnapshot.objects.filter(runId_id__in=run_ids).update(
        plan=empty_plan,
        evidence="[]",
        evaluation=tombstone,
        report="[Content removed by its owner; report invalidated.]",
        artifacts=None,
    )
    m.ResearchPlan.objects.filter(runId_id__in=run_ids).update(data=empty_plan)
    m.ResearchEvaluation.objects.filter(runId_id__in=run_ids).update(data=tombstone)
    m.ResearchTask.objects.filter(runId_id__in=run_ids).update(
        spec=tombstone,
        result=None,
        error="Source material was purged",
        status="cancelled",
        updatedAt=now,
    )
    m.AgentStep.objects.filter(runId_id__in=run_ids).update(
        input="{}", output=tombstone, error=None, status="interrupted", updatedAt=now
    )
    m.AgentDecision.objects.filter(runId_id__in=run_ids).update(
        rationale="Invalidated by source deletion", evidenceIds="[]"
    )
    for run in runs:
        state = json.loads(run.researchState)
        # Work contexts and frozen prompts can embed source text. Keep only the
        # revision and protocol markers, never a partially redacted work object.
        state = {
            key: value
            for key, value in state.items()
            if key == "revision"
            or (
                (key.endswith(("Policy", "Protocol")) or key == "executionPolicyBundle")
                and isinstance(value, str)
            )
        }
        state.update(
            purged=True,
            answers={},
            messages=[],
            questions=[],
            corrections=[],
            sourceStatuses=[],
            stopReason="source_purged",
        )
        m.ValidationRun.objects.filter(pk=run.pk).update(
            status="cancelled",
            objective="[Invalidated by source deletion]",
            leaseToken=None,
            leaseUntil=None,
            serverAdvance=False,
            result=None,
            error="Source material permanently deleted; conclusions invalidated",
            researchState=stringify(state),
            updatedAt=now,
        )
    for model in SUPPLEMENTAL:
        fields = {field.name for field in model._meta.fields}
        values: dict[str, str] = {
            key: tombstone for key in ("data", "request", "state") if key in fields
        }
        if "statement" in fields:
            values["statement"] = "[Purged]"
        if values:
            model.objects.filter(runId__in=run_ids).update(**values)
    m.AiOutput.objects.filter(projectId_id__in=project_ids).delete()
    purge_project_operations(owner, project_ids)
    m.ValidationInsight.objects.filter(projectId_id__in=project_ids).delete()
    if root.sourceUrl:
        m.PublicComment.objects.filter(
            projectId_id__in=project_ids, url=root.sourceUrl
        ).update(content="[Purged]", author=None, metadata=tombstone, url=None)
        m.ExtractedContent.objects.filter(
            projectId_id__in=project_ids, url=root.sourceUrl
        ).update(content="[Purged]", title=None, url="")
        m.DiscoveredSource.objects.filter(
            projectId_id__in=project_ids, url=root.sourceUrl
        ).update(snippet=None, title="[Purged]", url="")
    m.ResearchMemoryUsage.objects.filter(userId=owner, documentId__in=doc_ids).update(
        rationale="Reuse invalidated by permanent source deletion"
    )
    audit(
        owner,
        "material_purged",
        document_id,
        {
            "affectedRunIds": run_ids,
            "affectedProjectIds": project_ids,
            "evidenceCount": len(evidence_ids),
        },
    )
    return {
        "documentId": document_id,
        "purged": True,
        "affectedRunIds": run_ids,
        "affectedProjectIds": project_ids,
        "notice": NOTICE,
    }


def purge(owner, body):
    key = identifier(body.get("documentId"))

    def write():
        doc = owned_document(owner, key)
        revision(doc.revision, body["expectedRevision"])
        require(body.get("confirmed") is True)
        return purge_document(owner, key)

    return mutation(owner, f"document:{key}:purge", body, write)


def project_impact(owner, project_id):
    project = owned_project(owner, project_id)
    docs = list(
        m.ResearchDocument.objects.filter(
            userId=owner, originProjectId=project_id, deletedAt=None
        ).order_by("pk")
    )
    grants = {
        doc.pk: list(
            m.ResearchMemoryGrant.objects.filter(
                userId=owner, documentId=doc, revokedAt=None
            )
        )
        for doc in docs
    }
    runs = [
        {"id": run.pk, "updatedAt": iso_milliseconds(run.updatedAt)}
        for run in m.ValidationRun.objects.filter(projectId=project)
        .only("id", "updatedAt")
        .order_by("pk")
    ]
    digest = bound_hash(
        {
            "project": iso_milliseconds(project.updatedAt),
            "docs": [
                {
                    "id": doc.pk,
                    "revision": doc.revision,
                    "grants": sorted(f"{g.pk}:{g.revision}" for g in grants[doc.pk]),
                }
                for doc in docs
            ],
            "runs": runs,
        }
    )
    retain = [doc.pk for doc in docs if doc.visibility == "public" and grants[doc.pk]]
    return {
        "projectId": project_id,
        "expectedRevision": epoch_milliseconds(project.updatedAt),
        "impactToken": digest,
        "affectedReuseProjectIds": list(
            m.ResearchMemoryUsage.objects.filter(
                userId=owner, documentId__in=[doc.pk for doc in docs]
            )
            .values_list("targetProjectId", flat=True)
            .distinct()
        ),
        "runCount": len(runs),
        "retainPublicDocumentIds": retain,
        "privateDocumentIds": [doc.pk for doc in docs if doc.visibility == "private"],
        "purgeDocumentIds": [doc.pk for doc in docs if doc.pk not in retain],
        "notice": "Deleting retains shared public material by default; private and unshared copies are removed. "
        + NOTICE,
    }


def delete_project(owner, body):
    key = identifier(body.get("projectId"))

    def write():
        require(
            body.get("confirmed") is True
            and body.get("mode") in ("retain_shared_public", "purge")
        )
        preview = project_impact(owner, key)
        revision(preview["expectedRevision"], body["expectedRevision"])
        require(
            body.get("impactToken") == preview["impactToken"], "IMPACT_CHANGED", 409
        )
        runs = list(
            m.ValidationRun.objects.filter(projectId_id=key).values_list(
                "pk", flat=True
            )
        )
        purge_responses(owner, runs)
        purge_project_operations(owner, [key])
        docs = list(
            m.ResearchDocument.objects.filter(
                userId=owner, originProjectId=key, deletedAt=None
            )
        )
        for doc in docs:
            if not m.ResearchDocument.objects.filter(
                pk=doc.pk, deletedAt=None
            ).exists():
                continue
            if (
                body["mode"] == "retain_shared_public"
                and doc.pk in preview["retainPublicDocumentIds"]
            ):
                m.ResearchDocument.objects.filter(pk=doc.pk).update(
                    originProjectId=None,
                    revision=F("revision") + 1,
                    updatedAt=timezone.now(),
                )
            else:
                purge_document(owner, doc.pk)
        m.ResearchGroupMembership.objects.filter(userId=owner, projectId=key).delete()
        links = m.ResearchEvidenceLink.objects.filter(projectId=key)
        if body["mode"] == "retain_shared_public":
            # Retained reports still need their immutable source-version lineage
            # after the original evidence rows cascade with the deleted project.
            links = links.exclude(
                versionId__documentId__userId=owner,
                versionId__documentId__visibility="public",
                versionId__documentId__deletedAt__isnull=True,
            )
        links.delete()
        for model in SUPPLEMENTAL:
            model.objects.filter(runId__in=runs).delete()
        m.ResearchMemoryUsage.objects.filter(userId=owner, targetProjectId=key).update(
            rationale="Target project deleted; historical reuse link retained without interpretation"
        )
        audit(owner, "project_deleted", key, {"mode": body["mode"]})
        m.Project.objects.filter(pk=key, userId_id=owner).delete()
        return {"ok": True, "projectId": key, "mode": body["mode"]}

    return mutation(owner, f"project:{key}:delete", body, write)
