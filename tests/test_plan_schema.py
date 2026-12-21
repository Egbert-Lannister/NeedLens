"""Model-facing plan schema must match the strict optional-field validator."""

import copy
import json
import uuid
from types import SimpleNamespace
from typing import Any

import pytest
from pydantic import BaseModel, ValidationError

from need2code.research import definition
from need2code.research.plans import Contract, Market, Plan, Task, parse_plan
from need2code.research.policies import PLANNING_PROTOCOL


@pytest.mark.parametrize(
    "model,value,field",
    [
        (Market, {"language": "en", "priority": 1}, "region"),
        (
            Task,
            {
                "id": "t1",
                "kind": "discover",
                "sourceId": "github",
                "query": "duplicate issues",
                "language": "en",
                "hypothesisIds": ["h1"],
                "rationale": "Inspect source context",
            },
            "region",
        ),
    ],
)
def test_missing_region_is_valid_but_model_schema_and_validator_reject_null(
    model, value, field
):
    assert field not in model.model_validate(value).model_dump(exclude_none=True)
    schema = model.model_json_schema()
    assert field not in schema["required"]
    assert schema["properties"][field] == {"title": "Region", "type": "string"}
    with pytest.raises(ValidationError, match="must be omitted, not null"):
        model.model_validate({**value, field: None})


def test_planning_request_schema_is_the_accepted_reply():
    from test_plan_commands import plan_fixture

    from need2code.research import planning
    from need2code.research.identity import stringify
    from need2code.research.persistence import ResearchError

    schema = planning.PlanningReply.model_json_schema()
    assert schema["required"] == ["questions", "plan"]
    assert schema["properties"]["questions"]["maxItems"] == 3
    assert {"$ref": "#/$defs/Plan"} in schema["properties"]["plan"]["anyOf"]
    assert {"type": "null"} in schema["properties"]["plan"]["anyOf"]
    assert schema["$defs"]["Clarification"]["required"] == ["id", "question"]
    assert schema["$defs"]["Clarification"]["properties"]["reason"] == {
        "title": "Reason",
        "type": "string",
    }
    assert schema["$defs"]["Task"]["properties"]["region"]["type"] == "string"
    plan = plan_fixture()
    plan["decisionFrame"] = {
        "protocol": "decision-frame-v1",
        "question": "What should we validate next?",
        "stage": "explore",
        "scope": "Public GitHub discussion only",
        "investmentLimit": "No spend until a separate decision",
        "options": [
            {
                "id": "search",
                "label": "Search public discussions",
                "action": "public_research",
            },
            {"id": "hold", "label": "Hold", "action": "hold"},
        ],
    }
    context = {
        "objective": plan["objective"],
        "answers": {},
        "sourceIds": plan["sourceIds"],
        "markets": plan["markets"],
        "sourceStatuses": [
            {"sourceId": "github", "discovery": "unverified", "detail": "unverified"}
        ],
        "project": {},
        "history": [],
    }
    with pytest.raises(ResearchError, match="INVALID_PLANNING_OUTPUT"):
        planning.validate(stringify(plan), context)
    accepted = planning.validate(stringify({"questions": [], "plan": plan}), context)
    assert (
        accepted["questions"] == []
        and accepted["plan"]["objective"] == plan["objective"]
    )
    clarifying = planning.validate(
        stringify(
            {
                "questions": [{"id": "audience", "question": "Who is it for?"}],
                "plan": None,
            }
        ),
        context,
    )
    assert clarifying["plan"] is None and clarifying["questions"][0]["id"] == "audience"


