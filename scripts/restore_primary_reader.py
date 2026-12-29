"""Reconstruct the v1 reader from the verified migration, not from current source."""

import argparse
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from scripts.research_snapshots import (
    META,
    Registry,
    check,
    checked_path,
    content,
    digest,
    encoded,
    new_directory,
)

LOCKS = {
    "primary": "a6abb123ad3470fa0ffaaf613d03024b32f138ffafcae48e72987b32703bd9b9",
    "exposure": "e3851a0415aa49c8df2e557cbfc86388ed4a046c6870f537de40710fd14b6a2e",
    "interventions": "808c122c3ff17e8516415e563c2819d2e4c4395c7f7f468726f3da5362ac8626",
}


def locked(study, phase):
    raw = checked_path(study / phase / "lock.json").read_bytes()
    check(digest(raw) == LOCKS[phase], f"Changed {phase} lock")
    return json.loads(raw)


def reconstruct(base, archive, changes):
    """Reverse only the recorded migration. Unchanged dependencies remain pinned."""
    result = {k: h for k, h in base.items() if k not in META}
    for key, pair in changes.items():
        check(base.get(key) == pair["to"], f"Changed migration target {key}")
        check(archive.get(key) == pair["from"], f"Changed source {key}")
        if pair["from"] is None:
            del result[key]
        else:
            result[key] = pair["from"]
    for key, h in archive.items():
        if key not in META:
            result[key] = h
    return result


def restore(copies, destination):
    registry = Registry()
    original = "abc-v1-archive"
    post = "merged-final"
    destination = new_directory(destination, copies / original, copies / post)
    for label in (original, post):
        registry.verify(label, copies / label)
    archive = registry.manifest(original)
    targets = reconstruct(
        registry.manifest(post),
        archive,
        json.loads(content(copies / original, "manifest.json")),
    )
    study = ROOT / "data/bench/field-abc-v1"
    required = locked(study, "primary")["identity"]["code"]
    check(
        len(required) == 37 and required.items() <= targets.items(),
        "Primary lock mismatch",
    )
    for phase in ("exposure", "interventions"):
        scripts = locked(study, phase)["code"]
        for file, h in scripts.items():
            check(targets["scripts/" + file] == h, "Diagnostic lock mismatch")
    destination.mkdir(exist_ok=True, parents=True)
    check(not any(destination.iterdir()), "Reader directory must be empty")
    for key, h in sorted(targets.items()):
        origin = original if key in archive else post
        raw = content(copies / origin, key)
        check(digest(raw) == h, f"Bad snapshot file {key}")
        path = destination / key
        path.parent.mkdir(exist_ok=True, parents=True)
        with path.open("xb") as out:
            out.write(raw)
        check(digest(content(destination, key)) == h, f"Bad restored file {key}")
    print(
        "V1 reader",
        digest(encoded(targets)),
        "files",
        len(targets),
        "locked",
        len(required),
    )


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument(
        "copies", type=Path, help="Parent of the two restored version directories"
    )
    cli.add_argument("destination", type=Path)
    opts = cli.parse_args()
    restore(opts.copies, opts.destination)
