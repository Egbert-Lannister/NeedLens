"""Post-score comparison of the actual branches. No new calls or reading labels in the agent.

The first different receipt is an alignment marker. It is not causal attribution.
Dates, site variation and sampling can cause differences at identical requests.
"""

import argparse
import csv
import math
import sys
from collections import Counter
from itertools import zip_longest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from scripts import claim_statistics as stats
from scripts import score_public_claims as scores
from scripts.inspect_public_claims import _payload, check, load, sequence

SPEND = (
    "models",
    "prompt_tokens",
    "completion_tokens",
    "total_tokens",
    "searches",
    "pages",
    "sources",
    "windows",
    "read_chars",
    "actions",
    "embeddings",
    "wall_ms",
    "worker_cpu_ms",
    "job_cpu_ms",
    "peak_rss",
    "job_peak_commit",
    "reported_usd",
    "estimated_usd",
)
PAIRS = (("A", "B"), ("A", "C"), ("B", "C"))


def receipt(row):
    return f"{row['index']:03d}/{row['stage']}/{row['seal'][:12]}" if row else "-"


def divergence(left, right):
    """Ignore arm stamps, accounting traces and opaque parent seals."""

    def relevant(rows):
        return [r for r in rows if r["kind"] in ("model", "search", "page")]

    for b, c in zip_longest(relevant(left), relevant(right)):
        if not b or not c or b["stage"] != c["stage"]:
            cause = "different_step"
        elif b["request"] != c["request"]:
            cause = "different_request"
        elif b["kind"] == "model":
            if b["result"].get("value") == c["result"].get("value") and b["result"].get(
                "error"
            ) == c["result"].get("error"):
                continue
            cause = "same_request_model_output"
        elif b["kind"] == "search":
            if leads(b) == leads(c):
                continue
            cause = "same_request_search_output"
        else:
            if page(b) == page(c):
                continue
            cause = "same_request_page_output"
        return cause, receipt(b), receipt(c)
    return "none", "-", "-"


def leads(row):
    data = row["result"]
    return (
        data.get("error"),
        tuple(
            (x["url"], x.get("title"), x.get("snippet")) for x in data.get("leads", [])
        ),
    )


def page(row):
    data = row["result"]
    return (
        data.get("error"),
        data.get("status"),
        tuple((p["url"], p["text"]) for p in data.get("pages", [])),
    )


def ordinal(b, c):
    return next((i for i, (x, y) in enumerate(zip_longest(b, c)) if x != y), "")


def signature(f):
    return f["source"]["url"], f["source"]["body"], f["quote"], f["role"]


def verdict(answer):
    return answer.get("verdict", "invalid") if isinstance(answer, dict) else "missing"


def terminal(arm):
    trace = arm["trace"]
    draft = verdict(trace.get("draft"))
    decision = verdict(arm["answer"])
    audit = (trace["review"] or {}).get("accept")
    if decision == "missing":
        return "planning_failed" if not trace["queries"] else "delivery_failed"
    if draft != decision:
        return "role_guard" if audit is True else "review_guard"
    if not audit:
        return "abstention_despite_rejection"
    if not trace["verified"]:
        return "no_verified_observation"
    if all(r["role"] == "context" for r in trace["verified"]):
        return "only_context"
    return "directional_but_abstained" if decision == "insufficient" else "asserted"


def common_metadata(ref, case):
    return {
        "id": ref,
        "index": case["index"],
        "domain": case["domain"],
        "set": "clean"
        if case["clean_complete"]
        else "exposure"
        if case["complete"]
        else "incomplete",
        "target": case["label"],
    }


def paired_spend(ref, case, before, after):
    left, right = [case["arms"][k] for k in (before, after)]
    delta = stats.usage_change(left["usage"], right["usage"])
    unknown = [k for k in SPEND if delta[k] is None]
    excess = [k for k in SPEND if delta[k] is not None and delta[k] > 0]
    change = int(right["result"] in stats.CORRECT) - int(
        left["result"] in stats.CORRECT
    )
    return {
        **common_metadata(ref, case),
        "pair": f"{after}-{before}",
        "base": left["result"],
        "actual": right["result"],
        "correct_change": change,
        "over": "|".join(excess),
        "unknown": "|".join(unknown),
        "acceptance": "over" if excess else "unverified" if unknown else "within",
        **{k: "unknown" if delta[k] is None else delta[k] for k in SPEND},
        **{
            k: delta[k]
            for k in (
                "model_failures",
                "source_failures",
                "quarantined_previews",
                "quarantined_pages",
            )
        },
    }


