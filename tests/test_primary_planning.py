"""A new planning request can target originals without a second model round."""

import json
from copy import deepcopy
from types import SimpleNamespace

import pytest
from test_planning_contract_v2 import context as context_fixture
from test_planning_contract_v2 import response as response_fixture

from need2code.core.models import Project, PublicComment, User, ValidationRun
from need2code.research import agent_policy, delivery_policy, intake, planning
from need2code.research import planning_contract_v3 as contract
from need2code.research.approval import GAP_KINDS
from need2code.research.identity import stringify
from need2code.research.persistence import ResearchError
from need2code.research.plans import parse_plan, task_key
from need2code.research.validation_proposal import V3_PROTOCOL

context = context_fixture
response = response_fixture


@pytest.mark.django_db
def test_primary_guide_is_part_of_the_frozen_request_and_never_sends_project_rows():
    owner = User.objects.create(email="planning-only@example.invalid")
    project = Project.objects.create(userId=owner, title="Do data exports save time?")
    PublicComment.objects.create(
        projectId=project, sourceType="other", content="Private comment sentinel 415"
    )
    run_id = intake.create(
        owner.pk,
        project.pk,
        {
            "idempotencyKey": "primary-planning-001",
            "markets": [{"language": "en", "priority": 1}],
            "source_ids": ["web"],
            "orchestration_mode": "agent",
            "agent_runtime": "tools",
            "agent_research": True,
            "agent_dispatch": agent_policy.APPROVED_FIRST,
            "agent_reading": delivery_policy.ADAPTIVE,
            "agent_delivery_policy": delivery_policy.V6_PROTOCOL,
        },
    )
    run = ValidationRun.objects.get(pk=run_id)
    state = json.loads(run.researchState)
    assert state["deliveryPolicy"]["config"]["maxReplacementReads"] == 2
    target = SimpleNamespace(model="fixture")
    work = planning.prepare(run, state, target)
    assert work["context"]["primaryResearch"] == planning.PRIMARY_RESEARCH
    planning.authorize(run, state, work)
    system, content = work["request"]["messages"]
    payload = json.loads(content["content"])
    assert payload["gapSearch"] == delivery_policy.GAP_SEARCH
    assert payload["gapSearch"] == "gap-search-v2"
    assert "publisher-neutral" in system["content"]
    assert "searchPivot" in system["content"]
    assert "validationProposal" in system["content"]
    assert "Private comment sentinel" not in content["content"]
    assert "named primary publishers" in system["content"]
    assert "Do data exports save time?" not in system["content"]
    assert "Private comment sentinel" not in system["content"]
    assert payload["sourceIds"] == ["web"]
    assert (
        planning.prepare(run, state, None, context_only=True)["context"]
        == work["context"]
    )
    first_version = {
        **state,
        "deliveryPolicy": delivery_policy.initial(
            delivery_policy.V6_PROTOCOL,
            adaptive=True,
            replacements=True,
            gap_search=True,
            search_version=delivery_policy.LEGACY_GAP_SEARCH,
        ),
    }
    old = planning.prepare(run, first_version, target)
    planning.authorize(run, first_version, old)
    assert old["context"]["gapSearch"] == "gap-search-v1"
    assert "publisher-neutral" not in old["request"]["messages"][0]["content"]
    with pytest.raises(ResearchError, match="FROZEN_PLANNING_CONTEXT_CHANGED"):
        planning.authorize(run, state, old)
    with pytest.raises(ResearchError, match="FROZEN_PLANNING_CONTEXT_CHANGED"):
        planning.authorize(run, first_version, work)
    state["deliveryPolicy"] = delivery_policy.initial(
        delivery_policy.V6_PROTOCOL, adaptive=True, replacements=True
    )
    with pytest.raises(ResearchError, match="FROZEN_PLANNING_CONTEXT_CHANGED"):
        planning.authorize(run, state, work)
    previous = planning.prepare(run, state, target)
    planning.authorize(run, state, previous)
    assert "gapSearch" not in previous["context"]
    assert "searchPivot" not in previous["request"]["messages"][0]["content"]
    del state["primaryResearch"]
    with pytest.raises(ResearchError, match="FROZEN_PLANNING_CONTEXT_CHANGED"):
        planning.authorize(run, state, work)
    legacy = planning.prepare(run, state, target)
    planning.authorize(run, state, legacy)
    assert "named primary publishers" not in legacy["request"]["messages"][0]["content"]
    assert "validationProposal" not in legacy["request"]["messages"][0]["content"]


