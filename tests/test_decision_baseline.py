"""Full-denominator comparisons using the existing frozen benchmark scorer."""

import json

import pytest
from test_research_benchmark import (
    bound_judgment,
    build,
    bundle_for,
    labeled,
    run_record,
)

from need2code.research import benchmark as b
from need2code.research import decision_baseline as baseline


def case(key, *, split="holdout", status="reviewed"):
    data = labeled(build()[0], status or "draft_model").model_dump()
    data["id"] = data["question"]["id"] = key
    data["question"]["split"] = split
    if not status:
        data["labels"] = None
    else:
        data["labels"]["accepted_verdicts"] = ["mixed"]
    return b.BenchmarkCase.model_validate(data)


def report(*cases, verdict="mixed", counter=True, status="completed"):
    records, judgments = [], {}
    for item in cases:
        bundle = bundle_for(
            item,
            [
                ("Backlog pain", "d001:0", "900 unread articles"),
                ("Refuses to pay", "d001:1", "I would never pay for this"),
            ],
            opportunity=verdict,
        )
        record = run_record(item, bundle, status=status)
        judgments[item.id] = bound_judgment(
            item, record, {"o0": "backlog_pain", "o1": "no_pay" if counter else None}
        )
        records.append(record)
    return b.report(cases, records, judgments, config_id="v1")


def test_fixed_denominator_includes_missing_from_both_and_failed_scored_runs():
    a, b_case, c, d = map(case, "abcd")
    base = report(b_case, a)
    candidate = report(a, c)
    candidate["cases"][1] = report(c, status="failed")["cases"][0]
    result = baseline.compare([a, b_case, c, d], base, candidate)
    group = result["groups"]["reviewed:holdout"]
    assert group["expected"] == 4 and group["critical_facts"] == 8
    assert group["base"]["accepted_verdict_rate"] == 0.5
    assert group["candidate"]["critical_fact_recall"] == 0.25
    assert group["candidate"]["critical_counterevidence_recall"] == 0.25
    assert group["candidate"]["coverage"]["missing"] == 2
    assert group["candidate"]["coverage"]["failed"] == 1
    assert group["candidate"]["coverage"]["scored"] == 2
    assert group["candidate"]["delivered_and_scored"] == 1
    assert group["candidate"]["required_answers_scored"] == 1
    assert [p["case_id"] for p in result["per_case"]] == list("abcd")
    assert result["per_case"][2]["candidate"]["run_status"] == "failed"
    assert result["per_case"][3]["base"]["wrong_refusal"] is None
    assert result["per_case"][1]["lost_delivery"]
    assert group["candidate"]["verdict_outcomes"] == {
        "correct_answer": 1,
        "unscored": 3,
    }
    assert group["cases_with_unknown_resources"] == 4
    json.dumps(result, allow_nan=False)


@pytest.mark.parametrize(
    ("accepted", "verdict", "outcome"),
    [
        (["mixed"], "mixed", "correct_answer"),
        (["mixed"], "promising", "wrong_answer"),
        (["insufficient"], "unknown", "justified_refusal"),
        (["mixed"], "unknown", "wrong_refusal"),
        (["mixed", "insufficient"], "unknown", "ambiguous_refusal"),
        (["mixed", "insufficient"], "mixed", "ambiguous_answer"),
        (["mixed", "insufficient"], "unpromising", "wrong_answer"),
    ],
)
def test_verdict_outcomes_are_distinct_from_evidence_recall(accepted, verdict, outcome):
    data = case("a").model_dump()
    data["labels"]["accepted_verdicts"] = accepted
    a = b.BenchmarkCase.model_validate(data)
    result = baseline.compare([a], report(a, verdict=verdict, counter=False))
    group = result["groups"]["reviewed:holdout"]
    assert group["base"]["verdict_outcomes"] == {outcome: 1}
    assert group["base"]["critical_counterevidence_recall"] == 0
    assert group["candidate"]["verdict_outcomes"] == {"unscored": 1}


def test_opposite_changes_at_equal_recall_still_expose_per_case_losses():
    a, other = case("a"), case("other")
    before, after = report(a, other), report(a, other)
    before["cases"][1] = report(other, counter=False)["cases"][0]
    after["cases"][0] = report(a, counter=False, verdict="unknown")["cases"][0]
    result = baseline.compare([a, other], before, after)
    group = result["groups"]["reviewed:holdout"]
    assert (
        group["base"]["critical_fact_recall"]
        == group["candidate"]["critical_fact_recall"]
    )
    assert group["cases_with_losses"]["lost_counterevidence_ids"] == 1
    assert result["per_case"][0]["lost_counterevidence_ids"] == ["no_pay"]
    assert result["per_case"][0]["lost_accepted_verdict"]
    assert not result["per_case"][0]["lost_delivery"]


