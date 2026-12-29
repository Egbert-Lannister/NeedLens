"""Descriptive table invariants on generated records only."""

import csv
import hashlib
import json
from copy import deepcopy

import pytest

from scripts import claim_statistics as stats
from scripts import combined_public_results as combined


def question(index, verdicts, *, label="supported", exposed=False):
    usage = dict.fromkeys(stats.RESOURCES, 0)
    arms = {}
    for arm, verdict in zip("ABC", verdicts, strict=True):
        answer = {"verdict": verdict} if verdict else None
        arms[arm] = {
            "answer": answer,
            "result": stats.classify(combined.LABELS[label], answer),
            "usage": dict(usage),
            "after_split": dict(usage),
            "trace": {
                k: [] for k in ("verified", "opposing", "cited_opposing", "links")
            },
        }
    return {
        "domain": "test",
        "index": index,
        "label": label,
        "complete": all(verdicts),
        "clean_complete": all(verdicts) and not exposed,
        "contamination": ["suspect"] if exposed else [],
        "common": dict(usage),
        "arms": arms,
    }


def row(records, group, pair="", arm=None):
    found = [
        r
        for r in records
        if r["domain"] == "all"
        and r["set"] == group
        and r["pair"] == pair
        and (not arm or r["arm"] == arm)
    ]
    assert len(found) == 1
    return found[0]


def test_pair_denominator_ignores_third_delivery_but_never_its_exposure():
    data = {
        "000000000001": question(10, ["insufficient", None, "supported"]),
        "000000000002": question(20, [None, "supported", "insufficient"], exposed=True),
        "000000000003": question(
            30, ["refuted", "supported", "insufficient"], label="insufficient"
        ),
        "000000000004": question(40, ["supported", "supported", "refuted"]),
        "000000000005": question(50, [None, None, None]),
    }
    combined.validate(data)
    rates, pairs, deltas = combined.tables("synthetic", data)
    assert len(deltas) == 10
    assert row(pairs, "assigned", "C-A")["n"] == 5
    assert row(pairs, "assigned", "C-B")["wins_from_missing"] == 1
    assert row(pairs, "pair_clean", "C-B")["wins_from_missing"] == 0
    assert row(pairs, "pair_clean", "C-A")["delivered_wins_within"] == 2
    shared = row(pairs, "complete", "C-A")
    assert (
        shared["n"] == 2 and shared["improved"] == "30" and shared["regressed"] == "40"
    )
    ca = row(pairs, "pair_clean", "C-A")
    assert ca["n"] == 3 and ca["improved"] == "10|30"
    assert ca["low"] < ca["delta"] < ca["high"]
    assert row(pairs, "pair_complete", "C-B")["regressed"] == "20|40"
    assert row(pairs, "pair_clean", "C-B")["regressed"] == "40"
    a = row(rates, "assigned", arm="C")
    assert a["technical_failure"] == 1 / 5 and a["missing"] == 1
    assert a["accuracy"] == 2 / 5 and a["appropriate_refusal"] == 1
    assert a["false_refusal"] == 1 / 4 and a["false_assertion"] == 1 / 2
    assert row(rates, "pair_clean", "C-A", "C")["accuracy"] == 2 / 3
    assert row(rates, "pair_clean", "C-B", "C")["accuracy"] == 1 / 2


def test_unknown_and_excess_overlap_and_no_inference_from_empty_subset():
    q = question(1, ["supported", None, "supported"])
    q["arms"]["C"]["usage"].update(reported_usd=None, read_chars=1)
    rates, pairs, delta = combined.tables("synthetic", {"000000000001": q})
    ca = row(pairs, "pair_complete", "C-A")
    assert ca["over"] == ca["any_unknown"] == 1
    assert ca["within"] == ca["unknown_only"] == 0
    assert delta[0]["reported_usd"] == "unknown" and delta[0]["over"] == "read_chars"
    assert row(rates, "assigned", arm="B")["false_assertion"] is None
    assert row(rates, "clean_complete", arm="C")["accuracy"] is None
    assert row(pairs, "pair_clean", "C-B")["delta"] is None
    q["arms"]["C"]["usage"]["read_chars"] = 0
    _, pairs, _ = combined.tables("synthetic", {"000000000001": q})
    assert row(pairs, "pair_complete", "C-A")["unknown_only"] == 1


