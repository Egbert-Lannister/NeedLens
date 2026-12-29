"""Content-addressed, offline research source snapshots. No credentials or receipts.

The registry is reviewed project source. Git stores unchanged blobs. The immutable
pack stores exact bytes for dirty and untracked sources. Neither restore nor verify
imports the code in a snapshot. Run from the main project, never a runtime copy.
"""

import argparse
import hashlib
import io
import json
import re
import subprocess
import zipfile
from pathlib import Path, PurePosixPath, PureWindowsPath

ROOT = Path(__file__).resolve().parents[1]
STORE = ROOT / "benchmarks/research-versions/legacy"
FOLDERS = {
    "need2code": {".py", ".md", ".json", ".css", ".js", ".txt"},
    "tests": {".py", ".json"},
    "scripts": {".py"},
    "templates": {".html"},
    "benchmarks": {".json", ".md"},
    "migration_baseline": {".json", ".md", ".sql"},
}
META = {"prior.json", "snapshot.json", "manifest.json", "changes.json"}
STATIC_JSON = {
    "migration_baseline/contracts.json",
    "need2code/core/github_patterns.json",
    "need2code/core/share_templates.json",
    "need2code/core/static/vendor/htmx-provenance.json",
    "need2code/research/controlled_cases.json",
    "need2code/research/quality_cases.json",
    "need2code/sources/catalog.json",
}
SENSITIVE = re.compile(
    rb"-----BEGIN [A-Z ]*PRIVATE KEY-----|sk-[\w-]{24,}|"
    rb"(?i:\b(?:bearer|basic)\s+[a-z0-9._~+/=-]{12,}|"
    rb"[a-z][a-z0-9+.-]*://[^/:\s]+:[^@\s]+@|"
    rb"\b(?P<key>[\w-]*(?:token|api[_-]?key|secret(?:[_-]?key)?|password|passphrase|access[_-]?key|authorization))"
    rb"""['"]?\s*(?P<op>=|:)\s*['"](?P<value>[^'"\r\n]+)['"]|"""
    rb"(?m:^\s*[\w-]*(?:token|api[_-]?key|secret(?:[_-]?key)?|password)\s*=\s*[\w/+=.-]{16,}\s*(?:#|,|$)))"
)


def digest(raw):
    return hashlib.sha256(raw).hexdigest()


def encoded(value):
    return json.dumps(value, sort_keys=True, separators=(",", ":")).encode()


def check(condition, msg):
    if not condition:
        raise ValueError(msg)


def allowed(key):
    path = PurePosixPath(key)
    return (
        key in META | {"manage.py", "pyproject.toml"}
        or len(path.parts) > 1
        and path.suffix in FOLDERS.get(path.parts[0], ())
        and path.parts[:2] != ("benchmarks", "research-versions")
    )


def safe(key):
    parts = key.split("/")
    check(
        allowed(key)
        and all(
            re.fullmatch(r"[\w-][\w. -]*", part)
            and not part.endswith((".", " "))
            and not PureWindowsPath(part).is_reserved()
            for part in parts
        ),
        f"Unexpected source path: {key!r}",
    )


def unlinked(path):
    check(not path.is_symlink() and not path.is_junction(), f"Linked path: {path}")


def checked_path(path):
    """Check before resolving. Resolving first silently traverses parent links."""
    path = path.absolute()
    for parent in reversed(path.parents):
        unlinked(parent)
    unlinked(path)
    return path.resolve()


def independent(path, *inputs):
    path = checked_path(path)
    for item in inputs:
        source = checked_path(item)
        check(
            not path.is_relative_to(source) and not source.is_relative_to(path),
            "Overlapping input and output directories",
        )
    return path


