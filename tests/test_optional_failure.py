"""V2 optional failures require real frozen ledger proof; provider is mocked."""

import json
from copy import deepcopy
from dataclasses import replace
from pathlib import Path
from types import SimpleNamespace

import pytest
from django.db import transaction
from test_tool_turn_repair import TARGET, freeze, model
from test_tool_turn_repair import session as _session_fixture

from need2code.core import models as m
from need2code.core.inquiry_models import ResearchInquiry, ResearchMission
from need2code.research import (
    analysis,
    controller,
    delivery_policy,
    missions,
    native_reply,
    optional_failure,
    path_mission_bindings,
    path_planning,
    session_store,
    tool_loop,
    tool_turn_repair,
)
from need2code.research.identity import stringify, text_hash
from need2code.research.persistence import ResearchError

pytestmark = pytest.mark.django_db(transaction=True)
FIXTURE = json.loads(
    (Path(__file__).parent / "fixtures/r5_optional_failures.json").read_text(
        encoding="utf-8"
    )
)


@pytest.fixture
def fixture(monkeypatch):
    def create(case="invoice", *, originals=1, source_pages=1, v2=True):
        s = _session_fixture.__wrapped__()()
        original = FIXTURE[case]["work"]
        s.work["context"] = deepcopy(original["context"])
        s.work["purpose"] = original["purpose"]
        s.work["agentRuntime"].pop("emptyResponseRepair", None)
        s.work["agentRuntime"].update(
            responseRepair=tool_turn_repair.CONTRACT_V4_PROTOCOL,
            tools=original["agentRuntime"]["tools"],
        )
        if case == "meeting":
            s.work["context"]["pathPlanning"] = path_mission_bindings.extend_scope(
                s.work["context"]["pathPlanning"]
            )
            s.work["context"]["observation"]["path_planning"] = (
                path_planning.prompt_projection(s.work["context"]["pathPlanning"])
            )
        else:
            frozen = s.work["context"]["mission"]
            inquiry = ResearchInquiry.objects.create(
                id=frozen["question_id"],
                runId=s.run,
                revision=1,
                scopeKey="synthetic",
                authorityHash="synthetic",
                data="{}",
            )
            ResearchMission.objects.create(
                id=frozen["id"],
                inquiry=inquiry,
                role=frozen["role"],
                status=frozen["status"],
                version=frozen["version"],
                segment=frozen["segment"],
                data=stringify(frozen["data"]),
            )
        s.state["deliveryPolicy"] = delivery_policy.initial(
            delivery_policy.V2_PROTOCOL if v2 else delivery_policy.PROTOCOL
        )
        s.run.researchState = stringify(s.state)
        s.run.save(update_fields=["researchState"])
        m.AgentStep.objects.filter(runId=s.run, tool="synthetic-parent").update(
            input=stringify(s.work)
        )
        s.store = session_store.SessionStore(s.call, s.work, lambda: None)
        # This fixture isolates recovery proof and transition. It intentionally
        # mocks authorization success; denial gets a separate no-write test.
        handler = SimpleNamespace(
            authorize=lambda *_: None,
            validate=controller.validate if case == "meeting" else missions.validate,
        )
        monkeypatch.setattr(controller, "handler_for_work", lambda _: handler)
        monkeypatch.setattr(tool_loop, "authorize_work", lambda *_: None)
        monkeypatch.setattr(native_reply, "authorize_work", lambda *_: None)
        monkeypatch.setattr(
            analysis, "originals", lambda *_: [{"id": "e", "kind": "body"}] * originals
        )
        from need2code.research import agent_policy

        monkeypatch.setattr(
            agent_policy,
            "usage",
            lambda *_: {"source_pages": source_pages, "model_calls": 2, "actions": 1},
        )
        s.handler = handler
        return s

    return create


def fail(s, monkeypatch, case="invoice"):
    replies = FIXTURE[case]["raw"]
    requests = model(monkeypatch, [replies[-1], replies[-1]])
    turn = freeze(s)

    def validate(raw):
        tool_turn_repair.validate_contract(s.work, raw)
        return s.handler.validate(raw, s.work["context"])

    try:
        tool_turn_repair.execute(
            replace(
                s.call,
                logical_task_key=turn["logicalTaskKey"],
                purpose=turn["purpose"],
                ordinal=0,
            ),
            turn["request"],
            target=TARGET,
            authorize=lambda: None,
            validate=validate,
            cancelled=lambda: False,
            parent_work=s.work,
            turn=turn,
        )
    except ResearchError as error:
        return requests, error
    raise AssertionError("Expected known contract failure")


