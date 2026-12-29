"""Offline snapshot tests and one optional integration check for legacy sources."""

import sys
from pathlib import Path

import pytest

from scripts import audit_research_tree as audit
from scripts import (
    check_claim_development,
    continue_claim_batch,
    prepare_claim_audit,
    restore_primary_reader,
)
from scripts import research_snapshots as snapshots


@pytest.fixture
def empty_git_tree(monkeypatch):
    # Wheel acceptance runs from a source copy without a .git directory.
    def git(*args):
        commit = "a" * 40
        if args == ("rev-parse", "HEAD"):
            return commit.encode()
        assert args == ("ls-tree", "-r", "-z", commit)
        return b""

    monkeypatch.setattr(snapshots, "git", git)


@pytest.fixture
def study_registry(tmp_path, empty_git_tree):
    sources = {
        "need2code/research/probe.py": b"RESULT = 1\n",
        "scripts/run_public_claims.py": b"pass\n",
        "scripts/claim_flow.py": b"FORMAT = 1\n",
    }
    versions = {}
    for label in ("abc-confirm-locked", "v2-diagnostic"):
        root = tmp_path / label
        for key, raw in sources.items():
            file = root / key
            file.parent.mkdir(parents=True, exist_ok=True)
            file.write_bytes(raw)
        versions[label] = (root, list(sources))
    (tmp_path / "v2-diagnostic/scripts/claim_flow.py").write_bytes(b"FORMAT = 2\n")
    store = tmp_path / "synthetic"
    snapshots.freeze(store, versions)
    return snapshots.Registry(store)


def test_frozen_copy_keeps_dirty_sources_and_dirty_newlines(tmp_path, empty_git_tree):
    path = "need2code/research/probe.py"
    source = tmp_path / "working"
    current = source / path
    current.parent.mkdir(parents=True)
    version = b"def foo():\r\n    return 17\r\n"
    current.write_bytes(version)
    (source / ".env").write_text("do not copy")
    store = tmp_path / "archive"
    snapshots.freeze(store, {"study": (source, [path])})
    current.write_bytes(b"def foo(): pass\n")
    registry = snapshots.Registry(store)
    destination = tmp_path / "restored"
    assert registry.restore("study", destination) == 1
    assert (destination / path).read_bytes() == version
    assert not (destination / ".env").exists()
    required = {path: snapshots.digest(version)}
    assert registry.verify("study", destination, required) == 1
    with pytest.raises(ValueError, match="Study lock"):
        registry.verify("study", destination, {path: "0" * 64})
    with pytest.raises(ValueError, match="empty"):
        registry.restore("study", destination)
    (destination / "extra.py").write_text("")
    with pytest.raises(ValueError, match="Unexpected"):
        registry.verify("study", destination)
    (destination / path).write_bytes(b"")
    with pytest.raises(ValueError, match="Changed"):
        registry.verify("study", destination)
    with registry.pack.open("ab") as output:
        output.write(b"tampered")
    with pytest.raises(ValueError, match="Archive hash"):
        snapshots.Registry(store)


@pytest.mark.parametrize(
    "bad",
    [
        ".env",
        "need2code/../scripts/a.py",
        "data/raw.json",
        "tests/con.py",
        "scripts/path:bad.py",
        "scripts\\escape.py",
        "scripts/.key.py",
        "benchmarks/../outside.json",
        "D:/outside/scripts/example.py",
    ],
)
def test_paths_do_not_escape_the_source_allowlist(bad):
    with pytest.raises(ValueError):
        snapshots.safe(bad)


@pytest.mark.parametrize(
    ("key", "raw"),
    [
        ("benchmarks/study/results/study.json", b"{}"),
        ("benchmarks/study/secret.json", b"{}"),
        ("tests/answers.json", b"{}"),
        ("scripts/keys.py", b'config = {"api_key": "example-value"}'),
        ("need2code/sources/catalog.json", b'{"auth":"Bearer 1234567890example"}'),
        ("need2code/sources/catalog.json", b'{"password":"private"}'),
    ],
)
def test_new_sources_are_checked_before_git_deduplication(
    tmp_path, monkeypatch, key, raw
):
    source = tmp_path / "work"
    file = source / key
    file.parent.mkdir(parents=True)
    file.write_bytes(raw)
    oid = snapshots.blob_id(raw)
    tree = f"100644 blob {oid}\t{key}\0".encode()
    monkeypatch.setattr(
        snapshots, "git", lambda cmd, *_: tree if cmd == "ls-tree" else b"HEAD"
    )
    with pytest.raises(ValueError):
        snapshots.freeze(tmp_path / "registry", {"new": (source, [key])})
    assert not (tmp_path / "registry").exists()


