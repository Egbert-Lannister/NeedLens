"""Offline replay of the *selected* development subset and paired paper tests."""

import argparse
import csv
import json
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from scripts.claim_statistics import RESOURCES
from scripts.research_snapshots import Registry, check, digest, new_directory

STUDIES = ROOT / "data/bench"
PILOTS = {"development": "next-study", "access": "choice"}
DEV = STUDIES / "field-abc-v3"


def usage(record):
    return {k: record[k] if record.get(k) is not None else "unknown" for k in RESOURCES}


def pilot(copies, name):
    """Load only that worker implementation. Its formal full-cohort checker must reject this subset."""
    root = DEV / name
    lock = json.loads((root / "lock.json").read_bytes())
    code = copies / PILOTS[name]
    Registry().verify(PILOTS[name], code, lock["identity"]["code"])
    sys.path.insert(0, str(code))
    from scripts import inspect_public_claims as audit

    # Lock both the driver and the runtime to the recorded version. scripts
    # is a namespace package, ensure it did not resolve to the current tree.
    check(Path(audit.__file__).resolve().is_relative_to(code.resolve()), "Wrong reader")
    audit.setup()
    from need2code.research.public_inquiry import engine

    check(
        Path(engine.__file__).resolve().is_relative_to(code.resolve()), "Wrong worker"
    )
    path = DEV / "pilot.json"
    check(audit.sha(path) == lock["identity"]["manifest"], "Changed development inputs")
    settings = audit.load(path)
    check(lock["ids"] == ["dev-1", "dev-2"], "Unexpected subset")
    result = []
    for case in settings["cases"]:
        if case["id"] not in lock["ids"]:
            continue
        prefix, common = audit.phase(root, case, "common", settings, lock)
        for arm in audit.ARMS:
            tail, done = audit.phase(
                root, case, arm, settings, lock, prefix, common["value"]
            )
            rows = prefix + tail
            trace = audit.trajectory(rows, done["value"], len(prefix), common)
            result.append(
                {
                    "run": name,
                    "case": case["id"],
                    "arm": arm,
                    "delivered": (done["value"] or {}).get("verdict"),
                    "verified": len(trace["verified"]),
                    "adverse": len(trace["opposing"]),
                    "cited": len(trace["cited"]),
                    "cited_adverse": len(trace["cited_opposing"]),
                    "transfers": len(trace["links"]),
                    "seal": done["parent"],
                    **usage(audit.measured(rows, [common, done])),
                }
            )
    check(len(result) == 6, "Wrong subset size")
    print(json.dumps(result))


def documents(copies):
    name = "quotation-check"
    code = copies / name
    target = DEV / "document-pairs"
    lock = json.loads((target / "lock.json").read_bytes())
    required = {**lock["implementation"], "scripts/compare_windows.py": lock["driver"]}
    Registry().verify(name, code, required)
    meta = (code / "benchmarks/public-claim-abc-v3/windows.json").read_bytes()
    check(digest(meta) == lock["protocol"], "Changed test")
    # The historical runtime creates its directory even in read-only mode.
    # Never let a missing development record turn into a new directory.
    cases = json.loads(meta)["cases"]
    for ref, index, _, _ in cases:
        for arm in ("control", "proposed"):
            check(
                (target / f"{ref}-{index}" / arm / "complete.json").is_file(),
                "Missing development result",
            )
    subprocess.run(
        [
            sys.executable,
            "-B",
            "-X",
            "utf8",
            str(code / "scripts/compare_windows.py"),
            str(STUDIES / "field-abc-v1"),
            str(target),
            "--verify-only",
            "--approve",
            digest(meta),
        ],
        check=True,
    )
    for ref, index, kind, _ in cases:
        for arm in ("control", "proposed"):
            key = f"{ref}-{index}"
            record = json.loads((target / key / arm / "complete.json").read_bytes())
            row = record["result"]
            yield {
                "document": key,
                "arm": arm,
                "test": kind,
                "offset": row["offset"],
                "role": (row["finding"] or {}).get("role"),
                "cited": row["cited"],
                "accepted": (row["audit"] or {}).get("accept"),
                "delivered": (row["answer"] or {}).get("verdict"),
                "seal": record["seal"],
                **usage(record["measured"]),
            }


def save(directory, name, rows):
    with (directory / name).open("x", encoding="utf8", newline="") as f:
        writer = csv.DictWriter(f, fieldnames=list(rows[0]), lineterminator="\n")
        writer.writeheader()
        writer.writerows(rows)


def run(copies, out):
    out = new_directory(
        out, *(copies / name for name in (*PILOTS.values(), "quotation-check"))
    )
    workers = []
    for name in PILOTS:
        workers.extend(
            json.loads(
                subprocess.check_output(
                    [
                        sys.executable,
                        "-B",
                        "-X",
                        "utf8",
                        __file__,
                        str(copies),
                        str(out),
                        "--worker",
                        name,
                    ]
                )
            )
        )
    papers = list(documents(copies))
    out.mkdir(parents=True, exist_ok=True)
    check(not any(out.iterdir()), "Output must be empty")
    save(out, "pilots.csv", workers)
    save(out, "documents.csv", papers)


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("copies", type=Path)
    cli.add_argument("output", type=Path)
    cli.add_argument("--worker", choices=list(PILOTS))
    args = cli.parse_args()
    if args.worker:
        pilot(args.copies, args.worker)
    else:
        run(args.copies, args.output)