def new_directory(path, *inputs):
    """Never plant output inside a worker copy or a populated registry."""
    path = independent(path, ROOT / "data", *inputs)
    check(
        not any(
            path.is_relative_to(ROOT / key) for key in FOLDERS if key != "benchmarks"
        ),
        "Destination inside project sources",
    )
    check(
        not path.exists() or path.is_dir() and not any(path.iterdir()),
        "Destination must be empty",
    )
    for parent in path.parents:
        if parent == ROOT:
            break
        check(
            not (parent / "source.zip").exists()
            and not (parent / "versions.json").exists()
            # All registered legacy workers and bounded copies include the
            # package. Common folder names like Templates are not identifiers.
            and not (parent / "need2code").is_dir(),
            "Destination inside a source snapshot or registry",
        )
    return path


def review_source(key, raw):
    """Stricter admission for future studies only. Legacy hashes remain restorable."""
    path = PurePosixPath(key)
    segments = {p.casefold() for p in (*path.parts[:-1], path.stem)}
    check(
        not segments.intersection(
            {
                "data",
                "results",
                "receipts",
                "scored",
                "sealed",
                "secrets",
                "secret",
                "private",
                "token",
                "api_key",
                "password",
                "credentials",
            }
        )
        or key == "need2code/credentials.py",
        f"Unexpected source location: {key}",
    )
    if path.suffix == ".json":
        check(
            key in STATIC_JSON
            or path.parent == PurePosixPath("need2code/research/legacy_bound")
            or path.match("benchmarks/*/protocol.json")
            and len(path.parts) == 3
            or path.match("benchmarks/*/configs/*.json")
            and len(path.parts) == 4,
            f"Not a source configuration: {key}",
        )
    raw.decode("utf-8-sig")
    check(b"\0" not in raw, "Binary source")
    for match in SENSITIVE.finditer(raw):
        # A literal header prefix contains no credential. Two shipped acceptance
        # environments also set fixed, non-production fixture values.
        if match["key"] == b"Authorization" and match["value"] == b"Bearer ":
            continue
        if (
            key == "scripts/verify_phrase_recovery.py"
            and match["key"] == b"NEED2CODE_SECRET_KEY"
            and match["value"] == b"offline-only"
        ):
            continue
        if (
            key == "need2code/acceptance.py"
            and match["key"] == b"NEED2CODE_SECRET_KEY"
            and match["value"]
            in (b"synthetic-wheel-acceptance", b"synthetic-local-acceptance")
        ):
            continue
        # Existing adapters map e.g. some_api_key to the field name someApiKey.
        check(
            match["op"] == b":"
            and match["key"].lower().replace(b"_", b"")
            == match["value"].lower().replace(b"_", b""),
            f"Review possible sensitive data in {key}",
        )


def fail_scan(exc):
    raise exc


def content(root, key):
    safe(key)
    path = root
    unlinked(path)
    for component in key.split("/"):
        path /= component
        unlinked(path)
    return path.read_bytes()


def project_files(root):
    """Strict legacy project inventory. Never walk data, local config or caches."""
    root = checked_path(root)
    for key in sorted(META | {"manage.py", "pyproject.toml"}):
        if (root / key).is_file():
            yield key
    for name in sorted(FOLDERS):
        folder = root / name
        unlinked(folder)
        if not folder.exists():
            continue
        for parent, dirs, files in folder.walk(on_error=fail_scan):
            dirs[:] = [n for n in dirs if not n.startswith(".") and n != "__pycache__"]
            for d in dirs:
                unlinked(parent / d)
            for f in files:
                key = (parent / f).relative_to(root).as_posix()
                if allowed(key):
                    unlinked(parent / f)
                    yield key


def git(*args):
    return subprocess.check_output(["git", *args], cwd=ROOT)


def blob_id(data):
    return hashlib.sha1(b"blob %d\0" % len(data) + data).hexdigest()


def read_blobs(blobs):
    if not blobs:
        return {}
    check(all(re.fullmatch("[0-9a-f]{40}", b) for b in blobs), "Invalid Git object")
    response = subprocess.check_output(
        ["git", "cat-file", "--batch"],
        cwd=ROOT,
        input="".join(b + "\n" for b in sorted(blobs)).encode(),
    )
    index = 0
    found = {}
    for blob in sorted(blobs):
        line = response.index(b"\n", index)
        key, kind, length = response[index:line].decode().split()
        check(key == blob and kind == "blob", "Missing Git source")
        index = line + 1
        found[key] = response[index : index + int(length)]
        index += int(length) + 1
    return found


