import json
import uuid
from datetime import timedelta

import pytest
from django.utils import timezone
from django.utils.dateparse import parse_datetime

from need2code.compat import iso_milliseconds
from need2code.core.models import (
    Project,
    ResearchMemoryOperation,
    ResearchUsage,
    User,
    ValidationRun,
)
from need2code.research.identity import UNDEFINED, bound_hash, stringify, text_hash
from need2code.research.ledger import Call, begin, finish, pending_unknown_ids
from need2code.research.persistence import (
    ResearchError,
    acquire_lease,
    fenced,
    release_lease,
)


@pytest.fixture
def owned_run():
    owner = User.objects.create(
        email=f"{uuid.uuid4()}@example.com", password="unusable"
    )
    project = Project.objects.create(
        userId=owner, title="Recovery", ideaDescription="synthetic"
    )
    run = ValidationRun.objects.create(
        projectId=project,
        objective="test",
        engineVersion=3,
        researchState='{"revision":1}',
    )
    return owner, run


def test_js_identity_corner_cases():
    assert (
        stringify({"z": UNDEFINED, "10": 1, "2": 2, "x": None})
        == '{"2":2,"10":1,"x":null}'
    )
    assert (
        stringify([UNDEFINED, -0.0, 1e-7, 1e-6, 1e20, 1e21])
        == "[null,0,1e-7,0.000001,100000000000000000000,1e+21]"
    )
    assert stringify("\ud800") == '"\\ud800"'
    assert stringify("中文😀") == '"中文😀"'


def test_lease_exclusion_expiry_and_rollback(owned_run):
    owner, run = owned_run
    token = acquire_lease(run.pk, owner.pk)
    assert token and acquire_lease(run.pk, owner.pk) is None
    with pytest.raises(ResearchError), fenced(run.pk, owner.pk, token, 1):
        ValidationRun.objects.filter(pk=run.pk).update(
            objective="must rollback",
            leaseUntil=timezone.now() - timedelta(seconds=1),
        )
    run.refresh_from_db()
    assert run.objective == "test"
    release_lease(run.pk, "different-token")
    assert acquire_lease(run.pk, owner.pk) is None


def test_visible_millisecond_compare_and_swap(owned_run):
    owner, run = owned_run
    token = acquire_lease(
        run.pk, owner.pk, parse_datetime(iso_milliseconds(run.updatedAt))
    )
    assert token
    release_lease(run.pk, token)
    # A genuinely stale visible timestamp still fails.
    assert acquire_lease(run.pk, owner.pk, run.updatedAt - timedelta(seconds=1)) is None


def call_for(owner, run, token, unknown=()):
    return Call(owner.pk, run.pk, 1, token, "a" * 64, 0, "research_test", unknown)


def usage():
    return {
        "purpose": "research_test",
        "model": "synthetic",
        "inputTokens": 3,
        "outputTokens": 2,
        "totalTokens": 5,
        "durationMs": 1,
        "estimatedCostUsd": None,
        "status": "success",
    }


def test_response_replay_does_not_create_usage_or_reservation(owned_run):
    owner, run = owned_run
    token = acquire_lease(run.pk, owner.pk)
    call = call_for(owner, run, token)
    target = {"endpoint": "https://example.invalid/v1", "model": "synthetic"}
    ticket = begin(call, "b" * 64, target)
    response = {
        "content": '{"answer":"中文😀"}',
        "finishReason": "stop",
        "usage": {"prompt_tokens": 3, "completion_tokens": 2},
    }
    finish(ticket, {"response": response}, usage())
    replay = begin(call, "b" * 64, target)
    assert replay["replay"] == response
    finish(replay, {}, usage())
    assert ResearchUsage.objects.filter(runId=run).count() == 1
    assert ResearchMemoryOperation.objects.filter(scope=call.scope).count() == 1
    with pytest.raises(ResearchError, match="REQUEST_CHANGED"):
        begin(call, "c" * 64, target)


