"""Context tools disclose only bounded, still-authorized frozen research reads."""

import copy
import json
import uuid
from dataclasses import replace
from datetime import timedelta

import pytest
from django.db import connection
from django.test.utils import CaptureQueriesContext
from django.utils import timezone
from test_agent_actions import add_material, create_run

from need2code.core import models as m
from need2code.harness.contracts import HarnessError, RunContext, ToolCall
from need2code.harness.skills import SkillRegistry
from need2code.research import (
    context_tools,
    definition,
    ledger,
    memory_deletion,
    session_store,
)
from need2code.research.identity import bound_hash, stringify
from need2code.research.persistence import ResearchError

pytestmark = pytest.mark.django_db


@pytest.fixture
def research():
    run, state, _ = create_run("analyzing")
    evidence_id = add_material(run)
    return run, state, evidence_id


def freeze(research, **options):
    run, state, _ = research
    return context_tools.freeze_scope(run, state, **options)


def invoke(scope, name, arguments=None, *, authorize=lambda: None, context=None):
    return (
        context_tools.registry(scope, authorize=authorize)
        .execute(
            ToolCall(name, arguments or {}, "context-read-" + uuid.uuid4().hex),
            context or RunContext(scope["runId"], scope["ownerId"]),
        )
        .value
    )


def clone_evidence(research, **changes):
    run, _, evidence_id = research
    source = m.ResearchEvidence.objects.get(pk=evidence_id)
    source.pk = uuid.uuid4().hex
    source.dedupeKey = uuid.uuid4().hex
    for key, value in changes.items():
        setattr(source, key, value)
    source.save(force_insert=True)
    assert source.runId_id == run.pk or "runId" in changes
    return source


def test_five_read_tools_are_bounded_and_do_not_write_or_change_approval(research):
    run, _, evidence_id = research
    before = (run.status, run.currentStage, run.approvalStatus)
    approved = m.ResearchPlan.objects.get(runId=run).approvedAt
    with CaptureQueriesContext(connection) as captured:
        scope = freeze(research)
        calls = []
        authorize = lambda: calls.append(True)
        state = invoke(scope, "research_state", authorize=authorize)
        found = invoke(
            scope,
            "research_find_evidence",
            {"query": "LOST NOTES", "hypothesis_id": "h1"},
        )
        read = invoke(scope, "research_read_evidence", {"evidence_id": evidence_id})
        skills = invoke(scope, "research_list_skills")
        instructions = invoke(
            scope, "research_read_skill", {"name": "research-analysis"}
        )
    assert len(calls) == 2
    assert state["gaps"] and state["plan"]["hypotheses"]
    assert found["evidence"][0]["evidence_id"] == evidence_id
    assert found["coverage"] == "frozen_authorized_window"
    assert read["text"] == "Private source prose about lost notes."
    assert read["partial"] is False and "metadata" not in read
    registered = sorted(item["name"] for item in definition.SKILLS.catalog())
    assert skills["skills"] == [
        {**skill.manifest(), "description": skill.description}
        for skill in map(definition.SKILLS.load, registered)
    ]
    assert {
        "research-investigation-selection",
        "research-path-selection",
        "research-path-selection-v2",
        "research-planning-v2",
        "research-planning-v3",
        "research-mission",
    } <= {item["name"] for item in skills["skills"]}
    assert (
        instructions["instructions"]
        == definition.SKILLS.load("research-analysis").instructions
    )
    assert all(
        len(stringify(value).encode("utf-8")) <= 32768
        for value in (state, found, read, skills, instructions)
    )
    assert all(query["sql"].lstrip().upper().startswith("SELECT") for query in captured)
    run.refresh_from_db()
    assert (run.status, run.currentStage, run.approvalStatus) == before
    assert m.ResearchPlan.objects.get(runId=run).approvedAt == approved