@pytest.mark.parametrize("malformed", [[], None, {}, {"recorded": "true"}])
def test_invalid_report_rows_fail_closed(malformed):
    a = case("a")
    altered = report(a)
    altered["cases"] = [malformed]
    with pytest.raises(b.BenchmarkError, match="case row"):
        baseline.compare([a], altered)


def test_normalized_refusal_and_unmatched_claims_preserve_distinct_denominators():
    a, other = case("a"), case("other")
    base = report(a, verdict="unknown", counter=False)
    result = baseline.compare([a, other], base, report(a))
    group = result["groups"]["reviewed:holdout"]
    assert group["base"]["critical_fact_recall"] == 0.25
    assert group["base"]["critical_counterevidence_recall"] == 0
    assert group["base"]["accepted_verdict_rate"] == 0
    assert group["base"]["unmatched_or_unsupported_claim_rate"] == 0.5
    assert group["base"]["wrong_refusals"] == 1
    assert group["base"]["required_answers"] == 2
    assert group["base"]["wrong_refusal_rate"] == 1
    assert group["candidate"]["wrong_refusal_rate"] == 0
    assert result["per_case"][0]["base"]["missing_critical_fact_ids"] == ["no_pay"]


def test_label_only_audit_never_credits_a_model_or_combines_label_strata():
    draft = labeled(build()[0], status="draft_model")
    dev = case("dev", split="development")
    unlabeled = case("unlabeled", status=None)
    groups = baseline.compare([draft, dev, unlabeled])["groups"]
    assert groups["draft:development"]["constant_insufficient"]["always_accepted"]
    assert groups["reviewed:development"]["constant_insufficient"]["hit_rate"] == 0
    assert groups["unlabeled:holdout"]["constant_insufficient"]["hit_rate"] is None
    assert groups["reviewed:holdout"]["expected"] == 0
    for row in groups.values():
        assert row["base"]["critical_fact_recall"] is None
        assert row["candidate"]["accepted_verdict_rate"] is None
        assert row["candidate"]["wrong_refusal_rate"] is None


@pytest.mark.parametrize(
    "field",
    ["labels_sha256", "pool_sha256", "question_sha256", "split", "label_status"],
)
def test_reports_must_match_the_frozen_suite(field):
    a = case("a")
    base = report(a)
    base["cases"][0][field] = "changed"
    with pytest.raises(b.BenchmarkError, match="binding"):
        baseline.compare([a], base)


def test_unknown_or_duplicate_ids_are_never_silently_dropped():
    a = case("a")
    base = report(a)
    with pytest.raises(b.BenchmarkError, match="unique"):
        baseline.compare([a, a], base)
    with pytest.raises(b.BenchmarkError, match="Unknown"):
        baseline.compare([case("b")], base)
    base["cases"] *= 2
    with pytest.raises(b.BenchmarkError, match="duplicate"):
        baseline.compare([a], base)


@pytest.mark.parametrize("run_status", ["completed", "failed"])
def test_stale_scores_never_survive_an_empty_normalized_output(run_status):
    a = case("a")
    base = report(a, status=run_status)
    base["cases"][0]["normalized_output"]["findings"] = []
    with pytest.raises(b.BenchmarkError, match="normalized output"):
        baseline.compare([a], base)


def test_recomputed_scores_check_quotations_and_validate_normalized_types():
    a = case("a")
    altered = report(a)
    output = altered["cases"][0]["normalized_output"]
    output["findings"][0]["citations"][0]["quote"] = "invented"
    with pytest.raises(b.BenchmarkError, match="normalized output"):
        baseline.compare([a], candidate=altered)
    output["independent_source_count"] = "two"
    with pytest.raises(b.BenchmarkError, match="Invalid normalized"):
        baseline.compare([a], candidate=altered)


def test_unused_pool_evidence_is_not_counted_against_scoring_limit():
    data = case("a").model_dump()
    evidence = data["documents"][0]["evidence"]
    evidence.extend(
        {
            **evidence[1],
            "id": f"unused-{i}",
            "raw": {**evidence[1]["raw"], "url": f"https://example.invalid/{i}"},
        }
        for i in range(65)
    )
    a = b.BenchmarkCase.model_validate(data)
    result = baseline.compare([a], report(a))
    assert result["per_case"][0]["base"]["critical_hits"] == 2