def pathdiff(ref, case, branches):
    """Compare the whole query sequence and the set separately from page content."""
    b, c = [case["arms"][k] for k in "BC"]
    bt, ct = b["trace"], c["trace"]
    lb, lc = [branches[k] for k in "BC"]
    kind, r1, r2 = divergence(lb, lc)

    def queries(t):
        return [row["query"] for row in t["queries"]]

    def pages(rows):
        return [x for x in rows if x["kind"] == "page"]

    def visible_pages(rows):
        return [(x["request"]["url"], page(x)) for x in pages(rows)]

    def matched(rows):
        return {x["request"]["query"]: leads(x) for x in rows if x["kind"] == "search"}

    bq, cq = map(queries, (bt, ct))
    bs, cs = map(matched, (lb, lc))
    bi, ci = ([x["request"]["url"] for x in pages(rows)] for rows in (lb, lc))

    def first_event(rows, stage):
        return receipt(next((x for x in rows if x["stage"] == stage), None))

    qi = ordinal(bq, cq)
    pi = ordinal(bi, ci)

    def lookup(rows, kind, idx):
        if idx == "":
            return "-"
        events = [x for x in rows if x["kind"] == kind]
        return receipt(events[idx]) if idx < len(events) else "-"

    result = {
        **common_metadata(ref, case),
        "first_fork": kind,
        "first_B": r1,
        "first_C": r2,
        "initial_claim": first_event(lb, "verified"),
        "same_query_set": sorted(bq) == sorted(cq),
        "same_query_order": bq == cq,
        "first_query_diff": qi + 1 if qi != "" else "",
        "query_B": lookup(lb, "search", qi),
        "query_C": lookup(lc, "search", qi),
        "matched_query_count": len(bs.keys() & cs.keys()),
        "changed_search_results": sum(bs[x] != cs[x] for x in bs.keys() & cs.keys()),
        "same_page_order": bi == ci,
        "first_page_diff": pi + 1 if pi != "" else "",
        "page_B": lookup(lb, "page", pi),
        "page_C": lookup(lc, "page", pi),
        "same_obtained_sequence": visible_pages(lb) == visible_pages(lc),
        "same_draft": verdict(bt["draft"]) == verdict(ct["draft"]),
        "same_verdict": verdict(b["answer"]) == verdict(c["answer"]),
        "same_explanation": (b["answer"] or {}).get("explanation")
        == (c["answer"] or {}).get("explanation"),
        "proposed": ct["proposals"],
        "transfers": len(ct["links"]),
        "proposal_path": "|".join(x["detail"] for x in c["flow"]["transitions"]),
    }
    for arm, item, rows in (("B", b, lb), ("C", c, lc)):
        t = item["trace"]
        q = t["queries"]
        result.update(
            {
                f"order_{arm}": "|".join(
                    x["slot"] + ("+" if x["origin"] != "plan" else "") for x in q
                ),
                f"slot_outcome_{arm}": "|".join(
                    x["status"] for x in item["flow"]["slots"]
                ),
                f"assigned_{arm}": len(t["verified"]),
                f"directional_{arm}": sum(
                    f["role"] != "context" for f in t["verified"]
                ),
                f"adverse_{arm}": len(t["opposing"]),
                f"adverse_cited_{arm}": len(t["cited_opposing"]),
                f"draft_{arm}": verdict(t["draft"]),
                f"accepted_{arm}": (t["review"] or {}).get("accept"),
                f"terminal_{arm}": terminal(item),
                f"answer_{arm}": verdict(item["answer"]),
                f"result_{arm}": item["result"],
                f"answer_receipt_{arm}": first_event(rows, "answer"),
                f"delivery_receipt_{arm}": first_event(rows, "delivery"),
            }
        )
    for key, f in (
        ("body", lambda x: x["source"]["body"]),
        ("signed_quote", signature),
    ):
        x, y = ({f(z) for z in t["verified"]} for t in (bt, ct))
        result.update(
            {
                f"shared_{key}": len(x & y),
                f"lost_{key}": len(x - y),
                f"new_{key}": len(y - x),
            }
        )
    return result