def test_reject_nested_destinations_before_loading_any_study(
    tmp_path, monkeypatch, study_registry
):
    monkeypatch.setattr(restore_primary_reader, "Registry", lambda: study_registry)
    old = tmp_path / "unchanged-worker"
    old.mkdir()
    with pytest.raises(ValueError, match="Overlapping"):
        prepare_claim_audit.make(old, old / "child")
    with pytest.raises(ValueError, match="Overlapping"):
        restore_primary_reader.restore(tmp_path, tmp_path / "abc-v1-archive" / "child")
    with pytest.raises(ValueError, match="Overlapping"):
        check_claim_development.run(tmp_path, tmp_path / "choice" / "child")
    assert not any(old.iterdir())


def test_reject_writes_into_existing_versions_and_allow_siblings(tmp_path):
    parent = tmp_path / "rebuilt"
    original = parent / "worker"
    (original / "need2code").mkdir(parents=True)
    with pytest.raises(ValueError, match="snapshot"):
        snapshots.new_directory(original / "new")
    assert snapshots.new_directory(parent / "new", original) == parent / "new"
    with pytest.raises(ValueError, match="Overlapping"):
        snapshots.new_directory(parent, original)
    with pytest.raises(ValueError, match="Overlapping"):
        snapshots.new_directory(snapshots.ROOT / "data" / "extra")


@pytest.mark.parametrize("link", ["is_symlink", "is_junction"])
def test_reject_linked_ancestor_before_creation(tmp_path, monkeypatch, link):
    ancestor = tmp_path / "linked"
    ancestor.mkdir()
    monkeypatch.setattr(Path, link, lambda x: x == ancestor)
    dest = ancestor / "one" / "two"
    with pytest.raises(ValueError, match="Linked path"):
        snapshots.new_directory(dest)
    assert not dest.exists()


def test_legacy_import_cannot_substitute_new_contents(
    tmp_path, monkeypatch, study_registry
):
    label = "abc-confirm-locked"
    source = tmp_path / label
    paths = list(study_registry.manifest(label))
    (source / "scripts/claim_flow.py").write_bytes(b"pass")
    monkeypatch.setattr(snapshots, "Registry", lambda: study_registry)
    with pytest.raises(ValueError, match="Changed legacy file"):
        snapshots.freeze(tmp_path / "registry", {label: (source, paths)}, legacy=True)
    assert not (tmp_path / "registry").exists()


def _check_research_core(registry):
    worker = registry.manifest("abc-confirm-locked")
    reader = registry.manifest("v2-diagnostic")
    core = {
        key: h
        for key, h in worker.items()
        if key.startswith("need2code/") and key.endswith(".py")
    }
    assert core and core.items() <= reader.items()
    assert (
        reader["scripts/run_public_claims.py"] == worker["scripts/run_public_claims.py"]
    )
    return reader["scripts/claim_flow.py"]


def test_study_reader_and_worker_keep_identical_research_core(study_registry):
    assert _check_research_core(study_registry) == snapshots.digest(b"FORMAT = 2\n")
    assert study_registry.index["format"] == 1


def test_registered_legacy_study_reader_and_worker():
    store = snapshots.checked_path(snapshots.STORE)
    if not store.exists():
        pytest.skip("Optional legacy source archive not installed")
    # A present but incomplete or corrupt archive must fail verification.
    registry = snapshots.Registry(store)
    assert _check_research_core(registry).startswith("07c0e27dc6f2")
    assert (snapshots.ROOT / "scripts/claim_flow.py").is_file()
    assert registry.index["format"] == 1


