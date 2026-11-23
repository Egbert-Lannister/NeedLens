"""Frozen conversational turns survive crashes without granting new authority."""

import copy
import json
import uuid
from dataclasses import replace
from datetime import timedelta

import pytest
from django.db import connection, transaction
from django.utils import timezone

from need2code.core import models as m
from need2code.research import ledger, memory_deletion, session_store
from need2code.research.identity import bound_hash, stringify
from need2code.research.persistence import ResearchError

pytestmark = pytest.mark.django_db

TARGET = {"endpoint": "https://fixture.invalid/v1", "model": "fixture"}


@pytest.fixture
def session():
    owner = m.User.objects.create(email="session@example.test")
    project = m.Project.objects.create(userId=owner, title="Durable session")
    state = {"revision": 1}
    run = m.ValidationRun.objects.create(
        projectId=project,
        engineVersion=3,
        status="running",
        currentStage="analyzing",
        researchState=stringify(state),
        leaseToken=uuid.uuid4().hex,
        leaseUntil=timezone.now() + timedelta(minutes=5),
    )
    work = {
        "protocol": "python-foreground-v1",
        "ownerId": owner.pk,
        "runId": run.pk,
        "revision": 1,
        "stage": run.currentStage,
        "logicalTaskKey": bound_hash([run.pk, "original-analysis"]),
        "agentRuntime": {"scope": {"dependencies": [{"versionId": "source-version"}]}},
    }
    call = ledger.Call(
        owner.pk, run.pk, 1, run.leaseToken, work["logicalTaskKey"], 0, "analysis"
    )
    calls = []

    def authorize():
        assert connection.in_atomic_block
        calls.append("authorized")

    store = session_store.SessionStore(call, work, authorize)
    return run, state, work, call, store, calls


def request(label="first"):
    return {
        "model": "fixture",
        "messages": [{"role": "user", "content": label}],
        "tools": [],
    }


