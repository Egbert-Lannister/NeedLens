"""Synthetic, source-bound agent feedback; no network or model execution."""

import json
from copy import copy

import pytest
from django.db import connection
from django.test.utils import CaptureQueriesContext
from django.utils import timezone
from test_agent_actions import TARGET, create_run

from need2code.compat import utf16_length
from need2code.core import models as m
from need2code.research import (
    agent_observation,
    agent_policy,
    analysis,
    collection,
    controller,
    evidence,
)
from need2code.research.identity import bound_hash, stringify, text_hash
from need2code.research.persistence import ResearchError

pytestmark = pytest.mark.django_db

ORIGINAL = "Some synthetic researchers lose notes. Other synthetic researchers do not lose notes."
GROUNDED = {
    "support": "Some synthetic researchers lose notes.",
    "oppose": "Other synthetic researchers do not lose notes.",
}


def material(run, *, text=ORIGINAL, marker="main"):
    return evidence.store(
        run,
        1,
        [
            {
                "sourceId": "manual",
                "kind": "manual",
                "url": "manual://synthetic/" + marker,
                "title": "Synthetic original",
                "text": text,
                "language": "en",
                "method": "existing_project_import",
                "completeness": "full",
                "metadata": {},
            }
        ],
        ["h1", "h2"],
    )[0]


def commit_analysis(run, state, prepared, value):
    """Use real validation and commit to create every successful review seal."""
    value = analysis.validate(stringify(value), prepared["context"])
    step = m.AgentStep.objects.create(
        runId=run,
        sequence=m.AgentStep.objects.filter(runId=run).count() + 1,
        stage="analyzing",
        tool=prepared["purpose"],
        input=stringify(prepared),
    )
    state["foregroundWork"] = {"stepId": step.pk}
    analysis.commit(run, state, value)
    state.pop("foregroundWork")


def extract(run, state, *, roles=("support", "oppose")):
    while True:
        prepared = analysis.prepare(run, state, TARGET)
        if prepared["context"]["phase"] != "analysis":
            break
        refs = [p["ref"] for p in prepared["context"]["work"]["passages"]]
        commit_analysis(
            run,
            state,
            prepared,
            {
                "claims": [
                    {
                        "semanticKey": role,
                        "statement": "UNREVIEWED CANDIDATE " + role,
                        "stance": role,
                        "passageRefs": refs[:1],
                        "limitations": [],
                        "relation": "new",
                    }
                    for role in roles
                ],
                "reviewedPassageRefs": refs,
            },
        )


def review(run, state, row, *, long=False):
    for phase in ("semantic", "fidelity"):
        prepared = analysis.prepare(
            run, state, TARGET, selection={"kind": phase, "ref": row.pk}
        )
        claim = prepared["context"]["claim"]
        role = claim["stance"]
        if phase == "semantic":
            payload = {
                "citations": [
                    {
                        "citationIndex": index,
                        "audienceFit": "not_required",
                        "grounding": "explicit",
                        "role": role,
                        "groundedStatement": GROUNDED[role]
                        + (" qualifier" * 60 if long else ""),
                        "reason": "Synthetic review fixture",
                        "limitations": ["Synthetic source only"],
                    }
                    for index, _ in enumerate(claim["citations"])
                ]
            }
        else:
            payload = {
                "citations": [
                    {
                        "citationIndex": index,
                        "verdict": "passed",
                        "effectiveRole": role,
                        "audienceFit": "not_required",
                        "hypothesisFit": "direct",
                        "reason": "Synthetic review fixture",
                        "quoteSpans": [
                            {
                                "start": 0,
                                "end": utf16_length(cite["quote"]),
                                "text": cite["quote"],
                            }
                        ],
                    }
                    for index, cite in enumerate(claim["citations"])
                ]
            }
        commit_analysis(run, state, prepared, payload)


