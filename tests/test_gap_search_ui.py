"""Follow-up searches are disclosed in the authorized research workspace."""

from types import SimpleNamespace

import pytest
from django.template.loader import render_to_string


@pytest.fixture
def research():
    policy = {
        "config": {
            "gapSearch": "gap-search-v1",
            "analysisProfile": "adaptive-evidence-v1",
        },
        "searchTrail": [
            {
                "question": "换班时汇总异常订单能减少漏单吗？",
                "language": "zh",
                "previous": "原始查询 <外卖>",
                "query": "交接清单 site:docs.example.org",
                "reason": "missing",
                "approach": "site",
                "snippet": "PRIVATE_SNIPPET",
            }
        ],
    }
    task = {
        "kind": "discover",
        "sourceId": "web",
        "language": "zh",
        "query": "换班 交接",
        "searchPivot": {
            "focus": "交接记录",
            "publisher": "甲平台",
            "alternative": "乙平台 未接订单",
            "gapKind": "counterevidence",
            "internal": "PRIVATE_INTERNAL",
        },
    }
    return {
        "agent": {"delivery_policy": policy},
        "plan": {
            "sourceIds": ["web"],
            "autonomy": {"maxDerivedQueries": 3},
            "tasks": [task],
        },
        "executionSupported": True,
    }


def progress(research, status="running", language="zh"):
    return render_to_string(
        "research/progress.html",
        {
            "request": SimpleNamespace(session={"language": language}),
            "run": {"status": status, "engine_version": 3, "research": research},
            "csrf_token": "test",
        },
    )


def test_approval_discloses_permitted_terms_and_limits_before_confirmation(research):
    zh = progress(research, "awaiting_plan")
    en = progress(research, "awaiting_plan", "en")
    assert zh.index("data-search-pivot") < zh.index("data-gap-search-approval")
    assert zh.index("data-gap-search-approval") < zh.index("data-approve-plan")
    assert all(term in zh for term in ("反证", "交接记录", "甲平台", "乙平台 未接订单"))
    assert "公开域名" in zh and "项目私有记录" in zh and "无需额外调用模型" in zh
    assert "Counterevidence" in en and "Follow-up web searches" in en
    assert "短术语" not in zh and "short terms" not in en
    assert "data-search-trail" not in zh + en and "PRIVATE_" not in zh + en


def test_v2_approval_discloses_which_public_terms_can_be_reused(research):
    policy = research["agent"]["delivery_policy"]
    policy["config"]["gapSearch"] = "gap-search-v2"
    policy["searchTrail"][0].update(approach="term", term="PRIVATE_DRAFT")
    zh = progress(research, "awaiting_plan")
    en = progress(research, "awaiting_plan", "en")
    for html in (zh, en):
        assert html.index("data-search-pivot") < html.index("data-gap-search-approval")
        assert html.index("data-gap-search-approval") < html.index("data-approve-plan")
        assert "data-search-trail" not in html and "PRIVATE_" not in html
    assert "同一次网页检索返回的公开标题、摘要或原文小标题" in zh
    assert "已批准的公开情境词" in zh and "整段原文、个人标识或私有材料" in zh
    assert "无需额外调用模型" in zh and "原文核验" in zh
    assert "public titles, snippets or page headings" in en
    assert "personal identifiers" in en and "no extra model call" in en
    assert "追查只用获批的公开词" not in zh and "only approved public terms" not in en


@pytest.mark.parametrize(
    "approach,zh_label,en_label",
    [
        ("term", "从本轮结果提炼短术语", "short term from these results"),
        ("publisher", "新发现的一手文档站点", "newly found primary source site"),
        ("scene", "去掉品牌名", "Drop the brand name"),
    ],
)
def test_v2_labels_and_optional_term_are_only_shown_when_authorized(
    research, approach, zh_label, en_label
):
    policy = research["agent"]["delivery_policy"]
    item = policy["searchTrail"][0]
    item.update(approach=approach, term="<待退款>")
    old = progress(research)
    assert item["query"] not in old and zh_label not in old and "待退款" not in old
    policy["config"]["gapSearch"] = "gap-search-v2"
    zh = progress(research)
    en = progress(research, "completed", "en")
    assert zh_label in zh and en_label in en
    for html in (zh, en):
        assert item["query"] in html and "PRIVATE_" not in html
        if approach == "term":
            assert "data-search-term>&lt;待退款&gt;</strong>" in html
        else:
            assert "data-search-term" not in html and "待退款" not in html
    del item["term"]
    html = progress(research)
    assert zh_label in html and "data-search-term" not in html