def test_unknown_attempt_needs_explicit_resume_and_consumes_budget(owned_run):
    owner, run = owned_run
    unknown = []
    target = {"endpoint": "https://example.invalid", "model": "test"}
    for index in range(3):
        token = acquire_lease(run.pk, owner.pk)
        if index:
            with pytest.raises(ResearchError, match="UNKNOWN_REQUIRES_RESUME"):
                begin(call_for(owner, run, token), "b" * 64, target)
        ticket = begin(call_for(owner, run, token, tuple(unknown)), "b" * 64, target)
        unknown.append(ticket["row"].pk)
        release_lease(run.pk, token)
    token = acquire_lease(run.pk, owner.pk)
    with pytest.raises(ResearchError, match="BUDGET_EXHAUSTED"):
        begin(call_for(owner, run, token, tuple(unknown)), "b" * 64, target)


def test_revocation_discards_body_but_keeps_usage(owned_run):
    owner, run = owned_run
    token = acquire_lease(run.pk, owner.pk)
    ticket = begin(
        call_for(owner, run, token),
        "b" * 64,
        {"endpoint": "https://example.invalid", "model": "test"},
    )

    def denied():
        raise ResearchError("MEMORY_ACCESS_REVOKED", 403)

    with pytest.raises(ResearchError, match="MEMORY_ACCESS_REVOKED"):
        finish(
            ticket,
            {
                "response": {
                    "content": "private material",
                    "finishReason": "stop",
                    "usage": None,
                }
            },
            usage(),
            denied,
        )
    row = ResearchMemoryOperation.objects.get(pk=ticket["row"].pk)
    result = json.loads(row.result)
    assert result["status"] == "response_discarded" and "response" not in result
    assert "private material" not in row.result
    assert ResearchUsage.objects.get(runId=run).status == "failed"


def test_inherited_legacy_quota_keeps_unknown_and_only_remaining_slot(owned_run):
    owner, run = owned_run
    token = acquire_lease(run.pk, owner.pk)
    call = call_for(owner, run, token)
    target = {"endpoint": "https://example.invalid", "model": "synthetic"}
    proof = {
        "protocol": "reviewed-source-transition-v2",
        "sourceManifestSha256": "1" * 64,
        "sourceExecution": "saved-execution",
        "sourceRequestSha256": "2" * 64,
        "sourceCodeSha256": "3" * 64,
        "targetCodeSha256": "4" * 64,
        "sourceCallNumber": 2,
        "priorPhysicalAttempts": 2,
        "lastObservedAt": "2026-10-29T00:00:00.000Z",
        "sourceTaskKeys": ["batch-a"],
        "successorTaskKeys": ["batch-a"],
        "mappingSha256": "5" * 64,
    }
    work = {
        "protocol": "exact-inflight-work-v1",
        "ownerId": owner.pk,
        "runId": run.pk,
        "revision": 1,
        "kind": "analysis",
        "taskKeys": ["batch-a"],
        "source": {
            key: proof[key]
            for key in (
                "sourceManifestSha256",
                "sourceExecution",
                "sourceRequestSha256",
                "sourceCodeSha256",
                "targetCodeSha256",
                "sourceCallNumber",
            )
        },
        "contextSha256": "6" * 64,
        "registeredAt": proof["lastObservedAt"],
        "status": "ready",
        "logicalTaskKey": call.logical_task_key,
        "requestSha256": "b" * 64,
        "mappingSha256": proof["mappingSha256"],
    }
    ValidationRun.objects.filter(pk=run.pk).update(
        researchState=stringify({"revision": 1, "inflightWork": work})
    )
    digest = bound_hash(
        {
            "requestSha256": "b" * 64,
            "targetSha256": bound_hash(target),
            "purpose": call.purpose,
        }
    )
    originals = []
    for physical, status in ((1, "inherited_retry"), (2, "inherited_unknown")):
        saved = {
            "protocol": "persistent-model-attempts-v1",
            "runId": run.pk,
            "revision": 1,
            "logicalTaskKey": call.logical_task_key,
            "ordinal": 0,
            "purpose": call.purpose,
            "physicalAttempt": physical,
            "leaseTokenSha256": text_hash("old-external-lease"),
            "requestSha256": "b" * 64,
            "targetSha256": bound_hash(target),
            "status": status,
            "startedAt": proof["lastObservedAt"],
            "unknownOutcomePossible": True,
            "predecessor": proof,
        }
        originals.append(
            ResearchMemoryOperation.objects.create(
                userId=owner.pk,
                scope=call.scope,
                key=str(physical),
                requestHash=digest,
                result=stringify(saved),
            )
        )
    assert pending_unknown_ids(owner.pk, run.pk, 1) == [originals[1].pk]
    with pytest.raises(ResearchError, match="UNKNOWN_REQUIRES_RESUME"):
        begin(call, "b" * 64, target)
    approved_call = call_for(owner, run, token, (originals[1].pk,))
    final_slot = begin(approved_call, "b" * 64, target)
    assert final_slot["attempt"]["physicalAttempt"] == 3
    for row in originals:
        assert ResearchMemoryOperation.objects.get(pk=row.pk).result == row.result
    assert not ResearchUsage.objects.filter(runId=run).exists()
    release_lease(run.pk, token)
    token = acquire_lease(run.pk, owner.pk)
    with pytest.raises(ResearchError, match="BUDGET_EXHAUSTED"):
        begin(
            call_for(
                owner, run, token, tuple(pending_unknown_ids(owner.pk, run.pk, 1))
            ),
            "b" * 64,
            target,
        )


