"""Locked inputs for context retention and scope-local reading priorities."""

from copy import deepcopy

import pytest
from test_focused_reading import replay
from test_reading_priority import original, plan

from need2code.research import delivery_policy, planning_records


def _draft():
    seed = {
        "id": "r1",
        "sourceId": "web",
        "marketId": "m1",
        "kind": "discover",
        "intent": "context",
        "query": "工厂 质检单 人工登记 纸质清单",
        "searchPivot": {
            "focus": "质检单 人工登记",
            "gapKind": "alternatives",
            "publisher": "",
            "alternative": "",
        },
        "hypothesisIds": ["h1"],
    }
    peer = {**seed, "id": "r2", "intent": "support", "query": "工厂 质检单 自动分拣"}
    del peer["searchPivot"]
    return {
        "hypotheses": [{"id": "h1", "question": "工厂分拣质检单如何处理？"}],
        "targetUsers": "工厂操作员",
        "tasks": [seed, peer],
    }


def _generate(draft, current=True):
    result = deepcopy(draft)
    planning_records.propose_records(
        result,
        [{"marketId": "m1", "language": "zh"}],
        [],
        scene_records=True,
        workflow_gaps=True,
        separate_records=True,
        retain_setting=current,
    )
    assert result["tasks"][:2] == draft["tasks"]
    return [t["query"] for t in result["tasks"][2:]]


def test_operator_setting_survives_the_reduction_to_record_terms():
    d = _draft()
    old = ["质检单 自动分拣 帮助中心", "质检单 人工登记 操作手册"]
    assert _generate(d, False) == old
    assert _generate(d) == ["工厂 " + s for s in old]
    d["targetUsers"] = "工厂操作员 机密代号"
    d["hypotheses"][0]["question"] += "机密代号"
    assert _generate(d) == ["工厂 " + s for s in old]
    d["targetUsers"] = "仓库操作员"
    assert _generate(d) == old


def test_ambiguous_context_must_not_create_a_new_search_word():
    d = _draft()
    d["tasks"][0]["query"] = "生产线 " + d["tasks"][0]["query"]
    d["targetUsers"] += "生产线"
    d["hypotheses"][0]["question"] += "生产线"
    assert _generate(d) == _generate(d, False)


@pytest.mark.parametrize("role", [["context"], []])
def test_repeated_guide_needs_reviewed_coverage_before_deferral(role):
    p = plan("Do museum curators track artifact loans with a barcode?")
    p["targetUsers"] = "museum curators"
    p["tasks"] = [
        {
            "hypothesisIds": ["h0"],
            "query": "museum artifact loans",
            "searchPivot": {"focus": "artifact loans"},
        }
    ]
    guide = original(
        "guide",
        "Museum curators track artifact loans in the gallery.",
        url="https://blog.collections.org/posts/loans",
        title="Museum artifact loans",
    )
    doc = original(
        "doc",
        "Museum curators select artifact loans in settings before scanning the barcode.",
        url="https://help.collections.org/manual/loans",
        title="Museum artifact loans",
    )
    chosen, reasons, _ = replay(p, [guide, doc], roles={"doc": role})
    assert chosen[0] == "doc"
    if role:
        assert reasons["guide"] == "covered_facets"
    else:
        assert "guide" in chosen


def test_original_record_before_a_generic_discovery_request():
    assert delivery_policy._record_lookup(
        {
            "sourceId": "web",
            "kind": "discover",
            "query": "export settings user manual",
            "intent": "context",
        }
    )
    assert not delivery_policy._record_lookup(
        {
            "sourceId": "web",
            "kind": "discover",
            "query": "export issues",
            "intent": "context",
        }
    )


def _issuer_pair():
    d = _draft()
    for t, brand in zip(d["tasks"], ("星图", "蓝岸"), strict=True):
        t.update(
            intent="context",
            query=f"{brand} 工厂 样品登记 质检单",
            searchPivot={
                "focus": "样品登记 质检单",
                "publisher": brand,
                "alternative": "",
                "gapKind": "alternatives",
            },
        )
    return d


def _manuals(d, enabled=True):
    result = deepcopy(d)
    adaptations = []
    planning_records.propose_records(
        result,
        [{"marketId": x, "language": "zh"} for x in ("m1", "m2")],
        adaptations,
        independent_manual=enabled,
        retain_setting=True,
    )
    return [t["query"] for t in result["tasks"][len(d["tasks"]) :]]


def test_distinct_products_are_a_clue_to_the_underlying_step():
    d = _issuer_pair()
    assert _manuals(d, False) == []
    assert _manuals(d) == ["工厂 样品登记 帮助中心"]
    d["targetUsers"] = "保密行业名"
    d["hypotheses"][0]["question"] = "保密行业名是否影响质检单？"
    assert _manuals(d) == ["样品登记 帮助中心"]


@pytest.mark.parametrize(
    "change",
    [
        "owner",
        "market",
        "scope",
        "target",
        "unsafe",
        "manual",
        "short",
        "ambiguous",
        "full",
        "counter",
        "other",
        "mismatch",
    ],
)
def test_manual_recovery_requires_a_safe_uncovered_operation(change):
    d = _issuer_pair()
    seed, peer = d["tasks"]
    if change == "owner":
        peer["searchPivot"]["publisher"] = "星图"
        peer["query"] = seed["query"]
    elif change == "market":
        peer["marketId"] = "m2"
    elif change == "scope":
        peer["hypothesisIds"] = ["h2"]
    elif change == "target":
        peer["searchPivot"]["target"] = {"type": "official"}
    elif change == "unsafe":
        peer["query"] += " https://example.test/secret"
    elif change == "manual":
        manual = deepcopy(peer)
        manual.update(query="工厂 样品登记 操作手册", id="existing")
        manual["searchPivot"]["publisher"] = ""
        d["tasks"].append(manual)
    elif change == "short":
        d["targetUsers"] = ""
        for t in [seed, peer]:
            t["query"] = t["query"].replace("样品登记", "登记")
            t["searchPivot"]["focus"] = "登记 质检单"
    elif change == "ambiguous":
        for t in [seed, peer]:
            t["query"] += " 样品复核"
            t["searchPivot"]["focus"] += " 样品复核"
    elif change == "full":
        d["tasks"].extend([{**seed, "id": f"extra{i}"} for i in range(6)])
    elif change == "counter":
        peer["intent"] = "challenge"
    elif change == "other":
        peer["searchPivot"]["focus"] = "质检单 样品复核"
    elif change == "mismatch":
        peer["searchPivot"]["publisher"] = "绿茵"
    assert _manuals(d) == []


def test_historical_scene_priorities_do_not_gain_new_searches():
    assert "adaptive-evidence-v19" in delivery_policy.SCENE_PRIORITY_VERSIONS
    assert "adaptive-evidence-v20" in delivery_policy.MANUAL_VERSIONS
    assert "adaptive-evidence-v21" in delivery_policy.FLOW_VERSIONS
    assert "adaptive-evidence-v22" in delivery_policy.RECOVERY_VERSIONS
    assert delivery_policy.FOCUSED == "adaptive-evidence-v23"
    assert "adaptive-evidence-v18" not in delivery_policy.SCENE_PRIORITY_VERSIONS
