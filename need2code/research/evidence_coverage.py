"""Read-only coverage of the requirements in one saved evaluation."""


def evidence_coverage(evaluation):
    """Count reviewed answers across all hypothesis and market combinations.

    The compiled gap status includes the scope review. Proposals, observed
    source counts and opportunity labels cannot establish an answer.
    """
    gaps = evaluation.get("gaps") if isinstance(evaluation, dict) else None
    if not isinstance(gaps, list) or not gaps:
        return None

    seen = set()
    answered = 0
    for gap in gaps:
        if not isinstance(gap, dict):
            return None
        key = gap.get("id")
        if not isinstance(key, str) or not key or key in seen:
            return None
        seen.add(key)
        status, verdict = gap.get("status"), gap.get("reviewVerdict")
        if status not in ("open", "answered", "user_required") or verdict not in (
            "passed",
            "rejected",
            "uncertain",
        ):
            return None
        if status == "answered" and verdict == "passed":
            answered += 1

    total = len(gaps)
    # Up to 672 requirements. Keep a single missing answer visible below 100%.
    return {
        "answered": answered,
        "total": total,
        "score": round(100 * answered / total, 1),
    }
