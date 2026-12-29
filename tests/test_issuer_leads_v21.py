"""Distinct providers and exact workflow steps within one immutable response."""

from copy import deepcopy

import pytest

from need2code.research import primary_leads


def _choose(rows, *, legacy=False, prior=(), intent="context", registered=False):
    pivot = {"focus": "校准 温度传感器", "gapKind": "alternatives"}
    if registered:
        pivot["target"] = "comparison"
    seed = {
        "query": "恒温库 校准 温度传感器 操作手册",
        "hypothesisIds": ["h1"],
        "language": "zh",
        "intent": intent,
        "searchPivot": pivot,
    }
    plan = {
        "hypotheses": [{"id": "h1", "question": "恒温库校准温度传感器有哪些要求？"}],
        "targetUsers": "恒温库管理员",
        "tasks": [seed],
    }
    candidates = [
        {
            "url": "https://" + path,
            "title": title,
            "snippet": snippet,
            "sourceId": "web",
        }
        for path, title, snippet in rows
    ]
    specs = [{"url": c["url"], "i": i} for i, c in enumerate(candidates)]
    frozen = deepcopy((candidates, specs, plan, prior))
    ranked, strong = primary_leads.by_record(
        seed,
        specs,
        {"candidates": candidates},
        scene_records=True,
        scene_plan=plan,
        process_context=True,
        diversify=not legacy,
        prior=prior,
    )
    assert frozen == (candidates, specs, plan, prior)
    assert sorted(ranked, key=lambda s: s["i"]) == specs
    return [
        t["i"]
        for i, t in enumerate(ranked)
        if not i or strong is None or t["url"] in strong
    ][:2]


ESSAY = (
    "news.corp.org/feed",
    "恒温库温度传感器校准",
    "恒温库温度传感器校准时必须逐条核对。",
)
MANUAL = (
    "help.devices.org/topic",
    "使用文档",
    "3. **温度传感器读数异常？**\n- 先点击设置，必须具有修改权限。",
)
CONTROL = (
    "help.devices.org/off",
    "传感器参数",
    "在恒温库校准温度传感器时点击选项，进入参数设置页面。需要具备管理员权限。",
)


def test_single_step_can_appear_under_generic_manual_title():
    pair = [ESSAY, MANUAL]
    assert _choose(pair, legacy=True) == [0]
    assert _choose(pair) == [1]
    assert _choose(pair, registered=True) == _choose(pair, registered=True, legacy=True)
    assert _choose(pair, intent="challenge") == _choose(
        pair, intent="challenge", legacy=True
    )


@pytest.mark.parametrize(
    "other",
    [
        ("community.devices.org/topic", *MANUAL[1:]),
        ("help.devices.org/login", *MANUAL[1:]),
        ("127.0.0.1/manual", *MANUAL[1:]),
        ("help.devices.org/topic", "使用文档", "### 温度传感器\n### 导出\n点击设置。"),
        ("help.devices.org/topic", "使用文档", "### 温度传感器\n\n点击设置。"),
        (
            "help.devices.org/topic",
            "使用文档",
            "### https://foo.org/温度传感器\n点击设置。",
        ),
        ("help.devices.org/topic", "使用文档", "### 温度传感器\n点击设置，免费试用。"),
        ("help.devices.org/topic", "使用文档", "### 温度调节\n点击设置。"),
    ],
)
def test_unrelated_or_unsafe_sections_do_not_replace_first_read(other):
    assert _choose([ESSAY, other]) == [0]


def test_second_record_is_a_distinct_publisher_and_a_different_instruction():
    rows = [
        CONTROL,
        ("docs.devices.org/steps", *MANUAL[1:]),
        ("docs.partner.org/copy", *CONTROL[1:]),
        ("help.sensor.org/notes", *MANUAL[1:]),
    ]
    assert _choose(rows) == [0, 3]


def test_only_same_market_and_question_affect_owner_tie_break():
    prior = {
        "sourceId": "web",
        "kind": "extract",
        "url": "https://docs.devices.org/limits",
        "hypothesisIds": ["h1"],
        "language": "zh",
    }
    rows = [
        CONTROL,
        ("help.sensor.org/setup", "参数", "请点击恒温库温度传感器校准选项。"),
    ]
    assert _choose(rows) == [0, 1]
    assert _choose(rows, prior=[prior]) == [1, 0]
    for change in (
        {"language": "en"},
        {"region": "EU"},
        {"hypothesisIds": ["h2"]},
        {"kind": "discover"},
    ):
        assert _choose(rows, prior=[{**prior, **change}]) == [0, 1]
    assert _choose([CONTROL, MANUAL], prior=[prior]) == [0]
