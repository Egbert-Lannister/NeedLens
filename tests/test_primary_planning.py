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
from need2code.research.identity import stringify, text_hash
from need2code.research.persistence import ResearchError
from need2code.research.plans import parse_plan, task_key
from need2code.research.validation_proposal import V3_PROTOCOL, V4_PROTOCOL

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


@pytest.fixture
def route_case(pivot_case):
    current, reply = pivot_case
    current.update(
        validationSampling=V4_PROTOCOL, analysisProfile=delivery_policy.FOCUSED
    )
    current["objective"] = "校验流程变化。内部标记不应转发"
    draft = reply["plan"]["tasks"][0]
    draft.update(
        marketId="market-2",
        query="托运行李 中转 分拣 错运",
        intent="support",
        searchPivot={
            "focus": "托运行李 中转 错运",
            "alternative": "行李确认 中转 错运",
            "publisher": "",
            "gapKind": "pain_intensity",
        },
    )
    return current, reply


def test_operational_path_is_reviewable_and_preserves_independent_tasks(route_case):
    current, reply = route_case
    draft = reply["plan"]["tasks"][0]
    challenge = deepcopy(draft)
    challenge.update(id="t2", query="错运行李 赔付时限", intent="challenge")
    challenge["searchPivot"]["gapKind"] = "counterevidence"
    reply["plan"]["tasks"].append(challenge)
    raw = stringify(reply)
    result = planning.validate(raw, current)
    assert result == planning.validate(raw, current)
    support, challenge, record = result["plan"]["tasks"]
    assert support["searchPivot"] == draft["searchPivot"]
    assert challenge["searchPivot"]["gapKind"] == "counterevidence"
    assert record["searchPivot"] == {
        "focus": "中转 托运行李 行李确认",
        "publisher": "",
        "alternative": "",
        "gapKind": "alternatives",
    }
    assert record["query"] == "中转 托运行李 行李确认 操作手册"
    assert record["intent"] == "context"
    assert record["region"] == "TW" and record["hypothesisIds"] == ["h1"]
    audit = result["planningResponseAudit"]
    assert audit["adaptations"][-1] == {
        "operation": "propose_record_search",
        "from": "$.plan.tasks[0]",
        "path": "$.plan.tasks[2]",
    }
    assert audit["marketBindings"][-1] == {
        "taskId": record["id"],
        "marketId": "market-2",
    }
    assert parse_plan(result["plan"]) == result["plan"]
    old = {**current, "analysisProfile": "adaptive-evidence-v11"}
    assert planning.validate(raw, old)["plan"]["tasks"] == [support, challenge]


def test_routes_are_scoped_to_market_and_hypothesis(route_case):
    current, reply = route_case
    tasks = reply["plan"]["tasks"]
    extra = deepcopy(reply["plan"]["hypotheses"][0])
    extra.update(id="h2", question="Does scanning help?")
    reply["plan"]["hypotheses"].append(extra)
    tasks[0]["hypothesisIds"].append("h2")
    tasks.append(
        {
            **tasks[0],
            "id": "manual",
            "query": "托运行李 扫码 操作手册",
            "intent": "context",
            "hypothesisIds": ["h2"],
            "searchPivot": {**tasks[0]["searchPivot"], "focus": "扫码 托运行李"},
        }
    )
    tasks.append(
        {
            **tasks[0],
            "id": "other",
            "marketId": "market-1",
            "query": "baggage transfer delays",
            "searchPivot": {
                **tasks[0]["searchPivot"],
                "focus": "transfer baggage",
                "alternative": "",
            },
        }
    )
    planned = planning.validate(stringify(reply), current)["plan"]["tasks"]
    assert planned[1]["query"] == tasks[1]["query"]
    assert planned[1]["searchPivot"]["gapKind"] == "alternatives"
    assert [t["hypothesisIds"] for t in planned[3:]] == [["h1"], ["h1", "h2"]]
    assert planned[4]["query"] == "transfer baggage user manual"
    assert "region" not in planned[4]