def member(pack, name, data):
    info = zipfile.ZipInfo(name)
    info.compress_type = zipfile.ZIP_DEFLATED
    pack.writestr(info, data)


def freeze(store, versions, *, legacy=False):
    """versions maps labels to (source root, explicit reviewed source paths)."""
    # A legacy import may include historical fixtures excluded by current policy.
    # Only the exact, already registered file set may use that exception.
    known = Registry() if legacy else None
    roots = [checked_path(root) for root, _ in versions.values()]
    store = new_directory(store, *(r for r in roots if r != ROOT))
    commit = git("rev-parse", "HEAD").decode().strip()
    tracked = {}
    for row in git("ls-tree", "-r", "-z", commit).split(b"\0"):
        if row:
            spec, path = row.split(b"\t", 1)
            tracked[path.decode()] = spec.split()[-1].decode()
    metadata = {}
    objects = {}
    # Publish only after every approved source has passed admission.
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w") as pack:
        for label, (root, paths) in sorted(versions.items()):
            check(re.fullmatch(r"[\w-]+", label), "Invalid version")
            expected = known.manifest(label) if known else None
            paths = sorted(paths)
            if expected is not None:
                check(paths == sorted(expected), "Changed legacy file set")
            files = {}
            for key in paths:
                raw = content(root, key)
                h = digest(raw)
                if expected is None:
                    review_source(key, raw)
                else:
                    check(h == expected[key], f"Changed legacy file {key}")
                check(key not in files, "Duplicate source")
                files[key] = h
                if h in objects:
                    continue
                original = tracked.get(key)
                if original == blob_id(raw):
                    objects[h] = {"git": original}
                elif original == blob_id(
                    raw.replace(b"\r\n", b"\n")
                ) and b"\n" not in raw.replace(b"\r\n", b""):
                    objects[h] = {"git": original, "crlf": True}
                else:
                    member(pack, h, raw)
                    objects[h] = {}
            check(
                files and len({k.casefold() for k in files}) == len(files),
                "Bad file set",
            )
            manifest = encoded(files)
            member(pack, label + ".json", manifest)
            metadata[label] = {"id": digest(manifest), "count": len(files)}
        member(pack, "objects", encoded(objects))
    index = {
        "format": 1,
        "commit": commit,
        "pack_sha256": digest(buffer.getbuffer()),
        "versions": metadata,
    }
    store.mkdir(parents=True, exist_ok=True)
    check(not any(store.iterdir()), "Store must be empty")
    with (store / "source.zip").open("xb") as output:
        output.write(buffer.getbuffer())
    with (store / "versions.json").open("x", encoding="ascii", newline="\n") as output:
        output.write(json.dumps(index, indent=2, sort_keys=True) + "\n")


