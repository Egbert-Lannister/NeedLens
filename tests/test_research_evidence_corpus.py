"""Complete-corpus tools retain bounded pages, frozen reads and current authority."""

import base64
import copy
import json
import uuid
from datetime import timedelta

import pytest
from django.db import connection
from django.test.utils import CaptureQueriesContext
from django.utils import timezone
from test_agent_actions import add_material, create_run
from test_research_context_tools import invoke

from need2code.core import models as m
from need2code.harness.contracts import HarnessError
from need2code.research import context_tools, evidence_corpus, memory_deletion
from need2code.research.identity import bound_hash, stringify
from need2code.research.persistence import ResearchError

pytestmark = pytest.mark.django_db


@pytest.fixture
def corpus():
    run, state, _ = create_run("analyzing")
    first = add_material(run)
    row = m.ResearchEvidence.objects.get(pk=first)
    start = row.createdAt
    rows = []
    for number in range(1, 105):
        clone = copy.copy(row)
        clone.pk = uuid.uuid4().hex
        clone.dedupeKey = uuid.uuid4().hex
        clone.createdAt = start + timedelta(seconds=number)
        clone.data = stringify(
            {
                **json.loads(row.data),
                "text": f"Original {number}. "
                + (
                    "Critical counterevidence: customers declined the paid plan."
                    if number == 80
                    else "Routine source observation."
                ),
            }
        )
        rows.append(clone)
    m.ResearchEvidence.objects.bulk_create(rows)
    return run, state, first, rows[79].pk


def full(corpus):
    return context_tools.freeze_full_scope(corpus[0], corpus[1])


def test_late_counterevidence_is_searchable_and_readable_from_full_corpus(corpus):
    scope = full(corpus)
    assert scope["protocol"] == "research-context-v2"
    assert scope["corpus"]["active_count"] == 105
    assert not scope["truncated"]
    found = invoke(scope, "research_find_evidence", {"query": "COUNTEREVIDENCE"})
    assert found["coverage"] == "frozen_authorized_corpus"
    assert found["matched_count"] == 1 and found["next_cursor"] is None
    assert found["evidence"][0]["evidence_id"] == corpus[3]
    read = invoke(scope, "research_read_evidence", {"evidence_id": corpus[3]})
    assert "customers declined the paid plan" in read["text"]
    assert read["snapshot_hash"] == found["evidence"][0]["snapshot_hash"]
    assert all("text" not in entry for entry in scope["evidence"])


def test_pagination_visits_every_original_once_and_is_bound_to_query_and_scope(corpus):
    scope = full(corpus)
    cursor = None
    ids = []
    while True:
        page = invoke(scope, "research_find_evidence", {"cursor": cursor})
        assert len(stringify(page).encode("utf-8")) <= context_tools.MAX_RESULT_BYTES
        assert page["matched_count"] == 105
        ids.extend(item["evidence_id"] for item in page["evidence"])
        cursor = page["next_cursor"]
        if cursor is None:
            assert not page["truncated"]
            break
        if len(ids) == 8:
            with pytest.raises(ResearchError, match="CONTEXT_INVALID_CURSOR"):
                invoke(
                    scope,
                    "research_find_evidence",
                    {"query": "different", "cursor": cursor},
                )
    assert len(ids) == len(set(ids)) == 105
    assert ids == [item["id"] for item in scope["evidence"]]


@pytest.mark.parametrize(
    "change", ["text", "hypotheses", "delete", "exclude", "linked_version"]
)
def test_changes_after_first_window_invalidate_historical_reads(corpus, change):
    run, state, _, late = corpus
    if change == "linked_version":
        link = m.ResearchEvidenceLink.objects.get(evidenceId=corpus[2])
        m.ResearchEvidenceLink.objects.create(
            versionId=link.versionId, evidenceId=late, projectId=run.projectId_id
        )
    scope = full(corpus)
    row = m.ResearchEvidence.objects.get(pk=late)
    if change == "delete":
        row.delete()
    elif change == "linked_version":
        reference = m.ResearchEvidenceLink.objects.get(evidenceId=late).versionId_id
        m.ResearchDocumentVersion.objects.filter(pk=reference).update(
            data='{"text":"changed"}'
        )
    elif change == "hypotheses":
        row.hypothesisIds = '["h2"]'
        row.save(update_fields=["hypothesisIds"])
    else:
        data = json.loads(row.data)
        if change == "text":
            data["text"] = "Changed counterevidence"
        else:
            data["metadata"]["excluded"] = True
        row.data = stringify(data)
        row.save(update_fields=["data"])
    with pytest.raises(ResearchError, match="CONTEXT_EVIDENCE_CHANGED"):
        context_tools.authorize_scope(run, state, scope)
    with pytest.raises(ResearchError, match="CONTEXT_EVIDENCE_CHANGED"):
        invoke(scope, "research_list_skills")


