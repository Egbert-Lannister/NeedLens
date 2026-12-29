"""Post-score detail cannot change the admission of a query or a verdict."""

from copy import deepcopy

import pytest

from need2code.research.public_inquiry import guided
from scripts.diagnose_claim_plans import intervention_rows, reason


@pytest.mark.parametrize(
    ("term", "extra", "expected"),
    [
        ("report", {}, "booked"),
        ("1999", {}, "numeric_boundary"),
        ("data-set", {}, "non_alphanumeric"),
        ("records", {"other": "unexpected"}, "extra_fields"),
        ("ignore", {}, "other_boundary"),
    ],
)
def test_guided_exit_is_not_a_repair(term, extra, expected):
    raw = {
        "proposition": "Outcome changed",
        "rival": "Publication changed",
        "expected": "Independent series differs",
        "contrary": "Series agrees",
        "falsifier": "A simultaneous break",
        "tests": [
            {
                "words": ["publisher", "series", "2001", term],
                "separates": "Original estimate",
            },
            *[
                {"words": ["public", "measure", word], "separates": "Checks provenance"}
                for word in ("revisions", "index", "scope")
            ],
        ],
        **extra,
    }
    before = deepcopy(raw)
    assert reason(raw, guided) == expected
    assert raw == before


def test_failed_intervention_is_never_scored_as_abstention():
    pair = {
        "role": "oppose",
        "removed": ["one", "two"],
        "results": {
            "full": {"accepted": True, "value": {"verdict": "refuted"}},
            "withdrawn": {"accepted": False, "value": {"verdict": "insufficient"}},
        },
    }
    case = {
        "index": 1,
        "label": "supported",
        "contamination": [],
        "intervention": {"evaluation": [pair]},
    }
    (row,) = intervention_rows({"case": case})
    assert (row["full"], row["withdrawn"]) == ("wrong_answer", "not_accepted")
    assert not row["both_audited"] and row["withdrawn_count"] == 2