def test_identity_delivery_and_contamination_cannot_be_silently_reassigned():
    case = question(1, ["supported", "supported", "supported"])
    original = {"000000000001": case}
    with pytest.raises(ValueError, match="id"):
        combined.combine(original, original)
    with pytest.raises(ValueError, match="assignment"):
        combined.combine(original, {"000000000002": deepcopy(case)})
    case["contamination"] = ["flag"]
    with pytest.raises(ValueError, match="exposure"):
        combined.validate(original)
    case["clean_complete"] = False
    case["arms"]["C"]["result"] = "missing"
    with pytest.raises(ValueError, match="delivered"):
        combined.validate(original)
    with pytest.raises(ValueError, match="Duplicate"):
        json.loads('{"id":1,"id":2}', object_pairs_hook=combined.unique)


def fixture(root, name, index, *, bad_key=False):
    cases = {f"{index:012x}": question(index, ["refuted", "supported", "supported"])}
    manifest = combined.COHORTS[name][0]
    stamp = {
        "manifest": manifest,
        "sealed": "wrong" if bad_key else combined.REGISTRY[manifest],
        "verified": "checked",
        "exposure": "blind",
        "interventions": "diagnostic",
    }
    cases[f"{index:012x}"]["common"]["models"] = 1
    for arm in cases[f"{index:012x}"]["arms"].values():
        arm["usage"]["models"] = 2
        arm["after_split"]["models"] = 1
    report = {
        **stamp,
        "cases": cases,
        "diagnostic_only": {},
        "physical": combined.usage(cases)["physical"],
    }
    dest = root / f"field-abc-{name}/scored/results.json"
    dest.parent.mkdir(parents=True, exist_ok=True)
    content = json.dumps(report).encode()
    dest.write_bytes(content)
    meta = root / f"public-claim-abc-{name}/results/study.json"
    meta.parent.mkdir(parents=True, exist_ok=True)
    meta.write_text(
        json.dumps(dict(stamp, raw_results=hashlib.sha256(content).hexdigest())),
        encoding="utf8",
    )
    return dest


def test_archives_must_match_both_pins_and_physical_prefix_is_counted_once(
    tmp_path, monkeypatch
):
    for name, (manifest, _) in list(combined.COHORTS.items()):
        monkeypatch.setitem(combined.COHORTS, name, (manifest, 1))
    fixture(tmp_path, "v1", 1)
    fixture(tmp_path, "v2", 2, bad_key=True)
    out = tmp_path / "summary"
    with pytest.raises(ValueError, match="registered"):
        combined.report(out, tmp_path, tmp_path)
    assert not out.exists()
    dest = fixture(tmp_path, "v2", 2)
    combined.report(out, tmp_path, tmp_path)
    info = json.loads((out / "study.json").read_bytes())
    assert info["usage"]["descriptive_total"]["physical"]["models"] == 8
    assert info["usage"]["descriptive_total"]["logical"]["C"]["models"] == 4
    with (out / "pairs.csv").open(encoding="utf8") as f:
        rows = list(csv.DictReader(f))
    assert {r["batch"] for r in rows} == {"v1", "v2", "descriptive_total"}
    assert (
        row(
            [r for r in rows if r["batch"] == "descriptive_total"], "pair_clean", "C-A"
        )["improved"]
        == "1|2"
    )
    with pytest.raises(FileExistsError):
        combined.report(out, tmp_path, tmp_path)
    dest.write_bytes(dest.read_bytes() + b" ")
    with pytest.raises(ValueError, match="digest"):
        combined.archived("v2", tmp_path, tmp_path)
