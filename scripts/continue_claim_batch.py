"""Resume untouched workers of the registered second batch, never an open request."""

import argparse
import hashlib
import json
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from scripts.research_snapshots import (
    Registry,
    check,
    checked_path,
    digest,
    independent,
)

SOURCE = ROOT / "data/bench/field-abc-v2"
SPEC = SOURCE / "design/questions.json"
RUN = SOURCE / "primary"
LOCK = "45e93f2344a8064e597226e709e5b4a79ad56314ccb7858e38413bad76a5eb15"
MANIFEST = "09856cbff7cc0881f9cfbfd4c5daf93853a9f8e7062ad96be800566d2eaacbe7"
INCIDENT = ("1c2ba51f0cdd", "A")
VERSION = "abc-confirm-locked"


def seal(value):
    """The v2 receipt protocol uses compact UTF-8 JSON, including non-ASCII."""
    raw = json.dumps(
        value,
        sort_keys=True,
        ensure_ascii=False,
        allow_nan=False,
        separators=(",", ":"),
    )
    return digest(raw.encode())


def completed(path, prefix):
    """Check a sealed segment before skipping it. Never execute a pending ticket.

    Structural guard for resumption only. The isolated, frozen reader performs
    the full semantic replay separately, including the censored case.
    """
    first, parent = prefix
    record = json.loads(checked_path(path / "complete.json").read_bytes())
    end = record["events"]
    check(type(end) is int and first < end <= 1000, "Bad receipt count")
    names = {f"{i:03d}.{s}" for i in range(first, end) for s in ("request", "json")}
    check(
        {p.name for p in path.iterdir()} == names | {"complete.json"},
        "Incomplete or unsealed worker",
    )
    for i in range(first, end):
        ticket = json.loads(checked_path(path / f"{i:03d}.request").read_bytes())
        event = json.loads(checked_path(path / f"{i:03d}.json").read_bytes())
        bound = event.pop("seal")
        request = {k: event[k] for k in ("index", "parent", "kind", "stage", "request")}
        check(
            request["index"] == i
            and request["parent"] == parent
            and "result" in event
            and seal(request) == ticket
            and seal(event) == bound,
            "Unbound receipt",
        )
        parent = bound
    check(
        record["parent"] == parent and record["state_hash"] == seal(record["value"]),
        "Changed completion",
    )
    return end, parent


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--approve-lock", required=True)
    parser.add_argument("--limit", type=int)
    parser.add_argument("--snapshot", type=Path, default=ROOT / ".tmp" / VERSION)
    parser.add_argument("--verify-only", action="store_true")
    args = parser.parse_args()
    args.snapshot = independent(args.snapshot, RUN)
    checked_path(SPEC)
    checked_path(RUN / "lock.json")
    stamp = (RUN / "lock.json").read_bytes()
    if (
        args.approve_lock != LOCK
        or hashlib.sha256(stamp).hexdigest() != LOCK
        or hashlib.sha256(SPEC.read_bytes()).hexdigest() != MANIFEST
    ):
        raise ValueError("Different study")
    lock = json.loads(stamp)
    registry = Registry()
    registry.verify(VERSION, args.snapshot, lock["identity"]["code"])
    if args.verify_only:
        print("Study and frozen worker verified", len(lock["identity"]["code"]))
        return
    worker = args.snapshot.absolute() / "scripts/run_public_claims.py"
    command = [
        sys.executable,
        "-I",
        "-B",
        "-X",
        "utf8",
        str(worker),
        str(SPEC),
        str(RUN),
        "--env",
        str(checked_path(ROOT / ".env")),
        "--approve-public-sha256",
        MANIFEST,
    ]
    # Use the exact research implementation and operator checks, no substitute run.
    subprocess.run([*command, "--lock-only"], check=True, cwd=ROOT)
    done = 0
    for i, ref in enumerate(lock["ids"]):
        prefix = (0, seal([lock, ref]))
        for phase in ("common", *lock["order"][ref]):
            path = checked_path(RUN / ref / phase)
            checked_path(path / "complete.json")
            if (ref, phase) == INCIDENT:
                continue
            if (path / "complete.json").is_file():
                tip = completed(path, prefix)
                if phase == "common":
                    prefix = tip
                continue
            if path.exists():
                raise RuntimeError("Unexpected partial worker, no new attempt")
            if args.limit is not None and done >= args.limit:
                return
            # No question, answers or case status on the orchestration console.
            registry.verify(VERSION, args.snapshot, lock["identity"]["code"])
            result = subprocess.run(
                [*command, "--worker", ref, phase],
                check=False,
                cwd=worker.parents[1],
                stdout=subprocess.DEVNULL,
            )
            if result.returncode or not (path / "complete.json").is_file():
                raise RuntimeError("Unsealed worker. Stop without retry")
            tip = completed(path, prefix)
            if phase == "common":
                prefix = tip
            done += 1
            print("sealed worker", i + 1, phase, flush=True)


if __name__ == "__main__":
    main()