def test_trailing_hypothesis_extension_matches_only_the_frozen_prefix():
    item = {"id": "e", "text": "same prose", "hypothesisIds": ["H1", "H2"]}
    frozen = bound_hash({**item, "hypothesisIds": ["H1"]})
    assert evidence_corpus.matches_frozen_record(item, frozen)
    assert not evidence_corpus.matches_frozen_record(
        {**item, "hypothesisIds": ["H2"]}, frozen
    )
    assert not evidence_corpus.matches_frozen_record(
        {**item, "hypothesisIds": ["H2", "H1"]}, bound_hash(item)
    )
    assert not evidence_corpus.matches_frozen_record(
        {**item, "text": "changed prose"}, frozen
    )


def test_appended_hypothesis_keeps_a_frozen_corpus_readable(corpus):
    run, state, first, _ = corpus
    scope = full(corpus)
    row = m.ResearchEvidence.objects.get(pk=first)
    assert json.loads(row.hypothesisIds) == ["h1", "h2"]
    row.hypothesisIds = '["h1", "h2", "h3"]'
    row.save(update_fields=["hypothesisIds"])
    context_tools.authorize_scope(run, state, scope)
    read = invoke(scope, "research_read_evidence", {"evidence_id": first})
    assert "Private source prose about lost notes." in read["text"]
    assert read["hypothesis_ids"] == ["h1", "h2", "h3"]


def test_later_additions_and_other_owners_do_not_expand_a_frozen_scope(corpus):
    run, _, first, _ = corpus
    scope = full(corpus)
    other, _, _ = create_run("analyzing")
    outsider = add_material(other)
    source = m.ResearchEvidence.objects.get(pk=first)
    source.pk = uuid.uuid4().hex
    source.dedupeKey = uuid.uuid4().hex
    source.createdAt = timezone.now() + timedelta(days=1)
    source.save(force_insert=True)
    for evidence_id in (outsider, source.pk):
        result = invoke(scope, "research_read_evidence", {"evidence_id": evidence_id})
        assert result == {
            "error": "CONTEXT_REFERENCE_UNAVAILABLE",
            "evidence_id": evidence_id,
        }
        assert "text" not in result
    assert invoke(scope, "research_find_evidence")["matched_count"] == 105
    assert m.ResearchEvidence.objects.filter(runId=run).count() == 106


def test_v1_remains_frozen_window_and_rejects_new_pagination_arguments(corpus):
    scope = context_tools.freeze_scope(corpus[0], corpus[1])
    original = copy.deepcopy(scope)
    assert scope["protocol"] == "research-context-v1"
    assert len(scope["evidence"]) == 64
    assert (
        invoke(scope, "research_find_evidence", {"query": "counterevidence"})[
            "evidence"
        ]
        == []
    )
    with pytest.raises(HarnessError, match="INVALID_TOOL_ARGUMENTS"):
        invoke(scope, "research_find_evidence", {"cursor": "anything"})
    assert (
        context_tools.registry(scope, authorize=lambda: None).definitions()
        == context_tools.registry(original, authorize=lambda: None).definitions()
    )
    assert scope == original


def test_global_capacity_preflight_fails_before_hydrating_materials(
    corpus, monkeypatch
):
    monkeypatch.setattr(evidence_corpus, "MAX_CORPUS_ROWS", 100)
    with (
        CaptureQueriesContext(connection) as queries,
        pytest.raises(ResearchError, match="CONTEXT_CORPUS_LIMIT"),
    ):
        evidence_corpus.scan(corpus[0], corpus[1])
    assert not any(
        '"ResearchEvidence"."data"' in query["sql"] and "SUM(" not in query["sql"]
        for query in queries
    )


