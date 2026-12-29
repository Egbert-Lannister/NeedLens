"""Matched, single-document development tests. No key, answer reuse or source calls."""

import argparse
import sys
from pathlib import Path
from types import SimpleNamespace

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from scripts import inspect_public_claims as audit
from scripts.claim_meter import meter
from scripts.run_public_claims import implementation, setup, sha

SPEC = ROOT / "benchmarks/public-claim-abc-v3/windows.json"


def document(study, spec, case):
    """Read only the chain up to and including the signed page. No later turns."""
    from need2code.research.public_inquiry import allocation as a
    from need2code.research.public_inquiry import runtime as rt

    ref, index, mode, seal = case
    run = study / "primary"
    lock = audit.load(run / "lock.json")
    questions = study / "design/questions.json"
    audit.check(
        sha(questions) == spec["source"] == lock["identity"]["manifest"],
        "Unknown source",
    )
    question = next(
        c["input"] for c in audit.load(questions)["cases"] if c["id"] == ref
    )
    rows = []
    for i in range(index):
        filename = f"{i:03}.json"
        prior = run / ref / "common" / filename
        rows.append(rt.read(prior if prior.exists() else run / ref / "C" / filename))
    audit.check(
        rt.validate_chain(rows, rt.digest([lock, ref])) == seal, "Incorrect article"
    )
    page = rows[-1]
    audit.check(
        page["kind"] == "page" and len(page["result"]["pages"]) == 1, "Not one article"
    )
    plan = a.Plan.model_validate(rows[0]["result"]["value"])
    ticket = a.Ticket(
        **next(r["request"]["task"] for r in reversed(rows) if r["stage"] == "dispatch")
    )
    audit.check(
        ticket in a.tickets(plan) and mode in ("window", "locate"), "Unplanned task"
    )
    return question, plan, ticket, page["result"]["pages"][0]


def test_document(machine, prompt, case, mode, size):
    from need2code.research.public_inquiry import (
        engine,
        focus,
        guided,
        isolation,
        runtime,
    )

    question, plan, ticket, body = prompt
    original = engine.passage(body["text"], question, ticket, size)
    offset, text = original
    if mode == "proposed" and case[2] == "window":
        offset, text = focus.select(
            body["text"],
            question,
            ticket,
            size,
            plan=plan,
            target=None,
            baseline=original,
        )
    offset, text = isolation.trim_links(body["text"], (offset, text))
    src = {
        "url": body["url"],
        "title": body["title"][:240],
        "slot": ticket.slot,
        "receipt": case[-1],
        "body": runtime.digest(body["text"]),
        "offset": offset,
        "length": len(text),
    }
    machine.event("window", "read", src)
    page = (src, isolation.visible(text)[0], text)
    finding = engine._review(
        machine,
        question,
        ticket,
        page,
        guided.vocabulary(plan),
        unique_only=(case[2] == "locate" and mode == "control"),
    )
    facts = [finding] if finding else []
    data = {"question": question, "verified": engine.packet(facts)}
    vote, answer = engine._resolve(machine, data, [], facts)
    return {
        "offset": offset,
        "finding": finding,
        "audit": vote.model_dump() if vote else None,
        "answer": answer,
        "cited": bool(answer and finding and finding["ref"] in answer["refs"]),
    }


def work(root, output, env, approve, *, replay=False):
    if not approve or approve != sha(SPEC):
        raise ValueError("Unapproved development inputs")
    if replay:
        audit.setup()
        from need2code.research.public_inquiry import runtime

        target = SimpleNamespace(model=audit.load(output / "lock.json")["model"])
    else:
        _, runtime, target = setup(env)
    from need2code.research.public_inquiry import contrast

    plan = audit.load(SPEC)
    identity = audit.load(root / "primary/lock.json")["identity"]
    audit.check(target.model == identity["model"].split("/", 1)[1], "Model changed")
    if not replay:
        audit.check(
            runtime.digest(target.endpoint) == identity["endpointHash"],
            "Different operator",
        )
    cfg = audit.load(root / "design/questions.json")
    cfg["protocol"] = contrast.PROTOCOL
    cfg["budget"].update(
        searches=0,
        fetches=0,
        windows=1,
        model_calls=plan["model_calls"],
        actions=plan["model_calls"],
    )
    lock = {
        "protocol": approve,
        "model": target.model,
        "implementation": implementation(),
        "driver": sha(Path(__file__)),
        "budget": cfg["budget"],
    }
    if not replay:
        output.mkdir(exist_ok=False, parents=True)
        runtime.save(output / "lock.json", lock)
    audit.check(runtime.read(output / "lock.json") == lock, "Changed run")
    for j, case in enumerate(plan["cases"]):
        prompt = document(root, plan, case)
        order = ["control", "proposed"][:: 1 if j % 2 == 0 else -1]
        for variant in order:
            started = meter()
            target_dir = output / f"{case[0]}-{case[1]}" / variant
            machine = runtime.Runtime(
                target_dir,
                cfg,
                target,
                runtime.digest([lock, case, variant]),
                read_only=replay,
            )
            result = test_document(machine, prompt, case, variant, plan["window_chars"])
            audit.check(
                not any(e["kind"] in ("search", "page") for e in machine.rows),
                "Unexpected source call",
            )
            record = {"result": result, "seal": machine.parent}
            stamp = target_dir / "complete.json"
            if replay:
                worker = runtime.read(stamp)
                audit.check(
                    machine.rows == audit.sequence(target_dir), "Unconsumed events"
                )
                usage = worker["usage"]
            else:
                usage = started()
            record.update(
                usage=usage, measured=audit.measured(machine.rows, [{"usage": usage}])
            )
            if replay:
                audit.check(record == worker, "Different results")
            else:
                runtime.save(stamp, record)
            print(
                j,
                variant,
                record["measured"]["models"],
                record["measured"]["total_tokens"],
                flush=True,
            )


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("root", type=Path)
    parser.add_argument("output", type=Path)
    parser.add_argument("--env", type=Path)
    parser.add_argument("--approve", required=True)
    parser.add_argument("--verify-only", action="store_true")
    args = parser.parse_args()
    work(args.root, args.output, args.env, args.approve, replay=args.verify_only)
