"""Frozen native submission transport: real ledgers and unchanged domain checks."""

from copy import deepcopy

import httpx
import pytest
from test_model_client import make_call
from test_tool_turn_repair import session  # noqa: F401 - isolated durable fixture

from need2code.core.models import AgentStep, ResearchMemoryOperation, ResearchUsage
from need2code.research import (
    agent_policy,
    delivery_policy,
    model_client,
    native_reply,
    session_store,
    tool_loop,
)
from need2code.research.identity import bound_hash, stringify, text_hash
from need2code.research.persistence import ResearchError

pytestmark = pytest.mark.django_db(transaction=True)
TARGET = model_client.ModelTarget(
    "https://fixture.invalid/v1", "fixture", "fixture", "synthetic"
)


def prepared():
    schema = {
        "type": "object",
        "properties": {"answer": {"$ref": "#/$defs/Answer"}},
        "$defs": {"Answer": {"type": "string"}},
        "required": ["answer"],
        "additionalProperties": False,
    }
    return {
        "purpose": "research_mission",
        "context": {"mission": "synthetic"},
        "request": {
            "model": TARGET.model,
            "messages": [
                {
                    "role": "system",
                    "content": "Return JSON.\nSchema: " + stringify(schema),
                }
            ],
            "response_format": {"type": "json_object"},
            "reasoning_effort": "low",
        },
        "agentRuntime": {
            "instructions": tool_loop.BATCH_INSTRUCTIONS
            + tool_loop.STRUCTURED_OUTPUT_CONTRACT,
            "tools": [
                {
                    "name": "research_read",
                    "parameters": {
                        "type": "object",
                        "properties": {},
                        "additionalProperties": False,
                    },
                }
            ],
            "maxToolCallsPerTurn": 4,
        },
    }


def native_work():
    state = {"deliveryPolicy": delivery_policy.initial(delivery_policy.V2_PROTOCOL)}
    return state, native_reply.prepare(None, state, prepared(), TARGET)


def request():
    _, work = native_work()
    return native_reply.request_for_turn(work, work["request"])


def envelope(
    arguments=' {"answer":"quoted exact"} \n',
    *,
    finish="tool_calls",
    name=native_reply.FUNCTION,
):
    return {
        "id": "fixture-completion",
        "choices": [
            {
                "index": 0,
                "message": {
                    "role": "assistant",
                    "content": "",
                    "tool_calls": [
                        {
                            "id": "fixture-call",
                            "type": "function",
                            "function": {"name": name, "arguments": arguments},
                        }
                    ],
                },
                "finish_reason": finish,
            }
        ],
        "usage": {
            "prompt_tokens": 20,
            "completion_tokens": 5,
            "total_tokens": 25,
            "prompt_cache_hit_tokens": 7,
        },
    }


def mock_model(monkeypatch, value):
    requests = []

    async def send(target, body, timeout, cancelled):
        requests.append(model_client.strict_json(body.decode()))
        if isinstance(value, Exception):
            raise value
        return 200, {}, stringify(value)

    monkeypatch.setattr(model_client, "_request", send)
    return requests


def test_only_explicit_v2_runtime_changes_transport_and_keeps_final_domain_mode():
    old = prepared()
    for state in ({}, {"deliveryPolicy": delivery_policy.initial()}):
        assert native_reply.prepare(None, state, deepcopy(old), TARGET) == old
    state, work = native_work()
    assert work["request"] == old["request"]
    assert work["context"] == old["context"]
    direct = deepcopy(old)
    del direct["agentRuntime"]
    assert native_reply.prepare(None, state, direct, TARGET) == direct
    assert direct["request"]["reasoning_effort"] == "low"
    wire = native_reply.request_for_turn(work, work["request"])
    assert wire["thinking"] == {"type": "disabled"}
    assert "reasoning_effort" not in wire and "response_format" not in wire
    assert len(wire["tools"]) == 1 and "strict" not in wire["tools"][0]["function"]
    assert wire["tool_choice"]["function"]["name"] == native_reply.FUNCTION
    native_reply.authorize_work(None, state, work)
    native_reply.authorize_request(work, wire)


def test_schema_refs_and_runtime_authority_are_frozen_not_reinterpreted():
    state, work = native_work()
    schema = work["agentRuntime"]["replyTransport"]["parameters"]
    assert (
        schema["$defs"]["final"]["properties"]["answer"]["$ref"]
        == "#/$defs/final/$defs/Answer"
    )
    changed = deepcopy(work)
    changed["agentRuntime"]["replyTransport"]["parameters"]["anyOf"].clear()
    changed["agentRuntime"]["replyTransport"]["parametersHash"] = bound_hash(
        changed["agentRuntime"]["replyTransport"]["parameters"]
    )
    with pytest.raises(ResearchError, match="NATIVE_REPLY_CONTRACT_CHANGED"):
        native_reply.authorize_work(None, state, changed)
    with pytest.raises(ResearchError, match="NATIVE_REPLY_CONTRACT_CHANGED"):
        native_reply.authorize_work(None, {}, work)
    changed = request()
    changed["thinking"] = {"type": "enabled"}
    with pytest.raises(ResearchError, match="NATIVE_REPLY_CONTRACT_CHANGED"):
        native_reply.authorize_request(work, changed)
    with pytest.raises(ResearchError, match="NATIVE_REPLY_CONTRACT_CHANGED"):
        native_reply.authorize_request(prepared(), request())


