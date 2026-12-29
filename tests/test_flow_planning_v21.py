"""A manual can name the next record without requiring another planner call."""

from copy import deepcopy

import pytest
from test_primary_planning import context as context_fixture
from test_primary_planning import pivot_case as pivot_fixture
from test_primary_planning import response as response_fixture
from test_primary_planning import route_case as route_fixture

from need2code.research import planning, planning_records
from need2code.research.identity import stringify

context = context_fixture
response = response_fixture
pivot_case = pivot_fixture
route_case = route_fixture


@pytest.fixture
def operation(route_case):
    setup, reply = route_case
    seed = reply["plan"]["tasks"][0]
    seed.update(
        intent="context",
        query="实验室 样品 登记 操作手册",
        searchPivot={
            "focus": "样品 登记",
            "gapKind": "alternatives",
            "publisher": "",
            "alternative": "运输平台 样品 签收",
        },
    )
    return setup, reply


def test_new_record_visible_before_approval_and_replayable(operation):
    current, reply = operation
    raw = stringify(reply)
    prior = dict(current, analysisProfile="adaptive-evidence-v20")
    original = planning.validate(raw, prior)["plan"]["tasks"]
    assert len(original) == 1
    result = planning.validate(raw, current)
    assert result == planning.validate(raw, current)
    tasks = result["plan"]["tasks"]
    assert tasks[:-1] == original
    primary, other = tasks
    assert other["query"] == "运输平台 样品 签收 帮助中心"
    assert other["searchPivot"]["focus"] == "样品 签收"
    assert other["searchPivot"]["publisher"] == ""
    assert other["intent"] == "context"
    for key in ("language", "region", "hypothesisIds", "sourceId"):
        assert primary[key] == other[key]
    assert result["planningResponseAudit"]["marketBindings"][-1] == {
        "taskId": other["id"],
        "marketId": "market-2",
    }
    assert "内部标记" not in stringify(tasks)


def _propose(draft, language="zh"):
    result = deepcopy(draft)
    receipts = []
    planning_records.propose_records(
        result,
        [{"marketId": "market-2", "language": language}],
        receipts,
        adjacent_records=True,
    )
    return result["tasks"][len(draft["tasks"]) :], receipts


@pytest.mark.parametrize(
    "alternative",
    [
        "运输平台 标本 签收",
        "运输平台 样品 登记",
        "运输平台 样品 登记 交接",
        "样品 签收 复核",
        "样品 签收 调查",
        "样品 签收 对照",
        "样品 自动通知",
        "样品 签收 联系电话",
        "样品 签收 test@example.org",
        "样品 签收 https://example.org",
        "样品 签收 site:example.org",
    ],
)
def test_only_an_unambiguous_safe_operational_record(operation, alternative):
    draft = operation[1]["plan"]
    draft["tasks"][0]["searchPivot"]["alternative"] = alternative
    assert _propose(draft) == ([], [])


def test_existing_record_suppresses_reordered_queries_and_limits_scope(operation):
    draft = operation[1]["plan"]
    seed = draft["tasks"][0]
    companion = deepcopy(seed)
    companion.update(id="other", query="签收 样品 帮助中心")
    del companion["searchPivot"]
    draft["tasks"].append(companion)
    assert _propose(draft) == ([], [])
    seed["hypothesisIds"].append("different")
    extra, receipts = _propose(draft)
    assert extra[0]["hypothesisIds"] == ["different"]
    assert receipts[0]["peer"] == "$.plan.tasks[0].searchPivot.alternative"
    draft["tasks"].extend([{**companion, "id": f"p{i}"} for i in range(6)])
    assert _propose(draft) == ([], [])


@pytest.mark.parametrize(
    "mode", ["scoped", "challenge", "application", "not_workflow", "other_source"]
)
def test_no_expansion_beyond_ordinary_web_manuals(operation, mode):
    draft = operation[1]["plan"]
    seed = draft["tasks"][0]
    if mode == "scoped":
        seed["searchPivot"]["target"] = {"type": "official"}
    elif mode == "challenge":
        seed["intent"] = "challenge"
    elif mode == "application":
        seed["query"] = "实验室 样品 登记"
    elif mode == "not_workflow":
        seed["searchPivot"]["gapKind"] = "pain_intensity"
    elif mode == "other_source":
        seed["sourceId"] = "appstore"
    tasks, receipts = _propose(draft)
    assert not tasks
    assert [r["operation"] for r in receipts] == (
        ["bind_record_gap"] if mode == "not_workflow" else []
    )


def test_distinct_public_terms_in_english(operation):
    draft = operation[1]["plan"]
    seed = draft["tasks"][0]
    seed["query"] = "archive artifact transfer manual"
    seed["searchPivot"].update(
        focus="artifact transfer", alternative="museum artifact register"
    )
    extra, _ = _propose(draft, "en")
    assert extra[0]["query"] == "museum artifact register help center"