def usage_bucket(calls, cost):
    values = {
        "input_tokens": calls * 100,
        "output_tokens": calls * 10,
        "duration_ms": calls * 20,
        "estimated_cost_usd": cost,
    }
    return {
        "physical_attempts": calls,
        "recorded_calls": calls,
        "total_calls": calls,
        "calls_lower_bound": calls,
        "unsettled_attempts": 0,
        **{
            key: {
                "total": amount,
                "observed_subtotal": amount,
                "availability": "recorded",
            }
            for key, amount in values.items()
        },
    }


def compare_usage(before, after):
    a = case("a")
    base, candidate = report(a), report(a)
    base["cases"][0]["usage"] = before
    candidate["cases"][0]["usage"] = after
    return baseline.compare([a], base, candidate)["per_case"][0]["resources"]


def test_embedding_counts_have_their_own_gate_without_inflating_model_totals():
    before = {"model": usage_bucket(4, 1.0), "source": usage_bucket(1, 0.25)}
    after = {**before, "embedding": usage_bucket(1, 0.5)}
    resources = compare_usage(before, after)
    assert resources["status"] == "increase_detected"
    assert resources["increased"] == ["embedding_attempts", "embedding_calls"]
    assert resources["unknown"] == []
    assert resources["base"]["embedding_calls"] == 0
    assert resources["candidate"]["input_tokens"] == 400
    assert resources["candidate"]["estimated_cost_usd"] == 1.25
    assert resources["candidate"]["duration_ms"] == 100
    assert compare_usage(after, before)["status"] == "no_recorded_increase"


def test_unsettled_attempts_partial_costs_and_missing_runs_are_not_zero():
    before = {"model": usage_bucket(3, 1), "source": usage_bucket(1, 0)}
    after = {"model": usage_bucket(3, 1), "source": usage_bucket(1, 0)}
    after["model"]["unsettled_attempts"] = 1
    after["model"]["physical_attempts"] = 4
    resources = compare_usage(before, after)
    assert resources["increased"] == ["model_attempts"]
    assert {"model_calls", "input_tokens", "output_tokens"} <= set(resources["unknown"])
    assert resources["candidate"]["estimated_cost_usd"] is None
    before["model"]["estimated_cost_usd"]["availability"] = "unknown"
    resources = compare_usage(before, before)
    assert resources["unknown"] == ["estimated_cost_usd"]
    assert resources["status"] == "unknown"
    for missing in (None, {}, {"model_calls": 3}):
        resources = compare_usage(before, missing)
        assert set(resources["unknown"]) == set(resources["candidate"])


def test_more_source_calls_or_tokens_cannot_be_offset_by_decreased_cost():
    before = {"model": usage_bucket(4, 3), "source": usage_bucket(1, 0)}
    after = {"model": usage_bucket(3, 2), "source": usage_bucket(2, 0)}
    after["model"]["output_tokens"]["total"] = 99
    after["model"]["output_tokens"]["observed_subtotal"] = 99
    resources = compare_usage(before, after)
    assert resources["increased"] == [
        "source_attempts",
        "source_calls",
        "output_tokens",
    ]


@pytest.mark.parametrize("field", ["recorded_calls", "calls_lower_bound"])
def test_conflicting_reported_call_counts_are_rejected(field):
    usage = {"model": usage_bucket(2, 1), "source": usage_bucket(1, 0)}
    usage["model"][field] = 3
    with pytest.raises(b.BenchmarkError, match=field):
        compare_usage(usage, usage)


@pytest.mark.parametrize("kind", ["model", "source", "embedding"])
def test_conflicting_measurement_subtotals_are_rejected(kind):
    usage = {
        "model": usage_bucket(2, 1),
        "source": usage_bucket(1, 0),
        "embedding": usage_bucket(1, 0),
    }
    usage[kind]["estimated_cost_usd"]["observed_subtotal"] = 3.5
    with pytest.raises(b.BenchmarkError, match="subtotal"):
        compare_usage(usage, usage)


def test_embedding_attempts_must_be_a_subset_of_model_attempts():
    usage = {
        "model": usage_bucket(2, 1),
        "source": usage_bucket(1, 0),
        "embedding": usage_bucket(1, 0),
    }
    usage["embedding"]["physical_attempts"] = 3
    with pytest.raises(b.BenchmarkError, match="Embedding physical_attempts"):
        compare_usage(usage, usage)
