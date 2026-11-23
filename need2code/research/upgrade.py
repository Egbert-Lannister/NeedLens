"""Start a new v3 research from historical material; never change the old run."""

import json

from django.db import transaction
from django.db.models import F

from need2code.core.models import (
    ResearchEvidence,
    ResearchEvidenceLink,
    ResearchMemoryOperation,
    ResearchRevisionV3,
    ResearchSnapshot,
    ValidationRun,
)

from . import intake, memory, reads
from .access import authorize_evidence
from .identity import bound_hash, stringify
from .persistence import ResearchError


def create(owner, project_id, run_id, body):
    key, revision = body.get("idempotencyKey"), body.get("expectedRevision")
    if (
        not isinstance(key, str)
        or not 8 <= len(key.encode("utf-16-le", "surrogatepass")) // 2 <= 160
        or type(revision) is not int
        or revision < 0
        or set(body) != {"idempotencyKey", "expectedRevision"}
    ):
        raise ResearchError("INVALID_INPUT", 400)
    with transaction.atomic():
        # Acquire SQLite's write lock before reading the source or receipt.
        # A read-first transaction cannot wait for a competing writer when
        # intake later promotes it to a write, even for an idempotent request.
        ValidationRun.objects.filter(
            pk=run_id, projectId_id=project_id, projectId__userId_id=owner
        ).update(status=F("status"))
        old = reads.owned_run(owner, project_id, run_id)
        if old.engineVersion == 3:
            raise ResearchError("ALREADY_V3", 400)
        previous = json.loads(old.researchState or "{}")
        if previous.get("revision", 0) != revision:
            raise ResearchError("STALE_RESEARCH")
        if old.status not in ("completed", "awaiting_approval"):
            raise ResearchError("LEGACY_REPORT_REQUIRED")
        prior = ResearchMemoryOperation.objects.filter(
            userId=owner, scope=f"research-upgrade:{run_id}", key=key
        ).first()
        if prior:
            if prior.requestHash != bound_hash(body):
                raise ResearchError("IDEMPOTENCY_CONFLICT")
            return json.loads(prior.result)["runId"]
        materials = list(ResearchEvidence.objects.filter(runId=old, revision=revision))
        authorize_evidence(
            owner, project_id, [reads.evidence_data(row) for row in materials]
        )
        new_id = intake.create(
            owner,
            project_id,
            {
                "idempotencyKey": "upgrade:" + bound_hash([run_id, key]),
                "objective": old.objective,
                "input_kind": previous.get("inputKind", "idea"),
                **({"markets": previous["markets"]} if previous.get("markets") else {}),
                "source_ids": previous.get("sourceIds", []),
            },
        )
        for row in materials:
            copied = ResearchEvidence.objects.create(
                runId_id=new_id,
                revision=1,
                dedupeKey=row.dedupeKey,
                contentHash=row.contentHash,
                independentKey=row.independentKey,
                sourceId=row.sourceId,
                kind=row.kind,
                url=row.url,
                data=row.data,
                hypothesisIds="[]",
                createdAt=row.createdAt,
            )
            link = ResearchEvidenceLink.objects.filter(evidenceId=row.pk).first()
            if link:
                ResearchEvidenceLink.objects.create(
                    evidenceId=copied.pk,
                    versionId_id=link.versionId_id,
                    projectId=project_id,
                )
            else:
                memory.save_version(owner, project_id, json.loads(row.data), copied.pk)
        snapshot = (
            ResearchSnapshot.objects.filter(runId=old).order_by("-revision").first()
        )
        ResearchRevisionV3.objects.filter(runId=new_id, revision=1).update(
            kind="engine_upgrade",
            baseSnapshotId=snapshot.pk if snapshot else None,
            data=stringify(
                {
                    "originRunId": run_id,
                    "originEngine": old.engineVersion,
                    "baseline": "Original run, hashes and conclusions preserved; the new plan requires approval and independent re-evaluation",
                }
            ),
        )
        ResearchMemoryOperation.objects.create(
            userId=owner,
            scope=f"research-upgrade:{run_id}",
            key=key,
            requestHash=bound_hash(body),
            result=stringify({"runId": new_id}),
        )
        return new_id