def test_absent_terms_and_empty_trail_do_not_create_empty_sections(research):
    task = research["plan"]["tasks"][0]
    task["searchPivot"].update(publisher="", alternative="")
    html = progress(research, "awaiting_plan")
    assert "交接记录" in html and "备选检索词" not in html and "发布方 ·" not in html
    del task["searchPivot"]
    html = progress(research, "awaiting_plan")
    assert "data-search-pivot" not in html and "data-gap-search-approval" in html
    research["agent"]["delivery_policy"]["searchTrail"] = []
    assert "data-search-trail" not in progress(research)


@pytest.mark.parametrize("version", ["gap-search-v1", "gap-search-v2"])
@pytest.mark.parametrize(
    "reason,approach,zh_reason,zh_action,en_reason,en_action",
    [
        (
            "missing",
            "site",
            "未取得可用原文",
            "限定站点",
            "No usable original",
            "within a site",
        ),
        (
            "off_topic",
            "alternative",
            "原文偏离主题",
            "其他发布方",
            "Off-topic",
            "another publisher",
        ),
        (
            "indirect",
            "focus",
            "只有间接线索",
            "按记录名称",
            "Only indirect",
            "by record name",
        ),
    ],
)
def test_followups_visible_without_reading_results(
    research, version, reason, approach, zh_reason, zh_action, en_reason, en_action
):
    policy = research["agent"]["delivery_policy"]
    policy["config"]["gapSearch"] = version
    item = policy["searchTrail"][0]
    item.update(reason=reason, approach=approach, term="PRIVATE_UNUSED_TERM")
    zh = progress(research)
    en = progress(research, "completed", "en")
    assert zh_reason in zh and zh_action in zh and "中文" in zh
    assert en_reason in en and en_action in en and "Chinese" in en
    for html in (zh, en):
        assert (
            '<details data-search-trail data-research-detail-key="search-trail">'
            in html
        )
        assert item["question"] in html and item["query"] in html
        assert "原始查询 &lt;外卖&gt;" in html
        assert "PRIVATE_" not in html and "乙平台" not in html


@pytest.mark.parametrize("version", ["gap-search-v1", "gap-search-v2"])
@pytest.mark.parametrize(
    "change",
    [
        {"purged": True},
        {"contentBlock": "revoked"},
        {"plan": {"autonomy": {"maxDerivedQueries": 0}}},
        {"plan": {"sourceIds": ["rss"]}},
        {"plan": {"projectMaterialsOnly": True}},
        {"plan": {"autonomy": None}},
        {"legacy": True},
        {"unknown": True},
    ],
)
def test_no_followup_disclosures_outside_approved_scope(research, version, change):
    policy = research["agent"]["delivery_policy"]
    policy["config"]["gapSearch"] = version
    if version == "gap-search-v2":
        policy["searchTrail"][0].update(approach="term", term="PRIVATE_BLOCKED_TERM")
    if "plan" in change:
        research["plan"].update(change["plan"])
    elif "legacy" in change:
        del policy["config"]["gapSearch"]
    elif "unknown" in change:
        policy["config"]["gapSearch"] = "gap-search-v"
    else:
        research.update(change)
    html = progress(research, "awaiting_plan") + progress(research)
    assert "data-search-pivot" not in html and "data-gap-search-approval" not in html
    assert "data-search-trail" not in html and "docs.example.org" not in html
    assert "PRIVATE_" not in html
