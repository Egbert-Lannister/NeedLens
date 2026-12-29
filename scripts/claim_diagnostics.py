"""Isolate diagnostics from all research decisions and answer keys."""

import argparse
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from scripts import inspect_public_claims as audit
from scripts import run_public_claims as live
from scripts.claim_meter import meter


def payload(row):
    return audit._payload(row)


def studies(
    root,
    name,
    diagnostic,
    *,
    approve,
    code,
    read_only=False,
    subdir="primary",
    env=None,
):
    """Re-derive the locked primary data, including every request, before use."""
    measure = meter()
    manifest, run = root / "design/questions.json", root / subdir
    check, sha = audit.check, audit.sha
    check(approve == sha(manifest), "Unapproved questions")
    out = root / name
    settings = audit.load(manifest)
    if read_only:
        audit.setup()
        from types import SimpleNamespace

        from need2code.research.public_inquiry import runtime

        target = SimpleNamespace(
            model=audit.load(run / "lock.json")["identity"]["model"].split("/", 1)[1]
        )
    else:
        _, runtime, target = live.setup(env) if env is not None else live.setup()
        live.check(settings)
        check(
            live.identity(runtime, target, manifest)
            == audit.load(run / "lock.json")["identity"],
            "Different operator target or research code",
        )
    verified = audit.inspect(run, manifest)
    check(audit.load(root / "verified.json") == verified, "Unsealed study")
    lock = {
        "protocol": name,
        "research": verified["lock"],
        "verified": sha(root / "verified.json"),
        "manifest": approve,
        "code": {
            p.name: sha(p) for p in (Path(__file__), Path(code), Path(audit.__file__))
        },
        "diagnostic_only": True,
    }
    out.mkdir(exist_ok=True)
    stamp = out / "lock.json"
    if stamp.exists():
        check(audit.load(stamp) == lock, "Diagnostic run changed")
    else:
        check(not read_only, "Missing diagnostic lock")
        runtime.save(stamp, lock)
    questions = {c["id"]: c["input"] for c in settings["cases"]}
    results, events = {}, []
    for key, evidence in verified["cases"].items():
        path = run / key
        prefix = audit.sequence(path / "common")
        tails = {k: audit.sequence(path / k) for k in audit.ARMS}
        rt = runtime.Runtime(
            out / key,
            settings,
            target,
            runtime.digest([lock, key]),
            read_only=read_only,
        )
        result = diagnostic(rt, questions[key], evidence, prefix, tails)
        check(
            len(rt.rows) == len(audit.sequence(out / key)), "Extra diagnostic receipt"
        )
        check(all(e["kind"] == "model" for e in rt.rows), "Unexpected source dispatch")
        results[key] = {
            "result": result,
            "seal": rt.parent,
            "usage": audit.measured(rt.rows, []),
        }
        events.extend(rt.rows)
        if not read_only:
            print(key, "diagnostic calls", len(rt.rows), flush=True)
    path = out / "complete.json"
    record = {"lock": sha(stamp), "cases": results}
    if path.exists():
        saved = audit.load(path)
        check(all(record[k] == saved[k] for k in record), "Diagnostic changed")
        check(
            saved["usage"] == audit.measured(events, [{"usage": saved["process"]}]),
            "Diagnostics miscounted",
        )
        return saved
    check(not read_only, "Missing diagnostic report")
    process = measure()
    record.update(usage=audit.measured(events, [{"usage": process}]), process=process)
    runtime.save(path, record)
    return record


def run(name, diagnostic, code):
    parser = argparse.ArgumentParser()
    parser.add_argument("root", type=Path)
    parser.add_argument("--approve-public-sha256", required=True)
    parser.add_argument(
        "--env", type=Path, help="Operator settings for live diagnostics"
    )
    parser.add_argument("--verify-only", action="store_true")
    args = parser.parse_args()
    result = studies(
        args.root,
        name,
        diagnostic,
        approve=args.approve_public_sha256,
        code=code,
        read_only=args.verify_only,
        env=args.env,
    )
    u = result["usage"]
    print(
        name,
        len(result["cases"]),
        "cases",
        u["models"],
        "calls",
        u["total_tokens"],
        "tokens",
    )
