"""Current material authorization; a saved snapshot is never itself a grant."""

import json

from django.db.models import Q

from need2code.core.models import (
    Project,
    ResearchDocument,
    ResearchDocumentVersion,
    ResearchEvidence,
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


def _memory_version(item):
    metadata = item.get("metadata") or {}
    if not isinstance(metadata, dict):
        raise ResearchError("CORRUPT_EVIDENCE", 409)
    memory = metadata.get("memory") or {}
    if not isinstance(memory, dict):
        raise ResearchError("CORRUPT_EVIDENCE", 409)
    version = memory.get("versionId")
    if version is not None and (not isinstance(version, str) or not version):
        raise ResearchError("CORRUPT_EVIDENCE", 409)
    return version


def authorized_versions(owner_id, project_id, version_ids, *, read_guard=None):
    """Authorize the whole dependency graph in batches, including derived reports."""
    documents = accessible_documents(owner_id, project_id)
    pending = set(version_ids)
    versions = {}
    dependencies: dict[str, set[str]] = {}
    evidence_versions: dict[str, set[str]] = {}
    while pending:
        selected = ResearchDocumentVersion.objects.filter(
            pk__in=pending, documentId__in=documents
        ).select_related("documentId")
        if read_guard is not None:
            read_guard(selected)
        found = {version.pk: version for version in selected}
        if set(found) != pending:
            raise ResearchError("MEMORY_ACCESS_REVOKED", 403)
        versions.update(found)
        conclusions = {}
        for version_id, version in found.items():
            dependencies[version_id] = set()
            if version.documentId.kind != "conclusion":
                continue
            try:
                data = json.loads(version.data)
            except (TypeError, ValueError):
                raise ResearchError("MEMORY_ACCESS_REVOKED", 403) from None
            ids = data.get("evidenceIds") if isinstance(data, dict) else None
            if not isinstance(ids, list) or any(
                not isinstance(key, str) or not key for key in ids
            ):
                raise ResearchError("MEMORY_ACCESS_REVOKED", 403)
            conclusions[version_id] = set(ids)
        missing = set().union(*conclusions.values()) - evidence_versions.keys()
        if missing:
            selected_originals = ResearchEvidence.objects.filter(
                pk__in=missing
            ).select_related("runId__projectId")
            if read_guard is not None:
                read_guard(selected_originals)
            originals = {row.pk: row for row in selected_originals}
            links = {
                link.evidenceId: link
                for link in ResearchEvidenceLink.objects.filter(evidenceId__in=missing)
            }
            for evidence_id in missing:
                original = originals.get(evidence_id)
                link = links.get(evidence_id)
                # Deleting an origin project can explicitly retain shared public
                # documents and their scalar provenance links. The linked version
                # still has to pass the same owner and current-grant checks below.
                if original is None:
                    if link is None:
                        raise ResearchError("MEMORY_ACCESS_REVOKED", 403)
                    evidence_versions[evidence_id] = {link.versionId_id}
                    continue
                if original.runId.projectId.userId_id != owner_id:
                    raise ResearchError("MEMORY_ACCESS_REVOKED", 403)
                try:
                    item = json.loads(original.data)
                except (TypeError, ValueError):
                    raise ResearchError("CORRUPT_EVIDENCE", 409) from None
                if not isinstance(item, dict) or item.get("purged"):
                    raise ResearchError("MEMORY_ACCESS_REVOKED", 403)
                reference = _memory_version(item)
                references = {reference} if reference else set()
                if link:
                    if link.projectId != original.runId.projectId_id:
                        raise ResearchError("MEMORY_ACCESS_REVOKED", 403)
                    references.add(link.versionId_id)
                # Historical unlinked originals remain local to their project.
                # Sharing their derived conclusion cannot grant source access.
                if not references and original.runId.projectId_id != project_id:
                    raise ResearchError("MEMORY_ACCESS_REVOKED", 403)
                evidence_versions[evidence_id] = references
        pending = set()
        for version_id, ids in conclusions.items():
            for evidence_id in ids:
                dependencies[version_id].update(evidence_versions[evidence_id])
            pending.update(dependencies[version_id] - versions.keys())

    # A malformed conclusion chain must not authorize itself. Iterative
    # topological removal handles cycles and long/shared dependency graphs.
    parents: dict[str, set[str]] = {key: set() for key in dependencies}
    remaining = {key: len(values) for key, values in dependencies.items()}
    for key, values in dependencies.items():
        for child in values:
            parents[child].add(key)
    ready = [key for key, count in remaining.items() if not count]
    checked = 0
    while ready:
        checked += 1
        for parent in parents[ready.pop()]:
            remaining[parent] -= 1
            if not remaining[parent]:
                ready.append(parent)
    if checked != len(dependencies):
        raise ResearchError("MEMORY_ACCESS_REVOKED", 403)
    return versions


def authorize_version(owner_id, project_id, version_id):
    return authorized_versions(owner_id, project_id, {version_id})[version_id]


def authorize_evidence(owner_id, project_id, evidence, *, read_guard=None):
    versions = set()
    ids = []
    for item in evidence:
        if not isinstance(item, dict):
            raise ResearchError("CORRUPT_EVIDENCE", 409)
        version = _memory_version(item)
        if version:
            versions.add(version)
        if item.get("id"):
            ids.append(item["id"])
    versions.update(
        ResearchEvidenceLink.objects.filter(evidenceId__in=ids).values_list(
            "versionId_id", flat=True
        )
    )
    if versions:
        authorized_versions(owner_id, project_id, versions, read_guard=read_guard)
