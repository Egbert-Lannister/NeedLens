"""Read-only three-way source audit. The absence of a never-copied file is not deletion."""

import argparse
import ast
import csv
import json
import sys
from collections import Counter
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from scripts.research_snapshots import (
    META,
    Registry,
    check,
    digest,
    project_files,
    safe,
)


def functions(raw):
    module = ast.parse(raw)
    symbols: dict[str, list[str]] = {}

    def visit(node, scope):
        if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef)):
            scope += (node.name,)
            if not isinstance(node, ast.ClassDef):
                symbols.setdefault(".".join(scope), []).append(ast.dump(node))
        for child in ast.iter_child_nodes(node):
            visit(child, scope)

    visit(module, ())
    return ast.dump(module), symbols


def delta(before, after):
    left, a = functions(before)
    right, b = functions(after)
    return {
        "semantics": "identical-AST" if left == right else "different-AST",
        "old_only": sorted(a.keys() - b.keys()),
        "main_only": sorted(b.keys() - a.keys()),
        "same_name_changed": sorted(k for k in a.keys() & b.keys() if a[k] != b[k]),
    }


def base_records(path, entries):
    parent = {}
    targets = {}
    for name in META & entries.keys():
        payload = json.loads((path / name).read_bytes())
        if name in ("changes.json", "manifest.json"):
            for key, change in payload.items():
                parent[key] = change["from"]
                targets[key] = change["to"]
        else:
            parent.update(payload)
    return parent, targets


def state(has_base, prior, version, head):
    if version == head:
        return "same"
    if version is None:
        return "deleted-in-copy" if prior else "absent-in-backup"
    if head is None:
        return "missing-in-main"
    if not has_base:
        return "history-only"
    if version == prior:
        return "main-changed"
    if prior == head:
        return "copy-changed"
    return "diverged"


def table(path, rows):
    with path.open("x", encoding="utf8", newline="") as out:
        writer = csv.DictWriter(out, fieldnames=list(rows[0]), lineterminator="\n")
        writer.writeheader()
        writer.writerows(rows)


def run(legacy, directory):
    directory.mkdir(exist_ok=True, parents=True)
    check(not any(directory.iterdir()), "Use a new audit directory")
    registry = Registry()
    main = {}
    differences = []
    bodies = {}
    summary = []
    nested = sorted(
        p.parent.relative_to(legacy).as_posix()
        for p in legacy.glob("chain-web-*/**/need2code")
        if p.is_dir()
    )
    changes = []
    for name in [*registry.versions, *nested]:
        path = legacy / name
        historical = name in registry.versions
        expected = registry.manifest(name) if historical else {}
        entries = {k: digest((path / k).read_bytes()) for k in project_files(path)}
        if historical:
            check(entries == expected, f"Frozen copy changed: {name}")
        parent, targets = base_records(path, entries)
        counts: Counter[str] = Counter()
        for k in sorted((entries.keys() | parent.keys()) - META):
            safe(k)
            if k not in main:
                main[k] = (
                    digest((ROOT / k).read_bytes()) if (ROOT / k).is_file() else None
                )
            before, at, now = parent.get(k), entries.get(k), main[k]
            status = state(k in parent, before, at, now)
            if k in targets:
                archived = name == "abc-v1-archive"
                if archived:
                    check(at == before, f"Backup mismatch {k}")
                target = registry.manifest("merged-final").get(k) if archived else at
                check(target == targets[k], f"Target mismatch {k}")
                changes.append(
                    {
                        "version": name,
                        "path": k,
                        "original": before,
                        "migrated": target,
                        "main": now,
                        "same": target == now,
                    }
                )
            if at is not None:
                counts["total"] += 1
                counts["identical" if at == now else "different"] += 1
            if k in parent and before != at and name != "abc-v1-archive":
                counts[
                    "added" if before is None else "deleted" if at is None else "edited"
                ] += 1
            if "prior.json" in entries and k not in parent:
                counts["added"] += 1
            if status != "same" or before != at and k in parent or at is None:
                if (
                    at
                    and now
                    and at != now
                    and k.endswith(".py")
                    and (k, at) not in bodies
                ):
                    bodies[k, at] = delta(
                        (path / k).read_bytes(), (ROOT / k).read_bytes()
                    )
                differences.append(
                    {
                        "version": name,
                        "path": k,
                        "base": before,
                        "copy": at,
                        "main": now,
                        "state": status,
                    }
                )
        summary.append(
            dict(
                version=name,
                kind="registered" if historical else "nested",
                **{
                    k: counts[k]
                    for k in (
                        "total",
                        "identical",
                        "different",
                        "added",
                        "edited",
                        "deleted",
                    )
                },
            )
        )
    table(directory / "sources.csv", summary)
    table(directory / "deltas.csv", differences)
    table(directory / "migrations.csv", changes)
    with (directory / "functions.jsonl").open(
        "x", encoding="utf8", newline="\n"
    ) as out:
        for (key, h), detail in sorted(bodies.items()):
            out.write(
                json.dumps(
                    dict(path=key, copy=h, main=main[key], **detail), sort_keys=True
                )
                + "\n"
            )
    for kind in ("registered", "nested"):
        print(
            kind,
            {
                k: sum(item[k] for item in summary if item["kind"] == kind)
                for k in (
                    "total",
                    "identical",
                    "different",
                    "added",
                    "edited",
                    "deleted",
                )
            },
        )
    print("Function comparisons", len(bodies), "migration checks", len(changes))


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("legacy", type=Path)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    run(args.legacy, args.output)