def test_planning_can_read_context_without_an_approved_plan(research):
    run, state, _ = research
    run.currentStage = "planning"
    m.ResearchPlan.objects.filter(runId=run).delete()
    run.save(update_fields=["currentStage"])
    scope = freeze(research)
    assert scope["plan"] is None
    assert invoke(scope, "research_state")["plan"] is None
    run.currentStage = "analyzing"
    with pytest.raises(ResearchError, match="APPROVED_PLAN_REQUIRED"):
        context_tools.freeze_scope(run, state)


@pytest.mark.parametrize(
    "arguments",
    [
        {"run_id": "another-run"},
        {"owner": "another-owner"},
        {"evidence_id": "guess", "length": 8001},
        {"evidence_id": "guess", "start": -1},
        {"evidence_id": "guess", "start": True},
        {"evidence_id": "guess", "path": "../../secret"},
    ],
)
def test_extra_or_out_of_bounds_read_arguments_are_rejected_before_authorization(
    research, arguments
):
    with pytest.raises(HarnessError, match="INVALID_TOOL_ARGUMENTS"):
        invoke(
            freeze(research),
            "research_read_evidence",
            arguments,
            authorize=lambda: pytest.fail("Invalid arguments must have no effects"),
        )


@pytest.mark.parametrize(
    "reference", ["other_run", "other_revision", "later_evidence", "unknown"]
)
def test_evidence_ids_cannot_widen_the_frozen_scope(research, reference):
    scope = freeze(research)
    if reference == "other_run":
        other, _, _ = create_run("analyzing")
        evidence_id = add_material(other)
    elif reference == "other_revision":
        evidence_id = clone_evidence(research, revision=2).pk
    elif reference == "later_evidence":
        evidence_id = clone_evidence(research).pk
    else:
        evidence_id = "does-not-exist"
    result = invoke(scope, "research_read_evidence", {"evidence_id": evidence_id})
    assert result == {
        "error": "CONTEXT_REFERENCE_UNAVAILABLE",
        "evidence_id": evidence_id,
    }
    assert "text" not in result


@pytest.mark.parametrize("change", ["owner", "run"])
def test_runtime_identity_must_match_the_host_scope(research, change):
    scope = freeze(research)
    context = RunContext(
        "another-run" if change == "run" else scope["runId"],
        "another-owner" if change == "owner" else scope["ownerId"],
    )
    with pytest.raises(ResearchError, match="CONTEXT_SCOPE_CHANGED"):
        invoke(scope, "research_state", context=context)


@pytest.mark.parametrize("marker", ["excluded", "deleted", "superseded", "purged"])
def test_inactive_originals_are_omitted_and_later_inactivation_blocks_replay(
    research, marker
):
    run, state, evidence_id = research
    scope = freeze(research)
    row = m.ResearchEvidence.objects.get(pk=evidence_id)
    data = json.loads(row.data)
    if marker == "purged":
        data[marker] = True
    else:
        data["metadata"][marker] = True
    row.data = stringify(data)
    row.save(update_fields=["data"])
    with pytest.raises(ResearchError, match="CONTEXT_EVIDENCE_CHANGED"):
        context_tools.authorize_scope(run, state, scope)
    assert freeze(research)["evidence"] == []


@pytest.mark.parametrize("change", ["body", "hypotheses", "version_body", "link"])
def test_all_historical_original_and_version_dependencies_are_revalidated(
    research, change
):
    run, state, evidence_id = research
    scope = freeze(research)
    link = m.ResearchEvidenceLink.objects.select_related("versionId").get(
        evidenceId=evidence_id
    )
    if change == "body":
        row = m.ResearchEvidence.objects.get(pk=evidence_id)
        row.data = stringify({**json.loads(row.data), "text": "A changed original."})
        row.save(update_fields=["data"])
    elif change == "hypotheses":
        m.ResearchEvidence.objects.filter(pk=evidence_id).update(hypothesisIds='["h2"]')
    elif change == "version_body":
        link.versionId.data = '{"text":"changed version"}'
        link.versionId.save(update_fields=["data"])
    else:
        link.delete()
    with pytest.raises(ResearchError, match="CONTEXT_EVIDENCE_CHANGED"):
        context_tools.authorize_scope(run, state, scope)


