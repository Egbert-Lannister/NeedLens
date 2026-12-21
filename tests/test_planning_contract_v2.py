"""V2 binds approved scope without weakening frozen v1 response semantics."""

from copy import deepcopy
from types import SimpleNamespace

import pytest

from need2code.research import planning
from need2code.research import planning_contract_v2 as contract
from need2code.research.identity import stringify, text_hash
from need2code.research.persistence import ResearchError
from need2code.research.plans import ResearchAutonomy
from need2code.research.policies import PLANNING_PROTOCOL


@pytest.fixture
def context():
    markets = [
        {"language": "en", "priority": 1},
        {"language": "zh", "region": "TW", "priority": 2},
    ]
    return {
        "protocol": PLANNING_PROTOCOL,
        "responseProtocol": contract.PROTOCOL,
        "objective": "Study a workflow without changing its approved scope",
        "markets": markets,
        "approvedMarkets": contract.approved_markets(markets),
        "sourceIds": ["hackernews"],
        "sourceStatuses": [
            {
                "sourceId": "hackernews",
                "discovery": "unverified",
                "detail": "unverified",
            }
        ],
        "answers": {},
        "history": [],
        "project": {},
        "preferences": [],
    }


@pytest.fixture
def response():
    return {
        "questions": [],
        "plan": {
            "targetUsers": "Researchers",
            "decisionFrame": {
                "protocol": "decision-frame-v1",
                "question": "Should we investigate?",
                "stage": "explore",
                "scope": "Public evidence only",
                "investmentLimit": "To be agreed",
                "options": [
                    {"id": "research", "label": "Study", "action": "public_research"},
                    {"id": "hold", "label": "Defer", "action": "hold"},
                ],
            },
            "hypotheses": [
                {
                    "id": "h1",
                    "question": "Is this painful?",
                    "importance": "core",
                    "requiresDirectFeedback": True,
                }
            ],
            "tasks": [
                {
                    "id": "t1",
                    "kind": "discover",
                    "sourceId": "hackernews",
                    "marketId": "market-1",
                    "query": "workflow pain",
                    "hypothesisIds": ["h1"],
                    "rationale": "Find actual experiences",
                    "intent": "context",
                    "expectedInformation": "Original user accounts",
                }
            ],
            "assumptions": [],
        },
    }


def test_schema_contains_both_complete_exclusive_envelopes():
    schema = contract.PlanningResponse.model_json_schema()
    assert len(schema["anyOf"]) == 2
    definitions = schema["$defs"]
    for name in ("ClarificationResponse", "RunnableResponse"):
        branch = definitions[name]
        assert set(branch["required"]) == {"questions", "plan"}
        assert branch["additionalProperties"] is False
        assert branch["properties"]["questions"]["type"] == "array"
    assert definitions["ClarificationResponse"]["properties"]["plan"]["type"] == "null"
    assert (
        definitions["ClarificationResponse"]["properties"]["questions"]["minItems"] == 1
    )
    assert definitions["RunnableResponse"]["properties"]["questions"]["maxItems"] == 0
    draft = definitions["PlanningDraft"]
    assert "decisionFrame" in draft["required"]
    assert draft["properties"]["tasks"]["maxItems"] == 8
    assert (
        not {"objective", "markets", "sourceIds", "autonomy"}
        & draft["properties"].keys()
    )
    task = definitions["PlanningTask"]
    assert "marketId" in task["required"]
    assert not {"language", "region"} & task["properties"].keys()
    assert (
        definitions["PlanningDecisionFrame"]["properties"]["options"]["maxItems"] == 5
    )


def test_scope_and_autonomy_are_bound_from_frozen_context(context, response):
    context["inquiryProtocol"] = "research-inquiries-v1"
    context["autonomy"] = ResearchAutonomy(maxDerivedQueries=3).model_dump()
    second = deepcopy(response["plan"]["tasks"][0])
    second.update(id="t2", marketId="market-2")
    response["plan"]["tasks"].append(second)
    original = deepcopy(response)
    result = planning.validate(stringify(response), context)
    plan = result["plan"]
    for key in ("objective", "markets", "sourceIds", "autonomy"):
        assert plan[key] == context[key]
    assert "region" not in plan["tasks"][0]
    assert plan["tasks"][1]["language"] == "zh"
    assert plan["tasks"][1]["region"] == "TW"
    assert all("marketId" not in task for task in plan["tasks"])
    assert result["planningResponseAudit"]["adaptations"] == []
    assert result["planningResponseAudit"]["marketBindings"] == [
        {"taskId": "t1", "marketId": "market-1"},
        {"taskId": "t2", "marketId": "market-2"},
    ]
    assert response == original


