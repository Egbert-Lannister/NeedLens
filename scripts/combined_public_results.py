"""Post-score summary of the two registered development-split studies.

The extra total describes the observed mix only. The original cohorts used
different policies and remain separate. No access to answer keys, websites,
original documents, model services or pre-score worker directories.
"""

import argparse
import hashlib
import json
import math
import re
import sys
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from scripts import claim_statistics as stats
from scripts import compare_claim_paths as comparison
from scripts.score_public_claims import REGISTRY

# Pin both question sets even if the scoring registry adds more protocols.
COHORTS = {
    "v1": ("d8009b8ae964e73ed46a1997c3f697b5de626a1926b4b34183fb64c49d29de72", 20),
    "v2": ("09856cbff7cc0881f9cfbfd4c5daf93853a9f8e7062ad96be800566d2eaacbe7", 43),
}
LABELS = {value: key for key, value in stats.LABELS.items()}


def unique(pairs):
    result = {}
    for key, value in pairs:
        if key in result:
            raise ValueError("Duplicate JSON key")
        result[key] = value
    return result


def validate(cases):
    indices = set()
    for ref, case in cases.items():
        index = case["index"]
        arms = case["arms"]
        if (
            not re.fullmatch("[0-9a-f]{12}", ref)
            or type(index) is not int
            or index < 0
            or index in indices
            or case["domain"] == "all"
            or not re.fullmatch("[a-z_]+", case["domain"])
            or set(arms) != set(stats.ARMS)
            or case["label"] not in LABELS
            or not isinstance(case["contamination"], list)
        ):
            raise ValueError("Invalid or duplicate question assignment")
        indices.add(index)
        done = all(a["answer"] is not None for a in arms.values())
        if case["complete"] is not done or case["clean_complete"] is not (
            done and not case["contamination"]
        ):
            raise ValueError("Inconsistent completion or exposure flag")
        for arm in arms.values():
            if stats.classify(LABELS[case["label"]], arm["answer"]) != arm["result"]:
                raise ValueError("Inconsistent delivered result")
            for key in stats.RESOURCES:
                amount = arm["usage"].get(key)
                if amount is not None and (
                    type(amount) not in (int, float)
                    or not math.isfinite(amount)
                    or amount < 0
                ):
                    raise ValueError("Invalid measured usage")


def archived(name, data, published):
    manifest, count = COHORTS[name]
    folder = published / f"public-claim-abc-{name}" / "results"
    stamp = (folder / "study.json").read_bytes()
    study = json.loads(stamp, object_pairs_hook=unique)
    if (
        study["manifest"] != manifest
        or manifest not in REGISTRY
        or study["sealed"] != REGISTRY[manifest]
    ):
        raise ValueError("Unexpected registered manifest or key")
    raw = (data / f"field-abc-{name}" / "scored/results.json").read_bytes()
    if hashlib.sha256(raw).hexdigest() != study["raw_results"]:
        raise ValueError("Score digest mismatch")
    report = json.loads(raw, object_pairs_hook=unique)
    keys = ("manifest", "sealed", "verified", "exposure", "interventions")
    if any(study[k] != report[k] for k in keys) or len(report["cases"]) != count:
        raise ValueError("Score identity or cohort size mismatch")
    validate(report["cases"])
    return report, {
        **{k: report[k] for k in keys},
        "questions": count,
        "study_sha256": hashlib.sha256(stamp).hexdigest(),
        "raw_results": study["raw_results"],
    }


def combine(first, second):
    if first.keys() & second.keys():
        raise ValueError("Repeated question id across cohorts")
    both = {**first, **second}
    validate(both)
    return both


def groups(cases):
    """The two-arm denominators do not require a third delivery.

    Exposure exclusion still uses the union across the entire question, even
    when the third arm did not finish.
    """
    yield "assigned", "", cases
    for key in ("complete", "clean_complete"):
        yield key, "", [c for c in cases if c[key]]
    for base in "AB":
        delivered = [c for c in cases if both_delivered(c, base)]
        yield "pair_complete", base, delivered
        yield "pair_clean", base, [c for c in delivered if not c["contamination"]]


def both_delivered(case, base):
    return all(case["arms"][k]["answer"] is not None for k in (base, "C"))


def resource_check(deltas):
    """Any increase fails. An incomplete bill is unknown even with an increase."""
    return {
        "over": sum(bool(d["over"]) for d in deltas),
        "any_unknown": sum(bool(d["unknown"]) for d in deltas),
        "unknown_only": sum(d["acceptance"] == "unverified" for d in deltas),
        "within": sum(d["acceptance"] == "within" for d in deltas),
        "wins_from_missing": sum(
            d["base"] == "missing" and d["correct_change"] == 1 for d in deltas
        ),
        "losses_to_missing": sum(
            d["actual"] == "missing" and d["correct_change"] == -1 for d in deltas
        ),
        "delivered_wins_within": sum(
            d["pair_complete"]
            and d["acceptance"] == "within"
            and d["correct_change"] == 1
            for d in deltas
        ),
        "over_indices": "|".join(str(d["index"]) for d in deltas if d["over"]),
        "unknown_indices": "|".join(str(d["index"]) for d in deltas if d["unknown"]),
    }


