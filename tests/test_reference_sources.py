"""No gold is read. These are source identity and stage attribution tests."""

import json

import pytest

from scripts.trace_reference_sources import address, references, stages


def test_archive_can_identify_a_document_but_not_other_pages_or_queries():
    archived = (
        "https://web.archive.org/web/202012030001id_/https://EXAMPLE.org/Report?k=3"
    )
    same = "http://example.org/Report?k=3"
    key = address(same)
    assert address(archived) == key and key
    for different in [
        "https://example.org/report?k=3",
        "https://example.org/Report?k=4",
        "https://www.example.org/Report?k=3",
        "https://example.org/Report/",
    ]:
        assert address(different) != key
    for bad in (
        None,
        "",
        "file:///Report",
        "http://[",
        "https://web.archive.org/test",
        "https://me@example.org/Report?k=3",
    ):
        assert not address(bad)
    item = {"answers": [{"source_url": archived}, {"source_url": same}]}
    assert list(references({"questions": [item, item]})) == [(1, key), (2, key)]


def test_full_chain_is_bound_to_fetched_result_and_actual_judge_input():
    def model(stage, payload):
        return {
            "kind": "model",
            "stage": stage,
            "request": {"messages": [{}, {"content": json.dumps(payload)}]},
        }

    a, b, c, d = ["https://example.org/" + k for k in "abcd"]
    rows = [
        {
            "kind": "search",
            "stage": "discovery",
            "request": {},
            "result": {"leads": [{"url": u} for u in [a, b, c]]},
        },
        model("select", {"candidates": [{"id": 1}, {"id": 2}]}),
        {
            "kind": "page",
            "stage": "extract",
            "request": {"url": b},
            "result": {"pages": []},
        },
        {
            "kind": "page",
            "stage": "extract",
            "request": {"url": c},
            "result": {"pages": [{"url": d}]},
            "seal": "ok",
        },
        {"kind": "window", "stage": "read", "request": {"receipt": "ok"}},
        {
            "kind": "trace",
            "stage": "verified",
            "request": {"ref": "w", "source": {"receipt": "ok"}},
        },
        model("answer", {"verified": [{"ref": "w"}]}),
    ]
    data = stages(rows, {"refs": []})
    assert address(a) in data["lead"] - data["shown"]
    assert address(b) in data["attempted"] - data["obtained"]
    assert data["in_judge"] == {address(d), address(c)}
    assert not data["cited"]
    assert stages(rows, {"refs": ["w"]})["cited"] == data["in_judge"]
    with pytest.raises(ValueError):
        stages(rows[:-1], {"refs": ["w"]})
