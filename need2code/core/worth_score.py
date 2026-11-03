"""Deterministic port of the legacy evidence-count policy (not a research verdict)."""

import math

SIGNALS = (
    "survey_responses",
    "public_comments",
    "search_signals",
    "extracted_pages",
    "github_records",
    "alternatives",
)


def demand_strength(demand, counts):
    direct = sum(
        counts[key] for key in ("survey_responses", "public_comments", "github_records")
    )
    if not any(counts[key] for key in SIGNALS):
        return "low"
    if (
        direct < 5
        and counts["alternatives"] < 2
        and counts["extracted_pages"] < 3
        and demand in ("high", "medium_high")
    ):
        return "medium"
    return demand


def compute(counts, demand="medium", decision=None):
    signals = sum(counts[key] > 0 for key in SIGNALS)
    direct = sum(
        counts[key] for key in ("survey_responses", "public_comments", "github_records")
    )
    single = (
        counts["github_repos"] == 1 and signals == 1 and counts["survey_responses"] == 0
    )
    decision = decision or (
        "COLLECT_MORE_EVIDENCE"
        if signals < 2 or single or demand == "low"
        else "BUILD"
        if demand == "high"
        else "WAIT"
    )
    coverage = math.floor(signals / 6 * 35 + 0.5)
    volume = (
        0
        if direct <= 0
        else 6
        if direct < 5
        else 12
        if direct < 20
        else 18
        if direct < 50
        else 25
    )
    demand_points = {"low": 5, "medium": 12, "medium_high": 18, "high": 25}.get(
        demand, 5
    )
    corroboration, notes = 0, []
    if counts["github_repos"] >= 2 and counts["github_records"] > 0:
        corroboration += 8
        notes.append("multi-repo GitHub")
    if counts["alternatives"] >= 2:
        corroboration += 5
        notes.append("alternatives≥2")
    elif counts["alternatives"] == 1:
        corroboration += 2
        notes.append("one alternative signal")
    if counts["survey_responses"] > 0 and counts["github_records"] > 0:
        corroboration += 2
        notes.append("survey+github")
    penalties = [
        (signals == 0, 20, "empty evidence"),
        (single, 12, "single-repo-only"),
        (counts["alternatives"] == 0 and signals > 0, 4, "no workarounds detected"),
        (decision == "COLLECT_MORE_EVIDENCE", 8, "policy: collect more evidence"),
    ]
    penalty = min(40, sum(points for applies, points, _ in penalties if applies))
    breakdown = [
        {
            "key": "coverage",
            "points": coverage,
            "max": 35,
            "note": f"{signals}/6 independent signal types present",
        },
        {
            "key": "volume",
            "points": volume,
            "max": 25,
            "note": f"{direct} direct survey/comment/issue records",
        },
        {
            "key": "demand",
            "points": demand_points,
            "max": 25,
            "note": f"Clamped demand strength: {demand}",
        },
        {
            "key": "corroboration",
            "points": corroboration,
            "max": 15,
            "note": ", ".join(notes) or "no cross-signal corroboration yet",
        },
        {
            "key": "penalties",
            "points": -penalty,
            "max": 0,
            "note": ", ".join(note for applies, _, note in penalties if applies)
            or "none",
        },
    ]
    score = max(
        0, min(100, coverage + volume + demand_points + corroboration - penalty)
    )
    caps = []
    if signals == 0:
        caps.append("empty_evidence_cap_25")
        score = min(score, 25)
    elif single and score > 55:
        caps.append("single_repo_cap_55")
        score = 55
    grade = (
        "STRONG_GO"
        if score >= 75
        else "WEAK_GO"
        if score >= 55
        else "WAIT"
        if score >= 35
        else "NO_GO"
    )
    if decision == "COLLECT_MORE_EVIDENCE" and grade in ("STRONG_GO", "WEAK_GO"):
        caps.append("collect_more_blocks_go")
        grade = "WAIT"
        if score > 54:
            caps.append("collect_more_score_cap_54")
            score = 54
    descriptions = {
        "STRONG_GO": "strong go for a narrow MVP, subject to reviewing risks.",
        "WEAK_GO": "cautious go; keep scope tight and validate remaining gaps.",
        "WAIT": "wait; collect more independent evidence before building.",
        "NO_GO": "do not build yet; evidence is empty or too weak.",
    }
    return {
        "score": score,
        "grade": grade,
        "caps_applied": caps,
        "breakdown": breakdown,
        "one_liner": f"Worth score {score}/100 — {descriptions[grade]}",
        "decision": decision,
    }