class Registry:
    def __init__(self, store=STORE):
        store = checked_path(store)
        unlinked(store / "versions.json")
        self.pack = store / "source.zip"
        unlinked(self.pack)
        self.index = json.loads((store / "versions.json").read_bytes())
        check(
            self.index["format"] == 1
            and digest(self.pack.read_bytes()) == self.index["pack_sha256"],
            "Archive hash mismatch",
        )
        self.versions = self.index["versions"]

    def manifest(self, label):
        record = self.versions[label]
        with zipfile.ZipFile(self.pack) as pack:
            raw = pack.read(label + ".json")
        check(digest(raw) == record["id"], "Version hash mismatch")
        entries = json.loads(raw)
        check(
            len({k.casefold() for k in entries}) == len(entries) == record["count"],
            "Bad manifest",
        )
        for key, h in entries.items():
            safe(key)
            check(re.fullmatch("[0-9a-f]{64}", h), "Bad object id")
        return entries

    def verify(self, label, target, required=None):
        target = checked_path(target)
        entries = self.manifest(label)
        if required is not None:
            check(
                required and required.items() <= entries.items(), "Study lock mismatch"
            )
        for key, h in entries.items():
            check(digest(content(target, key)) == h, f"Changed {label}/{key}")
        for parent, dirs, files in target.walk(on_error=fail_scan):
            for d in dirs:
                unlinked(parent / d)
            for f in files:
                key = (parent / f).relative_to(target).as_posix()
                if key not in entries:
                    unlinked(parent / f)
                    # Legacy copies contain test receipts and Ruff entries.
                    # Never admit executable extensions as cache files.
                    scratch = (
                        key.startswith(".tmp/")
                        and (
                            key.endswith((".json", ".request"))
                            or required is None
                            and (
                                key.endswith((".db", ".md", ".jsonl"))
                                or f in {".gitignore", "CACHEDIR.TAG", "missing_stubs"}
                            )
                        )
                        or key.startswith(".ruff_cache/")
                        and (f.isdecimal() or f in {".gitignore", "CACHEDIR.TAG"})
                    )
                    check(
                        scratch
                        or required is None
                        and "__pycache__" in Path(key).parts
                        and key.endswith(".pyc"),
                        f"Unexpected file {key}",
                    )
        return len(entries)

    def restore(self, label, target):
        entries = self.manifest(label)
        target = new_directory(target, self.pack.parent)
        target.mkdir(parents=True, exist_ok=True)
        check(not any(target.iterdir()), "Destination must be empty")
        with zipfile.ZipFile(self.pack) as pack:
            objects = json.loads(pack.read("objects"))
            blobs = read_blobs(
                {objects[h]["git"] for h in entries.values() if "git" in objects[h]}
            )
            for key, h in entries.items():
                source = objects[h]
                data = blobs[source["git"]] if "git" in source else pack.read(h)
                if source.get("crlf"):
                    data = data.replace(b"\n", b"\r\n")
                check(digest(data) == h, f"Damaged object {key}")
                out = target / key
                out.parent.mkdir(exist_ok=True, parents=True)
                with out.open("xb") as stream:
                    stream.write(data)
        return self.verify(label, target)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--store", type=Path, default=STORE)
    sub = parser.add_subparsers(dest="action", required=True)
    for name in ("restore", "verify"):
        task = sub.add_parser(name)
        task.add_argument("label")
        task.add_argument("path", type=Path)
    task = sub.add_parser(
        "restore-all", help="Rebuild each version under an empty directory"
    )
    task.add_argument("path", type=Path)
    task = sub.add_parser("freeze")
    task.add_argument("label")
    task.add_argument(
        "approved_files",
        type=Path,
        help="Reviewed JSON array of source paths in the main project",
    )
    task = sub.add_parser("import-legacy")
    task.add_argument("source", type=Path)
    task.add_argument("names", nargs="+")
    args = parser.parse_args()
    if args.action == "import-legacy":
        check(
            all(re.fullmatch(r"[\w-]+", name) for name in args.names),
            "Invalid legacy name",
        )
        freeze(
            args.store,
            {n: (args.source / n, project_files(args.source / n)) for n in args.names},
            legacy=True,
        )
    elif args.action == "freeze":
        freeze(
            args.store,
            {args.label: (ROOT, json.loads(args.approved_files.read_bytes()))},
        )
    elif args.action == "restore-all":
        registry = Registry(args.store)
        args.path = new_directory(args.path, registry.pack.parent)
        args.path.mkdir(parents=True, exist_ok=True)
        check(not any(args.path.iterdir()), "Destination must be empty")
        for label in registry.versions:
            check(re.fullmatch(r"[\w-]+", label), "Invalid version")
            count = registry.restore(label, args.path / label)
            print(label, registry.versions[label]["id"], count, flush=True)
    else:
        registry = Registry(args.store)
        action = registry.verify if args.action == "verify" else registry.restore
        print(
            args.label,
            registry.versions[args.label]["id"],
            action(args.label, args.path),
        )


if __name__ == "__main__":
    main()
