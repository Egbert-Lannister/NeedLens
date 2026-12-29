"""Offline decision diagnostics for a fixed suite and two benchmark.report results."""

import math
from collections import Counter

from . import benchmark as b
from . import quality_eval as q

PROTOCOL = "research-decision-baseline-v1"


def _index(report, bindings):
    if report is None:
        return {}
    if (
        not isinstance(report, dict)
        or report.get("protocol") != b.REPORT_PROTOCOL
        or not isinstance(report.get("config_id"), str)
        or not isinstance(report.get("cases"), list)
    ):
        raise b.BenchmarkError("Expected a benchmark report")
    rows = {}
    for row in report["cases"]:
        if (
            not isinstance(row, dict)
            or not isinstance(row.get("case_id"), str)
            or type(row.get("recorded")) is not bool
            or not isinstance(row.get("status"), str)
            or "run_status" not in row
        ):
            raise b.BenchmarkError("Invalid benchmark case row")
        key = row["case_id"]
        if key not in bindings or key in rows:
            raise b.BenchmarkError(f"Unknown or duplicate report case {key}")
        if any(k not in row or row[k] != v for k, v in bindings[key].items()):
            raise b.BenchmarkError(f"Changed or missing case binding for {key}")
        rows[key] = row
    return rows


def _check_score(case, row):
    if row["status"] != "scored":
        if row.get("score") is not None or row.get("normalized_output") is not None:
            raise b.BenchmarkError(f"Unexpected score for unscored case {case.id}")
        return
    try:
        output = q.Output.model_validate(row.get("normalized_output"))
        expected = b.score_normalized(case, output)
        matches = b.digest(expected) == b.digest(row.get("score"))
    except (TypeError, ValueError):
        raise b.BenchmarkError(f"Invalid normalized score for {case.id}") from None
    if not matches or output.direct_feedback_sufficient is not None:
        raise b.BenchmarkError(f"Score differs from normalized output for {case.id}")


def _usage(row):
    """Use quality_runs totals only. Model already includes embedding calls."""
    usage = row.get("usage") if row["recorded"] else None
    usage = usage if isinstance(usage, dict) else {}

    def count(value):
        return value if type(value) is int and value >= 0 else None

    def bucket(kind):
        value = usage.get(kind)
        if not isinstance(value, dict):
            return {}
        calls = count(value.get("total_calls"))
        for field in ("recorded_calls", "calls_lower_bound"):
            if calls is not None and field in value and count(value[field]) != calls:
                raise b.BenchmarkError(f"Conflicting {kind} {field} and total_calls")
        for field in (
            "input_tokens",
            "output_tokens",
            "duration_ms",
            "estimated_cost_usd",
        ):
            entry = value.get(field)
            if not isinstance(entry, dict) or entry.get("total") is None:
                continue
            if "observed_subtotal" in entry and (
                type(entry["observed_subtotal"]) not in (int, float)
                or entry["observed_subtotal"] != entry["total"]
            ):
                raise b.BenchmarkError(f"Conflicting {kind} {field} subtotal")
        return value

    model, source, embedding = map(bucket, ("model", "source", "embedding"))
    for field in ("physical_attempts", "total_calls"):
        subset, overall = count(embedding.get(field)), count(model.get(field))
        if subset is not None and overall is not None and subset > overall:
            raise b.BenchmarkError(f"Embedding {field} exceeds model {field}")
    # quality_runs emits the optional bucket only when an embedding exists.
    # Incomplete or absent summaries cannot establish zero usage.
    if "embedding" not in usage and all(
        count(part.get("physical_attempts")) is not None for part in (model, source)
    ):
        embedding = {"physical_attempts": 0, "total_calls": 0, "unsettled_attempts": 0}

    def calls(part):
        if count(part.get("unsettled_attempts")) == 0:
            return count(part.get("total_calls"))
        return None

    def total(field, *parts):
        values = []
        for part in parts:
            entry = part.get(field)
            if (
                calls(part) is None
                or not isinstance(entry, dict)
                or entry.get("availability") != "recorded"
            ):
                return None
            value = entry.get("total")
            if count(value) is None and not (
                field == "estimated_cost_usd"
                and type(value) is float
                and math.isfinite(value)
                and value >= 0
            ):
                return None
            values.append(value)
        return sum(values)

    result = {}
    for name, part in (("model", model), ("source", source), ("embedding", embedding)):
        result[name + "_attempts"] = count(part.get("physical_attempts"))
        result[name + "_calls"] = calls(part)
    return {
        **result,
        "input_tokens": total("input_tokens", model),
        "output_tokens": total("output_tokens", model),
        "duration_ms": total("duration_ms", model, source),
        "estimated_cost_usd": total("estimated_cost_usd", model, source),
    }