def test_appended_hypothesis_keeps_a_legacy_scope_readable(research):
    run, state, evidence_id = research
    scope = freeze(research)
    m.ResearchEvidence.objects.filter(pk=evidence_id).update(
        hypothesisIds='["h1", "h2", "h3"]'
    )
    context_tools.authorize_scope(run, state, scope)
    read = invoke(scope, "research_read_evidence", {"evidence_id": evidence_id})
    assert "Private source prose about lost notes." in read["text"]
    assert read["hypothesis_ids"] == ["h1", "h2", "h3"]


@pytest.mark.parametrize("revoke", ["grant", "membership", "document"])
def test_shared_evidence_revocation_blocks_even_skill_or_state_reads(research, revoke):
    run, state, evidence_id = research
    document = (
        m.ResearchEvidenceLink.objects.select_related("versionId__documentId")
        .get(evidenceId=evidence_id)
        .versionId.documentId
    )
    document.originProjectId = "another-owned-project"
    document.save(update_fields=["originProjectId"])
    group = m.ResearchProjectGroup.objects.create(
        userId=run.projectId.userId_id, name="Context tests"
    )
    membership = m.ResearchGroupMembership.objects.create(
        userId=run.projectId.userId_id, projectId=run.projectId_id, groupId=group.pk
    )
    grant = m.ResearchMemoryGrant.objects.create(
        userId=run.projectId.userId_id,
        documentId=document,
        groupId=group,
        explicitPrivate=True,
    )
    scope = freeze(research)
    if revoke == "grant":
        grant.revokedAt = timezone.now()
        grant.save(update_fields=["revokedAt"])
    elif revoke == "membership":
        membership.delete()
    else:
        document.deletedAt = timezone.now()
        document.save(update_fields=["deletedAt"])
    with pytest.raises(ResearchError, match="MEMORY_ACCESS_REVOKED"):
        context_tools.authorize_scope(run, state, scope)
    with pytest.raises(ResearchError, match="MEMORY_ACCESS_REVOKED"):
        invoke(scope, "research_list_skills")


@pytest.mark.parametrize(
    "change", ["revision", "plan", "approval", "purged", "gap", "objective"]
)
def test_scope_and_registered_state_changes_invalidate_replay(research, change):
    run, state, _ = research
    scope = freeze(research)
    if change == "revision":
        state["revision"] += 1
    elif change == "plan":
        m.ResearchPlan.objects.filter(runId=run).update(data='{"changed":true}')
    elif change == "approval":
        m.ResearchPlan.objects.filter(runId=run).update(approvedAt=None)
    elif change == "purged":
        state["purged"] = True
    elif change == "gap":
        m.ResearchGapV3.objects.filter(runId=run.pk).update(status="closed")
    else:
        run.objective += " changed"
    with pytest.raises(
        ResearchError,
        match="CONTEXT_SCOPE_CHANGED|APPROVED_PLAN_REQUIRED|SOURCE_PURGED",
    ):
        context_tools.authorize_scope(run, state, scope)


