import json

import pytest
from django.db import transaction
from django.utils import timezone

from need2code.compat import iso_milliseconds
from need2code.core import models as m
from need2code.research import evidence, legacy_materials
from need2code.research.identity import stringify


@pytest.mark.django_db(transaction=True)
@pytest.mark.parametrize("deleted", [False, True])
def test_changed_original_reopens_affected_scope_and_retains_history(deleted):
    owner = m.User.objects.create(email="retirement@example.test")
    project = m.Project.objects.create(userId=owner, title="Source changes")
    run = m.ValidationRun.objects.create(
        projectId=project, engineVersion=3, objective="Source changes"
    )
    item = {
        "sourceId": "hackernews",
        "externalId": "original-1",
        "url": "https://news.ycombinator.com/item?id=1",
        "kind": "comment",
        "text": "Original source statement.",
        "language": "en",
        "completeness": "full",
        "retrievedAt": iso_milliseconds(timezone.now()),
        "metadata": {},
    }
    with transaction.atomic():
        evidence.store(run, 1, [item], ["h1"])
    old = m.ResearchEvidence.objects.get(runId=run)
    original_hash = old.contentHash
    original_version = m.ResearchEvidenceLink.objects.get(evidenceId=old.pk).versionId
    for hypothesis, material in [("h1", old.pk), ("h2", "unrelated")]:
        m.ResearchClaimV3.objects.create(
            runId=run.pk,
            revision=1,
            hypothesisId=hypothesis,
            language="en",
            semanticKey=hypothesis,
            statement="Frozen claim",
            data=stringify({"evidenceIds": [material]}),
        )
        m.ResearchGapV3.objects.create(
            runId=run.pk,
            revision=1,
            gapKey=hypothesis,
            hypothesisId=hypothesis,
            kind="direct_feedback",
            language="en",
            status="closed",
            data=stringify({"status": "closed", "limitation": "Prior interpretation"}),
        )
    m.ResearchProcessedEvidenceV3.objects.create(
        runId=run.pk, revision=1, evidenceId=old.pk
    )
    replacement = (
        []
        if deleted
        else [{**item, "text": "The source author edited this original statement."}]
    )
    changes = (
        [
            {
                "externalId": item["externalId"],
                "deleted": True,
                "observedAt": iso_milliseconds(timezone.now()),
            }
        ]
        if deleted
        else []
    )
    with transaction.atomic():
        legacy_materials.retire_changed(run, 1, item["sourceId"], replacement, changes)
        evidence.store(run, 1, replacement, ["h1"])
    old.refresh_from_db()
    assert old.contentHash == original_hash
    assert json.loads(old.data)["text"] == item["text"]
    assert (
        json.loads(old.data)["metadata"]["deleted" if deleted else "superseded"] is True
    )
    assert not m.ResearchClaimV3.objects.filter(
        runId=run.pk, hypothesisId="h1"
    ).exists()
    assert m.ResearchClaimV3.objects.filter(runId=run.pk, hypothesisId="h2").exists()
    gap = m.ResearchGapV3.objects.get(runId=run.pk, hypothesisId="h1")
    assert gap.status == "open" and "limitation" not in json.loads(gap.data)
    assert (
        m.ResearchGapV3.objects.get(runId=run.pk, hypothesisId="h2").status == "closed"
    )
    assert not m.ResearchProcessedEvidenceV3.objects.filter(runId=run.pk).exists()
    original_version.refresh_from_db()
    assert json.loads(original_version.data)["text"] == item["text"]
    assert (
        m.ResearchDocumentVersion.objects.filter(
            documentId=original_version.documentId
        ).count()
        == 2
    )
