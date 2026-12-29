"""Separate a fixed public-claim study into a blinded runner input and a closed key."""

import argparse
import hashlib
import json
import re
from itertools import combinations
from pathlib import Path
from urllib.parse import urlsplit

ROOT = Path(__file__).resolve().parents[1]
PROTOCOL = ROOT / "benchmarks/public-claim-abc-v1/protocol.json"


def sha(data):
    return hashlib.sha256(data).hexdigest()


def emit(path, data):
    with path.open("x", encoding="utf8", newline="\n") as f:
        json.dump(data, f, sort_keys=True, ensure_ascii=False, indent=2)
        f.write("\n")
    return sha(path.read_bytes())


def sample(recipe, items):
    """Pick the first feasible seed-ordered combination per domain. No model output."""
    seed = recipe["selection_seed"]
    quotas = recipe["strata"]
    target = tuple(quotas.values())
    domains = recipe["domains"]
    pool = [k for ids in domains.values() for k in ids]
    if len(set(pool)) != len(pool) or min(pool) < 4:
        raise ValueError("Duplicate or development claim")
    paths = {(0,) * len(target): {}}
    for domain, ids in domains.items():
        options = {}
        order = sorted(ids, key=lambda i: sha(f"{seed}/{i}".encode()))
        for subset in combinations(order, recipe["per_domain"]):
            labels = [items[i]["label"] for i in subset]
            options.setdefault(tuple(labels.count(k) for k in quotas), subset)
        updated = {}
        for total, path in paths.items():
            for amount, chosen in options.items():
                key = tuple(x + y for x, y in zip(total, amount, strict=True))
                if all(x <= y for x, y in zip(key, target, strict=True)):
                    updated.setdefault(key, {**path, **dict.fromkeys(chosen, domain)})
        paths = updated
    return paths[target]


def public_claim(item):
    return {
        "claim": item["claim"],
        "date": item["claim_date"],
        "country": item["location_ISO_code"] or "",
        "speaker": item["speaker"] or "",
    }


def freeze(dataset, output):
    raw, protocol = dataset.read_bytes(), PROTOCOL.read_bytes()
    recipe = json.loads(protocol)
    if sha(raw) != recipe["sha256"]:
        raise ValueError("Dataset has changed")
    items = json.loads(raw)
    blocked = {
        "huggingface.co",
        "github.com",
        "githubusercontent.com",
        "archive.org",
        "fever.ai",
    }
    for x in items:
        link = re.sub(
            r"^https?://web.archive.org/web/[^/]+/", "", x["fact_checking_article"]
        )
        blocked.add(urlsplit(link).hostname.removeprefix("www."))
    allocation = sample(recipe, items)
    cases, key = [], {}
    for i, domain in allocation.items():
        data = public_claim(items[i])
        ref = sha(json.dumps(data, sort_keys=True).encode())[:12]
        cases.append({"id": ref, "input": data})
        key[ref] = {"index": i, "domain": domain, "gold": items[i]}
    if len(key) != sum(recipe["strata"].values()):
        raise ValueError("Incomplete sample")
    common = {
        "protocol": recipe["protocol"],
        "protocol_hash": sha(protocol),
        "budget": recipe["budget"],
        "enforce": recipe["enforce"],
        "blocked": sorted(blocked),
    }
    output.mkdir(parents=True, exist_ok=False)
    manifest = {
        "questions": emit(
            output / "questions.json",
            {**common, "cases": sorted(cases, key=lambda r: r["id"])},
        ),
        "key": emit(output / "sealed.json", key),
        "protocol": sha(protocol),
        "source": sha(raw),
        "pilot": emit(
            output / "pilot.json",
            {
                **common,
                "cases": [
                    {"id": f"dev-{i}", "input": public_claim(items[i])}
                    for i in range(4)
                ],
            },
        ),
    }
    emit(output / "lock.json", manifest)
    print(json.dumps(manifest, sort_keys=True))


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("dataset", type=Path)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    freeze(args.dataset, args.output)
