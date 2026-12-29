"""Explain v2 planning exits and blind interventions, without changing any score."""

import argparse
import json
import re
import sys
from collections import Counter
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from scripts import claim_statistics as stats
from scripts import combined_public_results as results
from scripts import continue_claim_batch as batch
from scripts.compare_claim_paths import write_csv
from scripts.inspect_public_claims import check, load, setup
from scripts.research_snapshots import Registry, digest, new_directory


def reason(raw, guided):
    """Ask the exact guided parser first. Legacy scoring tried a different schema."""
    plan = guided.parse_plan(raw)
    if plan:
        blocked = [t.query for t in plan.tests if not guided.a.safe_phrase(t.query)]
        if blocked:
            if all(re.search(r"(?:\d[ .-]?){5}", query) for query in blocked):
                return "numeric_boundary"
            return "other_boundary"
        try:
            guided.a.tickets(plan)
        except ValueError:
            return "ticket_rejected"
        return "booked"
    if not isinstance(raw, dict) or not isinstance(raw.get("tests"), list):
        return "invalid_schema"
    # Attribution to a field is diagnostic only. Never rewrite, repair or
    # dispatch any rejected input, including one containing untrusted text.
    extra = set(raw) - set(guided.a.Plan.model_fields) - {"question"}
    if extra:
        return "extra_fields"
    for test in raw["tests"]:
        words = test.get("words") if isinstance(test, dict) else None
        if isinstance(words, list) and any(
            isinstance(w, str) and w.isascii() and not w.isalnum() and w for w in words
        ):
            return "non_alphanumeric"
    return "other_contract"


def intervention_rows(cases):
    for case in cases.values():
        for pair in case["intervention"].get("evaluation", []):
            stages = pair["results"]
            full, removed = stages["full"], stages["withdrawn"]
            checked = full.get("accepted") is True and removed.get("accepted") is True
            yield {
                "index": case["index"],
                "exposure_signal": bool(case["contamination"]),
                "withdrawn_count": len(pair["removed"]),
                "opposing": pair["role"] == "oppose",
                "both_audited": checked,
                **{
                    key: stats.classify(results.LABELS[case["label"]], result["value"])
                    if result.get("accepted") is True
                    else "not_accepted"
                    for key, result in (("full", full), ("withdrawn", removed))
                },
            }


def main(reader, out):
    data = ROOT / "data/bench"
    report, _ = results.archived("v2", data, ROOT / "benchmarks")
    run = data / "field-abc-v2/primary"
    raw = (run / "lock.json").read_bytes()
    check(digest(raw) == batch.LOCK, "Wrong study")
    lock = json.loads(raw)
    Registry().verify("v2-diagnostic", reader, lock["identity"]["code"])
    sys.path.insert(0, str(reader.resolve()))
    setup()
    from need2code.research.public_inquiry import guided

    check(
        Path(guided.__file__).resolve().is_relative_to(reader.resolve()),
        "Wrong protocol",
    )
    rows = []
    for ref, case in sorted(report["cases"].items(), key=lambda item: item[1]["index"]):
        common = run / ref / "common"
        batch.completed(common, (0, batch.seal([lock, ref])))
        first = load(common / "000.json")
        check(
            first["stage"] == "plan" and first["kind"] == "model", "Wrong first event"
        )
        result = first["result"]
        cause = "transport" if "error" in result else reason(result["value"], guided)
        booked = case["arms"]["C"]["flow"]["plan"] == "booked"
        check(booked == (cause == "booked"), "Parser disagrees with recorded dispatch")
        probes = case["arms"]["C"]["flow"]["transitions"]
        decisions = case["intervention"].get("planning", [])
        valid = [p["results"] for p in decisions if all(p["results"].values())]
        rows.append(
            {
                "index": case["index"],
                "plan": cause,
                "updates": len(probes),
                "menu": sum(p["menu_supplied"] for p in probes),
                "proposed": sum(p["proposed"] for p in probes),
                "transfers": sum(p["transfer"] for p in probes),
                "gate_change": sum(p["gate_changed"] for p in decisions),
                "valid_choice_pairs": len(valid),
                "slot_changed": sum(
                    p["full"]["slot"] != p["withdrawn"]["slot"] for p in valid
                ),
            }
        )
    out = new_directory(out, reader)
    out.mkdir(parents=True, exist_ok=True)
    write_csv(out / "plan.csv", rows)
    evaluated = sorted(intervention_rows(report["cases"]), key=lambda r: r["index"])
    write_csv(out / "intervention.csv", evaluated)
    print(Counter(x["plan"] for x in rows), len(evaluated))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("reader", type=Path)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    main(args.reader, args.output)
