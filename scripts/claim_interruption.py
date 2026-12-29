"""Read-only, fail-closed audit of the censored second-batch worker.

Install as the audit adapter in the frozen *diagnostic* copy only. No research
stage, receipt, question, policy order or disclosure rule is changed. The one
dangling reservation remains unresolved and has no synthetic result.
"""

import argparse
import json
import sys
from collections import Counter
from pathlib import Path
from types import SimpleNamespace

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from scripts import inspect_public_claims as base
from scripts.inspect_public_claims import (
    ARMS,
    check,
    load,
    measured,
    setup,
    sha,
)

_payload = base._payload
STUDY = "45e93f2344a8064e597226e709e5b4a79ad56314ccb7858e38413bad76a5eb15"
READER = "a44d3ecd1b19d99f3ec41aff6d670147c9fc80281253c4f9e43210dccdd18c85"
PENDING = "a969ed2da92bb64f78ffeec00117bd903648e023ab186a3021fa7bc12b2996b5"
CASE, ARM = "1c2ba51f0cdd", "A"


def sequence(folder):
    if folder.name != ARM or folder.parent.name != CASE:
        return base.sequence(folder)
    check(sha(folder.parents[1] / "lock.json") == STUDY, "Not the censored study")
    names = {
        f"{i:03}.{suffix}" for i in range(12, 20) for suffix in ("request", "json")
    }
    check(
        {p.name for p in folder.iterdir()} == names | {"020.request"}
        and load(folder / "020.request") == PENDING,
        "Incomplete-worker record changed",
    )
    return [load(folder / f"{i:03}.json") for i in range(12, 20)]


def partial_usage(rows):
    u = measured(rows, [])
    for key in ("pages", "sources", "actions", "source_failures", "quarantined_pages"):
        u[key + "_known"], u[key] = u[key], None
    u["unresolved_page_requests"] = 1
    return u


def censored(folder, settings, lock, question, prefix, state):
    from need2code.research.public_inquiry import engine, runtime

    class Stopped(Exception):
        pass

    class Audit(runtime.Runtime):
        def event(self, kind, stage, payload):
            if len(self.rows) == 20:
                request = {
                    "index": 20,
                    "kind": kind,
                    "stage": stage,
                    "request": payload,
                    "parent": self.parent,
                }
                check(
                    (kind, stage) == ("page", "extract")
                    and runtime.digest(request) == PENDING
                    and min(
                        runtime.remaining(self.budget, [*self.rows, request]).values()
                    )
                    >= 0,
                    "Dangling request does not follow from the sealed history",
                )
                raise Stopped
            return super().event(kind, stage, payload)

    rows = sequence(folder)
    target = SimpleNamespace(model=lock["identity"]["model"].split("/", 1)[1])
    machine = Audit(
        folder, settings, target, runtime.digest([lock, CASE]), prefix, read_only=True
    )
    try:
        engine.finish(machine, ARM, question, state)
    except Stopped:
        pass
    else:
        raise ValueError("Worker unexpectedly finished")
    check(machine.rows == prefix + rows, "Unexpected branch")
    # The fixed arm has no probe and never reached a draft. Record the usable
    # prefix only. No citation, subsequent action, reasoning or verdict inferred.
    facts = [r["request"] for r in machine.rows if r["stage"] == "verified"]
    tasks = [r["request"]["task"] for r in machine.rows if r["stage"] == "dispatch"]
    check(
        all(t["origin"] == "plan" for t in tasks)
        and not any(
            r["stage"] in ("answer", "delivery", "final_audit") for r in machine.rows
        ),
        "Unexpected downstream work",
    )
    trace = {
        "first_review": base._first_review(machine.rows, len(prefix), {"usage": {}})
        if any(r["stage"] == "verified" for r in prefix)
        else None,
        "verified": facts,
        "roles": dict(Counter(f["role"] for f in facts)),
        "opposing": [f["ref"] for f in facts if f["role"] == "oppose"],
        "cited_opposing": [],
        "not_cited": [f["ref"] for f in facts],
        "cited": [],
        "reasoning_refs": [],
        "queries": tasks,
        "proposals": 0,
        "links": [],
        "review": None,
        "draft": None,
        "decisions": dict(
            Counter(
                r["request"]["reason"]
                for r in machine.rows
                if r["stage"] == "allocation"
            )
        ),
        "removed_gate_changes": 0,
        "suspected": any(r["stage"] == "suspected_disclosure" for r in machine.rows),
    }
    return {
        "answer": None,
        "usage": partial_usage(machine.rows),
        "after_split": partial_usage(rows),
        "trace": trace,
        "seal": machine.parent,
        "interrupted": PENDING,
    }


def inspect(root, manifest, *, preflight=False):
    check(sha(Path(base.__file__)) == READER, "Unregistered audit implementation")
    check(sha(root / "lock.json") == STUDY, "Different study")
    result = base.inspect(root, manifest, partial=True)
    if not preflight:
        check(result["incomplete"] == [CASE], "Unexpected incomplete workers")
    settings, lock = load(manifest), load(root / "lock.json")
    case = next(c for c in settings["cases"] if c["id"] == CASE)
    rows, prefix = base.phase(root, case, "common", settings, lock)
    item = {"common": measured(rows, [prefix]), "arms": {}}
    for arm in ARMS:
        if arm == ARM:
            item["arms"][arm] = censored(
                root / CASE / ARM, settings, lock, case["input"], rows, prefix["value"]
            )
        else:
            extra, worker = base.phase(
                root, case, arm, settings, lock, rows, prefix["value"]
            )
            all_rows = rows + extra
            item["arms"][arm] = {
                "answer": worker["value"],
                "usage": measured(all_rows, [prefix, worker]),
                "after_split": measured(extra, [worker]),
                "seal": worker["parent"],
                "trace": base.trajectory(all_rows, worker["value"], len(rows), prefix),
            }
    result["cases"][CASE] = item
    result["incomplete"].remove(CASE)
    result["censored"] = {CASE: {ARM: PENDING}}
    result["cases"] = {
        k: result["cases"][k] for k in lock["ids"] if k in result["cases"]
    }
    return result


if __name__ == "__main__":
    args = argparse.ArgumentParser()
    args.add_argument("root", type=Path)
    args.add_argument("--preflight", action="store_true")
    params = args.parse_args()
    setup()
    report = inspect(
        params.root / "primary",
        params.root / "design/questions.json",
        preflight=params.preflight,
    )
    if not params.preflight:
        with (params.root / "verified.json").open("x", encoding="utf8") as stream:
            json.dump(report, stream, indent=2, ensure_ascii=False)
    print(
        "Verified",
        len(report["cases"]),
        "including a censored worker. Pending cases",
        len(report["incomplete"]),
    )