def reviewed_fixture(*, roles=("support", "oppose"), long=False):
    run, state, plan = create_run("analyzing", tasks=False)
    evidence_id = material(run)
    extract(run, state, roles=roles)
    for row in analysis.claim_rows(run, state):
        review(run, state, row, long=long)
    return run, state, plan, evidence_id


def scopes(feedback):
    return {entry["hypothesis_id"]: entry for entry in feedback["scopes"]}


def test_reviewed_feedback_contains_grounded_findings_and_visible_opposition():
    run, state, _, _ = reviewed_fixture()
    feedback = agent_observation.build(run, state)
    assert feedback == agent_observation.build(run, state)
    assert feedback["coverage"] == "bounded_current_records"
    assert not feedback["truncated"]
    assert "UNREVIEWED CANDIDATE" not in stringify(feedback)
    for scope in feedback["scopes"]:
        assert scope["analysis_status"] == "completed_in_window"
        assert scope["review_status"] == "reviewed"
        assert scope["reviewed_claims"] == 2
        assert scope["evidence_balance"] == "support_and_oppose"
        assert {finding["statement"] for finding in scope["findings"]} == set(
            GROUNDED.values()
        )
        assert {finding["role"] for finding in scope["findings"]} == {
            "support",
            "oppose",
        }
        assert len(scope["gaps"]) == 7
        assert {gap["status"] for gap in scope["gaps"]} == {"open"}


def test_empty_and_pending_analysis_do_not_become_negative_findings():
    run, state, _ = create_run("analyzing", tasks=False)
    empty = agent_observation.build(run, state)
    assert all(
        s["analysis_status"] == s["review_status"] == s["evidence_balance"] == "unknown"
        for s in empty["scopes"]
    )
    material(run)
    assert all(
        s["analysis_status"] == "in_progress"
        for s in agent_observation.build(run, state)["scopes"]
    )
    extract(run, state, roles=("support",))
    pending = agent_observation.build(run, state)
    assert "UNREVIEWED CANDIDATE" not in stringify(pending)
    assert all(
        s["review_status"] == "pending"
        and s["pending_claims"] == 1
        and s["findings"] == []
        for s in pending["scopes"]
    )


@pytest.mark.parametrize("change", ["review_hash", "quote", "storage_key"])
def test_tampered_review_never_discloses_claim_prose(change):
    run, state, _, _ = reviewed_fixture(roles=("support",))
    row = m.ResearchClaimV3.objects.get(runId=run.pk, hypothesisId="h1")
    claim = json.loads(row.data)
    if change == "review_hash":
        claim["semanticReview"]["inputHash"] = "f" * 64
    elif change == "quote":
        claim["citations"][0]["quote"] = "Changed original"
    else:
        claim["storageKey"] = "python-claim:" + "f" * 64
    row.data = stringify(claim)
    row.save(update_fields=["data"])
    feedback = scopes(agent_observation.build(run, state))
    assert feedback["h1"]["review_status"] == "invalid"
    assert feedback["h1"]["invalid_claims"] == 1
    assert not feedback["h1"]["findings"]
    assert feedback["h2"]["review_status"] == "reviewed"


def test_technical_review_failure_is_uncertainty_not_support():
    run, state, _ = create_run("analyzing", tasks=False)
    material(run)
    extract(run, state, roles=("support",))
    row = m.ResearchClaimV3.objects.get(runId=run.pk, hypothesisId="h1")
    prepared = analysis.prepare(
        run, state, TARGET, selection={"kind": "semantic", "ref": row.pk}
    )
    claim = json.loads(row.data)
    claim["semanticReview"] = {
        "protocol": analysis.PROTOCOL,
        "status": "technical_failed",
        "errorCode": "SYNTHETIC_FAILURE",
        "inputHash": bound_hash(prepared["context"]),
        "requestSha256": "a" * 64,
        "logicalTaskKey": "synthetic",
        "attemptIds": ["synthetic-attempt"],
        "citations": [],
        "reviewedAt": "2026-01-01T00:00:00.000Z",
        "retryRequiresNewRevision": True,
    }
    claim["quoteFidelity"] = {
        "protocol": analysis.PROTOCOL,
        "status": "blocked_by_semantic_failure",
        "citations": [],
    }
    row.data = stringify(claim)
    row.save(update_fields=["data"])
    result = scopes(agent_observation.build(run, state))
    assert result["h1"]["technical_failures"] == 1
    assert result["h1"]["evidence_balance"] == "unknown"
    assert result["h1"]["findings"] == []
    assert result["h2"]["review_status"] == "pending"