def test_unique_workflow_focus_is_recovered_before_approval_only(route_case):
    current, reply = route_case
    current["analysisProfile"] = delivery_policy.FOCUSED
    task = reply["plan"]["tasks"][0]
    task.update(query="机场 中转 托运行李 登记 指引", intent="context")
    task["searchPivot"].update(focus="中转托运行李登记", gapKind="alternatives")
    raw = stringify(reply)
    result = planning.validate(raw, current)
    assert planning.validate(raw, current) == result
    recovered = result["plan"]["tasks"][0]
    assert recovered["query"] == task["query"]
    assert recovered["searchPivot"] == {
        **task["searchPivot"],
        "focus": "中转 托运行李 登记",
    }
    audit = result["planningResponseAudit"]
    assert audit["adaptations"] == [
        {
            "operation": "restore_focus_word_boundaries",
            "path": "$.plan.tasks[0].searchPivot.focus",
            "from": "$.plan.tasks[0].query",
        }
    ]
    assert audit["rawResponseSha256"] == text_hash(raw)
    assert audit["adaptedResponseSha256"] != audit["rawResponseSha256"]
    old = {**current, "analysisProfile": "adaptive-evidence-v12"}
    prior = planning.validate(raw, old)["plan"]
    assert prior["tasks"][0]["searchPivot"] == task["searchPivot"]
    assert parse_plan(prior) == prior
    assert task_key(prior["tasks"][0]) == task_key(recovered)
    task["searchPivot"] = recovered["searchPivot"]
    second = planning.validate(stringify(reply), current)
    assert second["plan"] == result["plan"]
    assert not second["planningResponseAudit"]["adaptations"]


@pytest.mark.parametrize(
    "updates",
    [
        {"query": "中转 托运行李 登记 中转托运行李"},  # ambiguous prefix
        {"query": "中转 托运行李 登记 中转托运行李登记"},
        {"query": "改签 托运行李 登记"},  # missing word, even if in another task
        {"query": "中转 托运行李 登记 账号"},
        {"query": "site:example.org 中转 托运行李 登记"},
        {"query": "中转 托运行李 登记 前后对比"},
        {"marketId": "market-1"},
        {"intent": "challenge"},
        {"checkpointId": "fixed"},
        {"gapKind": "counterevidence"},
        {"publisher": "中转"},
        {"focus": "中转托运行李登记登记"},
        {"focus": "中转托 运行李登记"},
        {"query": "气候 海洋 温度", "focus": "海洋温度"},
    ],
)
def test_no_inferred_focus_from_ambiguous_unrelated_or_unsafe_words(
    route_case, updates
):
    current, reply = route_case
    current["analysisProfile"] = delivery_policy.FOCUSED
    task = reply["plan"]["tasks"][0]
    task.update(query="机场 中转 托运行李 登记 指引", intent="context")
    task["searchPivot"].update(focus="中转托运行李登记", gapKind="alternatives")
    for key, value in updates.items():
        (task["searchPivot"] if key in task["searchPivot"] else task)[key] = value
    current["project"] = {"title": "中转 托运行李 登记"}
    result = planning.validate(stringify(reply), current)
    assert result["plan"]["tasks"][0]["searchPivot"] == task["searchPivot"]
    assert not result["planningResponseAudit"]["adaptations"]


@pytest.mark.parametrize(
    "mode",
    [
        "challenge",
        "complete",
        "unsafe",
        "single",
        "unrelated",
        "full",
        "unbound",
        "nonweb",
    ],
)
def test_no_blind_expansion_of_web_plan(route_case, mode):
    current, reply = route_case
    tasks = reply["plan"]["tasks"]
    task = tasks[0]
    if mode == "challenge":
        task["intent"] = "challenge"
    elif mode == "complete":
        task["searchPivot"]["gapKind"] = "alternatives"
    elif mode == "unsafe":
        task["searchPivot"]["alternative"] = "中转 密码 行李确认"
    elif mode == "single":
        task["searchPivot"]["focus"] = "托运行李"
    elif mode == "unrelated":
        task["searchPivot"]["alternative"] = "climate weather survey"
    elif mode == "full":
        for n in range(7):
            tasks.append({**task, "id": f"other-{n}", "query": f"other {n}"})
    elif mode == "unbound":
        task["searchPivot"]["alternative"] = "中转 权限确认"
    elif mode == "nonweb":
        task["sourceId"] = "hackernews"
    plan = planning.validate(stringify(reply), current)["plan"]
    assert len(plan["tasks"]) == len(tasks)


