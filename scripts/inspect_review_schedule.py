"""Read-only controlled application comparison. Never feed archived decisions to a live worker."""

import argparse
import json
import sqlite3
import sys
from collections import Counter
from datetime import datetime
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from need2code.research.identity import bound_hash
from scripts.inspect_public_claims import check, combine, load, sha


def moment(text):
    return datetime.fromisoformat(text)


def stages(ops, usage):
    by_stage = {}
    for purpose in sorted({r["purpose"] for r in ops}):
        rows = [r for r in ops if r["purpose"] == purpose]
        entries = [usage.get(x.get("usageId"), {}) for x in rows]
        by_stage[purpose] = {
            "calls": len(rows),
            "statuses": dict(Counter(x.get("status", "missing") for x in entries)),
            "unfinished": sum("finishedAt" not in r for r in rows),
            "retried": sum(r.get("physicalAttempt", 1) > 1 for r in rows),
            **{
                k: combine([x.get(k) for x in entries])
                for k in (
                    "inputTokens",
                    "outputTokens",
                    "totalTokens",
                    "durationMs",
                    "estimatedCostUsd",
                )
            },
        }
    return by_stage


def resources(ops, steps, tasks, result):
    sources = [r for r in ops if r["purpose"] == "source_page"]
    models = [r for r in ops if r["purpose"] != "source_page"]
    reads = [r for r in models if r["purpose"] == "research_analysis"]
    windows: list[int | None] = []
    for row in reads:
        step = steps.get(row["requestSha256"])
        if not step:
            windows.append(None)
            continue
        p = json.loads(step["request"]["messages"][-1]["content"])
        windows.append(sum(len(x["quote"]) for x in p["passages"]))
    categories: Counter[str] = Counter()
    for row in sources:
        step = steps.get(row["requestSha256"], {})
        task = tasks.get(step.get("context", {}).get("taskId"), {})
        categories[task.get("kind", "unknown")] += 1
    usage = {x["id"]: x for x in result["usage_records"]}
    details = stages(ops, usage)
    summary = result["calls"]["summary"]["model"]
    check(summary["physical_attempts"] == len(models), "Model attempt ledger mismatch")
    charges = [usage.get(r.get("usageId"), {}) for r in models]
    return {
        "models": len(models),
        "sources": len(sources),
        "source_kinds": dict(categories),
        "api_attempts": len(ops),
        "windows": len(windows),
        "read_chars": combine(windows) if windows else 0,
        "input_tokens": combine([x.get("inputTokens") for x in charges]),
        "output_tokens": combine([x.get("outputTokens") for x in charges]),
        "total_tokens": combine([x.get("totalTokens") for x in charges]),
        "estimated_usd": combine([x.get("estimatedCostUsd") for x in charges]),
        "unknown_model_costs": sum(x.get("estimatedCostUsd") is None for x in charges),
        "reported_usd": None,
        "by_stage": details,
        "usage_missing": sum(r.get("usageId") not in usage for r in ops),
        "unresolved": sum("finishedAt" not in r for r in ops),
        "unmatched_requests": sum(r["requestSha256"] not in steps for r in ops),
        "embedding_calls": sum("embed" in r["purpose"] for r in ops),
    }


def milestones(ops):
    if not ops:
        return {}
    first = min(moment(r["startedAt"]) for r in ops)
    result: dict[str, dict | None] = {}
    for phase in (
        "research_analysis",
        "research_semantic",
        "research_fidelity",
        "agent_decision",
    ):
        candidates = [r for r in ops if r["purpose"] == phase]
        if not candidates:
            result[phase] = None
            continue
        row = min(candidates, key=lambda r: moment(r["startedAt"]))
        start = moment(row["startedAt"])
        earlier = [
            r
            for r in ops
            if r["purpose"] == "source_page" and moment(r["startedAt"]) < start
        ]
        result[phase] = {
            "prior_starts": len(earlier),
            "prior_finishes": sum(
                bool(r.get("finishedAt")) and moment(r["finishedAt"]) <= start
                for r in earlier
            ),
            "started_ms": (start - first).total_seconds() * 1000,
            "finished_ms": (moment(row["finishedAt"]) - first).total_seconds() * 1000
            if row.get("finishedAt")
            else None,
        }
    return result


