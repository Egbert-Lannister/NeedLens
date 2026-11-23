"""Resume validates every frozen child call before granting unknown retries."""

import copy
import json
import uuid
from datetime import timedelta

import pytest
from django.db import connection
from django.utils import timezone

from need2code.compat import iso_milliseconds
from need2code.core.models import AgentStep, ResearchMemoryOperation
from need2code.research import foreground, ledger
from need2code.research.identity import bound_hash, stringify, text_hash
from need2code.research.persistence import ResearchError


def frozen_call(run, index):
    request = {"sourceId": "hackernews", "query": f"approved-query-{index}"}
    return {
        "protocol": "python-foreground-v1",
        "ownerId": run.projectId.userId_id,
        "runId": run.pk,
        "revision": 1,
        "stage": "executing",
        "logicalTaskKey": bound_hash([run.pk, "parallel-child", index]),
        "purpose": "source_page",
        "target": {"endpoint": "source://native/python-v1", "model": "source/native"},
        "request": request,
        "requestSha256": text_hash(stringify(request)),
        "context": {"taskId": f"synthetic-task-{index}"},
    }


def freeze_batch(run):
    parent_id = uuid.uuid4().hex
    calls = [frozen_call(run, index) for index in range(2)]
    return {
        "context": {"protocol": "research-parallel-v1", "parentStepId": parent_id},
        "request": {
            "children": [{"stepId": uuid.uuid4().hex, "work": call} for call in calls]
        },
    }


def reserve_attempt(run, work):
    call = ledger.Call(
        run.projectId.userId_id,
        run.pk,
        1,
        run.leaseToken,
        work["logicalTaskKey"],
        0,
        work["purpose"],
    )
    return ledger.begin(call, work["requestSha256"], work["target"])


@pytest.fixture
def held_run():
    from test_agent_actions import create_run

    run, _, _ = create_run()
    run.leaseToken = uuid.uuid4().hex
    run.leaseUntil = timezone.now() + timedelta(minutes=5)
    run.save()
    return run


@pytest.mark.django_db
def test_all_children_are_verified_and_legacy_single_scope_is_preserved(held_run):
    work = freeze_batch(held_run)
    children = foreground._recovery_calls(work)
    tickets = [reserve_attempt(held_run, child) for child in children]
    ids = {ticket["row"].pk for ticket in tickets}
    assert (
        foreground._recovery_attempt_ids(
            held_run.projectId.userId_id, held_run.pk, 1, work
        )
        == ids
    )
    assert foreground._recovery_attempt_ids(
        held_run.projectId.userId_id, held_run.pk, 1, children[0]
    ) == {tickets[0]["row"].pk}


@pytest.mark.django_db
@pytest.mark.parametrize(
    "change",
    [
        {"requestSha256": "a" * 64},
        {"targetSha256": "b" * 64},
        {"purpose": "unrelated_request"},
        {"runId": "another-run"},
        {"revision": 2},
        {"logicalTaskKey": "c" * 64},
        {"ordinal": 1},
    ],
)
def test_second_child_attempt_cannot_change_its_frozen_identity(held_run, change):
    work = freeze_batch(held_run)
    tickets = [
        reserve_attempt(held_run, call) for call in foreground._recovery_calls(work)
    ]
    row = tickets[1]["row"]
    row.result = stringify({**json.loads(row.result), **change})
    row.save(update_fields=["result"])
    with pytest.raises(ResearchError, match="^MODEL_RECOVERY_REQUEST_CHANGED$"):
        foreground._recovery_attempt_ids(
            held_run.projectId.userId_id, held_run.pk, 1, work
        )


@pytest.mark.django_db
def test_discarded_child_response_does_not_gain_resume_authority(held_run):
    work = freeze_batch(held_run)
    tickets = [
        reserve_attempt(held_run, call) for call in foreground._recovery_calls(work)
    ]

    def denied():
        raise ResearchError("SOURCE_REVOKED")

    with pytest.raises(ResearchError, match="^SOURCE_REVOKED$"):
        ledger.finish(
            tickets[1],
            {"response": {"content": "{}", "finishReason": "stop", "usage": None}},
            {
                "purpose": "source_page",
                "model": "source/hackernews",
                "inputTokens": None,
                "outputTokens": None,
                "totalTokens": None,
                "durationMs": 0,
                "estimatedCostUsd": None,
                "status": "success",
            },
            denied,
        )
    with pytest.raises(ResearchError, match="^MODEL_RECOVERY_TERMINAL_FAILURE$"):
        foreground._recovery_attempt_ids(
            held_run.projectId.userId_id, held_run.pk, 1, work
        )