def test_guide_uses_only_the_authorized_channels_and_obeys_local_only():
    data = {
        "sourceIds": ["github"],
        "sourceStatuses": [
            {"sourceId": "web", "discovery": "available"},
            {"sourceId": "github", "discovery": "available"},
        ],
    }
    assert set(planning._research_guide(data)) == {"decision", "discovery"}
    data["sourceStatuses"][1]["discovery"] = "needs_login"
    assert set(planning._research_guide(data)) == {"decision"}
    data.update(projectMaterialsOnly=True, sourceIds=["web"])
    assert set(planning._research_guide(data)) == {"decision"}


@pytest.fixture
def pivot_case(context, response):
    context.update(
        responseProtocol=contract.REPAIR_PROTOCOL,
        deliveryContract=contract.REPAIR_DELIVERY,
        primaryResearch=planning.PRIMARY_RESEARCH,
        gapSearch=delivery_policy.GAP_SEARCH,
    )
    context["sourceIds"].append("web")
    context["sourceStatuses"].extend(planning.readiness(["web"]))
    response["plan"]["tasks"][0].update(
        sourceId="web",
        query="Library of Congress public collection metadata exports",
        searchPivot={
            "focus": "metadata exports",
            "publisher": "Library of Congress",
            "alternative": "Europeana dataset download limits",
            "gapKind": "alternatives",
        },
    )
    return context, response


def test_first_plan_cannot_issue_server_gap_ids(pivot_case):
    context, reply = pivot_case
    draft = reply["plan"]["tasks"][0]
    draft["gapId"] = "invented-by-model"
    for version in [delivery_policy.LEGACY_GAP_SEARCH, delivery_policy.GAP_SEARCH]:
        current = {**context, "gapSearch": version}
        schema = contract.response_contract(current).model_json_schema()
        fields = schema["$defs"]["PivotTask"]["properties"]
        task = planning.validate(stringify(reply), current)["plan"]["tasks"][0]
        assert ("gapId" in fields) == (version == delivery_policy.LEGACY_GAP_SEARCH)
        assert ("gapId" in task) == ("gapId" in fields)
        assert task["searchPivot"]["gapKind"] == "alternatives"


def test_search_pivots_are_optional_and_frozen_for_web_discoveries(pivot_case):
    current, reply = pivot_case
    definitions = contract.response_contract(current).model_json_schema()["$defs"]
    assert definitions["SearchPivot"]["properties"]["gapKind"]["enum"] == list(
        GAP_KINDS
    )
    assert "searchPivot" not in definitions["PivotTask"]["required"]
    plan = planning.validate(stringify(reply), current)["plan"]
    task = plan["tasks"][0]
    assert task["searchPivot"] == reply["plan"]["tasks"][0]["searchPivot"]
    child = {**task, "kind": "extract", "url": "https://example.org/exports"}
    assert parse_plan({**plan, "tasks": [child]})["tasks"] == [child]
    for key in ("primaryResearch", "gapSearch"):
        previous = {k: v for k, v in current.items() if k != key}
        assert "searchPivot" not in stringify(
            contract.response_contract(previous).model_json_schema()
        )
        with pytest.raises(ResearchError, match="INVALID_PLANNING_OUTPUT"):
            planning.validate(stringify(reply), previous)
    reply["plan"]["tasks"][0]["searchPivot"].update(publisher="", alternative="")
    planning.validate(stringify(reply), current)
    del reply["plan"]["tasks"][0]["searchPivot"]
    plain = planning.validate(stringify(reply), current)["plan"]["tasks"][0]
    assert task_key(plain) == task_key(task)


