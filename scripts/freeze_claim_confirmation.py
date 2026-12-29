"""Freeze the unused public claims, independent of any prior success or score."""

import argparse
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from scripts.freeze_public_claims import PROTOCOL, emit, public_claim, sha

RECIPE = ROOT / "benchmarks/public-claim-abc-v2/protocol.json"


def freeze(dataset, earlier, output):
    recipe = json.loads(RECIPE.read_bytes())
    contract = json.loads(PROTOCOL.read_bytes())
    if (
        sha(PROTOCOL.read_bytes()) != recipe["parent"]
        or sha(earlier.read_bytes()) != recipe["exclude_manifest"]
    ):
        raise ValueError("Study changed")
    raw = dataset.read_bytes()
    if sha(raw) != contract["sha256"]:
        raise ValueError("Source changed")
    initial = json.loads(earlier.read_bytes())
    if any(recipe[k] != initial[k] for k in ("budget", "enforce")):
        raise ValueError("Different allowance")
    excluded = {x["id"] for x in initial["cases"]}
    all_items = json.loads(raw)
    cases, key = [], {}
    for domain, indices in contract["domains"].items():
        for index in indices:
            item = all_items[index]
            public = public_claim(item)
            ref = sha(json.dumps(public, sort_keys=True).encode())[:12]
            if index < 4 or ref in excluded:
                continue
            if ref in key:
                raise ValueError("Duplicate item")
            cases.append({"id": ref, "input": public})
            key[ref] = {"index": index, "domain": domain, "gold": item}
    if len(cases) != 43 or len(excluded) != 20:
        raise ValueError("Unexpected assignment")
    questions = [
        r["input"]["claim"].casefold().strip() for r in [*cases, *initial["cases"]]
    ]
    if len(questions) != len(set(questions)):
        raise ValueError("Repeated claim")
    common = {
        **initial,
        "protocol": recipe["protocol"],
        "protocol_hash": sha(RECIPE.read_bytes()),
    }
    output.mkdir(exist_ok=False, parents=True)
    stamp = {
        "protocol": common["protocol_hash"],
        "source": sha(raw),
        "questions": emit(
            output / "questions.json",
            {**common, "cases": sorted(cases, key=lambda r: r["id"])},
        ),
        "key": emit(output / "sealed.json", key),
        "pilot": emit(
            output / "pilot.json",
            {
                **common,
                "cases": [
                    {"id": f"dev-{i}", "input": public_claim(all_items[i])}
                    for i in range(4)
                ],
            },
        ),
    }
    emit(output / "lock.json", stamp)
    print(json.dumps(stamp, sort_keys=True))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("dataset", type=Path)
    parser.add_argument("earlier", type=Path)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    freeze(args.dataset, args.earlier, args.output)
