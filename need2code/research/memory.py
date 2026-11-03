"""Versioned, owner-scoped research memory; all mutations share one write fence."""

import json
import re
import unicodedata
from urllib.parse import urlsplit

from django.db import connection, transaction
from django.db.models import F
from django.utils import timezone

from need2code.compat import iso_milliseconds, utf16_length
from need2code.core.http import row_data
from need2code.core.models import (
    Project,
    ResearchDocument,
    ResearchDocumentVersion,
    ResearchEvidence,
    ResearchEvidenceLink,
    ResearchGroupMembership,
    ResearchMemoryAudit,
    ResearchMemoryGrant,
    ResearchMemoryOperation,
    ResearchMemoryUsage,
    ResearchPreference,
    ResearchProjectGroup,
    User,
)

from .access import accessible_documents, authorize_version
from .identity import UNDEFINED, bound_hash, stringify, text_hash
from .persistence import ResearchError


def require(value, code="MEMORY_INVALID_INPUT", status=400):
    if not value:
        raise ResearchError(code, status)


def identifier(value):
    require(isinstance(value, str) and 1 <= utf16_length(value) <= 200)
    return value


def text(value, limit):
    require(isinstance(value, str) and value.strip() and utf16_length(value) <= limit)
    return value.strip()


def owned_project(owner, key):
    result = Project.objects.filter(pk=identifier(key), userId_id=owner).first()
    require(result is not None, "NOT_FOUND", 404)
    return result


def owned_group(owner, key):
    result = ResearchProjectGroup.objects.filter(
        pk=identifier(key), userId=owner
    ).first()
    require(result is not None, "NOT_FOUND", 404)
    return result


def owned_document(owner, key):
    result = ResearchDocument.objects.filter(
        pk=identifier(key), userId=owner, deletedAt=None
    ).first()
    require(result is not None, "NOT_FOUND", 404)
    return result


def revision(actual, expected):
    require(actual == expected, "REVISION_CONFLICT", 409)


def audit(owner, action, target, data=None):
    ResearchMemoryAudit.objects.create(
        userId=owner, action=action, targetId=target, data=stringify(data or {})
    )


def mutation(owner, scope, body, operation):
    require(type(body.get("expectedRevision")) is int and body["expectedRevision"] >= 0)
    key = body.get("idempotencyKey")
    require(isinstance(key, str) and 8 <= utf16_length(key) <= 200)
    digest = bound_hash(body)
    with transaction.atomic():
        # Acquire SQLite's writer lock before any authorization/version reads.
        require(
            User.objects.filter(pk=owner).update(email=F("email")) == 1,
            "UNAUTHORIZED",
            401,
        )
        prior = ResearchMemoryOperation.objects.filter(
            userId=owner, scope=scope, key=key
        ).first()
        if prior:
            require(prior.requestHash == digest, "IDEMPOTENCY_CONFLICT", 409)
            return json.loads(prior.result)
        result = operation()
        ResearchMemoryOperation.objects.create(
            userId=owner,
            scope=scope,
            key=key,
            requestHash=digest,
            result=stringify(result),
        )
        return result


def list_groups(owner):
    members = list(ResearchGroupMembership.objects.filter(userId=owner))
    return [
        {
            **row_data(group),
            "projectIds": [m.projectId for m in members if m.groupId == group.pk],
        }
        for group in ResearchProjectGroup.objects.filter(userId=owner).order_by(
            "createdAt"
        )
    ]


def group_name(owner, body, group_id=None):
    def write():
        name = text(body.get("name"), 120)
        if group_id:
            group = owned_group(owner, group_id)
            revision(group.revision, body["expectedRevision"])
            group.name, group.revision, group.updatedAt = (
                name,
                group.revision + 1,
                timezone.now(),
            )
            group.save(update_fields=["name", "revision", "updatedAt"])
        else:
            revision(0, body["expectedRevision"])
            group = ResearchProjectGroup.objects.create(userId=owner, name=name)
            audit(owner, "group_created", group.pk)
        return row_data(group)

    return mutation(
        owner, f"group:{group_id}:rename" if group_id else "groups:create", body, write
    )