@pytest.mark.parametrize(
    "changes",
    [
        {"focus": "site:example.org exports"},
        {"focus": "a OR b"},
        {"publisher": "https://example.org"},
        {"alternative": "name@example.org"},
        {"alternative": "联系人 １３８ １２３４ ５６７８"},
        {"alternative": "word\nsecond"},
        {"alternative": "a" * 121},
        {"gapKind": "unknown"},
    ],
)
def test_reject_unsafe_search_pivots(pivot_case, changes):
    current, reply = pivot_case
    reply["plan"]["tasks"][0]["searchPivot"].update(changes)
    with pytest.raises(ResearchError, match="INVALID_PLANNING_OUTPUT"):
        planning.validate(stringify(reply), current)


def test_unused_safe_pivot_is_audited_without_changing_a_discovery(pivot_case):
    current, reply = pivot_case
    current["validationSampling"] = V3_PROTOCOL
    task = reply["plan"]["tasks"][0]
    task["sourceId"] = "hackernews"
    raw = stringify(reply)
    result = planning.validate(raw, current)
    assert result == planning.validate(raw, current)
    assert result["planningResponseAudit"]["adaptations"] == [
        {"operation": "omit_unused_web_pivot", "path": "$.plan.tasks[0].searchPivot"}
    ]
    del task["searchPivot"]
    assert result["plan"] == planning.validate(stringify(reply), current)["plan"]
    assert "Omit searchPivot" in planning._research_guide(current)["gapSearch"]


@pytest.mark.parametrize(
    "change",
    [{"focus": "site:example.com"}, {"publisher": "a@example.org"}, {"url": "x"}],
)
def test_unused_pivot_still_undergoes_public_term_validation(pivot_case, change):
    current, reply = pivot_case
    current["validationSampling"] = V3_PROTOCOL
    task = reply["plan"]["tasks"][0]
    task["sourceId"] = "hackernews"
    task["searchPivot"].update(change)
    with pytest.raises(ResearchError):
        planning.validate(stringify(reply), current)


def test_only_web_discovery_can_offer_a_pivot(pivot_case):
    current, reply = pivot_case
    task = reply["plan"]["tasks"][0]
    task["sourceId"] = "hackernews"
    with pytest.raises(ResearchError, match="INVALID_PLANNING_OUTPUT"):
        planning.validate(stringify(reply), current)
    current["project"] = {"title": "https://example.org/report"}
    task.update(sourceId="web", kind="extract", url="https://example.org/report")
    with pytest.raises(ResearchError, match="INVALID_PLANNING_OUTPUT"):
        planning.validate(stringify(reply), current)