def test_corrupt_checkpoint_never_reserves_new_attempt(owned_run):
    owner, run = owned_run
    token = acquire_lease(run.pk, owner.pk)
    call = call_for(owner, run, token)
    target = {"endpoint": "https://example.invalid", "model": "synthetic"}
    ticket = begin(call, "b" * 64, target)
    corrupted = {
        **ticket["attempt"],
        "status": "response_discarded",
        "retryable": False,
    }
    ResearchMemoryOperation.objects.filter(pk=ticket["row"].pk).update(
        result=stringify(corrupted)
    )
    with pytest.raises(ResearchError, match="CORRUPT_DISCARDED_RESPONSE"):
        begin(call, "b" * 64, target)
    assert ResearchMemoryOperation.objects.filter(scope=call.scope).count() == 1
    with pytest.raises(ResearchError, match="CORRUPT_DISCARDED_RESPONSE"):
        pending_unknown_ids(owner.pk, run.pk, 1)


def test_usage_aggregate_discloses_unsettled_without_loading_bodies(owned_run):
    from django.db import connection
    from django.test.utils import CaptureQueriesContext

    from need2code.research.reads import usage_data

    owner, run = owned_run
    token = acquire_lease(run.pk, owner.pk)
    begin(
        call_for(owner, run, token),
        "b" * 64,
        {"endpoint": "https://example.invalid", "model": "synthetic"},
    )
    with CaptureQueriesContext(connection) as queries:
        disclosure = usage_data(run, owner.pk)
    assert disclosure["actualCallsLowerBound"] == 0 and disclosure["calls"] == 1
    assert (
        disclosure["unknownOutcomeModelCalls"] == 1 and disclosure["unpricedCalls"] == 1
    )
    assert disclosure["estimatedCostUsd"] is None and disclosure["inputTokens"] is None
    assert not any(
        'SELECT "ResearchMemoryOperation"."result"' in query["sql"] for query in queries
    )


def test_pricing_only_uses_explicit_finite_rates_and_reported_usage(monkeypatch):
    from need2code.research.model_client import estimate_cost

    monkeypatch.setenv(
        "RESEARCH_MODEL_PRICES_JSON", '{"frozen/model":{"input":1,"output":2}}'
    )
    assert estimate_cost("frozen/model", 100, 50) == 0.0002
    assert estimate_cost("frozen/model", None, 50) is None
    assert estimate_cost("other/model", 100, 50) is None
    monkeypatch.setenv(
        "RESEARCH_MODEL_PRICES_JSON", '{"frozen/model":{"input":true,"output":2}}'
    )
    assert estimate_cost("frozen/model", 100, 50) is None
