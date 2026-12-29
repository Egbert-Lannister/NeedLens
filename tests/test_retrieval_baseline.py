import json
from pathlib import Path
from types import SimpleNamespace

import pytest

from need2code.research import retrieval_baseline as baseline

SUITE = (
    Path(__file__).resolve().parents[1] / "benchmarks/research-pilot-model-reviewed-v1"
)


def test_frozen_pilot_load_and_counterevidence():
    result = baseline.evaluate(suite_directory=SUITE)
    assert result["owner_domain"] is None
    frozen = result["frozen"]
    assert (frozen["critical"], frozen["counter"]) == (34, 12)
    assert frozen["suite_sha256"] == (
        "a66aa1e7b66649bb42b3ad3376badd03faabe53777c1d73faea4422de40dfe83"
    )
    for key, expected in (
        ("k2", [(13, 4), (13, 3), (14, 5), (16, 5), (28, 11)]),
        ("k3", [(17, 6), (13, 3), (19, 7), (22, 8), (31, 12)]),
    ):
        totals = frozen[key]["totals"]
        names = [
            "original_order",
            "novel_terms",
            "oracle_first_six",
            "oracle_page",
            "oracle_count_only",
        ]
        assert [(totals[n]["facts"], totals[n]["counter"]) for n in names] == expected
        assert totals["novel_terms"]["cases_over_load"] == 3
        assert totals["oracle_count_only"]["cases_over_load"] > 0
        for case in frozen[key]["cases"].values():
            for name in (
                "oracle_first_six",
                "oracle_page",
                "oracle_page_preserving_facts",
            ):
                assert not case[name]["exceeded"]
            assert case["oracle_page_preserving_facts"]["lost_facts"] == 0
    # Equal aggregate recall can hide the loss of a specific counterexample.
    totals = frozen["k2"]["totals"]
    assert totals["oracle_page"]["lost_counter"] == 1
    assert totals["oracle_page_preserving_facts"]["counter"] == 5
    assert totals["oracle_page_preserving_facts"]["facts"] == 16
    trace = frozen["window_trace"]
    for name, expected in [
        ("top_two", [(13, 4), (13, 4), (12, 4), (11, 4), (11, 4)]),
        ("top_three", [(17, 6), (17, 6), (14, 6), (13, 6), (12, 5)]),
        ("entire_pool", [(34, 12), (33, 12), (28, 10), (27, 10), (17, 6)]),
    ]:
        stages = trace[name]["totals"]
        assert [(v["critical"], v["counter"]) for v in stages.values()] == expected
    assert trace["entire_pool"]["totals"]["first_four"]["with_critical"] == 14
    finance = trace["entire_pool"]["cases"]["personal-finance-csv"]
    assert "price_rejection_for_storage" in finance["lost_critical"]["lexical"]
    assert "https://" not in json.dumps(result)


def test_only_an_exact_span_in_its_own_original_counts():
    from need2code.research import window_baseline

    fact = SimpleNamespace(id="one", role="oppose", support_quotes={"a": "did not pay"})
    groups = {
        "all": [("a", "I did not pay"), ("a", "did not pay")],
        "chosen": [("b", "did not pay"), ("a", "pay")],
    }
    result = window_baseline._score([fact], groups)
    assert result["counts"]["all"] == {
        "critical": 1,
        "counter": 1,
        "items": 2,
        "with_critical": 2,
    }
    assert result["lost_critical"]["chosen"] == ["one"]
    with pytest.raises(ValueError, match="outside"):
        window_baseline._score([fact], dict(reversed(groups.items())))


def test_unverified_body_counts_towards_all_load_dimensions():
    text = "x" * 3999 + "😀"
    raw = {"text": text}
    original = SimpleNamespace(role="original", body=text, id="a", raw=raw)
    load, verified = baseline._originals(
        SimpleNamespace(evidence=[original, SimpleNamespace(role="snippet")])
    )
    assert not verified
    assert load == {
        "originals": 1,
        "utf16": 4001,
        "windows": 2,
        "window_utf16": 4201,
        "body_bytes": 4003,
        "raw_bytes": len(json.dumps(raw, ensure_ascii=False).encode()),
    }


def test_archives_validate_scope_and_never_send_owner_labels_to_ranker(
    tmp_path, monkeypatch
):
    raw = [
        {"url": f"https://{host}/private"}
        for host in [
            "notowner.org",
            "docs.owner.org",
            *[f"site{i}.org" for i in range(8)],
        ]
    ]

    def rank(request, candidates):
        assert set(request) == {"query"}
        assert candidates == raw
        return [candidates[1], candidates[0], *candidates[2:]]

    monkeypatch.setattr(baseline, "ranked_leads", rank)
    for group in ("independent", "heldout"):
        path = tmp_path / f"ranking-{group}.jsonl"
        path.write_text(
            "\n".join(
                json.dumps(
                    {
                        "q": f"private-{group}-{i}",
                        "raw": raw,
                        "owner": "other.org|owner.org",
                    }
                )
                for i in range(8)
            ),
            encoding="utf-8",
        )
    report = baseline._ranking(tmp_path)
    assert "private" not in json.dumps(report)
    assert report["hits"]["raw_at_1"] == 0
    assert report["hits"]["ranked_at_1"] == report["hits"]["raw_at_2"] == 16
    monkeypatch.setattr(baseline, "ranked_leads", lambda request, rows: rows[:-1])
    with pytest.raises(ValueError, match="candidate pool"):
        baseline._ranking(tmp_path)
    monkeypatch.setattr(baseline, "ranked_leads", rank)
    path.write_text("", encoding="utf-8")
    with pytest.raises(ValueError, match="eight queries"):
        baseline._ranking(tmp_path)