def test_resume_never_launches_a_worker_for_a_pending_request(
    tmp_path, monkeypatch, study_registry
):
    # Construct an isolated lock and replace all process launches with a recorder.
    resume = continue_claim_batch
    source = tmp_path / "study"
    pending = source / "case/common"
    pending.mkdir(parents=True)
    (pending / "001.request").write_text("pending")
    spec = tmp_path / "manifest.json"
    spec.write_bytes(b"{}")
    code = study_registry.manifest(resume.VERSION)
    stamp = snapshots.encoded(
        {"identity": {"code": code}, "ids": ["case"], "order": {"case": []}}
    )
    monkeypatch.setattr(resume, "ROOT", tmp_path)
    monkeypatch.setattr(resume, "Registry", lambda: study_registry)
    (source / "lock.json").write_bytes(stamp)
    monkeypatch.setattr(resume, "RUN", source)
    monkeypatch.setattr(resume, "SPEC", spec)
    monkeypatch.setattr(resume, "LOCK", snapshots.digest(stamp))
    monkeypatch.setattr(resume, "MANIFEST", snapshots.digest(spec.read_bytes()))
    monkeypatch.setattr(
        sys,
        "argv",
        [
            "resume",
            "--approve-lock",
            resume.LOCK,
            "--snapshot",
            str(tmp_path / resume.VERSION),
        ],
    )
    calls = []
    monkeypatch.setattr(
        resume.subprocess, "run", lambda command, **_: calls.append(command[-1])
    )
    with pytest.raises(RuntimeError, match="partial worker"):
        resume.main()
    assert calls == ["--lock-only"]
    assert (pending / "001.request").read_text() == "pending"


def test_inventory_detects_modified_methods_and_deleted_files():
    old = b"class A:\n    def f(self): return 4\n    def g(self): pass\n"
    new = b"class A:\n    def f(self): return 5\n"
    assert audit.delta(old, new)["same_name_changed"] == ["A.f"]
    assert audit.delta(old, new)["old_only"] == ["A.g"]
    assert audit.state(True, "a", None, "a") == "deleted-in-copy"
    assert audit.state(True, None, None, "a") == "absent-in-backup"
    assert audit.state(True, "a", "b", "c") == "diverged"


@pytest.mark.parametrize(
    "name", [".tmp/cache.pyc", ".ruff_cache/extra.pyd", "scripts/__pycache__/extra.pyc"]
)
def test_execution_check_rejects_bytecode_in_scratch(tmp_path, name, empty_git_tree):
    key = "scripts/runner.py"
    original = tmp_path / "source"
    (original / "scripts").mkdir(parents=True)
    (original / key).write_bytes(b"pass")
    store = tmp_path / "registered"
    snapshots.freeze(store, {"study": (original, [key])})
    registry = snapshots.Registry(store)
    cached = original / name
    cached.parent.mkdir(parents=True)
    cached.write_bytes(b"ignored")
    with pytest.raises(ValueError, match="Unexpected file"):
        registry.verify("study", original, registry.manifest("study"))


def test_empty_diagnostic_lock_rejected(tmp_path):
    (tmp_path / "exposure").mkdir()
    (tmp_path / "exposure/lock.json").write_text('{"code":{}}')
    with pytest.raises(ValueError, match="Changed exposure lock"):
        restore_primary_reader.locked(tmp_path, "exposure")


@pytest.mark.parametrize(
    "damage", ["dangling", "partial", "changed", "wrong_prefix", "wrong_ticket"]
)
def test_sealed_worker_is_not_just_a_completion_marker(tmp_path, damage):
    batch = continue_claim_batch
    seal = batch.seal
    ticket = {
        "index": 2,
        "parent": "common",
        "kind": "model",
        "stage": "draft",
        "request": "引用",
    }
    row = dict(ticket, result={"evidence": "approved"})
    row["seal"] = seal(row)
    value = {"answer": None}
    complete = {
        "events": 3,
        "parent": row["seal"],
        "value": value,
        "state_hash": seal(value),
    }
    end = tmp_path / "complete.json"
    end.write_bytes(snapshots.encoded(complete))
    (tmp_path / "002.json").write_bytes(snapshots.encoded(row))
    (tmp_path / "002.request").write_bytes(snapshots.encoded(seal(ticket)))
    prefix = (2, "common")
    assert batch.completed(tmp_path, prefix) == (3, row["seal"])
    if damage == "dangling":
        (tmp_path / "003.request").write_bytes(b"pending")
    elif damage == "partial":
        end.write_bytes(b"")
    elif damage == "changed":
        row["result"] = {}
        (tmp_path / "002.json").write_bytes(snapshots.encoded(row))
    elif damage == "wrong_ticket":
        (tmp_path / "002.request").write_bytes(b'"other"')
    else:
        prefix = (2, "other")
    with pytest.raises(ValueError):
        batch.completed(tmp_path, prefix)
