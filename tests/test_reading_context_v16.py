"""Original process details can fill a gap without establishing an outcome."""

from copy import deepcopy

from test_focused_reading import replay
from test_reading_priority import original, plan


def _warehouse():
    p = plan("仓库主管自动补货能减少缺货吗？", language="zh")
    p["targetUsers"] = "仓库主管"
    p["tasks"] = [
        {
            "hypothesisIds": ["h0"],
            "query": "仓库 出入库清单 缺货",
            "searchPivot": {"focus": "出入库清单 缺货"},
        }
    ]
    return p


def _manual(key, text):
    return original(
        key,
        text,
        title="出库清单 | 帮助中心",
        language="zh",
        url=f"https://help.stock.org/manual/{key}",
    )


def test_shortened_process_repeated_with_an_instruction_and_a_local_check():
    p = _warehouse()
    doc = _manual(
        "export", "选择出库清单并导出。\n出库清单操作说明\n仓库主管逐项核对凭证。"
    )
    before = deepcopy(doc)
    assert not replay(p, [doc], profile="adaptive-evidence-v15")[0]
    assert replay(p, [doc])[0] == ["export"]
    assert doc == before
    for change in (
        {"url": "http://localhost/manual/export"},
        {"url": "https://help.stock.org/forum/export"},
        {"url": "https://blog.stock.org/posts/export"},
        {"kind": "search_snippet"},
        {"title": "发货 | 帮助中心"},
        {"text": "仓库主管导出清单。"},
        {"text": "仓库主管阅读出库清单。"},
        {"text": "出库清单。仓库主管导出账单。"},
        {"text": "仓库主管导出[出库清单](/link)。"},
        {"text": "车队导出出库清单。仓库主管核对其他凭证。"},
        {"text": "出库清单：导出出库清单。\n相关资料 " * 15 + "更多仓库资讯。"},
        {"text": "导出出库清单。\n出库清单\n" + "说明。" * 96 + "仓库主管核对凭证。"},
    ):
        assert not replay(p, [{**doc, **change}])[0], change
    p["tasks"][0]["hypothesisIds"] = ["h1"]
    p["tasks"].append(
        {
            "hypothesisIds": ["h0"],
            "query": "仓库 补货 缺货",
            "searchPivot": {"focus": "补货 缺货"},
        }
    )
    assert not replay(p, [doc])[0]


def test_knowledge_base_is_scoped_to_approved_source_and_market():
    p = _warehouse()
    doc = {
        **_manual("export", "仓库主管导出出库清单。"),
        "url": "https://blog.stock.org/kb/exports",
        "title": "出库清单 | 厂商博客",
    }
    assert not replay(p, [doc], profile="adaptive-evidence-v16")[0]
    assert replay(p, [doc])[0] == ["export"]
    for fields in ({"region": "FR"}, {"language": "en"}, {"sourceId": "other"}):
        changed = deepcopy(p)
        changed["tasks"][0].update(fields)
        assert not replay(changed, [doc])[0]
    for url in (
        "https://blog.stock.org/article?path=/kb/exports",
        "https://blog.stock.org/posts/kb/exports",
        "https://forum.stock.org/kb/exports",
        "https://blog.stock.org/kb/login",
    ):
        assert not replay(p, [{**doc, "url": url}])[0]


def test_distinct_record_boundaries_survive_an_earlier_verified_step():
    p = _warehouse()
    p["tasks"][0]["searchPivot"]["focus"] = "出库清单 缺货"
    docs = [
        _manual("export", "仓库主管导出出库清单。"),
        _manual("scope", "仓库主管导出出库清单。出库清单汇总当前设备的数据。"),
        _manual("loss", "仓库主管导出出库清单。出库清单的历史记录会被删除。"),
    ]
    selected, _, _ = replay(p, docs)
    assert {"scope", "loss"} <= set(selected)


def test_process_and_limit_remain_distinct_but_same_verified_step_can_wait():
    p = _warehouse()
    docs = [
        _manual("export", "仓库主管导出出库清单。"),
        _manual("copy", "仓库主管可导出出库清单。"),
        _manual("excluded", "仓库主管的出库清单不包括未审核单据。"),
        _manual("audit", "仓库主管核对出库清单和凭证。"),
    ]
    selected, reasons, report = replay(p, docs)
    assert {"excluded", "audit"} <= set(selected)
    assert len(selected) == 3
    assert reasons[({"export", "copy"} - set(selected)).pop()] == "covered_facets"
    assert report["stopReason"] != "evidence_sufficient"
    assert len(replay(p, docs, roles={"export": [], "copy": []})[0]) == 4
    assert (
        len(replay(p, docs[:2], roles={"export": ["support"], "copy": ["support"]})[0])
        == 2
    )


def test_unfilled_manual_control_precedes_overview_and_keeps_observations():
    p = plan("Can library renewal notices reduce overdue loans?")
    p["targetUsers"] = "library members"
    p["tasks"] = [
        {
            "hypothesisIds": ["h0"],
            "query": "library renewal notices",
            "searchPivot": {"focus": "renewal notices"},
        }
    ]
    intro = "Library members receive renewal notices for overdue loans. "
    docs = [
        original(
            "intro", intro + "Review pending loans.", title="Library renewal notices"
        ),
        original(
            "control",
            "Library staff verify renewal eligibility.",
            url="https://docs.lending.org/manual/renewal",
            title="Renewal",
        ),
        original("trial", intro + "In the control group, 22 loans were overdue."),
        original("counter", "Library renewal notices did not reduce overdue loans."),
        original("experience", "I tried library renewal notices for overdue loans."),
    ]
    assert replay(p, docs[:2], room=1)[0] == ["control"]
    assert {"control", "trial", "counter", "experience"} <= set(replay(p, docs)[0])
