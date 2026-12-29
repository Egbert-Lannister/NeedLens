"""Blinded development interventions on already approved public inputs.

Rebuild from the first eligible draft and the exact pre-dispatch requests.
Never import a later answer into either branch, dispatch a hypothetical
decision or treat a proposal, withdrawal or audit vote as a new truth label.
"""

import argparse
import json
import sqlite3
import sys
from copy import deepcopy
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from scripts import run_matched_assessments as paired
from scripts.claim_meter import meter
from scripts.inspect_public_claims import measured, sequence

require = paired.require


def frozen_review(base, first, target):
    """Use only the fixed public draft; never load a prior review response."""
    from need2code.research import evaluation
    from need2code.research import prediction_assessment as p
    from need2code.research.identity import bound_hash, stringify
    from need2code.research.public_inquiry import runtime as rt

    path = base / "paired-evaluation" / "standard" / "paired"
    row = rt.read(path / "000.json")
    require(
        row["seal"] == rt.digest({k: v for k, v in row.items() if k != "seal"}),
        "Modified draft",
    )
    result = []
    for key, version in (("original", p.VERSION), ("separate", p.ROUTED)):
        source = dict(first["inputs"], propositionReview=version)
        current = {"scope": first["scope"], "key": bound_hash(first["scope"])}
        seed = paired.packet(first, source, current["scope"], {})
        if key == "original":
            require(
                evaluation.prepare_review_work(seed, target)["request"]
                == row["request"],
                "Changed draft",
            )
        fixed = evaluation.validate(stringify(row["result"]["value"]), seed)
        require(fixed.get("proposition"), "Missing scoped finding")
        current["draft"] = fixed
        saved = {"inputHash": bound_hash(source), "scopes": [current]}
        context = paired.packet(first, source, current["scope"], saved, fixed)
        request = evaluation.prepare_review_work(context, target)["request"]
        if key == "original":
            other = fixed
            require(
                rt.digest(
                    {
                        "index": 1,
                        "parent": row["seal"],
                        "kind": "model",
                        "stage": "research_evaluation_review",
                        "request": request,
                    }
                )
                == rt.read(path / "001.request"),
                "Different original review",
            )
        else:
            require(fixed == other, "Unmatched drafts")
        result.append(("route-" + key, request, context))
    a, b = [json.loads(r["messages"][-1]["content"]) for _, r, _ in result]
    require(
        a.pop("materialRoutes") != b.pop("materialRoutes") and a == b,
        "Changed evidence",
    )
    return result


def feedback_pair(state, step, batch, target):
    """Withdraw only the cited observation and its trace, keeping all other cues."""
    from need2code.research import delivery_policy as dp
    from need2code.research import review_decision as rev
    from need2code.research.identity import stringify

    data = step["context"]["reviewDecision"]
    require(data.get("schedule") in dp.GUIDED_SCHEDULES, "Unsupported schedule")
    ref = batch["choice"]["trigger"]
    require(
        ref in data["freshRefs"] and batch["bindingHash"] == data["binding"],
        "Lost trigger",
    )
    if len(data["freshRefs"]) == 1:
        return [], "no_authorized_trigger"
    # Intervention is deliberately narrow. No derived vocabulary, forecasts
    # or order may reveal which observation was removed.
    if (
        data["releasable"]
        or data["readingOptions"]
        or any(row.get("resultTerms") for row in data["publicTerms"])
    ):
        return [], "dependent_menu"
    if any(f["role"] != "context" for f in data["findings"]):
        return [], "would_change_direction_or_order"
    reduced = deepcopy(data)
    reduced["freshRefs"].remove(ref)
    reduced["findings"] = [o for o in reduced["findings"] if o["ref"] != ref]
    require(
        len(reduced["findings"]) == len(data["findings"]) - 1
        and ref not in stringify(reduced),
        "Residual trigger",
    )
    result = []
    for name, body in (("minus", reduced), ("full", data)):
        work = rev.prepare(None, state, target, body)
        if name == "full":
            require(work["request"] == step["request"], "Different primary decision")
        result.append((name, work["request"], work["context"]))
    return result, None