def trace_evaluation(db, steps):
    saved = db.execute(
        "SELECT data FROM ResearchEvaluation ORDER BY createdAt DESC LIMIT 1"
    ).fetchone()
    if not saved:
        return None
    record = json.loads(saved[0])
    snapshot = record["inputSnapshot"]
    selected = {f["ref"] for scope in record["scopes"] for f in scope["observations"]}
    passed = {
        ref
        for g in record["gaps"]
        if g["reviewVerdict"] == "passed"
        for ref in g["observationRefs"]
    }
    docs = {x["id"]: x for x in snapshot["evidence"]}
    draft: set[str] = set()
    review: set[str] = set()
    proposed, accepted = set(), set()
    votes = []
    for item, outcome in zip(
        record["reviews"]["scopes"], record["scopes"], strict=True
    ):
        check(
            item["scope"]["hypothesis"] == outcome["hypothesis"]
            and item["scope"]["market"] == outcome["market"],
            "Unmatched scope",
        )
        claim = item["draft"].get("proposition")
        vote = item["review"].get("proposition")
        if claim:
            projected = bool(vote and vote["accept"])
            check(
                not vote or vote["draftHash"] == bound_hash(claim),
                "Unbound local review",
            )
            check(
                outcome.get("proposition") == (claim if projected else None),
                "Incomplete local decision",
            )
            proposed.update(claim["refs"])
            if projected:
                accepted.update(claim["refs"])
            votes.append(
                {
                    "scope": outcome["hypothesis"]["id"],
                    "market": outcome["market"],
                    "draft": claim,
                    "review": vote,
                }
            )
    for step in steps.values():
        if step.get("purpose") not in (
            "research_evaluation_draft",
            "research_evaluation_review",
        ):
            continue
        packet = json.loads(step["request"]["messages"][-1]["content"])
        stage = draft if step["purpose"] == "research_evaluation_draft" else review
        if step["context"].get("inputs") != snapshot:
            continue
        for i, f in enumerate(step["context"]["available"], 1):
            x = packet["evidence"].get(f"e{i}")
            if not x:
                continue
            link = packet.get("materialIndex", {}).get(x.get("materialKey"), x)
            doc = docs[f["citation"]["evidenceId"]]
            if (
                x["quote"] == f["citation"]["quote"]
                and x["groundedStatement"] == f["statement"]
                and x["role"] == f["role"]
                and link.get("source", {}).get("url") == doc.get("url")
                and link.get("independentKeys") == f["independentKeys"]
                and link.get("source", {}).get("sourceId") == doc["sourceId"]
            ):
                stage.add(f["ref"])
    facts = []
    for f in snapshot["observations"]:
        ref = f["ref"]
        facts.append(
            {
                "ref": ref,
                "scope": f["hypothesisId"],
                "role": f["role"],
                "statement": f["statement"],
                "limits": f["limitations"],
                "source": docs[f["citation"]["evidenceId"]]["url"],
                "quote_hash": bound_hash(f["citation"]["quote"]),
                "independent": f["independentKeys"],
                "in_draft_input": ref in draft,
                "in_review_input": ref in review,
                "selected": ref in selected,
                "linked_to_passing_review": ref in passed,
                "proposed_proposition": ref in proposed,
                "accepted_proposition": ref in accepted,
            }
        )
    return {
        "verified": facts,
        "propositions": votes,
        "opportunity": record["opportunity"],
        "sufficiency": record["sufficiency"],
        "reviewed_scopes": [
            {"id": s["hypothesis"]["id"], "accepted": s["reviewAccepted"]}
            for s in record["scopes"]
        ],
        "decisions": [
            {"id": x["scope"]["hypothesis"]["id"], "review": x["review"]["reason"]}
            for x in record["reviews"]["scopes"]
        ],
        "gaps": dict(Counter(g["status"] for g in record["gaps"])),
    }