@pytest.mark.django_db
@pytest.mark.parametrize("malformed", ["empty", "duplicate", "nested"])
def test_recovery_cannot_expand_or_alias_the_frozen_call_list(held_run, malformed):
    work = freeze_batch(held_run)
    if malformed == "empty":
        work["request"]["children"] = []
    elif malformed == "duplicate":
        work["request"]["children"][1]["work"] = copy.deepcopy(
            work["request"]["children"][0]["work"]
        )
    else:
        work["request"]["children"][1]["work"]["context"]["protocol"] = (
            "research-parallel-v1"
        )
    with pytest.raises(ResearchError, match="^FROZEN_WORK_CHANGED$"):
        foreground._recovery_calls(work)


@pytest.mark.django_db
@pytest.mark.parametrize("outside_unknown", [False, True])
def test_resume_grants_only_unknowns_in_the_validated_batch(
    held_run, monkeypatch, outside_unknown
):
    from need2code.research import parallel

    work = freeze_batch(held_run)
    calls = foreground._recovery_calls(work)
    tickets = [reserve_attempt(held_run, call) for call in calls]
    ledger.finish(
        tickets[0],
        {"response": {"content": "{}", "finishReason": "stop", "usage": None}},
        {
            "purpose": "source_page",
            "model": "source/hackernews",
            "inputTokens": None,
            "outputTokens": None,
            "totalTokens": None,
            "durationMs": 0,
            "estimatedCostUsd": None,
            "status": "success",
        },
    )
    if outside_unknown:
        reserve_attempt(held_run, frozen_call(held_run, 99))
    step = AgentStep.objects.create(
        id=work["context"]["parentStepId"],
        runId=held_run,
        sequence=1,
        stage="executing",
        tool="research_parallel",
        status="failed",
        input=stringify(work),
    )
    held_run.refresh_from_db()
    state = json.loads(held_run.researchState)
    state["foregroundWork"] = {"stepId": step.pk, "workHash": bound_hash(work)}
    held_run.researchState = stringify(state)
    held_run.status = "failed"
    held_run.leaseToken = held_run.leaseUntil = None
    held_run.save()
    original_rows = list(
        ResearchMemoryOperation.objects.filter(
            userId=held_run.projectId.userId_id,
            scope__startswith=f"research-model:v1:{held_run.pk}:",
        )
        .order_by("pk")
        .values_list("id", "result")
    )
    # This test isolates the retry authorization boundary after _work has
    # verified domain preconditions; end-to-end parallel tests cover that gate.
    monkeypatch.setattr(foreground, "_work", lambda *_: (step, work))
    resumed = []

    def resume_children(current):
        assert connection.in_atomic_block
        assert current == work
        resumed.append(True)

    monkeypatch.setattr(parallel, "resume_steps", resume_children)
    body = {
        "expectedRevision": 1,
        "expectedUpdatedAt": iso_milliseconds(held_run.updatedAt),
        "idempotencyKey": uuid.uuid4().hex,
    }
    if outside_unknown:
        with pytest.raises(ResearchError, match="UNKNOWN_CALL_OUTSIDE_FROZEN_WORK"):
            foreground.resume(
                held_run.projectId.userId_id, held_run.projectId_id, held_run.pk, body
            )
    else:
        foreground.resume(
            held_run.projectId.userId_id, held_run.projectId_id, held_run.pk, body
        )
    held_run.refresh_from_db()
    step.refresh_from_db()
    after = json.loads(held_run.researchState)
    assert step.input == stringify(work)
    if outside_unknown:
        assert after.get("allowedUnknownAttemptIds", []) == []
        assert held_run.status == step.status == "failed"
        assert resumed == []
    else:
        assert after["allowedUnknownAttemptIds"] == [tickets[1]["row"].pk]
        assert held_run.status == "running"
        assert step.status == "pending"
        assert resumed == [True]
    assert (
        list(
            ResearchMemoryOperation.objects.filter(
                userId=held_run.projectId.userId_id,
                scope__startswith=f"research-model:v1:{held_run.pk}:",
            )
            .order_by("pk")
            .values_list("id", "result")
        )
        == original_rows
    )