def requests(base, target, names):
    from need2code.research import prediction_review
    from need2code.research.identity import bound_hash
    from need2code.research.public_inquiry import runtime as rt

    root = base / "application-fixed"
    plan = rt.read(root / "common.json")
    seed, _ = paired.first(root / "standard", plan, target)
    inputs = frozen_review(base, seed, target) if "standard" in names else []
    skipped = {}
    for name in names:
        if name == "standard":
            continue
        db = sqlite3.connect(
            (root / name / "run.db").resolve().as_uri() + "?mode=ro", uri=True
        )
        try:
            stored = db.execute(
                "SELECT data FROM ResearchPlan WHERE approvedAt IS NOT NULL ORDER BY version DESC LIMIT 1"
            ).fetchone()
            require(stored and json.loads(stored[0]) == plan, "Unmatched approval")
            state = json.loads(
                db.execute("SELECT researchState FROM ValidationRun").fetchone()[0]
            )
            steps = {}
            for (entry,) in db.execute(
                "SELECT input FROM AgentStep ORDER BY createdAt"
            ):
                item = json.loads(entry)
                data = item.get("context", {}).get("reviewDecision")
                if data:
                    require(
                        item["requestSha256"] == bound_hash(item["request"]),
                        "Changed request",
                    )
                    steps[data["binding"]] = item
            for i, b in enumerate(state["deliveryPolicy"]["reviewBatches"]):
                if not b.get("dispatch") or b["choice"]["decision"] not in (
                    "prefer",
                    "search",
                ):
                    continue
                prediction_review.verify(b)
                rows, reason = feedback_pair(state, steps[b["bindingHash"]], b, target)
                label = f"{name}-{i}"
                if reason:
                    skipped[label] = reason
                for field, req, context in rows:
                    inputs.append((f"{label}-{field}", req, context))
        finally:
            db.close()
    return inputs, skipped


def vote(response, ctx):
    from need2code.research import evaluation, review_decision
    from need2code.research.identity import stringify
    from need2code.research.persistence import ResearchError

    if "value" not in response:
        return {"failure": response.get("error", "missing")}
    raw = stringify(response["value"])
    if "reviewDecision" in ctx:
        return review_decision.validate(raw, ctx, resolve=True)
    try:
        out = evaluation.validate(raw, ctx)
    except ResearchError as err:
        return {"failure": err.code}
    return {
        "proposition": out.get("proposition"),
        "omissions": out["omissionsAccepted"],
        "decision": out["decisionAccepted"],
        "gaps": [j["verdict"] for j in out["judgments"]],
    }


def run(args):
    clock = meter()
    target = paired.setup(args.env)
    from need2code.research.public_inquiry import runtime as rt

    rows, skipped = requests(args.base, target, args.runs)
    count = len(rows)
    spec = {
        "target": rt.digest([target.endpoint, target.model]),
        "inputs": {k: rt.digest([req, ctx]) for k, req, ctx in rows},
        "skipped": skipped,
        "names": args.runs,
        "code": rt.digest(Path(__file__).read_text(encoding="utf-8")),
    }
    key = rt.digest(spec)
    print("frozen", key, count, skipped, flush=True)
    if not args.approve_input_sha:
        return
    require(
        args.approve_input_sha == key and count == len(spec["inputs"]),
        "Unapproved test",
    )
    cfg = {
        "blocked": [],
        "budget": {
            "model_calls": count,
            "actions": count,
            "fetches": 0,
            "searches": 0,
            "windows": 0,
        },
    }
    path = args.out
    if not (path / "lock.json").is_file():
        require(not args.verify_only, "Missing lock")
        path.mkdir(parents=True, exist_ok=False)
        rt.save(path / "lock.json", spec)
    require(rt.read(path / "lock.json") == spec, "Changed control")
    rt0 = rt.Runtime(path, cfg, target, key, read_only=args.verify_only)
    outcomes = {}
    for k, req, ctx in rows:
        outcomes[k] = vote(rt0.event("model", k, req), ctx)
    require(len(sequence(path)) == count, "Extra event")
    record = {"outcomes": outcomes, "seal": rt0.parent, "usage": measured(rt0.rows, [])}
    result = path / "complete.json"
    if result.exists():
        saved = rt.read(result)
        require(all(saved[k] == v for k, v in record.items()), "Changed control result")
    else:
        require(not args.verify_only, "Missing outcome")
        rt.save(result, dict(record, process=clock()))
    print("control calls", count, "tokens", record["usage"]["total_tokens"])


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("base", type=Path)
    parser.add_argument("out", type=Path)
    parser.add_argument("--env", type=Path, default=ROOT / ".env")
    parser.add_argument(
        "--runs", nargs="+", choices=["standard", "assessed", "revisit"], required=True
    )
    parser.add_argument("--approve-input-sha")
    parser.add_argument("--verify-only", action="store_true")
    run(parser.parse_args())