def response(call, turn, value=None):
    child_call = replace(
        call,
        logical_task_key=turn["logicalTaskKey"],
        purpose=turn["purpose"],
        ordinal=turn["ordinal"],
    )
    ticket = ledger.begin(child_call, turn["requestSha256"], turn["target"])
    value = {"answer": "synthetic"} if value is None else value
    ledger.finish(
        ticket,
        {
            "response": {
                "content": stringify(value),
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
    return {
        "value": value,
        "attemptId": ticket["row"].pk,
        "replayed": "replay" in ticket,
    }


def queue(session, text="Please check the quote", key="message-one", expected=None):
    run, state, work, _, _, _ = session
    with transaction.atomic():
        return session_store.enqueue_message(
            run, state, work, text, f"user:{work['ownerId']}", key, expected
        )


def test_stable_session_and_pending_turn_are_frozen_before_network(session):
    run, state, work, call, store, auth = session
    assert session_store.read_session(run, state, work) is None
    assert session_store.session_status(run, state, work)["version"] == 0
    first = store.load()
    turn = store.freeze_turn(request(), TARGET)
    rebuilt = session_store.SessionStore(call, copy.deepcopy(work), store.authorize)
    assert rebuilt.load()["pendingTurn"] == turn
    assert rebuilt.freeze_turn(request(), TARGET) == turn
    assert rebuilt.load()["modelTurns"] == 1
    assert not m.ResearchMemoryOperation.objects.exists()
    assert not m.AgentStep.objects.filter(status="running").exists()
    assert first["sessionId"] == bound_hash(
        [session_store.PROTOCOL, run.pk, work["logicalTaskKey"]]
    )
    frozen = m.AgentStep.objects.get(pk=turn["stepId"])
    assert json.loads(frozen.input)["request"] == request()
    assert auth
    with pytest.raises(ResearchError, match="MODEL_RECOVERY_REQUEST_CHANGED"):
        store.freeze_turn(request("changed"), TARGET)
    assert session_store.frozen_calls(run, state, work) == [
        {
            key: turn[key]
            for key in (
                "stepId",
                "logicalTaskKey",
                "ordinal",
                "purpose",
                "requestSha256",
                "target",
                "request",
            )
        }
    ]


def test_crash_after_response_replays_paid_call_and_saves_once(session):
    run, _, work, call, store, _ = session
    turn = store.freeze_turn(request(), TARGET)
    result = response(call, turn)
    restarted = session_store.SessionStore(call, work, store.authorize)
    assert restarted.load()["pendingTurn"]["result"] is None
    replay = response(call, restarted.load()["pendingTurn"])
    assert replay["replayed"] and replay["attemptId"] == result["attemptId"]
    checkpoint = {"messages": [{"role": "assistant", "content": "saved feedback"}]}
    tools = [{"call_id": "read_quote", "name": "read_evidence", "value": "quote"}]
    saved = restarted.save_turn(
        turn, replay, checkpoint=checkpoint, tool_receipts=tools
    )
    assert saved["checkpoint"] == checkpoint
    assert (saved["modelTurns"], saved["toolCalls"], saved["pendingTurn"]) == (
        1,
        1,
        None,
    )
    assert saved["turns"][0]["result"]["attemptId"] == result["attemptId"]
    assert saved["turns"][0]["tool_receipts"] == tools
    again = restarted.save_turn(
        turn, result, checkpoint=checkpoint, tool_receipts=tools
    )
    assert again == saved
    assert m.ResearchUsage.objects.filter(runId=run).count() == 1
    assert m.ResearchMemoryOperation.objects.count() == 1


def test_each_turn_has_own_call_identity_and_verified_previous_receipt(session):
    run, state, work, call, store, _ = session
    first = store.freeze_turn(request(), TARGET)
    store.save_turn(first, response(call, first), checkpoint={"messages": ["feedback"]})
    second = store.freeze_turn(request("feedback then second question"), TARGET)
    assert first["logicalTaskKey"] != second["logicalTaskKey"]
    assert first["ordinal"] == second["ordinal"] == 0
    assert [turn["index"] for turn in store.load()["turns"]] == [0, 1]
    assert len(session_store.frozen_calls(run, state, work)) == 2
    first_row = m.AgentStep.objects.get(pk=first["stepId"])
    assert second["previousHash"] == bound_hash(
        {"input": json.loads(first_row.input), "output": json.loads(first_row.output)}
    )


def test_store_does_not_grant_unknown_retry_authority(session):
    _, _, work, call, store, _ = session
    turn = store.freeze_turn(request(), TARGET)
    old = replace(
        call, logical_task_key=turn["logicalTaskKey"], purpose=turn["purpose"]
    )
    ticket = ledger.begin(old, turn["requestSha256"], TARGET)
    m.ValidationRun.objects.filter(pk=call.run_id).update(
        leaseToken="replacement-lease"
    )
    renewed = replace(call, lease_token="replacement-lease")
    restarted = session_store.SessionStore(renewed, work, lambda: None)
    assert restarted.load()["pendingTurn"]["stepId"] == turn["stepId"]
    retry = replace(
        renewed, logical_task_key=turn["logicalTaskKey"], purpose=turn["purpose"]
    )
    with pytest.raises(ResearchError, match="MODEL_RECOVERY_UNKNOWN_REQUIRES_RESUME"):
        ledger.begin(retry, turn["requestSha256"], TARGET)
    assert ledger.pending_unknown_ids(call.owner_id, call.run_id, 1) == [
        ticket["row"].pk
    ]


def test_session_and_turn_cannot_cross_work_or_owner(session):
    run, state, work, _, store, _ = session
    store.load()
    for changed in (
        {**work, "revision": 2},
        {**work, "ownerId": "another-owner"},
        {**work, "agentRuntime": {"scope": {}}},
    ):
        with pytest.raises(ResearchError, match="AGENT_SESSION_CHANGED"):
            session_store.read_session(run, state, changed)


def test_turn_requires_matching_saved_model_response(session):
    _, _, _, call, store, _ = session
    turn = store.freeze_turn(request(), TARGET)
    result = response(call, turn)
    forged = {**result, "attemptId": "nonexistent"}
    with pytest.raises(ResearchError, match="AGENT_TURN_RECEIPT_CHANGED"):
        store.save_turn(turn, forged, checkpoint={})
    assert store.load()["pendingTurn"] is not None
    assert store.load()["toolCalls"] == 0


@pytest.mark.parametrize(
    "tamper",
    [
        "request",
        "checkpoint",
        "turn_result",
        "ledger_response",
        "turn_ref",
        "counts",
        "completed",
    ],
)
def test_single_record_tampering_is_rejected_before_next_request(session, tamper):
    _, _, _, call, store, _ = session
    turn = store.freeze_turn(request(), TARGET)
    result = response(call, turn)
    store.save_turn(
        turn,
        result,
        checkpoint={"messages": ["original"]},
        tool_receipts=[{"call_id": "one"}],
    )
    session_row = m.AgentStep.objects.get(pk=store.load()["sessionId"])
    turn_row = m.AgentStep.objects.get(pk=turn["stepId"])
    if tamper == "request":
        value = json.loads(turn_row.input)
        value["request"]["messages"][0]["content"] = "tampered"
        turn_row.input = stringify(value)
        turn_row.save(update_fields=["input"])
    elif tamper == "turn_result":
        value = json.loads(turn_row.output)
        value["result"]["value"] = {"different": "reply"}
        turn_row.output = stringify(value)
        turn_row.save(update_fields=["output"])
    elif tamper == "ledger_response":
        row = m.ResearchMemoryOperation.objects.get(pk=result["attemptId"])
        value = json.loads(row.result)
        value["response"]["content"] = "changed"
        value["responseSha256"] = bound_hash(value["response"])
        row.result = stringify(value)
        row.save(update_fields=["result"])
    else:
        value = json.loads(session_row.output)
        if tamper == "checkpoint":
            value["checkpoint"]["messages"] = ["replacement"]
        elif tamper == "turn_ref":
            value["turns"][0]["outputHash"] = "0" * 64
        elif tamper == "counts":
            value["toolCalls"] = 0
        else:
            value["completed"] = {"forged": "receipt"}
            session_row.status = "completed"
        session_row.output = stringify(value)
        session_row.save(update_fields=["output", "status"])
    with pytest.raises(ResearchError, match="AGENT_(SESSION|TURN_RECEIPT)_CHANGED"):
        store.freeze_turn(request("next paid request"), TARGET)
    assert m.ResearchUsage.objects.count() == 1


def test_message_append_is_idempotent_versioned_and_preserves_parent_and_lease(session):
    run, state, work, _, store, _ = session
    before = (run.researchState, run.leaseToken, run.leaseUntil, run.updatedAt)
    parent = m.AgentStep.objects.create(
        runId=run,
        sequence=1,
        stage=run.currentStage,
        tool="research_analysis",
        input=stringify(work),
    )
    message = queue(session, expected=0)
    assert queue(session, expected=0) == message
    snapshot = store.load()
    assert snapshot["inbox"] == [
        {
            "id": message["id"],
            "text": "Please check the quote",
            "sender": f"user:{work['ownerId']}",
        }
    ]
    assert session_store.session_status(run, state, work)["pendingMessages"] == 1
    with pytest.raises(ResearchError, match="IDEMPOTENCY_CONFLICT"):
        queue(session, text="different body", expected=0)
    with pytest.raises(ResearchError, match="AGENT_SESSION_CHANGED"):
        queue(session, key="second", expected=0)
    run.refresh_from_db()
    parent.refresh_from_db()
    assert (run.researchState, run.leaseToken, run.leaseUntil, run.updatedAt) == before
    assert json.loads(parent.input) == work
    message_row = m.AgentStep.objects.get(pk=message["id"])
    assert json.loads(message_row.input)["scope"] == work["agentRuntime"]["scope"]


def test_checkpoint_consumes_messages_atomically_and_rejects_stale_cas(session):
    _, _, _, _, store, _ = session
    message = queue(session)
    version = store.load()["version"]
    with pytest.raises(ResearchError, match="AGENT_SESSION_CHANGED"):
        store.checkpoint(
            {"messages": ["not committed"]},
            consumed_message_ids=[message["id"]],
            expected_version=version - 1,
        )
    assert m.AgentStep.objects.get(pk=message["id"]).status == "pending"
    saved = store.checkpoint(
        {"messages": ["consumed"]},
        consumed_message_ids=[message["id"]],
        expected_version=version,
    )
    assert not saved["inbox"]
    assert saved["checkpoint"] == {"messages": ["consumed"]}
    assert m.AgentStep.objects.get(pk=message["id"]).status == "completed"


def test_authorization_failure_rolls_back_checkpoint_and_message_consumption(session):
    _, _, work, call, store, _ = session
    message = queue(session)
    seen = 0

    def revoke_after_write():
        nonlocal seen
        seen += 1
        if seen == 2:
            raise ResearchError("SOURCE_REVOKED")

    denied = session_store.SessionStore(call, work, revoke_after_write)
    with pytest.raises(ResearchError, match="SOURCE_REVOKED"):
        denied.checkpoint(
            {"messages": ["should roll back"]}, consumed_message_ids=[message["id"]]
        )
    assert store.load()["checkpoint"] == {}
    assert store.load()["inbox"][0]["id"] == message["id"]


def test_complete_refuses_inflight_messages_then_replays_completed_receipt(session):
    _, _, work, call, store, _ = session
    turn = store.freeze_turn(request(), TARGET)
    with pytest.raises(ResearchError, match="AGENT_SESSION_PENDING"):
        store.complete({"final": "answer"})
    store.save_turn(turn, response(call, turn), checkpoint={"messages": ["final"]})
    message = queue(session)
    with pytest.raises(ResearchError, match="AGENT_MESSAGES_PENDING"):
        store.complete({"final": "answer"})
    store.checkpoint(
        {"messages": ["final", "handled new message"]},
        consumed_message_ids=[message["id"]],
    )
    finished = store.complete({"final": "answer"})
    restarted = session_store.SessionStore(call, work, store.authorize)
    assert restarted.load()["completed"] == {"final": "answer"}
    assert restarted.complete({"final": "answer"}) == finished
    with pytest.raises(ResearchError, match="AGENT_SESSION_COMPLETED"):
        queue(session, key="after-completion")


def test_message_status_alone_cannot_fake_consumption(session):
    _, _, _, _, store, _ = session
    message = queue(session)
    m.AgentStep.objects.filter(pk=message["id"]).update(status="completed")
    with pytest.raises(ResearchError, match="AGENT_SESSION_CHANGED"):
        store.load()


def test_paused_run_accepts_inbox_but_cannot_execute_session(session):
    run, _, _, _, store, _ = session
    store.load()
    m.ValidationRun.objects.filter(pk=run.pk).update(status="paused", leaseToken=None)
    message = queue(session)
    assert message["status"] == "pending"
    with pytest.raises(ResearchError, match="STALE_EXECUTION"):
        store.load()


def test_session_input_and_messages_retain_structured_purge_dependencies(session):
    _, _, _, _, store, _ = session
    store.load()
    message = queue(session)
    for row in m.AgentStep.objects.filter(
        pk__in=[store.load()["sessionId"], message["id"]]
    ):
        assert memory_deletion.references_versions(row.input, {"source-version"})


def test_readonly_status_and_call_enumeration_do_not_create_missing_session(session):
    run, state, work, _, _, _ = session
    assert session_store.frozen_calls(run, state, work) == []
    assert not session_store.session_status(run, state, work)["completed"]
    assert not m.AgentStep.objects.exists()


def test_permanent_source_purge_removes_conversation_requests_and_responses(session):
    run, _, work, call, store, _ = session
    doc = m.ResearchDocument.objects.create(
        userId=work["ownerId"], originKey="session-source", sourceUrl=""
    )
    m.ResearchDocumentVersion.objects.create(
        id="source-version",
        documentId=doc,
        contentHash="source-content",
        data=stringify({"text": "private source material"}),
    )
    turn = store.freeze_turn(request("private source material"), TARGET)
    store.save_turn(
        turn, response(call, turn), checkpoint={"messages": ["private source material"]}
    )
    queue(session, text="private source material")
    assert memory_deletion.dependent_run_ids(work["ownerId"], [doc.pk], []) == {run.pk}
    with transaction.atomic():
        result = memory_deletion.purge_document(work["ownerId"], doc.pk)
    assert result["affectedRunIds"] == [run.pk]
    run.refresh_from_db()
    assert run.status == "cancelled" and json.loads(run.researchState)["purged"]
    assert all(
        row.input == "{}" and "private source material" not in (row.output or "")
        for row in m.AgentStep.objects.filter(runId=run)
    )
    assert not m.ResearchMemoryOperation.objects.filter(
        scope__startswith=f"research-model:v1:{run.pk}:"
    ).exists()
    assert m.ResearchUsage.objects.filter(runId=run).count() == 1
    with pytest.raises(ResearchError, match="STALE_EXECUTION"):
        store.load()