@pytest.mark.parametrize(
    "variant,operation",
    [
        ("bare", "wrap_bare_draft"),
        ("null_questions", "null_questions_to_empty_array"),
    ],
)
def test_only_supported_representation_adaptations_have_receipts(
    context, response, variant, operation
):
    value = response["plan"] if variant == "bare" else {**response, "questions": None}
    raw = stringify(value)
    result = planning.validate(raw, context)
    audit = result["planningResponseAudit"]
    assert audit["rawResponseSha256"] == text_hash(raw)
    assert audit["adaptedResponseSha256"] == text_hash(stringify(response))
    assert [item["operation"] for item in audit["adaptations"]] == [operation]


@pytest.mark.parametrize("field", ["objective", "markets", "sourceIds", "autonomy"])
def test_draft_cannot_supply_server_owned_fields(context, response, field):
    response["plan"][field] = context.get(field, {})
    with pytest.raises(ResearchError, match="PLAN_SCOPE_CHANGED"):
        planning.validate(stringify(response), context)


@pytest.mark.parametrize(
    "field", ["language", "region", "priority", "markets", "autonomy"]
)
def test_tasks_cannot_supply_scope_alongside_a_valid_reference(
    context, response, field
):
    response["plan"]["tasks"][0][field] = "en"
    with pytest.raises(ResearchError, match="PLAN_SCOPE_CHANGED"):
        planning.validate(stringify(response), context)


@pytest.mark.parametrize(
    "field,value,code",
    [
        ("marketId", "not-approved", "UNKNOWN_PLANNING_MARKET_ID"),
        ("sourceId", "reddit", "PLAN_SCOPE_CHANGED"),
    ],
)
def test_unauthorized_references_fail_even_if_another_shape_error_exists(
    context, response, field, value, code
):
    response["plan"]["tasks"][0][field] = value
    response["questions"] = "bad"
    with pytest.raises(ResearchError, match=code):
        planning.validate(stringify(response), context)


def test_market_reference_catalog_cannot_change_independently(context, response):
    context["approvedMarkets"][0]["region"] = "invented"
    with pytest.raises(ResearchError, match="FROZEN_PLANNING_CONTEXT_CHANGED"):
        planning.validate(stringify(response), context)


@pytest.mark.parametrize(
    "mutation",
    [
        "nine_tasks",
        "missing_frame",
        "both",
        "neither",
        "missing_questions",
        "extra_key",
        "no_hold",
        "null_optional",
    ],
)
def test_complete_contract_rejects_invalid_branches_and_drafts(
    context, response, mutation
):
    if mutation == "nine_tasks":
        response["plan"]["tasks"] *= 9
    elif mutation == "missing_frame":
        del response["plan"]["decisionFrame"]
    elif mutation == "both":
        response["questions"] = [{"id": "q", "question": "Which users?"}]
    elif mutation == "neither":
        response["plan"] = None
    elif mutation == "missing_questions":
        del response["questions"]
    elif mutation == "extra_key":
        response["explanation"] = "extra"
    elif mutation == "no_hold":
        response["plan"]["decisionFrame"]["options"][1]["action"] = "build"
    else:
        response["plan"]["tasks"][0]["url"] = None
    with pytest.raises(ResearchError, match="INVALID_PLANNING_OUTPUT"):
        planning.validate(stringify(response), context)


def test_clarification_branch_and_repeat_protection(context):
    value = {
        "questions": [{"id": "audience", "question": "Which users?"}],
        "plan": None,
    }
    result = planning.validate(stringify(value), context)
    assert result["questions"] == value["questions"] and result["plan"] is None
    context["answers"]["audience"] = "Unknown"
    with pytest.raises(ResearchError, match="REPEATED_CLARIFICATION"):
        planning.validate(stringify(value), context)
    with pytest.raises(ResearchError, match="INVALID_PLANNING_OUTPUT"):
        planning.validate('{"questions":null,"plan":null}', context)


