"""Restore or verify the registered reader without synthesizing it from current code."""

import argparse
import hashlib
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from scripts.continue_claim_batch import LOCK, RUN, VERSION
from scripts.research_snapshots import Registry, checked_path, independent

DIAGNOSTIC = "v2-diagnostic"
LOCKED = ROOT / ".tmp" / VERSION
READER = ROOT / ".tmp" / DIAGNOSTIC


def make(snapshot=LOCKED, reader=READER, *, verify_only=False):
    reader = independent(reader, snapshot, RUN)
    stamp = checked_path(RUN / "lock.json").read_bytes()
    if hashlib.sha256(stamp).hexdigest() != LOCK:
        raise ValueError("Different study")
    required = json.loads(stamp)["identity"]["code"]
    registry = Registry()
    registry.verify(VERSION, snapshot, required)
    if not verify_only and (not reader.exists() or not any(reader.iterdir())):
        registry.restore(DIAGNOSTIC, reader)
    registry.verify(DIAGNOSTIC, reader, required)
    print(
        "Research files matched",
        len(required),
        "Reader",
        registry.versions[DIAGNOSTIC]["id"],
    )


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--snapshot", type=Path, default=LOCKED)
    parser.add_argument("--reader", type=Path, default=READER)
    parser.add_argument("--verify-only", action="store_true")
    args = parser.parse_args()
    make(args.snapshot, args.reader, verify_only=args.verify_only)