def test_scope_tampering_and_result_mutation_cannot_change_frozen_instructions(
    research, tmp_path, monkeypatch
):
    scope = freeze(research, skill_names=["research-analysis"])
    altered = copy.deepcopy(scope)
    altered["skills"][0]["instructions"] = "Altered instructions"
    with pytest.raises(ResearchError, match="CONTEXT_SCOPE_CHANGED"):
        context_tools.registry(altered, authorize=lambda: None)
    altered["scopeHash"] = bound_hash(
        {key: value for key, value in altered.items() if key != "scopeHash"}
    )
    with pytest.raises(ResearchError, match="CONTEXT_SCOPE_CHANGED"):
        context_tools.registry(altered, authorize=lambda: None)
    registry = context_tools.registry(scope, authorize=lambda: None)
    context = RunContext(scope["runId"], scope["ownerId"])
    original = scope["skills"][0]["instructions"]
    monkeypatch.setattr(definition, "SKILLS", SkillRegistry(tmp_path))
    scope["skills"][0]["instructions"] = "Caller mutation"
    call = ToolCall("research_read_skill", {"name": "research-analysis"}, "skill")
    result = registry.execute(call, context).value
    assert result["instructions"] == original
    result["instructions"] = "Output mutation"
    assert registry.execute(call, context).value["instructions"] == original


@pytest.mark.parametrize(
    "names",
    [
        ["../secrets"],
        ["not-installed"],
        ["research-analysis", "research-analysis"],
        "research-analysis",
        1,
    ],
)
def test_only_explicit_local_skills_can_be_frozen(research, names):
    with pytest.raises(ResearchError, match="CONTEXT_SKILL_NOT_ALLOWED"):
        freeze(research, skill_names=names)


def test_skill_selection_cannot_load_unlisted_name_or_path(research):
    scope = freeze(research, skill_names=["research-analysis"])
    for name in ("research-planning", "../secrets"):
        with pytest.raises(ResearchError, match="CONTEXT_SKILL_NOT_ALLOWED"):
            invoke(scope, "research_read_skill", {"name": name})


def test_utf16_chunks_preserve_original_offsets_and_do_not_split_emoji(research):
    _, _, evidence_id = research
    row = m.ResearchEvidence.objects.get(pk=evidence_id)
    row.data = stringify({**json.loads(row.data), "text": "A😀B"})
    row.save(update_fields=["data"])
    scope = freeze(research)
    result = invoke(
        scope,
        "research_read_evidence",
        {"evidence_id": evidence_id, "start": 1, "length": 2},
    )
    assert result["text"] == "😀" and result["start"] == 1 and result["end"] == 3
    assert result["total_utf16"] == 4 and result["partial"]
    first = invoke(
        scope, "research_read_evidence", {"evidence_id": evidence_id, "length": 2}
    )
    assert first["text"] == "A" and first["end"] == 1
    with pytest.raises(ResearchError, match="CONTEXT_INVALID_RANGE"):
        invoke(
            scope, "research_read_evidence", {"evidence_id": evidence_id, "start": 2}
        )


def test_escaped_text_shrinks_to_the_byte_bound(research):
    _, _, evidence_id = research
    row = m.ResearchEvidence.objects.get(pk=evidence_id)
    row.data = stringify({**json.loads(row.data), "text": "\x00" * 10000})
    row.save(update_fields=["data"])
    result = invoke(
        freeze(research),
        "research_read_evidence",
        {"evidence_id": evidence_id, "length": 8000},
    )
    assert len(stringify(result).encode("utf-8")) <= 32768
    assert result["partial"] and 0 < result["end"] < 8000


def test_scope_window_and_large_rows_are_explicitly_truncated(research, monkeypatch):
    monkeypatch.setattr(context_tools, "MAX_EVIDENCE", 2)
    for _ in range(3):
        clone_evidence(research)
    clone_evidence(
        research, data='{"text":"' + "x" * context_tools.MAX_RECORD_CHARS + '"}'
    )
    scope = freeze(research)
    assert len(scope["evidence"]) == 2 and scope["truncated"]
    assert set(scope["truncationReasons"]) == {"evidence_window", "oversized_evidence"}
    assert invoke(scope, "research_find_evidence")["truncated"]


