"""No-credit markers for receipt divergence, protected expenses and group rates."""

from scripts import compare_claim_paths as comparison


def event(i, kind, stage, data, output):
    return {
        "index": i,
        "kind": kind,
        "stage": stage,
        "request": data,
        "result": output,
        "seal": f"{i:064x}",
    }


def test_identifies_outcome_difference_for_identical_request():
    old = event(1, "model", "revise", {"question": "x"}, {"value": {"refs": []}})
    altered = dict(old, result={"value": {"refs": ["new"]}})
    pay = dict(old, result={**old["result"], "usage": {"tokens": 3}})
    assert comparison.divergence([old], [pay])[0] == "none"
    assert comparison.divergence([old], [altered])[0] == "same_request_model_output"
    assert (
        comparison.divergence([old], [dict(old, request={"question": "y"})])[0]
        == "different_request"
    )
    search = event(2, "search", "discovery", {"query": "a"}, {"leads": []})
    changed = dict(search, result={"leads": [{"url": "https://example.org"}]})
    assert (
        comparison.divergence([old, search], [old, changed])[0]
        == "same_request_search_output"
    )


def test_interval_not_zero_for_ties_and_unknown_is_never_free():
    low, high = comparison.paired_interval(0, 0, 5)
    assert low < 0 < high
    assert comparison.paired_interval(12, 0, 12)[0] > 0
    assert comparison.rate(0, 0) == (None, None, None)
    blank = {"result": "wrong_refusal", "usage": {"models": 1}}
    case = {
        "index": 1,
        "domain": "test",
        "clean_complete": True,
        "complete": True,
        "label": "supported",
        "arms": {"A": blank, "C": {"result": "correct_answer", "usage": {"models": 2}}},
    }
    row = comparison.paired_spend("r", case, "A", "C")
    assert row["correct_change"] == 1 and row["acceptance"] == "over"
    assert (
        row["models"] == 1
        and "reported_usd" in row["unknown"]
        and row["sources"] == "unknown"
    )
    case["arms"]["C"]["usage"]["models"] = 1
    assert comparison.paired_spend("r", case, "A", "C")["acceptance"] == "unverified"


def test_missed_direction_and_denied_abstention_are_visible():
    arm = {
        "answer": {"verdict": "insufficient"},
        "trace": {
            "draft": {"verdict": "supported"},
            "review": {"accept": True},
            "queries": ["q"],
            "verified": [{"role": "context"}],
        },
    }
    assert comparison.terminal(arm) == "role_guard"
    arm["trace"]["draft"] = arm["answer"]
    assert comparison.terminal(arm) == "only_context"
    arm["trace"]["review"]["accept"] = False
    assert comparison.terminal(arm) == "abstention_despite_rejection"
    arm["answer"] = None
    assert comparison.terminal(arm) == "delivery_failed"