@pytest.fixture
def workflow_pair(route_case):
    context, reply = route_case
    tasks = reply["plan"]["tasks"]
    tasks[0].update(query="机场 托运行李 人工登记 纸质清单", intent="context")
    tasks[0]["searchPivot"].update(
        focus="托运行李 人工登记", gapKind="alternatives", alternative=""
    )
    peer = {
        **tasks[0],
        "id": "b",
        "query": "机场 托运行李 自动分拣",
        "intent": "support",
    }
    del peer["searchPivot"]
    tasks.extend(
        [
            peer,
            {**peer, "id": "c", "query": "机场 错运 处置失败", "intent": "challenge"},
        ]
    )
    return context, reply


def test_workflow_paths_bind_the_same_object_to_separate_actions(workflow_pair):
    context, reply = workflow_pair
    raw = stringify(reply)
    previous = {**context, "analysisProfile": "adaptive-evidence-v13"}
    v13 = planning.validate(raw, previous)
    assert len(v13["plan"]["tasks"]) == 3
    result = planning.validate(raw, context)
    assert result == planning.validate(raw, context)
    tasks = result["plan"]["tasks"]
    assert tasks[:3] == v13["plan"]["tasks"]
    assert [t["query"] for t in tasks[3:]] == [
        "托运行李 自动分拣 帮助中心",
        "托运行李 人工登记 操作手册",
    ]
    assert all(
        t["marketId"] == "market-2"
        for t in result["planningResponseAudit"]["marketBindings"][3:]
    )
    assert all(
        t["sourceId"] == "web"
        and t["region"] == "TW"
        and t["searchPivot"]["gapKind"] == "alternatives"
        and t["intent"] == "context"
        and not t["searchPivot"]["publisher"]
        for t in tasks[3:]
    )
    assert [t["searchPivot"]["focus"] for t in tasks[3:]] == [
        "自动分拣 托运行李",
        "人工登记 托运行李",
    ]
    assert all(
        a["from"] == "$.plan.tasks[0]" and a["peer"] == "$.plan.tasks[1].query"
        for a in result["planningResponseAudit"]["adaptations"]
    )
    assert parse_plan(result["plan"]) == result["plan"]


@pytest.mark.parametrize(
    ("market", "manual", "focus", "system", "expected"),
    [
        (
            "market-2",
            "图书馆 人工编目 馆藏书目 错误率 流程",
            "人工编目 馆藏书目 错误率",
            "馆藏书目 自动编目 错误率",
            ["馆藏书目 自动编目 帮助中心", "馆藏书目 人工编目 操作手册"],
        ),
        (
            "market-1",
            "workflow manually sort parcels delays",
            "manually sort parcels delays",
            "parcels automatically route delays",
            [
                "parcels automatically route help center",
                "parcels manually sort user manual",
            ],
        ),
    ],
)
def test_comparison_keeps_whole_method_and_only_the_adjacent_item(
    workflow_pair, market, manual, focus, system, expected
):
    context, reply = workflow_pair
    tasks = reply["plan"]["tasks"]
    tasks[0].update(marketId=market, query=manual)
    tasks[0]["searchPivot"]["focus"] = focus
    tasks[1].update(marketId=market, query=system)
    plan = planning.validate(stringify(reply), context)["plan"]
    assert [t["query"] for t in plan["tasks"][3:]] == expected


@pytest.mark.parametrize(
    ("manual", "focus", "other"),
    [
        ("流程 书目 人工编目 错误率", "书目 人工编目 错误率", "书目 自动编目 错误率"),
        ("人工编目 书目", "人工编目 书目", "书目 自动编目"),
        ("流程 书目 人工编目", "书目 人工编目", "书目 自动编目 广告推广"),
        ("流程 书目 人工编目", "书目 人工编目", "书目 自动编目 实证研究"),
        ("流程 书目 人工编目", "书目 人工编目", "书目 自动编目 使用手册"),
    ],
)
def test_unrelated_promotion_nonworkflow_or_ambiguous_item_stays_unchanged(
    workflow_pair, manual, focus, other
):
    context, reply = workflow_pair
    tasks = reply["plan"]["tasks"]
    tasks[0].update(query=manual)
    tasks[0]["searchPivot"]["focus"] = focus
    tasks[1].update(query=other)
    assert [
        t["query"]
        for t in planning.validate(stringify(reply), context)["plan"]["tasks"]
    ] == [t["query"] for t in tasks]