@pytest.mark.parametrize(
    ("language", "objective", "check"),
    [
        ("zh", "机场行李分拣时使用条码核对是否减少误运？", "有互补原件就分开首搜"),
        (
            "en",
            "Does automatic renewal reduce overdue library loans?",
            "separate first searches",
        ),
        (
            "en",
            "How did long-term weather records change across observatories?",
            "separate first searches",
        ),
    ],
)
def test_chain_profiles_plan_complementary_initial_searches_in_one_request(
    language, objective, check, monkeypatch, context
):
    project = SimpleNamespace(
        pk="p",
        userId_id="owner",
        title="Study",
        ideaDescription="",
        targetUsers="",
        problemStatement="",
        keyQuestions="",
    )
    run = SimpleNamespace(projectId=project, projectId_id="p", objective=objective)
    monkeypatch.setattr(planning, "preferences", lambda *_: [])
    target = SimpleNamespace(model="fixture")
    state = {
        "planningProtocol": context["protocol"],
        "planningResponseProtocol": contract.REPAIR_PROTOCOL,
        "primaryResearch": planning.PRIMARY_RESEARCH,
        "deliveryPolicy": {
            "protocol": delivery_policy.V6_PROTOCOL,
            "config": {
                "analysisProfile": delivery_policy.FOCUSED,
                "gapSearch": delivery_policy.GAP_SEARCH,
            },
        },
        "sourceIds": ["web", "hackernews"],
        "markets": [{"language": language, "priority": 1}],
        "answers": {},
        "messages": [],
    }
    work = planning.prepare(run, state, target)
    planning.authorize(run, state, work)
    assert (
        planning.prepare(run, state, None, context_only=True)["context"]
        == work["context"]
    )
    system, user = work["request"]["messages"]
    payload = json.loads(user["content"])
    assert work["context"]["analysisProfile"] == "adaptive-evidence-v11"
    assert "analysisProfile" not in payload
    assert "analysisProfile" not in system["content"]
    assert check in payload["planChecks"][-1]
    assert objective not in system["content"]
    for term in (
        "who creates it",
        "actor, system and recorded change",
        "multiple web discover tasks",
        "original dataset, study",
        "independent challenge",
        "Let gaps set the count",
        "system action, field or measure",
    ):
        assert term in system["content"]

    previous = deepcopy(state)
    previous["deliveryPolicy"]["config"]["analysisProfile"] = "adaptive-evidence-v10"
    v10 = planning.prepare(run, previous, target)
    planning.authorize(run, previous, v10)
    assert v10["context"]["analysisProfile"] == "adaptive-evidence-v10"
    assert len(stringify(work["request"]).encode()) < len(
        stringify(v10["request"]).encode()
    )
    assert "multiple web discover tasks" not in stringify(v10["request"])
    with pytest.raises(ResearchError, match="FROZEN_PLANNING_CONTEXT_CHANGED"):
        planning.authorize(run, state, v10)
    with pytest.raises(ResearchError, match="FROZEN_PLANNING_CONTEXT_CHANGED"):
        planning.authorize(run, previous, work)
    for term in (
        "trigger",
        "who keeps its record",
        "distinct local issuers",
        "specialists",
        "unbranded search",
        "Never paste the question",
        "differing only by brand",
        "independent comparisons",
    ):
        assert term in v10["request"]["messages"][0]["content"]

    previous["deliveryPolicy"]["config"]["analysisProfile"] = "adaptive-evidence-v9"
    frozen = planning.prepare(run, previous, target)
    assert frozen["context"]["analysisProfile"] == "adaptive-evidence-v9"
    assert frozen["request"] == v10["request"]
    planning.authorize(run, previous, frozen)
    with pytest.raises(ResearchError, match="FROZEN_PLANNING_CONTEXT_CHANGED"):
        planning.authorize(run, previous, v10)
    with pytest.raises(ResearchError, match="FROZEN_PLANNING_CONTEXT_CHANGED"):
        planning.authorize(run, state, frozen)
    for profile in ("adaptive-evidence-v8", "adaptive-evidence-v7"):
        previous["deliveryPolicy"]["config"]["analysisProfile"] = profile
        old = planning.prepare(run, previous, target)
        planning.authorize(run, previous, old)
        with pytest.raises(ResearchError, match="FROZEN_PLANNING_CONTEXT_CHANGED"):
            planning.authorize(run, previous, work)
        with pytest.raises(ResearchError, match="FROZEN_PLANNING_CONTEXT_CHANGED"):
            planning.authorize(run, state, old)
        assert "analysisProfile" not in old["context"]
        assert "a concrete off-normal state" in stringify(old["request"])
        assert "distinct local issuers" not in stringify(old["request"])
        assert len(stringify(work["request"])) <= len(stringify(old["request"]))
        old_payload = json.loads(old["request"]["messages"][1]["content"])
        assert payload.keys() == old_payload.keys()
        assert payload["taskTargetGuide"] == old_payload["taskTargetGuide"]
        schemas = [
            deepcopy(contract.response_contract(item["context"]).model_json_schema())
            for item in (old, work)
        ]
        for schema in schemas:
            props = schema["$defs"]["PivotTask"]["properties"]
            for key in ("query", "expectedInformation"):
                props[key].pop("description", None)
        assert schemas[0] == schemas[1]

    # The same profile cannot widen scope when web discovery is unavailable.
    denied = deepcopy(work["context"])
    next(row for row in denied["sourceStatuses"] if row["sourceId"] == "web")[
        "discovery"
    ] = "access_denied"
    assert not contract.diverse_discovery(denied)
    assert not contract.record_search(denied)
    assert "web" not in planning._research_guide(denied)
    assert check not in stringify(planning._planner_payload(denied))
    assert not contract.diverse_discovery(
        {**work["context"], "projectMaterialsOnly": True}
    )