def test_native_success_replays_exact_arguments_and_original_metadata_once(monkeypatch):
    value = envelope()
    requests = mock_model(monkeypatch, value)
    call, run = make_call()
    seen = []

    def validate(raw):
        seen.append(raw)
        return model_client.strict_json(raw)

    first = model_client.execute(call, request(), target=TARGET, validate=validate)
    second = model_client.execute(call, request(), target=TARGET, validate=validate)
    exact = value["choices"][0]["message"]["tool_calls"][0]["function"]["arguments"]
    assert seen == [exact, exact]
    assert first["value"] == second["value"] == {"answer": "quoted exact"}
    assert second["replayed"] and len(requests) == 1
    assert first["response"]["finishReason"] == "tool_calls"
    assert first["response"]["nativeReply"]["envelope"] == value
    assert native_reply.normal_completion(first["response"])
    usage = ResearchUsage.objects.get(runId=run)
    assert usage.totalTokens == 25 and usage.status == "success"
    changed = request()
    changed["tools"][0]["function"]["parameters"]["description"] = "changed"
    with pytest.raises(ResearchError, match="REQUEST_CHANGED"):
        model_client.execute(call, changed, target=TARGET)
    assert len(requests) == 1


@pytest.mark.parametrize(
    "failure",
    [
        "wrong_name",
        "multiple",
        "truncated",
        "stop",
        "mixed_content",
        "nonstring",
        "missing_choices",
    ],
)
def test_known_invalid_native_transport_is_billed_persisted_and_never_validated(
    monkeypatch, failure
):
    value = envelope()
    choice = value["choices"][0]
    call_data = choice["message"]["tool_calls"][0]
    if failure == "wrong_name":
        call_data["function"]["name"] = "research_collect_page"
    elif failure == "multiple":
        choice["message"]["tool_calls"].append(deepcopy(call_data))
    elif failure == "truncated":
        choice["finish_reason"] = "length"
    elif failure == "stop":
        choice["finish_reason"] = "stop"
    elif failure == "mixed_content":
        choice["message"]["content"] = "<DSML>not a native-only submission</DSML>"
    elif failure == "nonstring":
        call_data["function"]["arguments"] = {"answer": "no coercion"}
    else:
        value["choices"] = []
    requests = mock_model(monkeypatch, value)
    call, run = make_call()
    invoked = []
    for _ in range(2):
        with pytest.raises(
            ResearchError, match="MODEL_OUTPUT_TRUNCATED|MODEL_NATIVE_REPLY_INVALID"
        ):
            model_client.execute(
                call, request(), target=TARGET, validate=lambda raw: invoked.append(raw)
            )
    assert not invoked and len(requests) == 1
    usage = ResearchUsage.objects.get(runId=run)
    assert usage.totalTokens == 25 and usage.status == "failed"
    saved = model_client.strict_json(
        ResearchMemoryOperation.objects.get(scope=call.scope).result
    )
    assert saved["status"] == "response"
    assert saved["response"]["nativeReply"]["envelope"] == value
    assert not native_reply.normal_completion(saved["response"])


@pytest.mark.parametrize(
    "arguments,code",
    [
        ("<DSML>{}</DSML>", "MODEL_INVALID_JSON"),
        ('{"answer":1,"answer":2}', "MODEL_DUPLICATE_JSON_KEYS"),
    ],
)
def test_native_arguments_still_use_exact_strict_json_without_cleaning(
    monkeypatch, arguments, code
):
    requests = mock_model(monkeypatch, envelope(arguments))
    call, run = make_call()
    for _ in range(2):
        with pytest.raises(ResearchError, match=code):
            model_client.execute(
                call, request(), target=TARGET, validate=model_client.strict_json
            )
    assert (
        len(requests) == 1 and ResearchUsage.objects.get(runId=run).status == "failed"
    )


def test_domain_rejection_is_not_native_acceptance(monkeypatch):
    mock_model(monkeypatch, envelope('{"answer":"synthetic unsupported quote"}'))
    call, _ = make_call()

    def validate(raw):
        raise ResearchError("CLAIM_QUOTE_NOT_GROUNDED", 422)

    with pytest.raises(ResearchError, match="CLAIM_QUOTE_NOT_GROUNDED"):
        model_client.execute(call, request(), target=TARGET, validate=validate)


