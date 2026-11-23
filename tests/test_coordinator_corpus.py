"""Complete authorized reads feed a bounded, source-audited coordinator view."""

import json
from datetime import timedelta

import pytest
from django.db import connection
from django.test.utils import CaptureQueriesContext
from django.utils import timezone
from test_agent_observation import (
    ORIGINAL,
    extract,
    material,
    review,
    reviewed_fixture,
)

from need2code.core import models as m
from need2code.research import (
    agent_observation,
    analysis,
    controller,
    evidence,
    evidence_corpus,
    investigation_priority,
)
from need2code.research.identity import stringify
from need2code.research.persistence import ResearchError

pytestmark = pytest.mark.django_db


def fillers(run, start, count):
    evidence.store(
        run,
        1,
        [
            {
                "sourceId": "manual",
                "kind": "search_snippet",
                "url": f"manual://corpus/discovery/{index}",
                "title": f"Discovery {index}",
                "text": f"Unreviewed discovery result {index}.",
                "language": "en",
                "method": "existing_project_import",
                "completeness": "snippet",
                "metadata": {},
            }
            for index in range(start, start + count)
        ],
        ["h1", "h2"],
    )


def late_opposition(*, many_claims=False):
    run, state, plan, first_id = reviewed_fixture(roles=("support",))
    fillers(run, 1, 79)
    between = m.ResearchClaimV3.objects.filter(runId=run.pk).latest(
        "createdAt"
    ).createdAt + timedelta(microseconds=1)
    late_id = material(run, text=ORIGINAL + " A later source.", marker="late")
    extract(run, state, roles=("oppose",))
    for row in analysis.claim_rows(run, state):
        claim = json.loads(row.data)
        if claim.get("evidenceIds") == [late_id]:
            review(run, state, row)
    if many_claims:
        # Invalid, unbound early records must not hide the valid late review.
        m.ResearchClaimV3.objects.bulk_create(
            [
                m.ResearchClaimV3(
                    runId=run.pk,
                    revision=1,
                    hypothesisId="h1",
                    language="en",
                    semanticKey=f"unbound-{index}",
                    statement="UNBOUND CLAIM MUST NOT LEAK",
                    data=stringify({"analysisWorkKey": f"missing-{index}"}),
                    createdAt=between,
                )
                for index in range(100)
            ]
        )
    fillers(run, 81, 30)
    base = timezone.now() - timedelta(days=2)
    for row in m.ResearchEvidence.objects.filter(runId=run):
        index = (
            0
            if row.pk == first_id
            else 80
            if row.pk == late_id
            else int(row.url.rsplit("/", 1)[1])
        )
        row.createdAt = base + timedelta(seconds=index)
        row.save(update_fields=["createdAt"])
    assert (
        list(
            m.ResearchEvidence.objects.filter(runId=run)
            .order_by("createdAt", "id")
            .values_list("id", flat=True)
        )[80]
        == late_id
    )
    return run, state, plan, first_id, late_id


def test_late_reviewed_counterevidence_changes_coordination_and_keeps_trace():
    run, state, _, _, late_id = late_opposition(many_claims=True)
    old = agent_observation.build(run, state)
    full = agent_observation.build(run, state, full_corpus=True)
    assert all(s["evidence_balance"] == "support_observed" for s in old["scopes"])
    assert full["protocol"] == "research-feedback-v2"
    assert full["coverage"] == "authorized_corpus_projection"
    assert not full["truncated"]
    assert all(s["evidence_balance"] == "support_and_oppose" for s in full["scopes"])
    assert all(
        {finding["role"] for finding in scope["findings"]} == {"support", "oppose"}
        for scope in full["scopes"]
    )
    assert "UNBOUND CLAIM" not in stringify(full)
    run.currentStage = "executing"
    run.save(update_fields=["currentStage"])
    choices = controller.candidates(run, state)
    legacy = investigation_priority.build(run, state, choices)
    current = investigation_priority.build(run, state, choices, full_corpus=True)
    assert any("counterevidence_gap" in row["reasons"] for row in legacy["assessments"])
    assert any(
        "unresolved_disagreement" in row["reasons"] for row in current["assessments"]
    )
    late_version = m.ResearchEvidenceLink.objects.get(evidenceId=late_id).versionId_id
    assert late_version in {row["versionId"] for row in current["dependencies"]}
    assert investigation_priority.build(run, state, choices) == legacy
    assert len(stringify(full).encode()) <= agent_observation.MAX_FEEDBACK_BYTES