def test_discovery_uses_checked_backup_and_respects_remaining_room(workflow_pair):
    context, reply = workflow_pair
    tasks = reply["plan"]["tasks"]
    for task in tasks:
        task["marketId"] = "market-1"
    tasks[0].update(query="archive scan microfilm")
    tasks[0]["searchPivot"]["focus"] = "scan microfilm"
    tasks[1].update(
        query="microfilm indexing",
        searchPivot={
            "focus": "microfilm indexing",
            "publisher": "",
            "alternative": "microfilm sync fields",
            "gapKind": "alternatives",
        },
    )
    for n in range(4):
        tasks.append({**tasks[2], "id": f"c{n}", "query": f"limitations {n}"})
    result = planning.validate(stringify(reply), context)
    assert len(result["plan"]["tasks"]) == 8
    record = result["plan"]["tasks"][-1]
    assert record["query"] == "microfilm sync API reference"
    assert record["searchPivot"]["alternative"] == "microfilm scan user manual"
    assert (
        result["planningResponseAudit"]["adaptations"][-1]["peer"]
        == "$.plan.tasks[1].searchPivot.alternative"
    )
    tasks.append({**tasks[2], "id": "last", "query": "other failures"})
    assert not planning.validate(stringify(reply), context)["planningResponseAudit"][
        "adaptations"
    ]


@pytest.mark.parametrize(
    "change",
    [
        {"query": "机场 出港货物 自动分拣"},
        {"query": "机场 托运行李 自动分拣 统计数据"},
        {"query": "机场 托运行李 自动分拣 法律"},
        {"query": "机场 托运行李 自动分拣 体验"},
        {"query": "机场 托运行李 自动分拣 密码"},
        {"query": "机场 托运行李 自动分拣 操作手册"},
        {"query": "机场 托运行李 自动分拣 https://example.org"},
        {"query": "机场 托运行李 人工登记"},
        {"sourceId": "hackernews"},
        {"intent": "challenge"},
        {"marketId": "market-1"},
        {"checkpointId": "fixed"},
        {"hypothesisIds": ["other"]},
    ],
)
def test_no_cross_scope_or_nonoperational_complements(workflow_pair, change):
    context, reply = workflow_pair
    draft = reply["plan"]
    draft["hypotheses"].append({**draft["hypotheses"][0], "id": "other"})
    draft["tasks"][1].update(change)
    context["project"] = {"title": "机场 托运行李 自动分拣"}
    result = planning.validate(stringify(reply), context)
    old = planning.validate(
        stringify(reply), {**context, "analysisProfile": "adaptive-evidence-v13"}
    )
    # A second, separate question may already qualify for its own V13
    # lookup. Neither that task nor its approval can absorb the other scope.
    assert result["plan"]["tasks"] == old["plan"]["tasks"]
    assert (
        result["planningResponseAudit"]["adaptations"]
        == old["planningResponseAudit"]["adaptations"]
    )
    assert all("peer" not in a for a in result["planningResponseAudit"]["adaptations"])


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
                "analysisProfile": "adaptive-evidence-v11",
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

    upgraded = deepcopy(state)
    upgraded["deliveryPolicy"]["config"]["analysisProfile"] = "adaptive-evidence-v12"
    v12 = planning.prepare(run, upgraded, target)
    planning.authorize(run, upgraded, v12)
    with pytest.raises(ResearchError, match="FROZEN_PLANNING_CONTEXT_CHANGED"):
        planning.authorize(run, upgraded, work)
    assert v12["context"]["analysisProfile"] == "adaptive-evidence-v12"
    assert "searchPivot.gapKind=alternatives" in stringify(v12["request"])
    assert "independent challenge" in stringify(v12["request"])
    assert len(stringify(v12["request"]).encode()) <= len(
        stringify(work["request"]).encode()
    )

    upgraded["deliveryPolicy"]["config"]["analysisProfile"] = delivery_policy.FOCUSED
    current = planning.prepare(run, upgraded, target)
    planning.authorize(run, upgraded, current)
    assert "Separate even Chinese terms" in stringify(current["request"])
    assert "searchPivot.gapKind=alternatives" in stringify(current["request"])
    assert len(stringify(current["request"]).encode()) <= len(
        stringify(work["request"]).encode()
    )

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