def exact_lower(w, n, tail):
    """One-sided binomial confidence bound, small registered samples."""
    if w == 0:
        return 0.0
    low, high = 0.0, 1.0
    for _ in range(52):
        p = (low + high) / 2
        upper = sum(
            math.comb(n, i) * p**i * (1 - p) ** (n - i) for i in range(w, n + 1)
        )
        if upper < tail:
            low = p
        else:
            high = p
    return low


def paired_interval(w, l, n):
    """Conservative exact union bound on P(win) minus P(loss).

    Four one-sided limits at 0.0125 cover the difference simultaneously
    within one prespecified comparison. No independence of arms is assumed.
    """
    if not n:
        return (None, None)
    if w < 0 or l < 0 or w + l > n:
        raise ValueError("Unpaired counts")

    def bounds(k):
        return exact_lower(k, n, 0.0125), 1 - exact_lower(n - k, n, 0.0125)

    lo, hi = bounds(w)
    min_loss, max_loss = bounds(l)
    return lo - max_loss, hi - min_loss


def rate(hit, n):
    return (hit / n, *stats.wilson(hit, n)) if n else (None, None, None)


def domain_counts(group, domain, pairs):
    output = []
    for arm in "ABC":
        counts = Counter(c["arms"][arm]["result"] for c in pairs)
        n = len(pairs)
        answerable = sum(c["label"] != "insufficient" for c in pairs)
        answered = counts["correct_answer"] + counts["wrong_answer"]
        score = counts["correct_answer"] + counts["appropriate_refusal"]
        row = {
            "set": group,
            "domain": domain,
            "arm": arm,
            "n": n,
            **{k: counts[k] for k in stats.CATEGORIES},
            "answerable": answerable,
            "asserted": answered,
        }
        for key, num, den in (
            ("accuracy", score, n),
            ("false_refusal", counts["wrong_refusal"], answerable),
            ("false_assertion", counts["wrong_answer"], answered),
            ("wrong_refusal_all", counts["wrong_refusal"], n),
            ("wrong_answer_all", counts["wrong_answer"], n),
        ):
            row[key], row[key + "_low"], row[key + "_high"] = rate(num, den)
        for key in ("verified", "opposing", "cited_opposing", "links"):
            row[key] = sum(len(c["arms"][arm]["trace"][key]) for c in pairs)
        output.append(row)
    return output


def domain_pairs(group, domain, pairs):
    for base in "AB":
        changes = [
            int(row["arms"]["C"]["result"] in stats.CORRECT)
            - int(row["arms"][base]["result"] in stats.CORRECT)
            for row in pairs
        ]
        n = len(pairs)
        win, loss = changes.count(1), changes.count(-1)
        lo, hi = paired_interval(win, loss, n)
        yield {
            "set": group,
            "domain": domain,
            "pair": "C-" + base,
            "n": n,
            "wins": win,
            "losses": loss,
            "ties": changes.count(0),
            "delta": (win - loss) / n if n else None,
            "low": lo,
            "high": hi,
            "sign_test": stats.sign_test(win, loss),
            "improved": "|".join(
                str(r["index"]) for d, r in zip(changes, pairs, strict=True) if d > 0
            ),
            "regressed": "|".join(
                str(r["index"]) for d, r in zip(changes, pairs, strict=True) if d < 0
            ),
        }


def summaries(cases):
    summary, paired = [], []
    for name in ("assigned", "complete", "clean_complete"):
        eligible = [x for x in cases if name == "assigned" or x[name]]
        for domain in ["all", *sorted({x["domain"] for x in cases})]:
            rows = [x for x in eligible if domain == "all" or x["domain"] == domain]
            summary.extend(domain_counts(name, domain, rows))
            paired.extend(domain_pairs(name, domain, rows))
    return summary, paired