def test_full_projection_reauthorizes_late_original_after_revocation():
    run, state, _, _, late_id = late_opposition()
    link = m.ResearchEvidenceLink.objects.select_related("versionId__documentId").get(
        evidenceId=late_id
    )
    document = link.versionId.documentId
    document.deletedAt = timezone.now()
    document.save(update_fields=["deletedAt"])
    with pytest.raises(ResearchError, match="MEMORY_ACCESS_REVOKED"):
        agent_observation.build(run, state, full_corpus=True)


def test_late_review_tampering_cannot_be_promoted_to_a_finding():
    run, state, _, _, late_id = late_opposition()
    for row in analysis.claim_rows(run, state):
        claim = json.loads(row.data)
        if claim.get("evidenceIds") == [late_id]:
            claim["quoteFidelity"]["inputHash"] = "f" * 64
            row.data = stringify(claim)
            row.save(update_fields=["data"])
    full = agent_observation.build(run, state, full_corpus=True)
    assert all(
        scope["evidence_balance"] == "support_observed" for scope in full["scopes"]
    )
    assert all(scope["invalid_claims"] == 1 for scope in full["scopes"])


def test_finding_capacity_preserves_late_opposition_and_support():
    run, state, _, _ = reviewed_fixture(roles=("support",))
    direct_id = None
    for index in range(3):
        added_id = material(
            run, text=ORIGINAL + f" Independent {index}.", marker=f"support-{index}"
        )
        if index == 2:
            direct_id = added_id
            row = m.ResearchEvidence.objects.get(pk=added_id)
            value = json.loads(row.data)
            value["metadata"]["directFeedbackVerified"] = True
            row.data = stringify(value)
            row.save(update_fields=["data"])
        extract(run, state, roles=("support",))
        for row in analysis.claim_rows(run, state):
            if "quoteFidelity" not in json.loads(row.data):
                review(run, state, row)
    material(run, text=ORIGINAL + " Final opposing source.", marker="opposition")
    extract(run, state, roles=("oppose",))
    for row in analysis.claim_rows(run, state):
        if "quoteFidelity" not in json.loads(row.data):
            review(run, state, row)
    full = agent_observation.build(run, state, full_corpus=True)
    assert full["truncation_reasons"] == ["findings"]
    direct_claims = {
        row.pk
        for row in analysis.claim_rows(run, state)
        if json.loads(row.data).get("evidenceIds") == [direct_id]
    }
    for scope in full["scopes"]:
        assert len(scope["findings"]) == 4
        assert {item["role"] for item in scope["findings"]} == {"support", "oppose"}
        assert scope["evidence_balance"] == "support_and_oppose"
        assert any(
            item["ref"].rsplit(":", 1)[0] in direct_claims for item in scope["findings"]
        )


def test_priority_retains_material_dependencies_after_its_old_256_limit():
    run, state, _, _ = reviewed_fixture(roles=("support",))
    fillers(run, 1, 300)
    latest = material(run, text=ORIGINAL + " Latest full original.", marker="after-300")
    row = m.ResearchEvidence.objects.get(pk=latest)
    row.createdAt = timezone.now() + timedelta(days=1)
    row.save(update_fields=["createdAt"])
    run.currentStage = "executing"
    run.save(update_fields=["currentStage"])
    choices = controller.candidates(run, state)
    old = investigation_priority.build(run, state, choices)
    full = investigation_priority.build(run, state, choices, full_corpus=True)
    version = m.ResearchEvidenceLink.objects.get(evidenceId=latest).versionId_id
    assert version not in {item["versionId"] for item in old["dependencies"]}
    assert version in {item["versionId"] for item in full["dependencies"]}


def test_corpus_limit_fails_before_hydrating_and_never_means_empty(monkeypatch):
    run, state, _, _ = reviewed_fixture(roles=("support",))
    monkeypatch.setattr(evidence_corpus, "MAX_CORPUS_ROWS", 0)
    with (
        CaptureQueriesContext(connection) as queries,
        pytest.raises(ResearchError, match="CONTEXT_CORPUS_LIMIT"),
    ):
        agent_observation.build(run, state, full_corpus=True)
    evidence_queries = [
        q["sql"] for q in queries if 'FROM "ResearchEvidence"' in q["sql"]
    ]
    assert evidence_queries and all("COUNT(" in sql.upper() for sql in evidence_queries)


def test_claim_limit_fails_explicitly_instead_of_hiding_late_reviews(monkeypatch):
    run, state, _, _ = reviewed_fixture(roles=("support",))
    monkeypatch.setattr(agent_observation, "MAX_CORPUS_CLAIMS", 1)
    with pytest.raises(ResearchError, match="AGENT_OBSERVATION_LIMIT"):
        agent_observation.build(run, state, full_corpus=True)
