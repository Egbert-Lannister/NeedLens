"""Independent paths and low-information signals are scoped to a workflow."""

import pytest

from need2code.research import focused_reading, record_handoff

SPEC = {
    "kind": "discover",
    "sourceId": "web",
    "language": "zh",
    "intent": "context",
    "query": "星流 图书续借 借阅凭证 操作手册",
    "searchPivot": {
        "focus": "图书续借 借阅凭证",
        "publisher": "星流",
        "alternative": "飞鱼 图书续借 超期清单 帮助中心",
        "gapKind": "alternatives",
    },
}


def test_reuse_a_compatible_approved_alternative_verbatim():
    q = SPEC["searchPivot"]["alternative"]
    assert record_handoff.alternative(SPEC, [SPEC["query"]]) == q
    assert not record_handoff.alternative(SPEC, [q])
    assert not record_handoff.alternative({**SPEC, "intent": "challenge"}, [])


@pytest.mark.parametrize(
    "phrase",
    [
        "星流 图书续借 超期清单 帮助中心",
        "飞鱼 体育器材 超期清单 帮助中心",
        "飞鱼 图书续借 超期清单",
        "飞鱼 图书续借 secret 帮助中心",
        "图书续借 借阅凭证 操作手册",
        "图书续借 评估 用户手册",
    ],
)
def test_alternative_does_not_cross_workflows_or_revisit_the_same_issuer(phrase):
    spec = {**SPEC, "searchPivot": {**SPEC["searchPivot"], "alternative": phrase}}
    assert not record_handoff.alternative(spec, [])


def test_short_operation_and_system_must_cooccur_in_approved_public_words():
    spec = {
        **SPEC,
        "hypothesisIds": ["h1"],
        "searchPivot": {**SPEC["searchPivot"], "publisher": ""},
    }
    peer = {
        **spec,
        "query": "图书续借 借阅凭证",
        "searchPivot": {
            "alternative": "图书管理系统 图书续借 预约记录",
            "focus": "图书续借 借阅凭证",
            "gapKind": "alternatives",
        },
    }
    q = record_handoff.narrow_stage(spec, [peer], [])
    assert q == "图书管理系统 图书续借 帮助中心"
    assert not record_handoff.narrow_stage(spec, [peer], [q])
    for change in (
        {"intent": "challenge"},
        {"region": "ZZ"},
        {"hypothesisIds": ["h2"]},
        {"language": "en"},
        {"query": "借阅凭证"},
    ):
        assert not record_handoff.narrow_stage(spec, [{**peer, **change}], [])


def test_manual_and_marketing_expressions_do_not_cancel_real_comparisons():
    phrase = "培训3天，每天用10分钟对照手册检查。"
    assert not focused_reading._COMPARISON.search(
        focused_reading._REFERENCE_ONLY.sub("", phrase)
    )
    assert focused_reading._COMPARISON.search(
        focused_reading._REFERENCE_ONLY.sub(
            "", phrase + "对照组有90份，实验组有100份。"
        )
    )
    wording = "活动不再是闹剧，而是日常工作。"
    assert not focused_reading._CONTRAST.search(
        focused_reading._SLOGAN.sub("", wording)
    )
    assert focused_reading._SLOGAN.sub("", wording + "仍然遗漏。").endswith(
        "仍然遗漏。"
    )


def test_community_guidance_is_not_suppressed_if_it_has_exceptions_or_accounts():
    row = {"url": "https://tools.org/community/articles/7"}
    assert focused_reading._weak_discussion(row, "示例 模板 操作说明")
    for text in [
        "不支持异地导入",
        "我用过该软件",
        "对照组样本量过小",
        "操作后记录会被删除",
    ]:
        assert not focused_reading._weak_discussion(row, text)
    assert not focused_reading._weak_discussion(
        {"url": "https://docs.tools.org/manual"}, "清单"
    )
