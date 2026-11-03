"""Current material authorization; a saved snapshot is never itself a grant."""

from django.db.models import Q

from need2code.core.models import (
    Project,
    ResearchDocument,
    ResearchDocumentVersion,
    ResearchEvidenceLink,
    ResearchGroupMembership,
    ResearchMemoryGrant,
)

from .persistence import ResearchError


def accessible_documents(owner_id, project_id):
    if not Project.objects.filter(pk=project_id, userId_id=owner_id).exists():
        raise ResearchError("NOT_FOUND", 404)
    member = ResearchGroupMembership.objects.filter(
        userId=owner_id, projectId=project_id
    ).first()
    access = Q(originProjectId=project_id)
    if member and member.groupId:
        grants = ResearchMemoryGrant.objects.filter(
            userId=owner_id,
            groupId_id=member.groupId,
            groupId__userId=owner_id,
            revokedAt__isnull=True,
        ).filter(Q(documentId__visibility="public") | Q(explicitPrivate=True))
        access |= Q(pk__in=grants.values("documentId_id"))
    return ResearchDocument.objects.filter(
        access, userId=owner_id, deletedAt__isnull=True
    )


def authorize_version(owner_id, project_id, version_id):
    version = ResearchDocumentVersion.objects.filter(
        pk=version_id, documentId__in=accessible_documents(owner_id, project_id)
    ).first()
    if version is None:
        raise ResearchError("MEMORY_ACCESS_REVOKED", 403)
    return version


def authorize_evidence(owner_id, project_id, evidence):
    versions = set()
    ids = []
    for item in evidence:
        if not isinstance(item, dict):
            raise ResearchError("CORRUPT_EVIDENCE", 409)
        metadata = item.get("metadata") or {}
        memory = metadata.get("memory") or {}
        if memory.get("versionId"):
            versions.add(memory["versionId"])
        if item.get("id"):
            ids.append(item["id"])
    versions.update(
        ResearchEvidenceLink.objects.filter(evidenceId__in=ids).values_list(
            "versionId_id", flat=True
        )
    )
    for version in sorted(versions):
        authorize_version(owner_id, project_id, version)