def preview_move(owner, project_id, group_id):
    owned_project(owner, project_id)
    if group_id is not None:
        owned_group(owner, group_id)
    member = ResearchGroupMembership.objects.filter(
        projectId=project_id, userId=owner
    ).first()
    docs = ResearchDocument.objects.filter(
        userId=owner, originProjectId=project_id, deletedAt=None
    )
    revoked = (
        ResearchMemoryGrant.objects.filter(
            userId=owner,
            groupId_id=group_id,
            revokedAt__isnull=False,
            documentId__in=docs.filter(visibility="public"),
        ).count()
        if group_id
        else 0
    )
    return {
        "projectId": project_id,
        "fromGroupId": member.groupId if member else None,
        "toGroupId": group_id,
        "expectedRevision": member.revision if member else 0,
        "publicDocumentsToShare": docs.filter(visibility="public").count() - revoked
        if group_id
        else 0,
        "previouslyRevokedNotRestored": revoked,
        "privateDocumentsNotShared": docs.filter(visibility="private").count(),
        "receivingProjectIds": list(
            ResearchGroupMembership.objects.filter(userId=owner, groupId=group_id)
            .exclude(projectId=project_id)
            .values_list("projectId", flat=True)
        )
        if group_id
        else [],
        "notice": "Moving or leaving revokes grants in the previous group. Private materials require per-material consent. Rejoining never restores revoked grants.",
    }


def move(owner, body):
    project_id, group_id = identifier(body.get("projectId")), body.get("groupId")
    require("groupId" in body)

    def write():
        owned_project(owner, project_id)
        if group_id is not None:
            owned_group(owner, group_id)
        member = ResearchGroupMembership.objects.filter(
            projectId=project_id, userId=owner
        ).first()
        revision(member.revision if member else 0, body["expectedRevision"])
        previous = member.groupId if member else None
        now = timezone.now()
        if previous and previous != group_id:
            ResearchMemoryGrant.objects.filter(
                userId=owner,
                groupId_id=previous,
                documentId__originProjectId=project_id,
                revokedAt=None,
            ).update(revokedAt=now, revision=F("revision") + 1, updatedAt=now)
        if member:
            member.groupId, member.revision, member.updatedAt = (
                group_id,
                member.revision + 1,
                now,
            )
            member.save(update_fields=["groupId", "revision", "updatedAt"])
        else:
            member = ResearchGroupMembership.objects.create(
                userId=owner, projectId=project_id, groupId=group_id
            )
        if group_id:
            for doc in ResearchDocument.objects.filter(
                userId=owner,
                originProjectId=project_id,
                visibility="public",
                deletedAt=None,
            ):
                ResearchMemoryGrant.objects.get_or_create(
                    documentId=doc, groupId_id=group_id, defaults={"userId": owner}
                )
        audit(
            owner,
            "membership_changed",
            project_id,
            {"fromGroupId": previous, "toGroupId": group_id},
        )
        return row_data(member)

    return mutation(owner, f"membership:{project_id}", body, write)


def preview_revoke(owner, document_id, group_id=None):
    doc = owned_document(owner, document_id)
    grants = ResearchMemoryGrant.objects.filter(
        userId=owner, documentId=doc, revokedAt=None
    )
    if group_id:
        owned_group(owner, group_id)
        grants = grants.filter(groupId_id=group_id)
    return {
        "documentId": doc.pk,
        "expectedRevision": doc.revision,
        "groupIds": list(grants.values_list("groupId_id", flat=True)),
        "usedBy": list(
            ResearchMemoryUsage.objects.filter(userId=owner, documentId=doc.pk).values(
                "targetProjectId", "runId"
            )
        ),
        "notice": "Revocation stops reuse; permanent purge removes stored source text and invalidates dependent reports. Earlier exports and backups remain outside this operation.",
    }