def _resources(left, right):
    base, candidate = _usage(left), _usage(right)
    increased, unknown = [], []
    for name, value in base.items():
        if value is None or candidate[name] is None:
            unknown.append(name)
        elif candidate[name] > value:
            increased.append(name)
    return {
        "base": base,
        "candidate": candidate,
        "increased": increased,
        "unknown": unknown,
        "status": "increase_detected"
        if increased
        else "unknown"
        if unknown
        else "no_recorded_increase",
    }


def verdict_outcome(verdict, accepted):
    """Grade the conclusion separately from the evidence used to reach it."""
    if verdict is None or not accepted:
        return "unscored"
    if verdict not in accepted:
        return "wrong_refusal" if verdict == "insufficient" else "wrong_answer"
    if "insufficient" in accepted and len(accepted) > 1:
        return "ambiguous_refusal" if verdict == "insufficient" else "ambiguous_answer"
    return "justified_refusal" if verdict == "insufficient" else "correct_answer"


def _decision(row, critical, counter, accepted):
    # A failed run can contain a scored intermediate evaluation. It did not
    # deliver a decision, so it earns no recall or verdict credit.
    delivered = (
        row["recorded"]
        and b._completed(row)
        and not row.get("bundle_error")
        and row["status"] == "scored"
    )
    score = row["score"] if delivered else None
    missing = set(score["missing_critical_fact_ids"]) if score else critical
    verdict = row["normalized_output"]["verdict"] if score else None
    return {
        "run_status": row["run_status"],
        "run_error": row.get("run_error"),
        "bundle_error": row.get("bundle_error"),
        "status": row["status"],
        "delivered_and_scored": delivered,
        "normalized_verdict": verdict,
        "verdict_outcome": verdict_outcome(verdict, accepted),
        "accepted": verdict in accepted if score else None,
        "wrong_refusal": verdict == "insufficient" and verdict not in accepted
        if score
        else None,
        "critical_hits": len(critical - missing),
        "counterevidence_hits": len(counter - missing),
        "missing_critical_fact_ids": sorted(missing),
        "unmatched_or_unsupported_claims": len(score["unsupported_finding_indices"])
        if score
        else None,
        "findings": score["counts"]["findings"] if score else None,
    }


def _summary(pairs, arm, rows):
    outcomes = [p[arm] for p in pairs]
    measured = [o for o in outcomes if o["delivered_and_scored"]]
    coverage = b._coverage([rows[p["case_id"]] for p in pairs])
    must_answer = [p[arm] for p in pairs if p["accepts_insufficient"] is False]
    answered = sum(o["delivered_and_scored"] for o in must_answer)
    wrong = sum(o["wrong_refusal"] is True for o in must_answer)
    unsupported = sum(o["unmatched_or_unsupported_claims"] for o in measured)
    findings = sum(o["findings"] for o in measured)

    def recall(hits, total):
        if not measured:
            return None
        return q._ratio(sum(o[hits] for o in measured), sum(p[total] for p in pairs))

    return {
        "coverage": coverage,
        "verdict_outcomes": dict(Counter(o["verdict_outcome"] for o in outcomes)),
        "delivered_and_scored": len(measured),
        "critical_fact_recall": recall("critical_hits", "critical_facts"),
        "critical_counterevidence_recall": recall(
            "counterevidence_hits", "critical_counterevidence"
        ),
        "accepted_verdict_rate": q._ratio(
            sum(o["accepted"] for o in measured), len(pairs)
        )
        if measured
        else None,
        "required_answers": len(must_answer),
        "required_answers_scored": answered,
        "wrong_refusals": wrong,
        "wrong_refusal_rate": q._ratio(wrong, answered),
        "findings": findings,
        "unmatched_or_unsupported_claims": unsupported,
        "unmatched_or_unsupported_claim_rate": q._ratio(unsupported, findings),
    }


