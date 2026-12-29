"""Read-only locator for reference documents after scoring.

A URL match says nothing about which fact the model extracted or understood.
Preserve question, issuer, path, query and archive provenance. Never run this
as part of document selection, model input or outcome scoring.
"""

import argparse
import csv
import json
import sys
from pathlib import Path
from urllib.parse import urlsplit

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from scripts import score_public_claims as scores
from scripts.inspect_public_claims import _payload, check, load, sequence

STAGES = (
    "lead",
    "shown",
    "attempted",
    "obtained",
    "read",
    "reviewed",
    "in_judge",
    "cited",
)


def address(url):
    """Only fold HTTP(S) transport and hostname case. Keep query and port."""
    if not isinstance(url, str):
        return None
    try:
        parts = urlsplit(url.strip())
        if parts.hostname == "web.archive.org":
            prefix = parts.path.split("/", 3)
            if len(prefix) != 4 or prefix[1] != "web" or not prefix[2]:
                return None
            parts = urlsplit(prefix[3] + ("?" + parts.query if parts.query else ""))
        if (
            parts.scheme not in ("http", "https")
            or not parts.hostname
            or parts.username is not None
        ):
            return None
        return (parts.hostname, parts.port, parts.path or "/", parts.query)
    except ValueError:
        return None


def references(gold):
    """One reference per subquestion and unique address, even with several answers."""
    for number, item in enumerate(gold.get("questions") or [], 1):
        seen = set()
        for response in item.get("answers") or []:
            if not isinstance(response, dict):
                continue
            key = address(response.get("source_url")) or address(
                response.get("cached_source_url")
            )
            if key and key not in seen:
                seen.add(key)
                yield number, key


def stages(rows, answer):
    """Resolve redirects by the actual fetched page receipt, never by host similarity."""
    trail = {k: set() for k in STAGES}
    leads = []
    pages = {}
    claims = {}
    judge = set()
    for row in rows:
        request = row["request"]
        if row["kind"] == "search":
            leads = [address(c["url"]) for c in row["result"].get("leads", [])]
            trail["lead"].update(leads)
        elif row["stage"] == "select":
            trail["shown"].update(leads[c["id"]] for c in _payload(row)["candidates"])
        elif row["kind"] == "page":
            key = address(request["url"])
            trail["attempted"].add(key)
            addresses = {address(p["url"]) for p in row["result"].get("pages", [])}
            if addresses:
                addresses.add(key)
                pages[row["seal"]] = addresses
                trail["obtained"].update(addresses)
        elif row["kind"] == "window":
            trail["read"].update(pages[request["receipt"]])
        elif row["stage"] == "verified":
            doc = pages[request["source"]["receipt"]]
            claims[request["ref"]] = doc
            trail["reviewed"].update(doc)
        elif row["stage"] == "answer":
            judge = {f["ref"] for f in _payload(row)["verified"]}
    for ref in judge:
        trail["in_judge"].update(claims[ref])
    for ref in (answer or {}).get("refs", []):
        check(ref in judge, "Unbound delivery")
        trail["cited"].update(claims[ref])
    for seen in trail.values():
        seen.discard(None)
    return trail


def report(root):
    """Both blind audits and their exact sealed inputs remain prerequisites."""
    path = root / "scored"
    stored = load(path / "results.json")
    check(scores.scored(root) == stored, "Different score or receipt")
    sealed = load(root / "design/sealed.json")
    records = []
    for ref, case in sorted(stored["cases"].items(), key=lambda x: x[1]["index"]):
        gold = sealed[ref]["gold"]
        links = list(references(gold))
        source = root / "primary" / ref
        prefix = sequence(source / "common")
        for arm, item in case["arms"].items():
            hits = stages(prefix + sequence(source / arm), item["answer"])
            record = {
                "id": ref,
                "index": case["index"],
                "arm": arm,
                "clean_complete": case["clean_complete"],
                "questions": len(gold.get("questions") or []),
                "linked_questions": len({i for i, _ in links}),
                "question_sources": len(links),
            }
            for stage in STAGES:
                matches = [i for i, key in links if key in hits[stage]]
                record[stage] = len(matches)
                record[stage + "_questions"] = "|".join(map(str, sorted(set(matches))))
            records.append(record)
    return records


def counts(records):
    keys = ("questions", "linked_questions", "question_sources", *STAGES)
    return {
        arm: {k: sum(r[k] for r in records if r["arm"] == arm) for k in keys}
        for arm in "ABC"
    }


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("root", type=Path)
    args = parser.parse_args()
    records = report(args.root)
    with (args.root / "scored/sources.csv").open(
        "x", encoding="utf8", newline=""
    ) as stream:
        writer = csv.DictWriter(
            stream, fieldnames=list(records[0]), lineterminator="\n"
        )
        writer.writeheader()
        writer.writerows(records)
    print(
        json.dumps(
            {
                "assigned": counts(records),
                "clean": counts([r for r in records if r["clean_complete"]]),
            }
        )
    )