@pytest.mark.django_db
def test_planning_prepare_sends_the_reply_schema():
    from types import SimpleNamespace

    from need2code.core.models import Project, User, ValidationRun
    from need2code.research import planning

    user = User.objects.create(email=f"reply-schema-{uuid.uuid4().hex}@example.invalid")
    project = Project.objects.create(userId=user, title="Reply schema")
    run = ValidationRun.objects.create(
        projectId=project, objective="Research a question", researchState="{}"
    )
    prepared = planning.prepare(
        run,
        {
            "planningProtocol": PLANNING_PROTOCOL,
            "answers": {},
            "messages": [],
            "markets": [{"language": "en", "priority": 1}],
            "sourceIds": ["github"],
        },
        SimpleNamespace(model="fixture"),
    )
    emitted = json.loads(
        prepared["request"]["messages"][0]["content"].split("\nPlan schema: ", 1)[1]
    )
    assert emitted == planning.PlanningReply.model_json_schema()


def test_nested_plan_schema_and_actual_prepared_model_request_exclude_null_defaults():
    from test_plan_commands import plan_fixture

    plan = plan_fixture()
    parsed = parse_plan(plan)
    assert "region" not in parsed["tasks"][0]
    prepared = definition.prepare_model_work(
        purpose="research_planning",
        context={},
        target=SimpleNamespace(model="fixture"),
        skill_name="research-planning",
        payload={},
        contract=Plan,
        schema_prefix="\nPlan schema: ",
    )
    emitted = json.loads(
        prepared["request"]["messages"][0]["content"].split("\nPlan schema: ")[1]
    )
    assert emitted == Plan.model_json_schema()
    assert emitted["$defs"]["Task"]["properties"]["region"]["type"] == "string"
    assert emitted["$defs"]["Market"]["properties"]["region"]["type"] == "string"
    assert emitted["properties"]["autonomy"] == {"$ref": "#/$defs/ResearchAutonomy"}
    assert emitted["properties"]["decisionFrame"] == {"$ref": "#/$defs/DecisionFrame"}
    assert "autonomy" not in emitted["required"]
    assert "decisionFrame" not in emitted["required"]
    for field in emitted["$defs"]["Task"]["properties"].values():
        assert field.get("default", "absent") is not None
        assert {"type": "null"} not in field.get("anyOf", [])
    invalid = copy.deepcopy(plan)
    invalid["tasks"][0]["region"] = None
    with pytest.raises(ValidationError):
        Plan.model_validate(invalid)


def test_contract_schema_only_constrains_direct_properties_not_nullable_list_items_or_unrelated_models():
    class Loose(BaseModel):
        note: str | None = None

    class Probe(Contract):
        choice: str | int | None = None
        free: Any = None
        values: list[str | None]
        loose: Loose

    schema = Probe.model_json_schema()
    assert schema["properties"]["choice"]["anyOf"] == [
        {"type": "string"},
        {"type": "integer"},
    ]
    assert schema["properties"]["free"]["not"] == {"type": "null"}
    assert {"type": "null"} in schema["properties"]["values"]["items"]["anyOf"]
    assert {"type": "null"} in schema["$defs"]["Loose"]["properties"]["note"]["anyOf"]
    assert (
        Probe.model_validate({"values": [None], "loose": {"note": None}}).loose.note
        is None
    )
    with pytest.raises(ValidationError):
        Probe.model_validate({"values": [None], "loose": {}, "choice": None})
    primitive = Probe.model_json_schema(union_format="primitive_type_array")
    assert primitive["properties"]["choice"]["type"] == ["string", "integer"]
    # Serialization still describes the actual default-valued model instance;
    # only validation/request schemas must describe omitted rather than null.
    serialized = Probe.model_json_schema(mode="serialization")
    assert {"type": "null"} in serialized["properties"]["choice"]["anyOf"]


