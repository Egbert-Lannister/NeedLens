"""Validate actual public research receipts without a network, credentials or answer key.

Budget ceilings are enforced again during audit. The primary sample is never
selected on the basis of these traces. An incomplete worker has no delivery.
"""

import argparse
import hashlib
import json
import os
import sys
from collections import Counter
from pathlib import Path
from types import SimpleNamespace
from urllib.parse import urlsplit

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

ARMS = ("A", "B", "C")
TOKENS = (
    "prompt_tokens",
    "completion_tokens",
    "total_tokens",
    "cached_tokens",
    "reasoning_tokens",
)
ADDITIVE = ("wall_ms", "worker_cpu_ms", "job_cpu_ms")
PEAK = ("peak_rss", "job_peak_commit")


def sha(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def load(path):
    return json.loads(path.read_bytes())


def check(value, message):
    if not value:
        raise ValueError(message)


def setup():
    os.environ["DJANGO_SETTINGS_MODULE"] = "need2code.settings"
    os.environ["NEED2CODE_DATABASE"] = ":memory:"
    os.environ.setdefault("NEED2CODE_SECRET_KEY", "isolated-public-audit")
    import django

    django.setup()


def sequence(folder):
    files = sorted(folder.glob("[0-9][0-9][0-9].json"))
    check(
        len(files) == len(list(folder.glob("*.request"))), "Unresolved physical attempt"
    )
    return [load(path) for path in files]


def phase(root, case, name, settings, lock, earlier=(), state=None):
    """Re-derive every action from its own sealed history. No fallback request."""
    from need2code.research.public_inquiry import engine, runtime

    directory = root / case["id"] / name
    complete = load(directory / "complete.json")
    rows = sequence(directory)
    all_rows = [*earlier, *rows]
    seed = runtime.digest([lock, case["id"]])
    check(runtime.validate_chain(all_rows, seed) == complete["parent"], "Broken chain")
    check(len(all_rows) == complete["events"], "Broken sequence")
    check(
        runtime.remaining(settings["budget"], all_rows) == complete["remaining"],
        "Wrong debits",
    )
    check(min(complete["remaining"].values()) >= 0, "Over budget")
    target = SimpleNamespace(model=lock["identity"]["model"].split("/", 1)[1])
    rt = runtime.Runtime(directory, settings, target, seed, earlier, read_only=True)
    if name == "common":
        value = engine.start(rt, case["input"])
    elif state is None:
        rt.note("missing_plan", {"policy": name})
        value = None
    else:
        value = engine.finish(rt, name, case["input"], state)
    check(
        value == complete["value"] and runtime.digest(value) == complete["state_hash"],
        "Unbound result",
    )
    check(rt.parent == complete["parent"], "Unconsumed receipt")
    return rows, complete


def combine(values, operation=sum):
    return operation(values) if values and None not in values else None


def measured(rows, workers):
    """Missing physical telemetry is not zero. Keep known subtotals separately."""
    models = [row for row in rows if row["kind"] == "model"]
    kinds = Counter(r["kind"] for r in rows)
    errors = Counter(r["result"]["error"] for r in rows if "error" in r["result"])
    stages = Counter(r["stage"] for r in rows)
    result = {
        "models": len(models),
        "searches": kinds["search"],
        "pages": kinds["page"],
        "sources": kinds["search"] + kinds["page"],
        "actions": len(models) + kinds["search"] + kinds["page"],
        "windows": kinds["window"],
        "embeddings": 0,
        "read_chars": sum(
            r["request"]["length"] for r in rows if r["kind"] == "window"
        ),
        "errors": dict(errors),
        "stages": dict(stages),
        "model_failures": sum("error" in r["result"] for r in models),
        "source_failures": sum(
            "error" in r["result"] for r in rows if r["kind"] in ("search", "page")
        ),
        "quarantined_previews": sum(
            r["result"].get("excluded", 0) for r in rows if r["kind"] == "search"
        ),
        "quarantined_pages": sum(
            r["result"].get("status") == "quarantined"
            for r in rows
            if r["kind"] == "page"
        ),
    }
    for k in TOKENS + ("estimated_usd", "reported_usd"):
        values = [
            (r["result"].get("usage", {}) if k in TOKENS else r["result"]).get(k)
            for r in models
        ]
        result[k] = combine(values) if models else 0
        if None in values:
            result[k + "_missing"] = values.count(None)
            result[k + "_known"] = sum(x for x in values if x is not None)
    result["model_stages"] = {}
    for stage in sorted({r["stage"] for r in models}):
        events = [r for r in models if r["stage"] == stage]
        result["model_stages"][stage] = {
            "calls": len(events),
            "time_ms": sum(r["elapsed_ms"] for r in events),
            **{
                k: combine([r["result"].get("usage", {}).get(k) for r in events])
                for k in TOKENS[:3]
            },
        }
    for key in ADDITIVE + PEAK:
        result[key] = combine(
            [w["usage"].get(key) for w in workers], max if key in PEAK else sum
        )
    return result


def _payload(row):
    return json.loads(row["request"]["messages"][1]["content"])


def _first_review(rows, n, common):
    first = next((r for r in rows if r["stage"] == "verified"), None)
    if first is None:
        return None
    before = rows[: first["index"]]
    marker = first["request"]["ref"]
    boundary = next(
        (
            x
            for x in rows
            if x["stage"] == "boundary" and x["request"]["trigger"] == marker
        ),
        None,
    )
    return {
        "ref": marker,
        "elapsed_ms": first["at_ms"]
        + (common["usage"]["wall_ms"] if first["index"] >= n else 0),
        "models": sum(x["kind"] == "model" for x in before),
        "sources": sum(x["kind"] in ("search", "page") for x in before),
        "windows": sum(x["kind"] == "window" for x in before),
        "boundary": boundary["request"] if boundary else None,
    }


def trajectory(rows, value, n, common):
    stages = Counter(x["stage"] for x in rows)
    findings = [x["request"] for x in rows if x["stage"] == "verified"]
    answer = next((x for x in rows if x["stage"] == "answer"), None)
    packet = _payload(answer) if answer else {}
    offered = [f["ref"] for f in packet.get("verified", [])]
    used = (value or {}).get("refs", [])
    check(
        not answer or offered == [f["ref"] for f in findings], "Evidence lost on input"
    )
    check(set(used) <= set(offered), "Ungrounded citation")
    updates = [r for r in rows if r["stage"] == "revise"]
    allocations = [r["request"] for r in rows if r["stage"] == "allocation"]
    transfers = [v["transfer"] for v in allocations if v["transfer"]]
    tasks = [r["request"] for r in rows if r["stage"] == "settled"]
    check(
        not tasks or len(tasks) == 4 and len({t["task"]["slot"] for t in tasks}) == 4,
        "Missed slot",
    )
    adverse = {f["ref"] for f in findings if f["role"] == "oppose"}
    links = []
    for tx in transfers:
        donor, new = tx["from"], tx["to"]
        receipt = next(t for t in tasks if t["task"] == new)
        check(
            donor["slot"] == new["slot"]
            and donor["slot"] in ("alternative", "corroboration")
            and donor not in [t["task"] for t in tasks],
            "Invalid transfer",
        )
        check(
            all(receipt["spent"][k] <= limit for k, limit in tx["capacity"].items()),
            "Overdrawn slot",
        )
        trigger = next(f for f in findings if f["ref"] == new["trigger"])
        destination = next(
            (f for f in findings if f["ref"] == receipt["accepted"]), None
        )
        settled = next(
            x for x in rows if x["stage"] == "settled" and x["request"] == receipt
        )
        dispatch = next(
            x for x in rows if x["stage"] == "dispatch" and x["request"]["task"] == new
        )
        between = rows[dispatch["index"] + 1 : settled["index"]]
        check(
            between[0]["kind"] == "search"
            and between[0]["request"]["query"] == new["query"],
            "Missing search",
        )
        links.append(
            {
                "trigger": trigger["ref"],
                "term": trigger["term"],
                "from": donor,
                "to": new,
                "forecast": tx["proposal"],
                "displaced": tx["displaced"],
                "reserved": tx["capacity"],
                "spent": receipt["spent"],
                "stages": [e["stage"] for e in between],
                "leads": len(between[0]["result"].get("leads", [])),
                "pages": sum(bool(e["result"].get("pages")) for e in between),
                "reviewed": receipt["accepted"],
                "role": destination["role"] if destination else None,
                "in_answer_input": receipt["accepted"] in offered,
                "cited": receipt["accepted"] in used,
                "distinct_host": urlsplit(trigger["source"]["url"]).hostname
                != urlsplit(destination["source"]["url"]).hostname
                if destination
                else None,
            }
        )
    return {
        "first_review": _first_review(rows, n, common),
        "verified": findings,
        "roles": dict(Counter(f["role"] for f in findings)),
        "opposing": sorted(adverse),
        "cited_opposing": sorted(adverse.intersection(used)),
        "not_cited": sorted(set(offered) - set(used)),
        "cited": used,
        "reasoning_refs": [s["refs"] for s in packet.get("reasoning", [])],
        "proposals": sum(
            bool(x["result"].get("value", {}).get("probe"))
            for x in updates
            if isinstance(x["result"].get("value"), dict)
        ),
        "decisions": dict(Counter(x["reason"] for x in allocations)),
        "removed_gate_changes": sum(
            x["after"] != x["removed_gate"] for x in allocations
        ),
        "queries": [t["task"] for t in tasks],
        "links": links,
        "suspected": stages["suspected_disclosure"] > 0,
        "review": next(
            (x["request"]["audit"] for x in rows if x["stage"] == "delivery"), None
        ),
        "draft": answer["result"].get("value") if answer else None,
    }


def inspect(root, manifest, *, partial=False):
    lock = load(root / "lock.json")
    settings = load(manifest)
    check(sha(manifest) == lock["identity"]["manifest"], "Case file changed")
    cases = {r["id"]: r for r in settings["cases"]}
    check(set(cases) == set(lock["ids"]), "Case subset or substitution")
    result = {
        "lock": sha(root / "lock.json"),
        "manifest": sha(manifest),
        "cases": {},
        "incomplete": [],
    }
    for ref in lock["ids"]:
        if any(
            not (root / ref / k / "complete.json").is_file() for k in ("common", *ARMS)
        ):
            if not partial:
                raise ValueError(f"Incomplete case {ref}")
            result["incomplete"].append(ref)
            continue
        rows, prefix = phase(root, cases[ref], "common", settings, lock)
        item = {"common": measured(rows, [prefix]), "arms": {}}
        for arm in ARMS:
            extra, worker = phase(
                root, cases[ref], arm, settings, lock, rows, prefix["value"]
            )
            all_rows = rows + extra
            item["arms"][arm] = {
                "answer": worker["value"],
                "usage": measured(all_rows, [prefix, worker]),
                "after_split": measured(extra, [worker]),
                "trace": trajectory(all_rows, worker["value"], len(rows), prefix),
                "seal": worker["parent"],
            }
        result["cases"][ref] = item
    return result


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("manifest", type=Path)
    parser.add_argument("run", type=Path)
    parser.add_argument("output", type=Path)
    parser.add_argument("--partial", action="store_true")
    args = parser.parse_args()
    setup()
    data = inspect(args.run, args.manifest, partial=args.partial)
    with args.output.open("x", encoding="utf8") as stream:
        json.dump(data, stream, ensure_ascii=False, indent=2)
    print("Verified", len(data["cases"]), "triplets, pending", len(data["incomplete"]))