def tables(batch, cases):
    records = sorted(cases.items(), key=lambda item: item[1]["index"])
    deltas = {
        (case["index"], "C-" + base): {
            "batch": batch,
            **comparison.paired_spend(ref, case, base, "C"),
            "pair_complete": both_delivered(case, base),
            "pair_clean": both_delivered(case, base) and not case["contamination"],
            "exposure": bool(case["contamination"]),
        }
        for ref, case in records
        for base in "AB"
    }
    rates, pairs = [], []
    domains = ["all", *sorted({case["domain"] for _, case in records})]
    for name, base, subset in groups([c for _, c in records]):
        pair = "C-" + base if base else ""
        for domain in domains:
            group = [c for c in subset if domain == "all" or c["domain"] == domain]
            for row in comparison.domain_counts(name, domain, group):
                if base and row["arm"] not in (base, "C"):
                    continue
                point, lo, hi = comparison.rate(row["missing"], row["n"])
                rates.append(
                    {
                        "batch": batch,
                        "pair": pair,
                        **row,
                        "technical_failure": point,
                        "technical_failure_low": lo,
                        "technical_failure_high": hi,
                    }
                )
            for row in comparison.domain_pairs(name, domain, group):
                if pair and pair != row["pair"]:
                    continue
                costs = [deltas[c["index"], row["pair"]] for c in group]
                pairs.append({"batch": batch, **row, **resource_check(costs)})
    return rates, pairs, list(deltas.values())


def usage(cases):
    """Count the shared prefix once physically, in full for each logical arm."""
    physical = []
    for case in cases.values():
        physical.append(case["common"])
        physical.extend(case["arms"][k]["after_split"] for k in stats.ARMS)
    return {
        "physical": stats.resources(physical),
        "logical": {
            arm: stats.resources([c["arms"][arm]["usage"] for c in cases.values()])
            for arm in stats.ARMS
        },
    }


def report(out, data, published):
    info: dict[str, Any] = {
        "scope": "Separate protocols. descriptive_total describes the observed mix only.",
        "rates": "95% Wilson. False refusal among answerable claims. False assertion among asserted answers. Missing is technical failure.",
        "pairs": "C minus comparator. 95% conservative paired bounds and two-sided exact sign test. No adjustment across contrasts or domains.",
        "sets": "Assigned includes failures. Complete requires all three deliveries. Pair sets require only the named two. Both clean sets exclude any exposure signal across all arms.",
        "resources": "over + unknown_only + within = n. any_unknown includes incomplete records also over budget. Unknown costs remain unverified. Peak fields use maxima.",
        "studies": {},
        "usage": {},
    }
    batches = {}
    for name in COHORTS:
        study, stamp = archived(name, data, published)
        batches[name] = study["cases"]
        info["studies"][name] = stamp
        measured = usage(study["cases"])
        if measured["physical"] != study["physical"]:
            raise ValueError("Physical spend disagrees with score")
        info["usage"][name] = dict(measured, diagnostic_only=study["diagnostic_only"])
    batches["descriptive_total"] = combine(batches["v1"], batches["v2"])
    info["usage"]["descriptive_total"] = usage(batches["descriptive_total"])
    rates, pairs, deltas = [], [], []
    for batch, cases in batches.items():
        measures, contrasts, costs = tables(batch, cases)
        rates.extend(measures)
        pairs.extend(contrasts)
        if batch != "descriptive_total":
            deltas.extend(costs)
    out.mkdir(parents=True, exist_ok=False)
    for name, rows in (("rates", rates), ("pairs", pairs), ("deltas", deltas)):
        comparison.write_csv(out / f"{name}.csv", rows)
    with (out / "study.json").open("x", encoding="utf8", newline="\n") as f:
        json.dump(info, f, indent=2, allow_nan=False)
        f.write("\n")
    columns = ("batch", "set", "pair", "n", "wins", "losses", "over", "any_unknown")
    print(*columns)
    for row in pairs:
        if row["domain"] == "all":
            print(*(row[k] for k in columns))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("out", type=Path)
    parser.add_argument("--data", type=Path, default=ROOT / "data/bench")
    parser.add_argument("--published", type=Path, default=ROOT / "benchmarks")
    args = parser.parse_args()
    report(args.out, args.data, args.published)