def test_empty_native_arguments_are_known_terminal_content_failure(monkeypatch):
    requests = mock_model(monkeypatch, envelope(" \n "))
    call, run = make_call()
    called = []
    with pytest.raises(ResearchError, match="MODEL_EMPTY_RESPONSE"):
        model_client.execute(
            call, request(), target=TARGET, validate=lambda raw: called.append(raw)
        )
    saved = model_client.strict_json(
        ResearchMemoryOperation.objects.get(scope=call.scope).result
    )
    assert native_reply.normal_completion(saved["response"])
    assert saved["response"]["content"] == " \n "
    assert not called and len(requests) == 1
    assert ResearchUsage.objects.get(runId=run).status == "failed"


def test_unknown_transport_failure_has_no_fake_native_response(monkeypatch):
    mock_model(monkeypatch, httpx.ReadTimeout("synthetic"))
    call, run = make_call()
    with pytest.raises(ResearchError, match="MODEL_TIMEOUT"):
        model_client.execute(call, request(), target=TARGET)
    saved = model_client.strict_json(
        ResearchMemoryOperation.objects.get(scope=call.scope).result
    )
    assert "response" not in saved
    usage = ResearchUsage.objects.get(runId=run)
    assert usage.totalTokens is None and usage.status == "failed"


def test_unmarked_content_json_persistence_keeps_original_shape(monkeypatch):
    value = {
        "choices": [
            {"message": {"content": '{"answer":"old"}'}, "finish_reason": "stop"}
        ],
        "usage": None,
    }
    mock_model(monkeypatch, value)
    call, _ = make_call()
    result = model_client.execute(
        call, prepared()["request"], target=TARGET, validate=model_client.strict_json
    )
    assert result["response"] == {
        "content": '{"answer":"old"}',
        "finishReason": "stop",
        "usage": None,
    }


def test_native_session_turn_rejects_transport_tampering_on_resealed_row(session):  # noqa: F811
    s = session()
    _, p = native_work()
    s.work.update(p)
    s.work["requestSha256"] = text_hash(stringify(s.work["request"]))
    AgentStep.objects.filter(runId=s.run).update(input=stringify(s.work))
    store = session_store.SessionStore(s.call, s.work, lambda: None)
    wire = native_reply.request_for_turn(s.work, s.work["request"])
    turn = store.freeze_turn(wire, {"endpoint": TARGET.endpoint, "model": TARGET.model})
    assert store.load()["pendingTurn"] == turn
    altered = deepcopy(wire)
    altered["tools"][0]["function"]["name"] = "unauthorized"
    with pytest.raises(ResearchError, match="REQUEST_CHANGED"):
        store.freeze_turn(altered, {"endpoint": TARGET.endpoint, "model": TARGET.model})
    with pytest.raises(ResearchError, match="NATIVE_REPLY_CONTRACT_CHANGED"):
        native_reply.authorize_request(s.work, altered)


def test_v2_entry_is_explicit_and_approval_authority_includes_reasoning_scope():
    common = {
        "orchestration_mode": "agent",
        "agent_runtime": "tools",
        "agent_research": True,
    }
    old = agent_policy.initial_state(
        {**common, "agent_delivery_policy": delivery_policy.PROTOCOL}
    )
    new = agent_policy.initial_state(
        {**common, "agent_delivery_policy": delivery_policy.V2_PROTOCOL}
    )
    assert old["deliveryPolicy"] == delivery_policy.initial()
    config = delivery_policy.authority(new)["config"]
    assert config["replyTransportScope"] == "tool-runtime-only"
    assert config["replyTransportThinking"] == "disabled"


def test_replan_preserves_explicit_v2_policy_and_clears_previous_admission():
    import json

    from test_agent_actions import create_run

    from need2code.compat import iso_milliseconds
    from need2code.research import revisions

    run, state, _ = create_run(tasks=False)
    state.update(
        agent_policy.initial_state(
            {
                "orchestration_mode": "agent",
                "agent_runtime": "tools",
                "agent_research": True,
                "agent_delivery_policy": delivery_policy.V2_PROTOCOL,
            }
        )
    )
    state["deliveryPolicy"]["closure"] = {"reason": "synthetic_finished_boundary"}
    state["analysisAdmission"] = {"synthetic": "old revision admission"}
    run.status, run.researchState = "paused", stringify(state)
    run.save()
    revisions.replan(
        run.projectId.userId_id,
        run.projectId_id,
        run.pk,
        {
            "expectedRevision": 1,
            "expectedUpdatedAt": iso_milliseconds(run.updatedAt),
            "idempotencyKey": "native-new-revision",
            "research_again": True,
        },
    )
    run.refresh_from_db()
    current = json.loads(run.researchState)
    assert current["revision"] == 2 and "analysisAdmission" not in current
    assert current["deliveryPolicy"] == delivery_policy.initial(
        delivery_policy.V2_PROTOCOL
    )