@pytest.mark.parametrize("case", ["invoice", "finance", "meeting"])
def test_real_bad_response_known_failure_has_one_receipt_no_claim_or_segment_gain(
    monkeypatch, fixture, case
):
    s = fixture(case)
    requests, error = fail(s, monkeypatch, case)
    before = deepcopy(s.work)
    with transaction.atomic():
        assert optional_failure.isolate_failure(s.run, s.state, s.work, error)
    report = delivery_policy.optional_failure_report(s.run, s.state)
    assert optional_failure.verify_report(report) == report
    assert len(report["failures"]) == 1 and len(requests) == 2
    assert report["failures"][0]["purpose"] == s.work["purpose"]
    assert len(report["failures"][0]["attemptIds"]) == 2
    assert (
        s.work == before and not m.ResearchClaimV3.objects.filter(runId=s.run).exists()
    )
    assert (
        s.store.load()["pendingTurn"] is not None
    )  # No invented successful ToolResult.
    if case != "meeting":
        mission = ResearchMission.objects.get(pk=s.work["context"]["mission"]["id"])
        assert mission.status == "technical_failed"
        assert mission.segment == s.work["context"]["mission"]["segment"]
        assert mission.version == s.work["context"]["mission"]["version"] + 1
    else:
        assert s.state["deliveryPolicy"]["optionalFailureClosure"]
    assert m.ResearchUsage.objects.filter(runId=s.run).count() == 2


def test_zero_source_zero_original_coordinator_stays_blocked(monkeypatch, fixture):
    s = fixture("meeting", source_pages=0, originals=0)
    requests, error = fail(s, monkeypatch, "meeting")
    with transaction.atomic():
        assert not optional_failure.isolate_failure(s.run, s.state, s.work, error)
    assert len(requests) == 2 and s.state["deliveryPolicy"]["optionalFailures"] == []


def test_v1_never_gets_isolation(monkeypatch, fixture):
    s = fixture(v2=False)
    requests, error = fail(s, monkeypatch)
    with transaction.atomic():
        assert not optional_failure.isolate_failure(s.run, s.state, s.work, error)
    assert (
        len(requests) == 2
        and delivery_policy.optional_failure_report(s.run, s.state) is None
    )


def test_current_authorization_denial_does_not_write_receipt(monkeypatch, fixture):
    s = fixture()
    requests, error = fail(s, monkeypatch)

    def denied(*_):
        raise ResearchError("MEMORY_ACCESS_REVOKED", 403)

    s.handler.authorize = denied
    with (
        transaction.atomic(),
        pytest.raises(ResearchError, match="MEMORY_ACCESS_REVOKED"),
    ):
        optional_failure.isolate_failure(s.run, s.state, s.work, error)
    assert len(requests) == 2 and not s.state["deliveryPolicy"]["optionalFailures"]


def test_unknown_outcome_does_not_isolate(monkeypatch, fixture):
    s = fixture()
    _, error = fail(s, monkeypatch)
    monkeypatch.setattr(
        optional_failure.ledger,
        "pending_unknown_ids",
        lambda *_args, **_kwargs: ["unknown"],
    )
    with transaction.atomic():
        assert not optional_failure.isolate_failure(s.run, s.state, s.work, error)
    assert not s.state["deliveryPolicy"]["optionalFailures"]


@pytest.mark.parametrize(
    "code",
    [
        "MISSION_EVIDENCE_NOT_BOUND",
        "INQUIRY_SCOPE_CHANGED",
        "MODEL_NATIVE_REPLY_INVALID",
        "MODEL_HTTP_403",
        "AGENT_SESSION_TURN_LIMIT",
    ],
)
def test_non_contract_errors_never_isolate(fixture, code):
    s = fixture()
    with transaction.atomic():
        assert not optional_failure.isolate_failure(
            s.run, s.state, s.work, ResearchError(code, 422)
        )
    assert not s.state["deliveryPolicy"]["optionalFailures"]


def test_side_effect_receipt_blocks_isolation_even_when_final_response_is_invalid(
    monkeypatch, fixture
):
    s = fixture()
    _, error = fail(s, monkeypatch)
    saved = s.store.load()
    saved["turns"][0]["tool_receipts"] = [{"name": "research_message_subagent"}]
    monkeypatch.setattr(session_store, "read_session", lambda *_: saved)
    with transaction.atomic():
        assert not optional_failure.isolate_failure(s.run, s.state, s.work, error)
    assert not s.state["deliveryPolicy"]["optionalFailures"]


