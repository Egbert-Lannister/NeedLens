"""Accounting and exclusion tests. These cases are deliberately synthetic."""

from scripts import claim_statistics as s
from scripts.intervene_claims import pair_input, stripped
from scripts.score_public_claims import contamination
from scripts.screen_claim_inputs import classify


def test_exposure_is_blind_and_fails_closed():
    two = [("a", {}), ("b", {})]
    assert classify({"checked": [2, 1], "flags": []}, two) == []
    for bad in [
        None,
        {"checked": [1, 1], "flags": []},
        {"checked": [True, 2], "flags": []},
        {
            "checked": [1, 2],
            "flags": [{"id": 3, "risk": "exposed", "reason": "mirror"}],
        },
    ]:
        assert classify(bad, two)[0]["risk"] == "suspected"
    report = classify(
        {
            "checked": [1, 2],
            "flags": [{"id": 1, "risk": "exposed", "reason": "mirror"}],
        },
        two,
    )
    assert report[0]["doc"] == "a"
    check = {
        "risk": "clear",
        "signals": [],
        "visible_sources": ["https://example.org/record?copy=1"],
    }
    text = " ".join(["term" + str(i) for i in range(21)])
    docs = {"sample": {"entry": {"body": text}}}
    gold = {
        "fact_checking_article": "https://web.archive.org/web/2008/https://www.example.org/record",
        "justification": text,
    }
    assert contamination(check, docs, gold) == [
        "reference_article",
        "long_reference_overlap",
    ]
    check["visible_sources"] = []
    assert contamination(check, {}, gold) == []


def test_question_is_the_unit_of_analysis():
    assert s.classify("Supported", {"verdict": "insufficient"}) == "wrong_refusal"
    assert (
        s.classify("Not Enough Evidence", {"verdict": "insufficient"})
        == "appropriate_refusal"
    )
    assert s.classify("Not Enough Evidence", {"verdict": "supported"}) == "wrong_answer"
    assert (
        s.classify("Conflicting Evidence/Cherrypicking", {"verdict": "mixed"})
        == "correct_answer"
    )
    assert s.classify("Refuted", None) == "missing"
    assert s.wilson(0, 0) is None
    assert s.sign_test(0, 0) is None
    assert s.sign_test(5, 0) == 0.0625
    assert s.sign_test(1, 1) == 1
    cases = {}
    for i, (a, b, c) in enumerate(
        [
            ("wrong_answer", "correct_answer", "correct_answer"),
            ("correct_answer", "correct_answer", "wrong_refusal"),
            ("missing", "missing", "missing"),
        ]
    ):
        cases[str(i)] = {
            "complete": i != 2,
            "clean_complete": i == 0,
            "domain": "test",
            "arms": {
                k: {"result": x, "usage": {}}
                for k, x in zip("ABC", (a, b, c), strict=True)
            },
        }
    totals = s.summarize(cases)
    assert totals["assigned"]["arms"]["A"]["score"] == 1 / 3
    assert totals["complete"]["arms"]["A"]["score"] == 0.5
    assert totals["clean_complete"]["arms"]["A"]["score"] == 0
    assert totals["assigned"]["comparison"]["C-A"]["wins"] == ["0"]
    assert totals["assigned"]["comparison"]["C-A"]["losses"] == ["1"]


def test_unknown_charge_is_not_zero_and_peaks_do_not_add():
    values = s.resources(
        [{"total_tokens": 213, "peak_rss": 25}, {"total_tokens": None, "peak_rss": 21}]
    )
    assert values["peak_rss"] == 25
    assert values["total_tokens"] is None
    assert values["total_tokens_subtotal"] == 213
    assert values["reported_usd"] is None
    assert s.usage_change(values, values)["total_tokens"] is None


def test_withdrawal_does_not_leave_a_descendant_or_a_summary():
    packet = {"question": "?", "fresh": ["b"], "verified": [{"ref": "a"}, {"ref": "b"}]}
    assert pair_input(packet, {"b"}) == {
        "question": "?",
        "fresh": [],
        "verified": [{"ref": "a"}],
    }
    later = {
        "question": "?",
        "verified": [*packet["verified"], {"ref": "c"}],
        "reasoning": [{"inference": "may depend on b"}],
    }
    assert stripped(later, "b") == {
        "question": "?",
        "verified": [{"ref": "a"}],
        "reasoning": [],
    }
