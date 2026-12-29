"""Unblind only after validating the completed research, exposure and intervention seals."""

import argparse
import csv
import json
import re
import sys
from collections import Counter
from pathlib import Path
from urllib.parse import unquote, urlsplit

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from scripts import claim_flow, intervene_claims, screen_claim_inputs
from scripts import claim_statistics as stats
from scripts.claim_diagnostics import studies
from scripts.freeze_public_claims import public_claim
from scripts.inspect_public_claims import ARMS, check, load, sequence, sha

REGISTRY = {
    "d8009b8ae964e73ed46a1997c3f697b5de626a1926b4b34183fb64c49d29de72": "36d6bb0ee6753850fd4e8ef2235b932d0ab8fcd44e37aaa0ff07e08c53f9264e",
    "09856cbff7cc0881f9cfbfd4c5daf93853a9f8e7062ad96be800566d2eaacbe7": "e2483e85648b3f74a26e62858caa4557f8b0885d9751a4be6d867e961cb92a8f",
}


def normalize_url(url):
    link = re.sub(r"^https?://web.archive.org/web/[^/]+/", "", unquote(url))
    parts = urlsplit(link)
    return (parts.hostname or "").lower().removeprefix("www."), parts.path.rstrip(
        "/"
    ).casefold()


def sequences(text, n=20):
    words = re.findall(r"\w+", text.casefold())
    return {tuple(words[i : i + n]) for i in range(1 + len(words) - n)}


def contamination(screen, docs, gold):
    signals = []
    if screen["risk"] != "clear":
        signals.append("blind_" + screen["risk"])
    if screen["signals"]:
        signals.append("agent_exposure_signal")
    if normalize_url(gold["fact_checking_article"]) in {
        normalize_url(link) for link in screen["visible_sources"]
    }:
        signals.append("reference_article")
    known = sequences(gold["justification"] or "")
    if any(
        known.intersection(sequences(" ".join(d["entry"].values())))
        for d in docs.values()
    ):
        signals.append("long_reference_overlap")
    return signals


def mark(case, assignment, approval, controls, prefix, tails):
    gold = assignment["gold"]
    docs, _, _ = screen_claim_inputs.visible(prefix, tails)
    flags = contamination(approval, docs, gold)
    done = all(case["arms"][arm]["answer"] for arm in ARMS)
    for arm in ARMS:
        item = case["arms"][arm]
        item["result"] = stats.classify(gold["label"], item["answer"])
        item["flow"] = claim_flow.flow(
            prefix + tails[arm], interrupted=bool(item.get("interrupted"))
        )
    for test in controls["evaluation"]:
        for result in test["results"].values():
            result["result"] = stats.classify(gold["label"], result["value"])
    return {
        **case,
        "index": assignment["index"],
        "domain": assignment["domain"],
        "label": stats.LABELS[gold["label"]],
        "complete": done,
        "clean_complete": done and not flags,
        "contamination": flags,
        "intervention": controls,
    }


def scored(root):
    manifest = root / "design/questions.json"
    key = sha(manifest)
    check(key in REGISTRY, "Not a frozen test")
    verified = load(root / "verified.json")
    check(not verified["incomplete"], "Incomplete workers")
    # Do not read a single answer key until both blind stages have been replayed.
    blind = studies(
        root,
        "exposure",
        screen_claim_inputs.screen,
        approve=key,
        code=screen_claim_inputs.__file__,
        read_only=True,
    )
    controls = studies(
        root,
        "interventions",
        intervene_claims.intervene,
        approve=key,
        code=intervene_claims.__file__,
        read_only=True,
    )
    answers = root / "design/sealed.json"
    check(sha(answers) == REGISTRY[key], "Unexpected answer key")
    gold = load(answers)
    check(gold.keys() == verified["cases"].keys(), "Not the same questions")
    check(len({v["index"] for v in gold.values()}) == len(gold), "Duplicated question")
    cases = {}
    physical = []
    for question in load(manifest)["cases"]:
        ref = question["id"]
        check(
            public_claim(gold[ref]["gold"]) == question["input"], "Different question"
        )
        path = root / "primary" / ref
        common = sequence(path / "common")
        tails = {arm: sequence(path / arm) for arm in ARMS}
        item = verified["cases"][ref]
        physical.append(item["common"])
        physical.extend(item["arms"][k]["after_split"] for k in ARMS)
        cases[ref] = mark(
            item,
            gold[ref],
            blind["cases"][ref]["result"],
            controls["cases"][ref]["result"],
            common,
            tails,
        )
    return {
        "manifest": key,
        "sealed": REGISTRY[key],
        "verified": sha(root / "verified.json"),
        "exposure": sha(root / "exposure/complete.json"),
        "interventions": sha(root / "interventions/complete.json"),
        "results": stats.summarize(cases),
        "cases": cases,
        "contamination_reasons": dict(
            Counter(x for r in cases.values() for x in r["contamination"])
        ),
        "exposed_or_suspect": sum(bool(v["contamination"]) for v in cases.values()),
        "physical": stats.resources(physical),
        "diagnostic_only": {
            "exposure": blind["usage"],
            "interventions": controls["usage"],
        },
        "flow": {
            k: claim_flow.totals([r["arms"][k] for r in cases.values()]) for k in ARMS
        },
    }


def lines(data):
    for ref, row in sorted(data["cases"].items(), key=lambda e: e[1]["index"]):
        for arm in ARMS:
            item = row["arms"][arm]
            t = item["trace"]
            yield {
                "id": ref,
                "dev_index": row["index"],
                "domain": row["domain"],
                "arm": arm,
                "complete": row["complete"],
                "clean_complete": row["clean_complete"],
                "flags": "|".join(row["contamination"]) or "none",
                "target": row["label"],
                "delivered": (item["answer"] or {}).get("verdict", "missing"),
                "result": item["result"],
                "plan": item["flow"]["plan"],
                "slots": "|".join(s["status"] for s in item["flow"]["slots"]),
                "evidence": len(t["verified"]),
                "adverse": len(t["opposing"]),
                "cited": len(t["cited"]),
                "cited_adverse": len(t["cited_opposing"]),
                "proposals": t["proposals"],
                "transfers": len(t["links"]),
                "new_reviewed": sum(bool(l["reviewed"]) for l in t["links"]),
                "new_cited": sum(l["cited"] for l in t["links"]),
                "audit": (t["review"] or {}).get("accept", "missing"),
                **{
                    k: item["usage"][k]
                    if item["usage"].get(k) is not None
                    else "unknown"
                    for k in stats.RESOURCES
                },
            }


def save(data, directory):
    directory.mkdir(parents=True, exist_ok=False)
    with (directory / "results.json").open("x", encoding="utf8") as stream:
        json.dump(data, stream, ensure_ascii=False, indent=2, allow_nan=False)
    records = list(lines(data))
    with (directory / "outcomes.csv").open("x", encoding="utf8", newline="") as stream:
        writer = csv.DictWriter(
            stream, fieldnames=list(records[0]), lineterminator="\n"
        )
        writer.writeheader()
        writer.writerows(records)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("root", type=Path)
    args = parser.parse_args()
    report = scored(args.root)
    save(report, args.root / "scored")
    for name, s in report["results"].items():
        print(name, s["n"], {k: a["correct"] for k, a in s["arms"].items()})
