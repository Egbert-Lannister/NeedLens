"""Tie-breaking and scene retention at a single approved workflow step."""

from copy import deepcopy

from test_business_records_v19 import _draft

from need2code.research import planning_records, scene_leads


def _proposals(draft, current=True):
    public = deepcopy(draft)
    planning_records.propose_records(
        public,
        [{"marketId": "m1", "language": "zh"}],
        [],
        scene_records=True,
        workflow_gaps=True,
        separate_records=True,
        retain_setting=True,
        peer_scene=current,
    )
    return [row["query"] for row in public["tasks"][len(draft["tasks"]) :]]


def test_missing_setting_must_already_appear_in_the_approved_scene_peer():
    draft = _draft()
    draft["tasks"][0]["query"] = "质检单 人工登记 纸质清单"
    prior = _proposals(draft, False)
    assert len(prior) == 2
    assert _proposals(draft) == ["工厂 " + q for q in prior]
    draft["targetUsers"] = "仓库人员"
    assert _proposals(draft) == prior
    draft["targetUsers"] = "工厂操作员"
    draft["tasks"][1]["query"] = "质检单 自动分拣"
    assert _proposals(draft) == prior


def test_same_issuer_tie_needs_both_stage_heading_and_procedure():
    req = {"query": "site:craft.org 打印机 耗材报废 登记"}
    anchors = ["耗材报废", "打印机", "登记"]
    leads = [
        {
            "url": f"https://craft.org/article/{i}",
            "sourceId": "web",
            "title": title,
            "snippet": line,
        }
        for i, (title, line) in enumerate(
            [
                ("进货说明", "打印机"),
                ("耗材报废", "欢迎光临"),
                ("耗材报废 十大推荐", "先清点，随后再登记，最后复核"),
                ("仓库耗材报废流程", "先清点，再登记，最后复核"),
            ]
        )
    ]
    specs = [{"url": r["url"]} for r in leads]
    result = {"candidates": leads}
    assert scene_leads._stage_tiebreak(req, result, specs, anchors) == [
        specs[-1],
        *specs[:-1],
    ]
    for q in ["耗材报废", "site:other.org 耗材报废", "site:craft.org 登记"]:
        assert (
            scene_leads._stage_tiebreak({"query": q}, result, specs, anchors) == specs
        )
    leads[-1]["url"] = "https://unrelated.org/article/3"
    specs[-1] = {"url": leads[-1]["url"]}
    assert scene_leads._stage_tiebreak(req, result, specs, anchors) == specs