def share_or_revoke(owner, body):
    key, action = identifier(body.get("documentId")), body["action"]
    require(action in ("share", "revoke"))

    def write():
        doc = owned_document(owner, key)
        revision(doc.revision, body["expectedRevision"])
        now = timezone.now()
        group_id = body.get("groupId")
        result = {"documentId": key, "revision": doc.revision + 1}
        if action == "share":
            group = owned_group(owner, group_id)
            require(type(body.get("allowPrivate")) is bool)
            require(
                doc.visibility != "private" or body["allowPrivate"],
                "PRIVATE_CONSENT_REQUIRED",
                403,
            )
            grant, created = ResearchMemoryGrant.objects.get_or_create(
                documentId=doc,
                groupId=group,
                defaults={
                    "userId": owner,
                    "explicitPrivate": doc.visibility == "private",
                },
            )
            if not created:
                grant.revokedAt, grant.explicitPrivate = (
                    None,
                    doc.visibility == "private",
                )
                grant.revision, grant.updatedAt = grant.revision + 1, now
                grant.save(
                    update_fields=[
                        "revokedAt",
                        "explicitPrivate",
                        "revision",
                        "updatedAt",
                    ]
                )
            result["grantId"] = grant.pk
            audit(
                owner,
                "material_shared",
                key,
                {"groupId": group_id, "privateConsent": doc.visibility == "private"},
            )
        else:
            grants = ResearchMemoryGrant.objects.filter(
                userId=owner, documentId=doc, revokedAt=None
            )
            if group_id is not None:
                owned_group(owner, group_id)
                grants = grants.filter(groupId_id=group_id)
            grants.update(revokedAt=now, revision=F("revision") + 1, updatedAt=now)
            audit(owner, "sharing_revoked", key, {"groupId": group_id or "all"})
        ResearchDocument.objects.filter(pk=key).update(
            revision=F("revision") + 1, updatedAt=now
        )
        return result

    return mutation(owner, f"document:{key}:{action}", body, write)


def preference(owner, body):
    def write():
        group = owned_group(owner, body.get("groupId"))
        require(body.get("confirmed") is True, "PRIVATE_CONSENT_REQUIRED", 403)
        require(
            body.get("kind") in ("research_preference", "trusted_source", "exclusion")
        )
        require("revoke" not in body or type(body["revoke"]) is bool)
        value = text(body.get("text"), 4000)
        prior = None
        if body.get("id"):
            prior = ResearchPreference.objects.filter(
                pk=identifier(body["id"]), userId=owner, groupId=group.pk
            ).first()
            require(prior is not None, "NOT_FOUND", 404)
        revision(prior.revision if prior else 0, body["expectedRevision"])
        now = timezone.now()
        fields = {
            "text": value,
            "kind": body["kind"],
            "confirmedAt": now,
            "revokedAt": now if body.get("revoke") else None,
            "updatedAt": now,
        }
        if prior:
            ResearchPreference.objects.filter(pk=prior.pk).update(
                **fields, revision=F("revision") + 1
            )
            prior.refresh_from_db()
        else:
            prior = ResearchPreference.objects.create(
                userId=owner, groupId=group.pk, **fields
            )
        audit(
            owner,
            "preference_revoked" if body.get("revoke") else "preference_confirmed",
            prior.pk,
            {"groupId": group.pk},
        )
        return row_data(prior)

    return mutation(owner, f"preference:{body.get('id') or 'new'}", body, write)


def list_memory(owner, project_id):
    with transaction.atomic():
        documents = accessible_documents(owner, project_id).order_by("-updatedAt")
        member = ResearchGroupMembership.objects.filter(
            userId=owner, projectId=project_id
        ).first()
        return {
            "documents": [
                {
                    **row_data(doc),
                    "versions": [
                        {
                            "id": v.pk,
                            "createdAt": iso_milliseconds(v.createdAt),
                            "contentHash": v.contentHash,
                        }
                        for v in ResearchDocumentVersion.objects.filter(documentId=doc)
                        .only("id", "createdAt", "contentHash")
                        .order_by("-createdAt")
                    ],
                    "grants": [
                        row_data(g)
                        for g in ResearchMemoryGrant.objects.filter(
                            documentId=doc, userId=owner
                        )
                    ],
                }
                for doc in documents
            ],
            "membership": row_data(member) if member else None,
            "preferences": [
                row_data(p)
                for p in ResearchPreference.objects.filter(
                    userId=owner, groupId=member.groupId
                ).order_by("createdAt")
            ]
            if member and member.groupId
            else [],
        }


def read_version(owner, project_id, version_id):
    with transaction.atomic():
        version = authorize_version(owner, project_id, identifier(version_id))
        return {
            "id": version.pk,
            "documentId": version.documentId_id,
            "kind": version.documentId.kind,
            "data": json.loads(version.data),
            "createdAt": row_data(version)["createdAt"],
        }


def content_hash(evidence):
    fields = {
        key: evidence.get(key, UNDEFINED)
        for key in ("text", "title", "author", "parentId", "publishedAt", "translation")
    }
    fields["deleted"] = evidence.get("metadata", {}).get("deleted") is True
    return bound_hash(fields)