@pytest.mark.django_db(transaction=True)
def test_invalid_plan_exhausts_attempts_and_schema_fix_does_not_rebill(
    monkeypatch,
):
    from test_plan_commands import plan_fixture

    from need2code.compat import iso_milliseconds
    from need2code.core.models import (
        AgentStep,
        Project,
        ResearchMemoryOperation,
        ResearchUsage,
        User,
        ValidationRun,
    )
    from need2code.research import foreground, intake, model_client, planning
    from need2code.research.identity import stringify
    from need2code.research.persistence import ResearchError

    user = User.objects.create(email=f"schema-{uuid.uuid4().hex}@example.invalid")
    project = Project.objects.create(userId=user, title="Nullable-schema regression")
    run_id = intake.create(
        user.pk,
        project.pk,
        {
            "objective": "Research a question",
            "source_ids": ["github"],
            "markets": [{"language": "en", "priority": 1}],
            "idempotencyKey": uuid.uuid4().hex,
        },
    )
    run = ValidationRun.objects.get(pk=run_id)
    # This regression represents a request frozen before the v2 contract.
    old_state = json.loads(run.researchState)
    old_state.pop("planningResponseProtocol", None)
    run.researchState = stringify(old_state)
    run.save(update_fields=["researchState"])
    target = model_client.ModelTarget(
        "https://fixture.invalid/v1", "fixture", "fixture", "synthetic-secret"
    )
    monkeypatch.setattr(model_client, "configured_target", lambda _: target)
    physical_requests = []
    invalid = plan_fixture()
    invalid["tasks"][0]["region"] = None

    async def request(current_target, body, timeout, cancelled):
        physical_requests.append(body)
        return (
            200,
            {},
            stringify(
                {
                    "choices": [
                        {
                            "message": {
                                "content": stringify({"questions": [], "plan": invalid})
                            },
                            "finish_reason": "stop",
                        }
                    ],
                    "usage": {
                        "prompt_tokens": 10,
                        "completion_tokens": 20,
                        "total_tokens": 30,
                    },
                }
            ).encode("utf-8"),
        )

    monkeypatch.setattr(model_client, "_request", request)

    def command():
        run.refresh_from_db()
        return {
            "expectedRevision": 1,
            "expectedUpdatedAt": iso_milliseconds(run.updatedAt),
            "idempotencyKey": uuid.uuid4().hex,
        }

    with monkeypatch.context() as old_installation:
        legacy_schema = Plan.model_json_schema(mode="serialization")
        old_installation.setattr(
            planning.PlanningReply,
            "model_json_schema",
            classmethod(lambda cls: legacy_schema),
        )
        with pytest.raises(ResearchError, match="INVALID_PLAN"):
            foreground.advance(user.pk, project.pk, run.pk, command())
    step = AgentStep.objects.get(runId=run)
    frozen = step.input
    attempts = ResearchMemoryOperation.objects.filter(
        scope__startswith=f"research-model:v1:{run.pk}:"
    ).order_by("key")
    receipts = list(attempts.values_list("result", flat=True))
    assert len(physical_requests) == len(receipts) == 3
    assert len(set(physical_requests)) == 1
    usage = ResearchUsage.objects.filter(runId=run)
    assert list(usage.values_list("status", "totalTokens")) == [("failed", 30)] * 3
    records = [json.loads(receipt) for receipt in receipts]
    assert [record["physicalAttempt"] for record in records] == [1, 2, 3]
    assert {record["usageId"] for record in records} == set(
        usage.values_list("pk", flat=True)
    )
    for record in records:
        assert record["status"] == "transport_failed"
        assert record["errorCode"] == "INVALID_PLAN"
        assert record["hostRejected"] is True and record["retryable"] is True
        assert record["unknownOutcomePossible"] is False and "response" not in record

    # Restoring the current schema cannot reset a frozen request's attempt limit.
    foreground.resume(user.pk, project.pk, run.pk, command())
    exhausted = "MODEL_RECOVERY_PHYSICAL_BUDGET_EXHAUSTED"
    with pytest.raises(ResearchError, match=exhausted):
        foreground.advance(user.pk, project.pk, run.pk, command())
    step.refresh_from_db()
    run.refresh_from_db()
    assert run.status == "failed" and run.error == exhausted
    assert step.input == frozen
    assert list(attempts.values_list("result", flat=True)) == receipts
    assert usage.count() == len(physical_requests) == 3