def test_native_double_empty_arguments_are_known_bounded_failure(monkeypatch, fixture):
    from test_native_reply import envelope, mock_model

    s = fixture()
    original = FIXTURE["invoice"]["work"]
    s.work["request"] = deepcopy(original["request"])
    s.work["request"]["model"] = TARGET.model
    s.work["requestSha256"] = text_hash(stringify(s.work["request"]))
    for name in ("instructions", "maxToolCallsPerTurn"):
        s.work["agentRuntime"][name] = original["agentRuntime"][name]
    s.work = native_reply.prepare(s.run, s.state, s.work, TARGET)
    m.AgentStep.objects.filter(runId=s.run, tool="synthetic-parent").update(
        input=stringify(s.work)
    )
    s.store = session_store.SessionStore(s.call, s.work, lambda: None)
    wire = native_reply.request_for_turn(s.work, s.work["request"])
    turn = s.store.freeze_turn(
        wire, {"endpoint": TARGET.endpoint, "model": TARGET.model}
    )
    requests = mock_model(monkeypatch, envelope(" \n "))
    invoked = []
    with pytest.raises(ResearchError, match="MODEL_EMPTY_RESPONSE") as failure:
        tool_turn_repair.execute(
            replace(
                s.call,
                logical_task_key=turn["logicalTaskKey"],
                purpose=turn["purpose"],
                ordinal=0,
            ),
            turn["request"],
            target=TARGET,
            authorize=lambda: None,
            validate=lambda raw: invoked.append(raw),
            cancelled=lambda: False,
            parent_work=s.work,
            turn=turn,
        )
    assert len(requests) == 2 and not invoked
    with transaction.atomic():
        assert optional_failure.isolate_failure(s.run, s.state, s.work, failure.value)
    report = delivery_policy.optional_failure_report(s.run, s.state)
    assert report["failures"][0]["errorCode"] == "MODEL_EMPTY_RESPONSE"
    assert len(report["failures"][0]["attemptIds"]) == 2
    assert m.ResearchUsage.objects.filter(runId=s.run, status="failed").count() == 2
    assert (
        ResearchMission.objects.get(pk=s.work["context"]["mission"]["id"]).segment == 0
    )
    assert not m.ResearchClaimV3.objects.filter(runId=s.run).exists()


@pytest.mark.parametrize("boundary", ["analysisAdmission", "closure"])
def test_frozen_admission_report_cannot_gain_later_optional_failure(
    monkeypatch, fixture, boundary
):
    s = fixture()
    _, error = fail(s, monkeypatch)
    if boundary == "analysisAdmission":
        s.state[boundary] = {"frozen": True}
    else:
        s.state["deliveryPolicy"]["closure"] = {"reason": "frozen"}
    with transaction.atomic():
        assert not optional_failure.isolate_failure(s.run, s.state, s.work, error)
    assert not s.state["deliveryPolicy"]["optionalFailures"]


def test_path_pydantic_feedback_corrects_once_then_replays_without_call(
    monkeypatch, fixture
):
    s = fixture("meeting")
    # Counterfactual NEW model replies in the R5 frozen corpus. Saved R5 bytes
    # are never rewritten, accepted as corrected, or committed by this test.
    good = json.loads(FIXTURE["meeting"]["raw"][-1])
    good["mission_updates"] = []
    bad = deepcopy(good)
    bad["paths"][0]["evidence_refs"] = "not-a-list"
    del bad["summary"]
    bad["extra"] = True
    raw = stringify(bad)
    old = deepcopy(s.work)
    old["agentRuntime"]["responseRepair"] = tool_turn_repair.CONTRACT_PROTOCOL
    old["context"] = deepcopy(FIXTURE["meeting"]["work"]["context"])
    assert tool_turn_repair.contract_feedback(old, raw) is None
    feedback = tool_turn_repair.contract_feedback(s.work, raw)
    assert {i["path"] for i in feedback["issues"]} == {
        "$.paths[0].evidence_refs",
        "$.summary",
        "$.extra",
    }
    assert feedback["frozen_mission_bindings"]
    requests = model(monkeypatch, [raw, stringify(good)])
    turn = freeze(s)

    def validate(content):
        tool_turn_repair.validate_contract(s.work, content)
        return s.handler.validate(content, s.work["context"])

    results = []
    for _ in range(2):
        results.append(
            tool_turn_repair.execute(
                replace(
                    s.call,
                    logical_task_key=turn["logicalTaskKey"],
                    purpose=turn["purpose"],
                    ordinal=0,
                ),
                turn["request"],
                target=TARGET,
                authorize=lambda: None,
                validate=validate,
                cancelled=lambda: False,
                parent_work=s.work,
                turn=turn,
            )
        )
    assert (
        results[0]["value"]
        == results[1]["value"]
        == path_planning.PathChoice.model_validate(good).model_dump()
    )
    assert (
        len(requests) == 2
        and len(tool_turn_repair.frozen_calls(s.run, s.state, s.work)) == 1
    )
    assert m.ResearchUsage.objects.filter(runId=s.run).count() == 2
    assert not m.ResearchClaimV3.objects.filter(runId=s.run).exists()


def test_path_shape_error_does_not_mask_unknown_mission_id(fixture):
    s = fixture("meeting")
    value = json.loads(FIXTURE["meeting"]["raw"][-1])
    value["mission_updates"][0]["mission_id"] = "unknown-mission"
    value["paths"][0]["evidence_refs"] = "bad-shape"
    assert tool_turn_repair.contract_feedback(s.work, stringify(value)) is None
