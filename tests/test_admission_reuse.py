"""Replaying admission must verify and return the same enumeration of work."""

from unittest.mock import patch

import pytest
from test_reading_priority import original
from test_reading_priority import plan as reading_plan

from need2code.research import (
    analysis,
    analysis_budget,
    delivery_policy,
    reading_priority,
)
from need2code.research.focused_reading import FocusedReading
from need2code.research.identity import bound_hash, stringify
from need2code.research.persistence import ResearchError


def test_same_offsets_across_originals_and_scopes_never_share_passage_features():
    plan = reading_plan(
        "Do nurses lose medical notes?", "Do nurses keep digital copies?"
    )
    materials = [
        original("a", "Nurses lose medical notes on night shifts."),
        original("b", "Nurses never lose medical notes. They keep digital copies."),
    ]
    units = list(analysis.all_works(plan, materials))
    assert len(units) == 4 and all(unit["start"] == 0 for unit in units)

    def inspect(items, work):
        features = reading_priority.features(plan, items, work)
        focus = FocusedReading(plan, items, work, features, passage_context=True)
        return {r.key: r for r in features}, focus.fit, focus.skipped

    grouped = inspect(materials, units)
    assert grouped[0] and grouped[1]
    assert (
        inspect(materials, sorted(units, key=lambda u: u["hypothesis"]["id"]))
        == grouped
    )
    for item in materials:
        subset = [u for u in units if u["evidenceId"] == item["id"]]
        keys = {u["key"] for u in subset}
        assert inspect([item], subset) == tuple(
            {k: v for k, v in rows.items() if k in keys} for rows in grouped
        )


@pytest.fixture
def corpus():
    plan = {
        "objective": "Study export failures",
        "sourceIds": ["manual"],
        "hypotheses": [
            {"id": "h", "question": "When does export fail?", "importance": "core"}
        ],
        "markets": [{"language": "en", "priority": 1}],
    }
    items = [
        {
            "id": str(index),
            "kind": "manual",
            "sourceId": "manual",
            "independentKey": f"author-{index}",
            "hypothesisIds": ["h"],
            "language": "en",
            "text": text,
        }
        for index, text in enumerate(
            ["A repeated note. " * 260, "Export can fail on restart."]
        )
    ]
    return plan, items


@pytest.mark.parametrize(
    "selection", [None, analysis_budget.COVERAGE_SELECTION, delivery_policy.ADAPTIVE]
)
def test_replay_enumerates_once_per_call_and_preserves_order(corpus, selection):
    plan, items = corpus
    adaptive = selection == delivery_policy.ADAPTIVE
    manifest = analysis_budget.build(
        plan,
        items,
        selection=selection,
        checkpoints=[{"capacity": 1, "outcomes": []}] if adaptive else None,
    )
    state = {
        "analysisAdmission": manifest,
        "deliveryPolicy": delivery_policy.initial(adaptive=adaptive),
    }
    fresh = {unit["key"]: unit for unit in analysis.all_works(plan, items)}
    expected = [fresh[key] for key in manifest["admittedKeys"]]
    assert expected
    assert analysis_budget.verify(manifest, plan, items, state=state) is manifest
    with patch.object(
        analysis, "all_works", wraps=analysis.all_works
    ) as enumerate_work:
        first = analysis_budget.admitted(state, plan, items)
        enumerate_work.assert_called_once_with(plan, items)
        assert stringify(first) == stringify(expected)
        first[0]["passages"][0]["quote"] = "changed after replay"
        assert analysis_budget.admitted(state, plan, items) == expected
        assert enumerate_work.call_count == 2


def test_replay_rejects_resealed_order_and_changed_subset(corpus):
    plan, items = corpus
    manifest = analysis_budget.build(plan, items)
    state = {"analysisAdmission": manifest}
    all_units = analysis_budget.admitted(state, plan, items)
    subset = [unit for unit in all_units if unit["evidenceId"] == items[0]["id"]]
    assert analysis_budget.admitted(state, plan, items[:1]) == subset
    with pytest.raises(ResearchError, match="ANALYSIS_ADMISSION_CHANGED"):
        analysis_budget.admitted(state, plan, [{**items[0], "text": "changed"}])

    # A self-consistent hash cannot substitute for replaying the selection policy.
    manifest["admittedKeys"].reverse()
    del manifest["manifestHash"]
    manifest["manifestHash"] = bound_hash(manifest)
    with pytest.raises(ResearchError, match="ANALYSIS_ADMISSION_CHANGED"):
        analysis_budget.admitted(state, plan, items)