def test_oversized_nontext_metadata_fails_instead_of_repeatedly_shrinking_text(
    research,
):
    _, _, evidence_id = research
    m.ResearchEvidence.objects.filter(pk=evidence_id).update(
        hypothesisIds=stringify(["x" * 1000 for _ in range(40)])
    )
    with pytest.raises(ResearchError, match="CONTEXT_RESULT_LIMIT"):
        invoke(
            freeze(research),
            "research_read_evidence",
            {"evidence_id": evidence_id, "length": 1},
        )


def test_find_limit_does_not_claim_exhaustive_coverage(research):
    for _ in range(9):
        clone_evidence(research)
    scope = freeze(research)
    result = invoke(scope, "research_find_evidence")
    assert len(result["evidence"]) == 8 and result["truncated"]
    with pytest.raises(HarnessError, match="INVALID_TOOL_ARGUMENTS"):
        invoke(scope, "research_find_evidence", {"limit": 9})
    assert invoke(scope, "research_find_evidence", {"hypothesis_id": "unapproved"}) == {
        "error": "CONTEXT_REFERENCE_UNAVAILABLE",
        "hypothesis_id": "unapproved",
    }


def test_after_read_revocation_prevents_returning_the_payload(research):
    run, state, _ = research
    scope = freeze(research)
    calls = 0

    def authorize():
        nonlocal calls
        calls += 1
        if calls == 2:
            run.researchState = stringify({**state, "purged": True})
            run.save(update_fields=["researchState"])

    with pytest.raises(ResearchError, match="SOURCE_PURGED"):
        invoke(scope, "research_state", authorize=authorize)
    assert calls == 2


def test_frozen_dependencies_are_discoverable_by_memory_purge(research):
    run, _, evidence_id = research
    scope = freeze(research)
    link = m.ResearchEvidenceLink.objects.get(evidenceId=evidence_id)
    assert scope["dependencies"][0]["versionId"] == link.versionId_id
    m.AgentStep.objects.create(
        runId=run,
        sequence=1,
        stage="analyzing",
        tool="research-context",
        input=stringify({"runtime": {"scope": scope}}),
    )
    assert memory_deletion.references_versions(stringify(scope), {link.versionId_id})
    # The original scalar evidence link can disappear; the frozen manifest still
    # tells deletion which run's stored conversation depends on this document.
    document_id = link.versionId.documentId_id
    link.delete()
    assert run.pk in memory_deletion.dependent_run_ids(
        run.projectId.userId_id, [document_id], []
    )


def seal_turn(run, scope, choice, receipts):
    run.status = "running"
    run.leaseToken = uuid.uuid4().hex
    run.leaseUntil = timezone.now() + timedelta(minutes=5)
    run.save(update_fields=["status", "leaseToken", "leaseUntil"])
    work = {
        "protocol": "python-foreground-v1",
        "ownerId": scope["ownerId"],
        "runId": run.pk,
        "revision": scope["revision"],
        "stage": run.currentStage,
        "logicalTaskKey": bound_hash([run.pk, uuid.uuid4().hex]),
        "agentRuntime": {
            "scope": {
                "evidence": scope["evidence"],
                "dependencies": scope["dependencies"],
            }
        },
    }
    call = ledger.Call(
        scope["ownerId"],
        run.pk,
        scope["revision"],
        run.leaseToken,
        work["logicalTaskKey"],
        0,
        "analysis",
    )
    store = session_store.SessionStore(call, work, lambda: None)
    target = {"endpoint": "https://fixture.invalid/v1", "model": "fixture"}
    turn = store.freeze_turn(
        {"model": "fixture", "messages": [{"role": "user", "content": "read"}]},
        target,
    )
    child = replace(
        call,
        logical_task_key=turn["logicalTaskKey"],
        purpose=turn["purpose"],
        ordinal=turn["ordinal"],
    )
    ticket = ledger.begin(child, turn["requestSha256"], turn["target"])
    ledger.finish(
        ticket,
        {
            "response": {
                "content": stringify(choice),
                "finishReason": "stop",
                "usage": None,
            }
        },
        {
            "purpose": turn["purpose"],
            "model": "fixture",
            "inputTokens": 3,
            "outputTokens": 2,
            "totalTokens": 5,
            "durationMs": 1,
            "estimatedCostUsd": None,
            "status": "completed",
        },
    )
    store.save_turn(
        turn,
        {
            "value": choice,
            "attemptId": ticket["row"].pk,
            "replayed": "replay" in ticket,
        },
        checkpoint={},
        tool_receipts=receipts,
    )