def visibility(evidence):
    meta = evidence.get("metadata") or {}
    if (
        evidence.get("kind") in ("manual", "survey")
        or evidence.get("sourceId") == "manual"
        or meta.get("private") is True
        or meta.get("visibility") == "private"
    ):
        return "private"
    try:
        url = urlsplit(evidence.get("canonicalUrl") or evidence["url"])
        return (
            "public"
            if url.scheme in ("http", "https")
            and url.hostname
            and not meta.get("requiresPrivateAuthorization")
            else "private"
        )
    except ValueError:
        return "private"


def memory_tokens(value):
    # Script=Han ranges, including compatibility ideographs and supplementary planes.
    normalized = unicodedata.normalize("NFKC", value).lower()
    words = re.findall(
        r"[a-z0-9_]+|[\u2e80-\u2e99\u2e9b-\u2ef3\u2f00-\u2fd5\u3005\u3007\u3021-\u3029\u3038-\u303b\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufa6d\ufa70-\ufad9\U00020000-\U0002ee5d\U0002f800-\U0002fa1d\U00030000-\U000323af]+",
        normalized,
    )
    result = []
    for word in words:
        if re.fullmatch(r"[a-z0-9_]+", word):
            if len(word) > 1:
                result.append(word)
        else:
            result.extend(
                [word]
                if len(word) == 1
                else [word[i : i + 2] for i in range(len(word) - 1)]
            )
    return list(dict.fromkeys(result))


def save_conclusion(owner, project_id, snapshot):
    from .access import authorize_evidence

    require(connection.in_atomic_block, "MEMORY_WRITE_REQUIRES_TRANSACTION", 500)
    owned_project(owner, project_id)
    require(
        snapshot.runId.projectId_id == project_id and snapshot.approvedAt,
        "CONFIRMED_SNAPSHOT_REQUIRED",
        409,
    )
    records = json.loads(snapshot.evidence)
    authorize_evidence(owner, project_id, records)
    links = list(
        ResearchEvidenceLink.objects.filter(
            evidenceId__in=[item["id"] for item in records if item.get("id")]
        ).select_related("versionId__documentId")
    )
    private = (
        any(not item.get("id") or visibility(item) == "private" for item in records)
        or len(links) != len(records)
        or any(
            link.versionId.documentId.visibility != "public"
            or link.versionId.documentId.userId != owner
            for link in links
        )
    )
    require(
        not any(link.versionId.documentId.deletedAt for link in links),
        "MATERIAL_PURGED",
        409,
    )
    doc, _ = ResearchDocument.objects.get_or_create(
        userId=owner,
        originKey=f"conclusion:{snapshot.pk}",
        defaults={
            "originProjectId": project_id,
            "sourceUrl": "",
            "visibility": "private" if private else "public",
            "kind": "conclusion",
        },
    )
    require(doc.deletedAt is None, "MATERIAL_PURGED", 409)
    if private and doc.visibility == "public":
        doc.visibility, doc.revision = "private", doc.revision + 1
        ResearchMemoryGrant.objects.filter(
            documentId=doc, explicitPrivate=False, revokedAt=None
        ).update(revokedAt=timezone.now(), revision=F("revision") + 1)
        audit(owner, "derived_conclusion_reclassified_private", doc.pk)
    data = stringify(
        {
            "snapshotId": snapshot.pk,
            "originProjectId": project_id,
            "revision": snapshot.revision,
            "report": snapshot.report,
            "evaluation": json.loads(snapshot.evaluation),
            "evidenceIds": [item["id"] for item in records if item.get("id")],
            "notice": "Confirmed conclusion from a different question; must be re-evaluated before reuse.",
        }
    )
    version, _ = ResearchDocumentVersion.objects.get_or_create(
        documentId=doc, contentHash=text_hash(data), defaults={"data": data}
    )
    doc.currentVersionId, doc.updatedAt = version.pk, timezone.now()
    doc.save(update_fields=["currentVersionId", "visibility", "revision", "updatedAt"])
    member = ResearchGroupMembership.objects.filter(
        userId=owner, projectId=project_id
    ).first()
    if doc.visibility == "public" and member and member.groupId:
        owned_group(owner, member.groupId)
        ResearchMemoryGrant.objects.get_or_create(
            documentId=doc, groupId_id=member.groupId, defaults={"userId": owner}
        )
    return {"documentId": doc.pk, "versionId": version.pk}