@pytest.mark.parametrize("flag", ["excluded", "deleted", "superseded", "purged"])
def test_unavailable_material_removes_all_derived_feedback(flag):
    run, state, _, evidence_id = reviewed_fixture(roles=("support",))
    row = m.ResearchEvidence.objects.get(pk=evidence_id)
    item = json.loads(row.data)
    if flag == "purged":
        item = {"purged": True}
    else:
        item["metadata"][flag] = True
    row.data = stringify(item)
    row.save(update_fields=["data"])
    feedback = agent_observation.build(run, state)
    assert all(
        not scope["findings"] and scope["evidence_balance"] == "unknown"
        for scope in feedback["scopes"]
    )
    assert ORIGINAL not in stringify(feedback)
    assert GROUNDED["support"] not in stringify(feedback)


def test_purged_run_rejected_before_projection():
    run, state, _, _ = reviewed_fixture()
    with pytest.raises(ResearchError, match="SOURCE_PURGED"):
        agent_observation.build(run, {**state, "purged": True})


@pytest.mark.parametrize("revoke", ["grant", "membership", "document"])
def test_shared_material_current_authorization_is_required(revoke):
    run, state, _, evidence_id = reviewed_fixture(roles=("support",))
    link = m.ResearchEvidenceLink.objects.select_related("versionId__documentId").get(
        evidenceId=evidence_id
    )
    document = link.versionId.documentId
    document.originProjectId = "different-owned-origin"
    document.save(update_fields=["originProjectId"])
    group = m.ResearchProjectGroup.objects.create(
        userId=run.projectId.userId_id, name="Synthetic group"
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
    assert scopes(agent_observation.build(run, state))["h1"]["findings"]
    if revoke == "grant":
        grant.revokedAt = timezone.now()
        grant.save(update_fields=["revokedAt"])
    elif revoke == "membership":
        membership.groupId = None
        membership.save(update_fields=["groupId"])
    else:
        document.deletedAt = timezone.now()
        document.save(update_fields=["deletedAt"])
    with pytest.raises(ResearchError, match="MEMORY_ACCESS_REVOKED"):
        agent_observation.build(run, state)


def test_owner_revision_and_plan_identity_isolation():
    run, state, plan, _ = reviewed_fixture(roles=("support",))
    other, other_state, _ = create_run("analyzing", tasks=False)
    assert all(
        not s["findings"] for s in agent_observation.build(other, other_state)["scopes"]
    )
    forged = copy(run)
    forged.projectId = other.projectId
    with pytest.raises(ResearchError, match="NOT_FOUND"):
        agent_observation.build(forged, state)
    m.ResearchPlan.objects.create(
        runId=run,
        revision=2,
        version=1,
        approvedAt=timezone.now(),
        data=stringify(plan),
    )
    assert all(
        not s["findings"]
        for s in agent_observation.build(run, {**state, "revision": 2})["scopes"]
    )
    plan["hypotheses"][0]["question"] = "A different approved question"
    m.ResearchPlan.objects.create(
        runId=run,
        revision=1,
        version=2,
        approvedAt=timezone.now(),
        data=stringify(plan),
    )
    assert all(
        not s["findings"]
        for s in agent_observation.build(run, {**state, "planVersion": 2})["scopes"]
    )


def test_long_findings_are_omitted_without_cutting_qualifications():
    run, state, _, _ = reviewed_fixture(roles=("support",), long=True)
    feedback = agent_observation.build(run, state)
    assert feedback["truncated"] and "text" in feedback["truncation_reasons"]
    assert all(s["truncated"] and not s["findings"] for s in feedback["scopes"])
    assert len(stringify(feedback).encode()) <= agent_observation.MAX_FEEDBACK_BYTES


def test_material_window_and_record_sizes_are_bounded_with_constant_queries():
    run, state, _ = create_run("analyzing", tasks=False)
    first = material(run)
    template = m.ResearchEvidence.objects.get(pk=first)
    with CaptureQueriesContext(connection) as initial_queries:
        agent_observation.build(run, state)
    for index in range(agent_observation.MAX_MATERIALS + 8):
        m.ResearchEvidence.objects.create(
            runId=run,
            revision=1,
            dedupeKey="window-" + str(index),
            contentHash="synthetic",
            independentKey="synthetic-" + str(index),
            sourceId="manual",
            kind="manual",
            url="",
            data=template.data,
            hypothesisIds=template.hypothesisIds,
        )
    m.ResearchEvidence.objects.create(
        runId=run,
        revision=1,
        dedupeKey="over-size",
        contentHash="synthetic-large",
        independentKey="synthetic-large",
        sourceId="manual",
        kind="manual",
        url="",
        data=stringify({"text": "x" * (agent_observation.MAX_RECORD_CHARS + 1)}),
        hypothesisIds='["h1"]',
    )
    with CaptureQueriesContext(connection) as later_queries:
        feedback = agent_observation.build(run, state)
    assert len(later_queries) <= len(initial_queries) + 1
    assert feedback == agent_observation.build(run, state)
    assert feedback["truncated"] and "materials" in feedback["truncation_reasons"]
    assert (
        sum(s["pending_units"] for s in feedback["scopes"])
        <= agent_observation.MAX_MATERIALS * 2
    )
    material_sql = [
        q["sql"] for q in later_queries if 'FROM "ResearchEvidence"' in q["sql"]
    ]
    assert any("LENGTH" in sql.upper() and "LIMIT 33" in sql for sql in material_sql)


def test_new_controller_request_contains_feedback_and_rechecks_its_inputs():
    run, state, _, evidence_id = reviewed_fixture(roles=("support",))
    state.update(agent_policy.initial_state({"orchestration_mode": "agent"}))
    # Executing candidates do not depend on these saved analysis claims. This
    # verifies the new feedback gate itself, not merely a changed candidate.
    run.currentStage = "executing"
    run.save(update_fields=["currentStage"])
    before_candidates = controller.candidates(run, state)
    prepared = controller.prepare(run, state, TARGET)
    observation = json.loads(prepared["request"]["messages"][1]["content"])
    assert observation["observation_version"] == 3
    assert observation["investigation"]["protocol"] == "research-investigation-v1"
    assert scopes(observation["feedback"])["h1"]["findings"]
    assert observation == prepared["context"]["observation"]
    controller.authorize(run, state, prepared)
    row = m.ResearchEvidence.objects.get(pk=evidence_id)
    item = json.loads(row.data)
    item["metadata"]["excluded"] = True
    row.data = stringify(item)
    row.save(update_fields=["data"])
    assert controller.candidates(run, state) == before_candidates
    with pytest.raises(ResearchError):
        controller.authorize(run, state, prepared)


def test_recent_action_uses_committed_record_not_expected_benefit():
    run, state, _ = create_run()
    task = m.ResearchTask.objects.filter(runId=run).order_by("createdAt", "id").first()
    prepared = collection.prepare(
        run, state, TARGET, selection={"kind": "collect_page", "ref": task.pk}
    )
    identity = {
        "protocol": "python-foreground-v1",
        "runId": run.pk,
        "revision": 1,
        "stage": "executing",
        "round": state["round"],
        "planVersion": 1,
        "input": prepared["context"],
    }
    work = {
        "protocol": "python-foreground-v1",
        "ownerId": run.projectId.userId_id,
        "runId": run.pk,
        "revision": 1,
        "stage": "executing",
        "identity": identity,
        "context": prepared["context"],
        "request": prepared["request"],
        "requestSha256": text_hash(stringify(prepared["request"])),
        "logicalTaskKey": bound_hash(identity),
        "agentAction": {
            "candidate": {"kind": "collect_page"},
            "summary": "EXPECTED BENEFIT IS NOT A FINDING",
        },
    }
    task.status = "failed"
    task.save(update_fields=["status"])
    step = m.AgentStep.objects.create(
        runId=run,
        sequence=1,
        stage="executing",
        tool="research_collect_page",
        status="completed",
        completedAt=timezone.now(),
        input=stringify(work),
        output=stringify(
            {
                "revision": 1,
                "attemptId": "synthetic",
                "replayed": False,
                "workHash": bound_hash(work),
            }
        ),
    )
    feedback = agent_observation.build(run, state)
    assert feedback["recent_actions"] == [
        {
            "step_id": step.pk,
            "kind": "collect_page",
            "status": "committed",
            "current_task_status": "failed",
        }
    ]
    assert "EXPECTED BENEFIT" not in stringify(feedback)
    step.output = stringify({"revision": 1, "workHash": "invalid"})
    step.save(update_fields=["output"])
    assert agent_observation.build(run, state)["recent_actions"] == []


def test_claim_reviews_are_batched_per_original(monkeypatch):
    run, state, _, _ = reviewed_fixture()
    verify = agent_observation.evaluation_audit.verify_claims
    seen = []

    def record(source):
        seen.append(len(source["claims"]))
        return verify(source)

    monkeypatch.setattr(agent_observation.evaluation_audit, "verify_claims", record)
    result = agent_observation.build(run, state)
    assert seen == [4]
    assert all(scope["reviewed_claims"] == 2 for scope in result["scopes"])


def test_work_window_is_uncertainty_not_an_invalid_review(monkeypatch):
    run, state, _, _ = reviewed_fixture()
    monkeypatch.setattr(agent_observation, "MAX_WORKS", 1)
    result = agent_observation.build(run, state)
    assert "works" in result["truncation_reasons"]
    assert all(
        scope["truncated"] and not scope["invalid_claims"] and not scope["findings"]
        for scope in result["scopes"]
    )
    assert scopes(result)["h1"]["pending_claims"] == 2


@pytest.mark.parametrize(
    "patch",
    [
        {"analyzed_units": True},
        {"analyzed_units": 513},
        {"authority": "execute"},
        {"region": "x" * 121},
    ],
)
def test_feedback_contract_rejects_extra_authority_and_out_of_range_values(patch):
    from pydantic import ValidationError

    from need2code.research.agent_contracts import ResearchFeedback

    run, state, _ = create_run()
    result = agent_observation.build(run, state)
    result["scopes"][0].update(patch)
    with pytest.raises(ValidationError):
        ResearchFeedback.model_validate(result)


def test_whole_observation_limit_never_silently_drops_candidates(monkeypatch):
    run, state, _ = create_run()
    state.update(agent_policy.initial_state({"orchestration_mode": "agent"}))
    expected = controller.candidates(run, state)
    prepared = controller.prepare(run, state, TARGET)
    assert prepared["context"]["observation"]["candidates"] == expected
    before = (
        m.AgentStep.objects.count(),
        m.ResearchUsage.objects.count(),
        m.ResearchMemoryOperation.objects.count(),
    )
    monkeypatch.setattr(agent_observation, "MAX_OBSERVATION_BYTES", 1)
    with pytest.raises(ResearchError, match="AGENT_OBSERVATION_LIMIT"):
        controller.prepare(run, state, TARGET)
    assert (
        m.AgentStep.objects.count(),
        m.ResearchUsage.objects.count(),
        m.ResearchMemoryOperation.objects.count(),
    ) == before