def compare(cases, base=None, candidate=None):
    """Use the supplied suite as denominator, even when both reports omit a case.

    Inputs are the validated results of benchmark.report. With no reports this
    only audits labels. Keep unreviewed and development evidence separate.
    """
    cases = list(cases)
    bindings = {
        c.id: {
            "split": c.question.split,
            "label_status": c.labels.status if c.labels else None,
            **b.case_hashes(c),
        }
        for c in cases
    }
    if not cases or len(bindings) != len(cases):
        raise b.BenchmarkError("Expected a nonempty suite of unique cases")
    arms = {"base": _index(base, bindings), "candidate": _index(candidate, bindings)}
    groups: dict[str, list[dict]] = {
        f"{status}:{split}": []
        for status in ("draft", "reviewed")
        for split in ("development", "holdout")
    }
    pairs = []
    for case in cases:
        labels = case.labels
        accepted = set(labels.accepted_verdicts) if labels else set()
        facts = labels.facts if labels else []
        critical = {f.id for f in facts if f.critical}
        counter = {f.id for f in facts if f.critical and f.role == "oppose"}
        status = "unlabeled"
        if labels:
            status = "reviewed" if labels.status == "reviewed" else "draft"
        pair = {
            "case_id": case.id,
            **bindings[case.id],
            "accepts_insufficient": "insufficient" in accepted if labels else None,
            "critical_facts": len(critical),
            "critical_counterevidence": len(counter),
        }
        for arm, rows in arms.items():
            row = rows.setdefault(
                case.id,
                {"recorded": False, "run_status": "missing", "status": "missing_run"},
            )
            _check_score(case, row)
            pair[arm] = _decision(row, critical, counter, accepted)
        pair["resources"] = _resources(
            arms["base"][case.id], arms["candidate"][case.id]
        )
        before, after = pair["base"], pair["candidate"]
        lost = set(after["missing_critical_fact_ids"]).difference(
            before["missing_critical_fact_ids"]
        )
        pair["lost_critical_fact_ids"] = sorted(lost)
        pair["lost_counterevidence_ids"] = sorted(lost & counter)
        pair["lost_delivery"] = (
            before["delivered_and_scored"] and not after["delivered_and_scored"]
        )
        pair["lost_accepted_verdict"] = (
            before["accepted"] is True and not after["accepted"]
        )
        pairs.append(pair)
        groups.setdefault(f"{status}:{case.question.split}", []).append(pair)

    def summarize(items):
        labeled = sum(p["accepts_insufficient"] is not None for p in items)
        hits = sum(p["accepts_insufficient"] is True for p in items)
        return {
            "expected": len(items),
            "critical_facts": sum(p["critical_facts"] for p in items),
            "critical_counterevidence": sum(
                p["critical_counterevidence"] for p in items
            ),
            "cases_with_losses": {
                key: sum(bool(p[key]) for p in items)
                for key in (
                    "lost_delivery",
                    "lost_accepted_verdict",
                    "lost_critical_fact_ids",
                    "lost_counterevidence_ids",
                )
            },
            "cases_with_resource_increases": sum(
                bool(p["resources"]["increased"]) for p in items
            ),
            "cases_with_unknown_resources": sum(
                bool(p["resources"]["unknown"]) for p in items
            ),
            "constant_insufficient": {
                "hits": hits,
                "labeled_cases": labeled,
                "hit_rate": q._ratio(hits, labeled),
                "always_accepted": hits == labeled if labeled else None,
            },
            **{arm: _summary(items, arm, rows) for arm, rows in arms.items()},
        }

    return {
        "protocol": PROTOCOL,
        "base_config": base["config_id"] if base else None,
        "candidate_config": candidate["config_id"] if candidate else None,
        "expected": len(cases),
        "groups": {key: summarize(items) for key, items in groups.items()},
        "per_case": pairs,
        "limitations": [
            "Only reviewed holdout labels can support a quality comparison. Direct feedback is unmeasured.",
            "Recall pools required facts across all expected cases. Missing deliveries earn no credit. Without scored deliveries rates are unknown.",
            "The benchmark maps unknown to insufficient. Wrong refusals use this normalized verdict.",
            "An accepted response is ambiguous when the label permits both answering and abstaining. Outcomes grade verdicts only. Check exact critical evidence, counterevidence and unsupported findings separately.",
            "Unsupported findings include unmapped claims. They require review and do not establish fabrication.",
            "Usage totals include embeddings in model calls. Duration sums call times. Even complete totals cannot establish identical models, approved limits, infrastructure or end-to-end quality.",
        ],
    }