def study(directory, lock=None):
    result = load(directory / "result.json")
    db = sqlite3.connect(
        (directory / "run.db").resolve().as_uri() + "?mode=ro", uri=True
    )
    state = json.loads(
        db.execute("SELECT researchState FROM ValidationRun").fetchone()[0]
    )
    row = db.execute(
        "SELECT data FROM ResearchPlan WHERE approvedAt IS NOT NULL ORDER BY version DESC LIMIT 1"
    ).fetchone()
    plan = json.loads(row[0]) if row else None
    if lock and plan:
        path = directory.parent / "common.json"
        check(sha(path) == lock["planSha"] and load(path) == plan, "Unmatched plan")
        check(
            load(directory / "plan-control.json")["edit"]["plan"] == plan,
            "Plan edit mismatch",
        )
        caps = lock["caps"]
        check(
            state["agentControl"]["limits"]
            == {k: v for k, v in caps.items() if k != "parallelism"},
            "Limits changed",
        )
    steps = {}
    for (entry,) in db.execute("SELECT input FROM AgentStep ORDER BY createdAt"):
        item = json.loads(entry)
        for work in (
            item,
            *(c["work"] for c in item.get("request", {}).get("children", [])),
        ):
            if work.get("requestSha256"):
                steps[work["requestSha256"]] = work
    ops = [
        json.loads(raw)
        for (raw,) in db.execute(
            "SELECT result FROM ResearchMemoryOperation WHERE scope LIKE 'research-model:v1:%' ORDER BY createdAt"
        )
    ]
    check(
        all(
            "response" not in r or bound_hash(r["response"]) == r["responseSha256"]
            for r in ops
        ),
        "Unbound response",
    )
    tasks = {
        key: json.loads(raw)
        for key, raw in db.execute("SELECT id,spec FROM ResearchTask")
    }
    metered = {
        **resources(ops, steps, tasks, result),
        **load(directory / "meter.json"),
        "actions": state["agentControl"]["actionsUsed"],
    }
    check(
        all(
            metered[k] <= state["agentControl"]["limits"][cap]
            for k, cap in (
                ("actions", "actions"),
                ("models", "model_calls"),
                ("sources", "source_pages"),
            )
        ),
        "Budget exceeded",
    )
    timing = milestones(ops)
    policy = state["deliveryPolicy"]
    evaluation = trace_evaluation(db, steps)
    db.close()
    return {
        "status": result["status"],
        "error": result["error"],
        "delivered": result["report_available"],
        "approved_plan": bound_hash(plan),
        "common_plan_matched": bool(lock and plan),
        "usage": metered,
        "first": timing,
        "batches": policy.get("reviewBatches", []),
        "closures": policy["closure"],
        "coverage": (result.get("delivery") or {}).get("reviewed_probes"),
        "evaluation": evaluation,
        "requests": [
            {
                "purpose": r["purpose"],
                "sha": r["requestSha256"],
                "start": r["startedAt"],
                "finish": r.get("finishedAt"),
            }
            for r in ops
        ],
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("root", type=Path)
    parser.add_argument("output", type=Path)
    parser.add_argument("--arms", nargs="+")
    args = parser.parse_args()
    lock = load(args.root / "lock.json") if (args.root / "lock.json").exists() else None
    if lock is None and not args.arms:
        parser.error("Specify --arms for a comparison without a shared plan")
    groups = args.arms or (lock or {})["strategy"]
    result = {k: study(args.root / k, lock) for k in groups}
    if lock:
        check(
            len({r["approved_plan"] for r in result.values()}) == 1, "Unmatched plans"
        )
    with args.output.open("x", encoding="utf8") as f:
        json.dump(result, f, indent=2, ensure_ascii=False)
    for arm, m in result.items():
        u = m["usage"]
        print(
            arm,
            m["status"],
            {
                k: u[k]
                for k in (
                    "models",
                    "sources",
                    "actions",
                    "total_tokens",
                    "windows",
                    "usage_missing",
                    "unmatched_requests",
                )
            },
        )


if __name__ == "__main__":
    main()