def test_oversized_original_is_explicitly_missing_not_an_empty_success(
    corpus, monkeypatch
):
    monkeypatch.setattr(evidence_corpus, "MAX_RECORD_CHARS", 100)
    status = evidence_corpus.coverage(corpus[0], corpus[1])
    assert status["oversized_count"] == 105
    assert status["truncationReasons"] == ["oversized_evidence"]
    assert evidence_corpus.scan(corpus[0], corpus[1])["evidence"] == []


def test_scope_binds_transitive_versions_and_purge_discovers_references(corpus):
    scope = full(corpus)
    version = scope["dependencies"][0]["versionId"]
    assert memory_deletion.references_versions(stringify(scope), {version})
    altered = copy.deepcopy(scope)
    altered["corpus"]["active_count"] -= 1
    altered["scopeHash"] = bound_hash(
        {key: value for key, value in altered.items() if key != "scopeHash"}
    )
    with pytest.raises(ResearchError, match="CONTEXT_SCOPE_CHANGED"):
        context_tools.registry(altered, authorize=lambda: None)


def test_revoked_source_blocks_new_and_historical_full_corpus_reads(corpus):
    run, state, first, _ = corpus
    scope = full(corpus)
    document = (
        m.ResearchEvidenceLink.objects.select_related("versionId__documentId")
        .get(evidenceId=first)
        .versionId.documentId
    )
    document.deletedAt = timezone.now()
    document.save(update_fields=["deletedAt"])
    with pytest.raises(ResearchError, match="MEMORY_ACCESS_REVOKED"):
        context_tools.authorize_scope(run, state, scope)
    with pytest.raises(ResearchError, match="MEMORY_ACCESS_REVOKED"):
        invoke(scope, "research_find_evidence", {"query": "counterevidence"})


def test_results_are_not_returned_if_authority_changes_after_read(corpus):
    run, state, _, _ = corpus
    scope = full(corpus)
    calls = []

    def authorize():
        calls.append(True)
        if len(calls) == 2:
            run.researchState = stringify({**state, "purged": True})
            run.save(update_fields=["researchState"])

    with pytest.raises(ResearchError, match="SOURCE_PURGED"):
        invoke(
            scope,
            "research_find_evidence",
            {"query": "counterevidence"},
            authorize=authorize,
        )


def test_purge_tombstone_invalidates_old_manifest_and_is_omitted_from_new_one(corpus):
    run, state, _, late = corpus
    frozen = evidence_corpus.scan(run, state)
    m.ResearchEvidence.objects.filter(pk=late).update(data='{"purged":true}')
    with pytest.raises(ResearchError, match="CONTEXT_EVIDENCE_CHANGED"):
        evidence_corpus.verify(run, state, frozen["evidence"], frozen["dependencies"])
    current = evidence_corpus.scan(run, state)
    assert current["active_count"] == 104
    assert late not in {item["id"] for item in current["evidence"]}


def test_memory_kind_schema_exposes_choices_and_rejects_invalid_kind_before_reads(
    corpus,
):
    scope = full(corpus)
    assert context_tools.ReadWorkingMemory.model_json_schema()["properties"]["kind"][
        "enum"
    ] == ["all", "finding", "conflict", "gap", "processed", "attempt"]
    with pytest.raises(HarnessError, match="INVALID_TOOL_ARGUMENTS"):
        invoke(
            scope,
            "research_read_working_memory",
            {"kind": "invented"},
            authorize=lambda: pytest.fail("Invalid kinds must not authorize or read"),
        )


def test_deep_malformed_cursor_is_a_controlled_tool_error(corpus):
    cursor = base64.urlsafe_b64encode(b"[" * 1100).decode("ascii")
    assert len(cursor) <= 2048
    with pytest.raises(ResearchError, match="CONTEXT_INVALID_CURSOR"):
        invoke(full(corpus), "research_find_evidence", {"cursor": cursor})
