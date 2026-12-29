"""Working memory may share admission checks only inside one authorized read."""

from unittest.mock import patch

import pytest
from test_adaptive_reading import process, sample
from test_reading_priority import original, plan

from need2code.research import (
    analysis,
    analysis_budget,
    delivery_policy,
    evidence_corpus,
)
from need2code.research import working_memory as memory
from need2code.research.identity import bound_hash
from need2code.research.persistence import ResearchError


@pytest.mark.django_db
def test_same_page_and_limits_with_fewer_manifest_checks(monkeypatch):
    run, state, _ = sample(5)
    process(run, state, empty=True)
    snapshot = memory.freeze(run, state)
    with patch.object(evidence_corpus, "BATCH_SIZE", 1):
        expected = memory.read_page(run, state, snapshot, kind="processed")
    assert expected["entries"]
    monkeypatch.setattr(evidence_corpus, "BATCH_SIZE", 2)
    with patch.object(analysis, "works", wraps=analysis.works) as project:
        assert memory.read_page(run, state, snapshot, kind="processed") == expected
        assert [len(call.args[3]) for call in project.call_args_list] == [2, 2, 1]

    with (
        patch.object(memory, "MAX_TOTAL_WORKS", 0),
        pytest.raises(ResearchError, match="WORKING_MEMORY_LIMIT"),
    ):
        memory.read_page(run, state, snapshot)
    state["analysisAdmission"]["manifestHash"] = "changed between reads"
    with pytest.raises(ResearchError, match="ANALYSIS_ADMISSION_CHANGED"):
        memory.read_page(run, state, snapshot)


def test_only_requested_originals_are_projected_with_per_item_order_and_limit():
    p = plan("Who loses notes?", "Who keeps copies?")
    docs = [original(str(i), f"Notes and copies {i}.") for i in range(4)]
    state = {
        "deliveryPolicy": delivery_policy.initial(),
        "analysisAdmission": analysis_budget.build(p, docs),
    }
    subset = {item["id"]: item for item in [docs[2], docs[0]]}
    expected = [
        (key, list(analysis.works(None, state, p, [item])))
        for key, item in subset.items()
    ]
    assert all(len(units) == 2 for _, units in expected)
    with patch.object(
        analysis, "all_works", wraps=analysis.all_works
    ) as enumerate_work:
        assert list(memory._original_work(None, state, p, subset)) == expected
        enumerate_work.assert_called_once_with(p, list(subset.values()))
    with patch.object(memory, "MAX_WORKS_PER_ORIGINAL", 0):
        assert list(memory._original_work(None, state, p, subset)) == [
            (key, units[:1]) for key, units in expected
        ]
    docs[0]["text"] = "mutated"
    with pytest.raises(ResearchError, match="ANALYSIS_ADMISSION_CHANGED"):
        list(memory._original_work(None, state, p, subset))


def test_single_original_still_replays_selection_even_with_a_resealed_manifest():
    p = plan("Who loses notes?", "Who keeps copies?")
    doc = original("original", "Notes and copies.")
    other = original("other", "Later records.")
    manifest = analysis_budget.build(p, [doc])
    # A forged subset index must not turn the single original's full replay
    # into a combined subset check that would trust the resealed material map.
    manifest["materialHashes"][other["id"]] = bound_hash(other)
    del manifest["manifestHash"]
    manifest["manifestHash"] = bound_hash(manifest)
    state = {"deliveryPolicy": delivery_policy.initial(), "analysisAdmission": manifest}
    with pytest.raises(ResearchError, match="ANALYSIS_ADMISSION_CHANGED"):
        list(
            memory._original_work(None, state, p, {doc["id"]: doc, other["id"]: other})
        )
