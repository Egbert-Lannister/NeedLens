"""Frozen analysis identities survive local pure-data hash reuse."""

from copy import deepcopy

from need2code.research import analysis
from need2code.research.identity import bound_hash


def test_enumerated_work_preserves_captured_legacy_bytes_and_fresh_plan_reads():
    plan = {
        "objective": "Investigate quote identity 中文😀",
        "sourceIds": ["manual"],
        "hypotheses": [
            {"id": "h1", "question": "Does this matter?"},
            {"id": "h2", "question": "Is the pain recurrent?"},
        ],
        "markets": [{"language": "en", "region": ""}],
    }
    material = {
        "id": "source-fixed",
        "sourceId": "manual",
        "kind": "manual",
        "method": "existing_project_import",
        "language": "en",
        "hypothesisIds": ["h1", "h2"],
        "metadata": {},
        "text": ('Exact original "quote" 中文😀.\n' * 180) + "Last paragraph.",
    }
    works = list(analysis.works(None, {}, plan, [material]))
    # Captured with the previous per-passage plan/source hashing expressions.
    assert len(works) == 4
    assert (
        bound_hash(works)
        == "b9a70ef1c6571b0f4e252242b64ae5aca3c205d4ae88b80caeb3e141ff7564b0"
    )
    changed = deepcopy(plan)
    changed["objective"] = "A newly approved scope"
    revised = list(analysis.works(None, {}, changed, [material]))
    assert all(item["planHash"] == bound_hash(changed) for item in revised)
    assert {item["key"] for item in works}.isdisjoint(item["key"] for item in revised)