def contributions(ref, case, branches):
    """Map each claimed exchange to operational receipts, with no semantic credit."""
    c = case["arms"]["C"]
    rows = branches["C"]
    for link in c["trace"]["links"]:
        trigger = link["trigger"]
        events = [
            r
            for r in rows
            if r["stage"] == "allocation"
            and (r["request"].get("transfer") or {}).get("to") == link["to"]
        ]
        check(len(events) == 1, "Non-unique transfer")
        index = events[0]["index"]
        prior = rows[index - 1]
        check(
            prior["stage"] == "revise" and trigger in _payload(prior)["fresh"],
            "Missing trigger",
        )
        actual = next(
            r
            for r in rows[index + 1 :]
            if r["stage"] == "dispatch" and r["request"]["task"] == link["to"]
        )
        check(rows[actual["index"] + 1]["kind"] == "search", "No real dispatch")
        control = next(
            x for x in case["intervention"]["planning"] if x["receipt"] == prior["seal"]
        )
        yield {
            **common_metadata(ref, case),
            "trigger": trigger,
            "allocation": receipt(events[0]),
            "dispatch": receipt(actual),
            "search": receipt(rows[actual["index"] + 1]),
            "slot": link["from"]["slot"],
            "lower": link["forecast"]["value"]["low"],
            "upper_displaced": link["displaced"]["high"],
            **{"released_" + k: v for k, v in link["reserved"].items()},
            **{"used_" + k: v for k, v in link["spent"].items()},
            **{
                k: link[k]
                for k in (
                    "leads",
                    "pages",
                    "reviewed",
                    "role",
                    "in_answer_input",
                    "cited",
                    "distinct_host",
                )
            },
            "withdrawal_blocked": control["gate_changed"],
            **{
                f"term_{k}": (x or {}).get("uses_phrase_words")
                for k, x in control["results"].items()
            },
        }


def write_csv(path, records):
    if not records:
        return
    with path.open("x", encoding="utf-8", newline="") as fp:
        writer = csv.DictWriter(fp, fieldnames=list(records[0]), lineterminator="\n")
        writer.writeheader()
        for row in records:
            writer.writerow(
                {k: ("unknown" if v is None else v) for k, v in row.items()}
            )


def report(root, out):
    verified = scores.scored(root)
    check(verified == load(root / "scored/results.json"), "Changed score or receipts")
    records = sorted(verified["cases"].items(), key=lambda q: q[1]["index"])
    arms, spend, links = [], [], []
    for ref, case in records:
        directory = root / "primary" / ref
        start = sequence(directory / "common")
        branches = {k: start + sequence(directory / k) for k in "BC"}
        arms.append(pathdiff(ref, case, branches))
        spend.extend(paired_spend(ref, case, *pair) for pair in PAIRS)
        links.extend(contributions(ref, case, branches))
    groups, pairs = summaries([x for _, x in records])
    out.mkdir(parents=True, exist_ok=False)
    for name, data in (
        ("paths", arms),
        ("deltas", spend),
        ("rates", groups),
        ("pairs", pairs),
        ("exchanges", links),
    ):
        write_csv(out / (name + ".csv"), data)
    for group in ("complete", "clean"):
        rows = [
            r
            for r in arms
            if r["set"] != "incomplete" and (group == "complete" or r["set"] == "clean")
        ]
        print(
            group,
            len(rows),
            {
                field: sum(x[field] for x in rows)
                for field in (
                    "same_query_set",
                    "same_query_order",
                    "same_page_order",
                    "same_obtained_sequence",
                    "proposed",
                    "transfers",
                    "same_draft",
                    "same_verdict",
                    "same_explanation",
                )
            },
        )
    print("differences", dict(Counter(x["first_fork"] for x in arms)))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("root", type=Path)
    parser.add_argument("out", type=Path)
    args = parser.parse_args()
    report(args.root, args.out)