def test_binding_keeps_existing_source_url_and_hypothesis_checks(context, response):
    response["plan"]["tasks"][0]["hypothesisIds"] = ["unknown"]
    with pytest.raises(ResearchError, match="INVALID_PLAN"):
        planning.validate(stringify(response), context)
    response["plan"]["tasks"][0].update(
        hypothesisIds=["h1"],
        kind="extract",
        url="https://news.ycombinator.com/item?id=1",
    )
    with pytest.raises(ResearchError, match="PLANNER_INVENTED_URL"):
        planning.validate(stringify(response), context)
    context["sourceStatuses"][0]["detail"] = "access_denied"
    with pytest.raises(ResearchError, match="SOURCE_CAPABILITY_UNAVAILABLE"):
        planning.validate(stringify(response), context)


def test_old_context_retains_its_unadapted_validation(context, response):
    canonical = planning.validate(stringify(response), context)["plan"]
    old_context = {
        key: value
        for key, value in context.items()
        if key not in ("responseProtocol", "approvedMarkets")
    }
    assert planning.validate(
        stringify({"questions": [], "plan": canonical}), old_context
    ) == {"questions": [], "plan": canonical}
    for value in (canonical, {"questions": None, "plan": canonical}):
        with pytest.raises(ResearchError, match="INVALID_PLANNING_OUTPUT"):
            planning.validate(stringify(value), old_context)
    canonical["markets"][0]["region"] = "English-language market"
    canonical["tasks"][0]["region"] = "English-language market"
    with pytest.raises(ResearchError, match="PLAN_SCOPE_CHANGED"):
        planning.validate(stringify({"questions": [], "plan": canonical}), old_context)


def test_preparation_versions_context_and_preserves_legacy_request(
    monkeypatch, context
):
    monkeypatch.setattr(planning, "readiness", lambda *args: context["sourceStatuses"])
    monkeypatch.setattr(planning, "preferences", lambda *args: [])
    project = SimpleNamespace(
        title="Test",
        ideaDescription="Test",
        targetUsers="",
        problemStatement="",
        keyQuestions="",
        userId_id="owner",
        pk="project",
    )
    run = SimpleNamespace(
        projectId=project, projectId_id=project.pk, objective=context["objective"]
    )
    state = {
        "planningProtocol": PLANNING_PROTOCOL,
        "markets": context["markets"],
        "sourceIds": context["sourceIds"],
        "answers": {},
        "messages": [],
    }
    target = SimpleNamespace(model="fixture")
    legacy = planning.prepare(run, state, target)
    assert "responseProtocol" not in legacy["context"]
    assert legacy["agent"]["skills"][0]["name"] == "research-planning"
    state["planningResponseProtocol"] = contract.PROTOCOL
    with pytest.raises(ResearchError, match="FROZEN_PLANNING_CONTEXT_CHANGED"):
        planning.authorize(run, state, legacy)
    current = planning.prepare(run, state, target)
    assert current["context"]["responseProtocol"] == contract.PROTOCOL
    assert current["context"]["approvedMarkets"] == context["approvedMarkets"]
    assert current["agent"]["skills"][0]["name"] == "research-planning-v2"
    assert (
        stringify(contract.PlanningResponse.model_json_schema())
        in current["request"]["messages"][0]["content"]
    )
    assert (
        planning.prepare(run, state, None, context_only=True)["context"]
        == current["context"]
    )
    planning.authorize(run, state, current)
    current["context"]["approvedMarkets"][0]["region"] = "invented"
    with pytest.raises(ResearchError, match="FROZEN_PLANNING_CONTEXT_CHANGED"):
        planning.authorize(run, state, current)


def test_latest_response_does_not_inherit_an_earlier_repair_receipt(monkeypatch):
    monkeypatch.setattr(planning, "readiness", lambda *args: [])
    monkeypatch.setattr(planning, "next_timestamp", lambda value: value)
    monkeypatch.setattr(planning.AgentDecision.objects, "create", lambda **kwargs: None)
    run = SimpleNamespace(updatedAt="now")
    state = {
        "sourceIds": [],
        "messages": [],
        "planningResponseAudit": {"old": 1},
        "planningRepairAudit": {"old": 1},
    }
    result = {
        "questions": [{"id": "q", "question": "Which audience?"}],
        "plan": None,
        "planningResponseAudit": {"current": 1},
    }
    planning.commit(run, state, result)
    assert state["planningResponseAudit"] == {"current": 1}
    assert "planningRepairAudit" not in state