def save_version(owner, project_id, evidence, evidence_id):
    """Only inside the same transaction as evidence insertion/backfill."""
    require(connection.in_atomic_block, "MEMORY_WRITE_REQUIRES_TRANSACTION", 500)
    owned_project(owner, project_id)
    require(
        evidence_id is None
        or ResearchEvidence.objects.filter(
            pk=evidence_id, runId__projectId_id=project_id
        ).exists(),
        "FORBIDDEN",
        403,
    )
    meta = evidence.get("metadata") or {}
    remembered = meta.get("memory") or {}
    digest = content_hash(evidence)
    if remembered.get("versionId"):
        version = authorize_version(owner, project_id, remembered["versionId"])
        require(
            content_hash(json.loads(version.data)) == digest, "VERSION_CONFLICT", 409
        )
        doc = version.documentId
    else:
        from .urls import canonical_url

        url = evidence.get("canonicalUrl") or evidence["url"]
        try:
            url = canonical_url(url, sort_query=False, strip_trailing=False)
        except ValueError:
            pass  # Private source identifiers need not be HTTP URLs.
        identity = text_hash(
            f"{project_id}\n{evidence['sourceId']}\n{evidence.get('externalId') or url}\n{evidence['kind']}"
        )
        doc, _ = ResearchDocument.objects.get_or_create(
            userId=owner,
            originKey=identity,
            defaults={
                "originProjectId": project_id,
                "sourceUrl": evidence["url"],
                "visibility": visibility(evidence),
            },
        )
        require(doc.deletedAt is None, "MATERIAL_PURGED", 409)
        if doc.visibility == "public" and visibility(evidence) == "private":
            doc.visibility, doc.revision = "private", doc.revision + 1
            ResearchMemoryGrant.objects.filter(
                documentId=doc, explicitPrivate=False, revokedAt=None
            ).update(revokedAt=timezone.now(), revision=F("revision") + 1)
            audit(owner, "material_reclassified_private", doc.pk)
        version, created = ResearchDocumentVersion.objects.get_or_create(
            documentId=doc,
            contentHash=digest,
            defaults={
                "data": stringify(
                    {
                        **evidence,
                        "metadata": {**meta, "memoryOriginProjectId": project_id},
                    }
                )
            },
        )
        if created:
            with connection.cursor() as cursor:
                cursor.execute(
                    'INSERT INTO "ResearchMemoryFts" (versionId, tokens) VALUES (%s, %s)',
                    [
                        version.pk,
                        " ".join(
                            memory_tokens(
                                (evidence.get("title") or "") + " " + evidence["text"]
                            )
                        ),
                    ],
                )
        if doc.currentVersionId != version.pk:
            doc.currentVersionId, doc.revision = version.pk, doc.revision + 1
        doc.updatedAt = timezone.now()
        doc.save(
            update_fields=["visibility", "revision", "currentVersionId", "updatedAt"]
        )
        member = ResearchGroupMembership.objects.filter(
            userId=owner, projectId=project_id
        ).first()
        if doc.visibility == "public" and member and member.groupId:
            owned_group(owner, member.groupId)
            ResearchMemoryGrant.objects.get_or_create(
                documentId=doc, groupId_id=member.groupId, defaults={"userId": owner}
            )
    if evidence_id is None:
        return {"documentId": doc.pk, "versionId": version.pk}
    link, _ = ResearchEvidenceLink.objects.get_or_create(
        evidenceId=evidence_id, defaults={"versionId": version, "projectId": project_id}
    )
    require(
        link.versionId_id == version.pk and link.projectId == project_id,
        "VERSION_CONFLICT",
        409,
    )
    return {"documentId": doc.pk, "versionId": version.pk}


def backfill(owner, body):
    project_id = identifier(body.get("projectId"))

    def accept():
        owned_project(owner, project_id)
        revision(0, body["expectedRevision"])
        return {"projectId": project_id, "accepted": True}

    mutation(owner, f"backfill:{project_id}", body, accept)
    added = 0
    keys = ResearchEvidence.objects.filter(runId__projectId_id=project_id).values_list(
        "pk", flat=True
    )
    for key in keys.iterator(chunk_size=100):
        with transaction.atomic():
            User.objects.filter(pk=owner).update(email=F("email"))
            owned_project(owner, project_id)
            row = ResearchEvidence.objects.get(pk=key, runId__projectId_id=project_id)
            evidence = json.loads(row.data)
            if (
                evidence.get("purged")
                or not evidence.get("text")
                or not evidence.get("sourceId")
                or ResearchEvidenceLink.objects.filter(evidenceId=key).exists()
            ):
                continue
            save_version(owner, project_id, evidence, key)
            added += 1
    return {"added": added}
