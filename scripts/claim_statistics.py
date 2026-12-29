"""Descriptive study statistics. No judge model, imputation or independent-run assumption."""

import math
from collections import Counter

ARMS = ("A", "B", "C")
COUNTS = (
    "models",
    "searches",
    "pages",
    "sources",
    "actions",
    "windows",
    "read_chars",
    "embeddings",
    "model_failures",
    "source_failures",
    "quarantined_previews",
    "quarantined_pages",
    "prompt_tokens",
    "completion_tokens",
    "total_tokens",
    "cached_tokens",
    "reasoning_tokens",
    "reported_usd",
    "estimated_usd",
    "wall_ms",
    "worker_cpu_ms",
    "job_cpu_ms",
)
PEAKS = ("peak_rss", "job_peak_commit")
RESOURCES = COUNTS + PEAKS
LABELS = {
    "Supported": "supported",
    "Refuted": "refuted",
    "Not Enough Evidence": "insufficient",
    "Conflicting Evidence/Cherrypicking": "mixed",
}
CORRECT = {"correct_answer", "appropriate_refusal"}
CATEGORIES = (
    "correct_answer",
    "wrong_answer",
    "appropriate_refusal",
    "wrong_refusal",
    "missing",
)


def classify(label, answer):
    expected = LABELS[label]
    if answer is None:
        return "missing"
    actual = answer["verdict"]
    if actual not in LABELS.values():
        raise ValueError("Invalid delivered verdict")
    if actual == "insufficient":
        return "appropriate_refusal" if actual == expected else "wrong_refusal"
    return "correct_answer" if actual == expected else "wrong_answer"


def wilson(count, n):
    if not n:
        return None
    z = 1.959963984540054
    p = count / n
    adjust = 1 + z * z / n
    mid = (p + z * z / (2 * n)) / adjust
    half = z * math.sqrt((p * (1 - p) + z * z / (4 * n)) / n) / adjust
    return [max(0, mid - half), min(1, mid + half)]


def sign_test(wins, losses):
    n = wins + losses
    if not n:
        return None
    prob = sum(math.comb(n, i) for i in range(1 + min(wins, losses))) / (2**n)
    return min(1.0, 2 * prob)


def resources(entries):
    result = {}
    for k in RESOURCES:
        seen = [u[k] for u in entries if u.get(k) is not None]
        aggregate = max if k in PEAKS else sum
        result[k] = aggregate(seen) if entries and len(seen) == len(entries) else None
        if entries and len(seen) != len(entries):
            result[k + "_missing_segments"] = len(entries) - len(seen)
            partial = [u[k + "_known"] for u in entries if k + "_known" in u]
            if seen or partial:
                result[k + "_subtotal"] = aggregate(seen + partial)
    return result


def usage_change(before, after):
    delta = {}
    for k in RESOURCES:
        a, b = before.get(k), after.get(k)
        delta[k] = None if None in (a, b) else b - a
    return delta


def compare(rows, first, second):
    wins, losses = [], []
    deltas = {}
    for i, r in rows.items():
        a, b = r["arms"][first], r["arms"][second]
        x, y = a["result"] in CORRECT, b["result"] in CORRECT
        if x and not y:
            losses.append(i)
        if y and not x:
            wins.append(i)
        deltas[i] = usage_change(a["usage"], b["usage"])
    return {
        "n": len(rows),
        "wins": wins,
        "losses": losses,
        "ties": len(rows) - len(wins) - len(losses),
        "delta": (len(wins) - len(losses)) / len(rows) if rows else None,
        "p": sign_test(len(wins), len(losses)),
        "usage": {
            k: dict(
                Counter(
                    "unknown"
                    if x[k] is None
                    else "more"
                    if x[k] > 0
                    else "less"
                    if x[k] < 0
                    else "same"
                    for x in deltas.values()
                )
            )
            for k in RESOURCES
        },
    }


def measure(rows):
    info = {"n": len(rows), "arms": {}}
    for k in ARMS:
        arms = [r["arms"][k] for r in rows.values()]
        counts = Counter(a["result"] for a in arms)
        correct = sum(counts[x] for x in CORRECT)
        n = len(arms)
        info["arms"][k] = {
            "counts": {label: counts[label] for label in CATEGORIES},
            "score": correct / n if n else None,
            "correct": correct,
            "wilson_95": wilson(correct, n),
            "usage": resources([a["usage"] for a in arms]),
        }
    info["comparison"] = {
        b + "-" + a: compare(rows, a, b)
        for a, b in (("A", "C"), ("B", "C"), ("A", "B"))
    }
    return info


def summarize(items):
    answer = {}
    for sample in ("assigned", "complete", "clean_complete"):
        rows = {i: r for i, r in items.items() if sample == "assigned" or r[sample]}
        answer[sample] = measure(rows)
        answer[sample]["domains"] = {
            d: measure({i: r for i, r in rows.items() if r["domain"] == d})
            for d in sorted({r["domain"] for r in items.values()})
        }
    return answer
