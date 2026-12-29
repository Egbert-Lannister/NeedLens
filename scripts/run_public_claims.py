"""Execute approved, sealed public-claim inquiries in isolated workers.

No question, label or response is accepted from another branch. Only the
pre-policy prefix can be shared. One worker at a time. No automatic retries.
"""

import argparse
import hashlib
import json
import os
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from scripts.claim_meter import meter
from scripts.run_with_experiment_env import load_env

WORKER_METER = meter() if "--worker" in sys.argv else None
POLICIES = ("A", "B", "C")


def sha(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def implementation():
    research = ROOT / "need2code/research"
    relevant = [
        Path(__file__).resolve(),
        ROOT / "scripts/claim_meter.py",
        research / "model_client.py",
        research / "plans.py",
        research / "decision_value.py",
        research / "search_terms.py",
        research / "replacement_reads.py",
        *sorted((research / "public_inquiry").glob("*.py")),
        *sorted((ROOT / "need2code/sources").glob("*.py")),
        *sorted((ROOT / "need2code/parsers").glob("*.py")),
    ]
    return {p.relative_to(ROOT).as_posix(): sha(p) for p in relevant}


def setup(env=None):
    load_env(env or ROOT / ".env")
    os.environ["NEED2CODE_DATABASE"] = ":memory:"
    os.environ["DJANGO_SETTINGS_MODULE"] = "need2code.settings"
    import django

    django.setup()
    from django.db import connection

    from need2code.research import model_client
    from need2code.research.public_inquiry import engine, runtime

    if connection.settings_dict["NAME"] != ":memory:":
        raise RuntimeError("Unexpected database")
    return engine, runtime, model_client.operator_target()


def identity(rt, target, manifest):
    if (
        os.environ.get("WEB_SEARCH_PROVIDER") != "keenable"
        or os.environ.get("WEB_SCRAPE_PROVIDER") != "builtin"
    ):
        raise ValueError("Unregistered web provider")
    return {
        "manifest": sha(manifest),
        "code": implementation(),
        "model": target.label,
        "endpointHash": rt.digest(target.endpoint),
        "web": "keenable",
        "scrape": "builtin",
    }


def check(settings):
    from need2code.research.public_inquiry.allocation import FINAL, SLOTS, UNIT

    version = settings.get("protocol")
    if version not in {
        "public-claim-abc-v1",
        "public-claim-abc-v2",
        "public-claim-abc-v3",
    }:
        raise ValueError("Unknown research contract")
    recipe = ROOT / "benchmarks" / version / "protocol.json"
    protocol = json.loads(recipe.read_bytes())
    if (
        set(settings)
        != {"cases", "protocol", "protocol_hash", "blocked", "budget", "enforce"}
        or sha(recipe) != settings["protocol_hash"]
        or any(
            settings[key] != protocol[key] for key in ("protocol", "enforce", "budget")
        )
        or not settings["cases"]
        or len({c["id"] for c in settings["cases"]}) != len(settings["cases"])
    ):
        raise ValueError("Unknown research contract")
    for c in settings["cases"]:
        if (
            set(c) != {"id", "input"}
            or not c["id"].isascii()
            or not c["id"].replace("-", "").isalnum()
            or len(c["id"]) > 64
            or set(c["input"]) != {"claim", "date", "speaker", "country"}
            or not all(
                isinstance(v, str) and len(v) <= 2000 for v in c["input"].values()
            )
        ):
            raise ValueError("Invalid public claim")
    for key, amount in UNIT.items():
        limit = amount * len(SLOTS) + (len(SLOTS) + FINAL[key] if key in FINAL else 0)
        if settings["budget"][key] != limit:
            raise ValueError("Envelope mismatch")


def worker(manifest, output, case_id, phase, env):
    engine, rt, target = setup(env)
    settings = rt.read(manifest)
    check(settings)
    experiment = rt.read(output / "lock.json")
    if (
        phase not in ("common", *POLICIES)
        or experiment["identity"] != identity(rt, target, manifest)
        or case_id not in experiment["ids"]
    ):
        raise RuntimeError("Study changed")
    topic = next(c["input"] for c in settings["cases"] if c["id"] == case_id)
    root = output / case_id
    seed = rt.digest([experiment, case_id])
    folder = root / phase
    resumed = folder.exists() and any(folder.iterdir())
    common = root / "common"
    if phase == "common":
        machine = rt.Runtime(folder, settings, target, seed)
        value = engine.start(machine, topic)
    else:
        prefix = rt.read(common / "complete.json")
        rows = [rt.read(p) for p in sorted(common.glob("[0-9][0-9][0-9].json"))]
        if (
            rt.validate_chain(rows, seed) != prefix["parent"]
            or rt.digest(prefix["value"]) != prefix["state_hash"]
            or len(rows) != prefix["events"]
            or prefix["remaining"] != rt.remaining(settings["budget"], rows)
        ):
            raise ValueError("Changed common prefix")
        # Reconstruct all decisions from those exact receipts without network access.
        replay = rt.Runtime(common, settings, target, seed, read_only=True)
        if (
            engine.start(replay, topic) != prefix["value"]
            or replay.parent != prefix["parent"]
        ):
            raise ValueError("Prefix is not reproducible")
        machine = rt.Runtime(folder, settings, target, seed, rows)
        if prefix["value"] is None:
            machine.note("missing_plan", {"policy": phase})
            value = None
        else:
            value = engine.finish(machine, phase, topic, prefix["value"])
    measured = WORKER_METER()
    if resumed:
        # Preserve partial resource measurements without crediting the resumed
        # worker with the previous process's time, CPU or memory savings.
        measured = {
            **{k: None for k in measured},
            "last_process_only": measured,
        }
    record = {
        "value": value,
        "state_hash": rt.digest(value),
        "parent": machine.parent,
        "usage": measured,
        "events": len(machine.rows),
        "remaining": machine.left(),
    }
    rt.save(folder / "complete.json", record)
    print(
        case_id,
        phase,
        "delivered" if value else "missing",
        "model",
        settings["budget"]["model_calls"] - machine.left()["model_calls"],
        "search",
        settings["budget"]["searches"] - machine.left()["searches"],
        "read",
        settings["budget"]["windows"] - machine.left()["windows"],
        flush=True,
    )


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("manifest", type=Path)
    parser.add_argument("output", type=Path)
    parser.add_argument("--approve-public-sha256", required=True)
    parser.add_argument("--env", type=Path, default=ROOT / ".env")
    parser.add_argument("--ids", nargs="+")
    parser.add_argument("--worker", nargs=2)
    parser.add_argument("--common-only", action="store_true")
    parser.add_argument("--lock-only", action="store_true")
    args = parser.parse_args()
    source, root = args.manifest.resolve(), args.output.resolve()
    if sha(source) != args.approve_public_sha256:
        raise ValueError("Review and approve this exact public input and quota first")
    if args.worker:
        worker(source, root, *args.worker, args.env)
        return
    _, rt, target = setup(args.env)
    settings = rt.read(source)
    check(settings)
    ids = [c["id"] for c in settings["cases"]]
    if args.ids:
        if len(set(args.ids)) != len(args.ids) or not set(args.ids) <= set(ids):
            raise ValueError("Invalid subset")
        ids = args.ids
    lock = {
        "identity": identity(rt, target, source),
        "ids": ids,
        "order": {
            ref: sorted(POLICIES, key=lambda arm: rt.digest([ref, arm])) for ref in ids
        },
    }
    path = root / "lock.json"
    if not path.exists():
        root.mkdir(parents=True, exist_ok=False)
        rt.save(path, lock)
    elif rt.read(path) != lock:
        raise RuntimeError("Study specification or code changed")
    if args.lock_only:
        print("locked", len(ids), sha(path))
        return
    for case_id in ids:
        phases = ["common"] if args.common_only else ["common", *lock["order"][case_id]]
        for phase in phases:
            if (root / case_id / phase / "complete.json").is_file():
                continue
            subprocess.run(
                [
                    sys.executable,
                    "-B",
                    "-X",
                    "utf8",
                    str(Path(__file__).resolve()),
                    str(source),
                    str(root),
                    "--approve-public-sha256",
                    args.approve_public_sha256,
                    "--env",
                    str(args.env.resolve()),
                    "--worker",
                    case_id,
                    phase,
                ],
                check=True,
                cwd=ROOT,
            )


if __name__ == "__main__":
    main()