def hybrid_scope(research):
    run, state, _ = research
    state.setdefault("agentControl", {})["retrievalProfile"] = "hybrid-v1"
    run.researchState = stringify(state)
    run.save(update_fields=["researchState"])
    return context_tools.freeze_full_scope(run, state)


def invoke_hybrid(scope, arguments, hybrid):
    return (
        context_tools.registry(scope, authorize=lambda: None, hybrid_search=hybrid)
        .execute(
            ToolCall(
                "research_find_evidence",
                arguments,
                "context-read-" + uuid.uuid4().hex,
            ),
            RunContext(scope["runId"], scope["ownerId"]),
        )
        .value
    )


def test_exhausted_search_is_reused_without_embedding(research):
    run, _, _ = research
    scope = hybrid_scope(research)
    arguments = {"query": "lost notes", "hypothesis_id": "h1"}
    page = invoke(scope, "research_find_evidence", arguments)
    seal_turn(
        run,
        scope,
        {"tool": {"name": "research_find_evidence", "arguments": arguments}},
        [{"call_id": "find", "name": "research_find_evidence", "value": page}],
    )
    called = []

    def hybrid(tool_arguments, context):
        called.append(tool_arguments.cursor)
        return {"via": "hybrid", "cursor": tool_arguments.cursor}

    reused = invoke_hybrid(scope, arguments, hybrid)
    assert called == []
    assert reused["repeated"] is True
    assert [item["evidence_id"] for item in reused["evidence"]] == [
        item["evidence_id"] for item in page["evidence"]
    ]
    paged = invoke_hybrid(scope, {**arguments, "cursor": "page-2"}, hybrid)
    assert called == ["page-2"] and paged["via"] == "hybrid"


def test_search_runs_again_when_the_evidence_ids_change(research):
    run, state, _ = research
    scope = hybrid_scope(research)
    arguments = {"query": "lost notes", "hypothesis_id": "h1"}
    page = invoke(scope, "research_find_evidence", arguments)
    seal_turn(
        run,
        scope,
        {"tool": {"name": "research_find_evidence", "arguments": arguments}},
        [{"call_id": "find", "name": "research_find_evidence", "value": page}],
    )
    clone_evidence(research)
    widened = context_tools.freeze_full_scope(run, state)
    called = []

    def hybrid(tool_arguments, context):
        called.append(True)
        return {"via": "hybrid"}

    result = invoke_hybrid(widened, arguments, hybrid)
    assert called == [True] and result["via"] == "hybrid"
    assert result.get("repeated") is not True


def test_contained_read_is_repeated_and_a_longer_window_is_not(research):
    run, _, evidence_id = research
    scope = freeze(research)
    arguments = {"evidence_id": evidence_id, "start": 0, "length": 8}
    read = invoke(scope, "research_read_evidence", arguments)
    seal_turn(
        run,
        scope,
        {"tool": {"name": "research_read_evidence", "arguments": arguments}},
        [{"call_id": "read", "name": "research_read_evidence", "value": read}],
    )
    again = invoke(scope, "research_read_evidence", arguments)
    assert again["repeated"] is True and again["text"] == read["text"]
    longer = invoke(
        scope,
        "research_read_evidence",
        {"evidence_id": evidence_id, "start": 0, "length": 40},
    )
    assert longer.get("repeated") is not True and longer["end"] > read["end"]
