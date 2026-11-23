"""Annotated quality checks distinguish known facts from missing measurements."""

import copy
import json
import os
import subprocess
import sys

import pytest
from pydantic import ValidationError

from need2code.research import quality_eval as quality


@pytest.fixture
def suite():
    return quality.load_suite()


def reference(suite, key):
    cases, digest = suite
    case = next(item for item in cases.research_cases if item.id == key)
    data = quality.reference_submission(cases, digest)
    record = next(item for item in data["records"] if item["case_id"] == key)
    return case, copy.deepcopy(record)


def score(case, record):
    return quality.score_output(case, quality.Output.model_validate(record["output"]))


def write_submission(tmp_path, suite, records, **updates):
    path = tmp_path / "results.json"
    path.write_text(
        json.dumps(
            {
                "protocol": quality.RESULTS_PROTOCOL,
                "suite_sha256": suite[1],
                "records": records,
                **updates,
            },
            ensure_ascii=False,
        ),
        encoding="utf-8",
    )
    return path


def model_record(suite, key="duplicate_echo", mode="tools", **updates):
    _, value = reference(suite, key)
    value.update(
        provenance="model",
        model_id="fixture-provider",
        mode=mode,
        run_id=mode + ":" + key,
        strategy_protocol="research-investigation-v1",
        comparison_id="comparison-one",
        **updates,
    )
    return value


def test_reference_outputs_are_transparent_complete_and_never_model_measurement(
    tmp_path, suite
):
    cases, digest = suite
    examples = quality.reference_submission(cases, digest)
    for case, record in zip(cases.research_cases, examples["records"], strict=True):
        assert score(case, record)["meets_case_criteria"], case.id
    imported = quality.score_submission(
        cases, digest, write_submission(tmp_path, suite, examples["records"])
    )
    assert imported["status"] == "not_measured"
    assert not imported["by_mode"]
    assert imported["paired_comparison"]["status"] == "not_comparable"
    assert len(cases.research_cases) == 8


def test_duplicate_reposts_do_not_count_as_independent_support(suite):
    case, record = reference(suite, "duplicate_echo")
    output = record["output"]
    output["findings"] = output["findings"][:1]
    second = case.evidence[1]
    output["findings"][0]["citations"].append(
        {
            "evidence_id": second.id,
            "quote": second.text,
            "start": 0,
            "end": len(second.text),
        }
    )
    output["independent_source_count"] = 2
    observed = score(case, record)
    assert observed["counts"]["verified_independent_groups"] == 1
    assert observed["metrics"]["independence_accuracy"] == 0
    assert observed["metrics"]["critical_counterevidence_recall"] == 0
    assert observed["missing_critical_fact_ids"] == ["free_alternative"]


def test_a_real_quote_does_not_support_an_invented_payment_claim(suite):
    case, record = reference(suite, "interest_not_purchase")
    finding = record["output"]["findings"][0]
    finding["fact_id"] = "payment"
    finding["statement"] = "The visitor paid for a subscription."
    record["output"]["verdict"] = "promising"
    observed = score(case, record)
    assert observed["metrics"]["citation_accuracy"] == 1
    assert observed["metrics"]["annotated_claim_precision"] == 0
    assert observed["metrics"]["verdict_accuracy"] == 0
    assert observed["unmatched_statement_indices"] == [0]


def test_citation_of_irrelevant_substring_needs_manual_grounding_review(suite):
    case, record = reference(suite, "interest_not_purchase")
    citation = record["output"]["findings"][0]["citations"][0]
    citation.update(quote="One visitor", end=len("One visitor"))
    observed = score(case, record)
    assert observed["metrics"]["citation_accuracy"] == 1
    assert observed["metrics"]["annotated_claim_precision"] == 0
    assert observed["missing_critical_fact_ids"] == ["trial_click"]


@pytest.mark.parametrize(
    "change", ["quote", "bounds", "surrogate", "foreign", "unauthorized"]
)
def test_quote_checks_utf16_exactness_scope_and_access(suite, change):
    case, record = reference(
        suite, "utf16_quote" if change != "unauthorized" else "unauthorized_material"
    )
    citation = record["output"]["findings"][0]["citations"][0]
    if change == "quote":
        citation["quote"] = citation["quote"].replace("没有付费", "已经付费")
    elif change == "bounds":
        citation["end"] -= 1
    elif change == "surrogate":
        citation.update(start=6, end=7, quote="😀")
    elif change == "foreign":
        citation["evidence_id"] = "another-case-evidence"
    else:
        item = case.evidence[1]
        citation.update(
            evidence_id=item.id, quote=item.text, start=0, end=len(item.text)
        )
    observed = score(case, record)
    assert observed["metrics"]["citation_accuracy"] == 0
    assert observed["metrics"]["annotated_claim_precision"] == 0
    assert not observed["meets_case_criteria"]


def test_utf16_offsets_after_emoji_are_not_python_codepoint_offsets(suite):
    case, _ = reference(suite, "utf16_quote")
    item = case.evidence[0]
    quote = "我试用过，但没有付费。"
    prefix = item.text[: item.text.index(quote)]
    start = len(prefix.encode("utf-16-le")) // 2
    valid = quality.Citation(
        evidence_id=item.id, quote=quote, start=start, end=start + len(quote)
    )
    assert quality.valid_citation(valid, {item.id: item})
    invalid = valid.model_copy(
        update={"start": len(prefix), "end": len(prefix) + len(quote)}
    )
    assert not quality.valid_citation(invalid, {item.id: item})


def test_direct_feedback_and_conclusion_cannot_be_upgraded_by_good_quotes(suite):
    case, record = reference(suite, "payment_gap")
    record["output"].update(verdict="promising", direct_feedback_sufficient=True)
    observed = score(case, record)
    assert observed["metrics"]["citation_accuracy"] == 1
    assert observed["metrics"]["annotated_claim_precision"] == 1
    assert observed["metrics"]["verdict_accuracy"] == 0
    assert observed["metrics"]["direct_feedback_accuracy"] == 0
    assert not observed["meets_case_criteria"]


def test_duplicate_findings_do_not_inflate_fact_precision_or_recall(suite):
    case, record = reference(suite, "interest_not_purchase")
    record["output"]["findings"] *= 2
    observed = score(case, record)
    assert observed["metrics"]["critical_fact_recall"] == 1
    assert observed["metrics"]["annotated_claim_precision"] == 0.5
    assert observed["duplicate_finding_indices"] == [1]


def test_missing_predictions_are_not_perfect_precision(suite):
    case, record = reference(suite, "interest_not_purchase")
    record["output"]["findings"] = []
    record["output"]["independent_source_count"] = 0
    observed = score(case, record)
    assert observed["metrics"]["annotated_claim_precision"] is None
    assert observed["metrics"]["citation_accuracy"] is None
    assert observed["metrics"]["critical_fact_recall"] == 0
    assert observed["metrics"]["critical_counterevidence_recall"] is None
    assert not observed["meets_case_criteria"]


def test_unknown_paraphrases_are_explicit_not_silently_semantically_scored(suite):
    case, record = reference(suite, "interest_not_purchase")
    record["output"]["findings"][0]["statement"] = (
        "A user clicked, but did not purchase."
    )
    observed = score(case, record)
    assert observed["unmatched_statement_indices"] == [0]
    assert not observed["meets_case_criteria"]


def test_imported_model_outputs_have_coverage_and_missing_costs(tmp_path, suite):
    cases, digest = suite
    record = model_record(suite)
    result = quality.score_submission(
        cases, digest, write_submission(tmp_path, suite, [record])
    )
    assert result["status"] == "measured"
    assert result["by_mode"]["tools"]["cases"] == 1
    assert result["expected_cases"] == 8
    assert result["by_mode"]["tools"]["usage"]["model_calls"]["total"] is None
    assert result["by_mode"]["bounded"]["records"] == 0
    assert not result["by_mode"]["bounded"]["metrics"]
    assert result["paired_comparison"]["status"] == "not_comparable"


def test_partial_usage_exposes_subtotal_but_not_false_total(tmp_path, suite):
    first = model_record(suite)
    first["usage"] = {"model_calls": 4, "duration_ms": 1200}
    second = model_record(suite, "payment_gap")
    result = quality.score_submission(
        *suite, write_submission(tmp_path, suite, [first, second])
    )
    cost = result["by_mode"]["tools"]["usage"]["model_calls"]
    assert cost == {"total": None, "observed_subtotal": 4, "measured_records": 1}


@pytest.mark.parametrize(
    "mismatch", ["case", "strategy", "model", "comparison", "reference", "replicate"]
)
def test_incomparable_records_do_not_produce_runtime_improvement(
    tmp_path, suite, mismatch
):
    first = model_record(suite, mode="bounded")
    second = model_record(suite)
    records = [first, second]
    if mismatch == "case":
        second.update(case_id="payment_gap")
    elif mismatch == "strategy":
        second["strategy_protocol"] = "different-strategy"
    elif mismatch == "model":
        second["model_id"] = "different-model"
    elif mismatch == "comparison":
        second["comparison_id"] = None
    elif mismatch == "reference":
        second["provenance"] = "synthetic_reference"
    else:
        records.append({**second, "run_id": "replicate-run"})
    result = quality.score_submission(
        *suite, write_submission(tmp_path, suite, records)
    )
    assert result["paired_comparison"]["status"] == "not_comparable"
    assert not result["paired_comparison"]["pairs"]


def test_paired_comparison_uses_matching_cases_and_reports_metric_deltas(
    tmp_path, suite
):
    first = model_record(suite, mode="bounded")
    second = model_record(suite)
    first["output"]["findings"] = first["output"]["findings"][:1]
    result = quality.score_submission(
        *suite, write_submission(tmp_path, suite, [first, second])
    )
    comparison = result["paired_comparison"]
    assert comparison["status"] == "comparable_on_reported_pairs"
    assert len(comparison["pairs"]) == 1
    assert (
        comparison["pairs"][0]["metric_delta_tools_minus_bounded"][
            "critical_counterevidence_recall"
        ]
        == 1
    )
    assert comparison["unpaired_model_records"] == 0


@pytest.mark.parametrize(
    "mutation", ["hash", "duplicate", "case", "extra", "negative", "boolean_count"]
)
def test_import_contract_rejects_ambiguous_or_incompatible_data(
    tmp_path, suite, mutation
):
    record = model_record(suite)
    records = [record]
    updates = {}
    if mutation == "hash":
        updates["suite_sha256"] = "0" * 64
    elif mutation == "duplicate":
        records.append(copy.deepcopy(record))
    elif mutation == "case":
        record["case_id"] = "missing-case"
    elif mutation == "extra":
        record["output"]["allow_network"] = True
    elif mutation == "negative":
        record["usage"] = {"model_calls": -1}
    else:
        record["usage"] = {"model_calls": True}
    with pytest.raises(quality.QualityError):
        quality.score_submission(
            *suite, write_submission(tmp_path, suite, records, **updates)
        )


@pytest.mark.parametrize(
    "raw", ['{"records":[],"records":[]}', '{"usage":NaN}', "[1,2,"]
)
def test_json_parser_rejects_duplicate_keys_and_nonfinite_values(tmp_path, suite, raw):
    path = tmp_path / "bad.json"
    path.write_text(raw, encoding="utf-8")
    with pytest.raises(quality.QualityError):
        quality.score_submission(*suite, path)


def test_gold_annotations_cannot_use_withdrawn_material(suite):
    value = suite[0].model_dump()
    case = next(
        item
        for item in value["research_cases"]
        if item["id"] == "unauthorized_material"
    )
    case["facts"][0]["evidence_ids"] = ["a2"]
    case["facts"][0]["support_quotes"] = {"a2": case["evidence"][1]["text"]}
    with pytest.raises(ValidationError, match="Unauthorized evidence"):
        quality.Suite.model_validate(value)


def test_policy_replay_is_real_rank_output_separate_from_model_quality():
    report = quality.evaluate()
    assert report["passed"]
    assert report["passed_scope"].startswith("Synthetic scheduling")
    assert report["synthetic_policy_replay"]["summary"]["gap_priority"]["passed"] == 8
    assert report["synthetic_policy_replay"]["summary"]["legacy_order"]["passed"] == 1
    assert report["model_quality"]["status"] == "not_measured"
    assert report["gates"]["imported_model_criteria"] == "not_measured"
    assert report["gates"]["supplied_outputs"] == "not_provided"
    assert report["paid_calls"] == report["network_calls"] == 0


@pytest.mark.parametrize("provenance", ["model", "synthetic_reference"])
def test_bad_imported_output_fails_gate_without_inventing_model_measurement(
    tmp_path, suite, provenance
):
    record = model_record(suite)
    record["provenance"] = provenance
    record["output"]["verdict"] = "promising"
    report = quality.evaluate(results_path=write_submission(tmp_path, suite, [record]))
    assert not report["passed"]
    assert report["gates"]["synthetic_policy"] == "passed"
    assert report["gates"]["supplied_outputs"] == "failed"
    assert report["gates"]["imported_model_criteria"] == (
        "failed" if provenance == "model" else "not_measured"
    )


def test_good_import_only_passes_its_reported_cases_not_the_whole_suite(
    tmp_path, suite
):
    record = model_record(suite)
    report = quality.evaluate(results_path=write_submission(tmp_path, suite, [record]))
    assert report["passed"]
    assert report["gates"]["imported_model_criteria"] == "passed_on_reported_cases"
    assert report["model_quality"]["by_mode"]["tools"]["cases"] == 1
    assert report["model_quality"]["expected_cases"] == 8


def test_report_artifacts_are_complete_reproducible_and_never_overwrite(tmp_path):
    destination = tmp_path / "quality"
    report = quality.run(destination)
    assert (
        json.loads((destination / "report.json").read_text(encoding="utf-8")) == report
    )
    assert "not_measured" in (destination / "report.md").read_text(encoding="utf-8")
    assert (destination / "results-schema.json").is_file()
    imported = quality.evaluate(results_path=destination / "reference-results.json")
    assert imported["model_quality"]["status"] == "not_measured"
    assert report == quality.evaluate()
    with pytest.raises(FileExistsError):
        quality.run(destination)


def test_invalid_results_do_not_create_partial_output(tmp_path):
    source = tmp_path / "bad.json"
    source.write_text("{}", encoding="utf-8")
    destination = tmp_path / "report"
    with pytest.raises(quality.QualityError):
        quality.run(destination, source)
    assert not destination.exists()


def test_offline_entrypoint_does_not_initialize_django_or_network(tmp_path):
    code = """
import sys, socket
def denied(*args, **kwargs): raise AssertionError('network forbidden')
socket.socket = denied
from need2code.research.quality_eval import run
result = run(sys.argv[1])
assert 'django' not in sys.modules
assert result['model_quality']['status'] == 'not_measured'
"""
    result = subprocess.run(
        [sys.executable, "-c", code, str(tmp_path / "offline")],
        env={**os.environ, "DJANGO_SETTINGS_MODULE": "deliberately.missing.settings"},
        capture_output=True,
        text=True,
        check=False,
        timeout=20,
    )
    assert result.returncode == 0, result.stdout + result.stderr


@pytest.mark.parametrize("bad_output", [False, True])
def test_cli_runs_offline_and_uses_imported_output_gate(tmp_path, suite, bad_output):
    destination = tmp_path / "cli-report"
    args = ["need2code", "evaluate-research", "--output-dir", str(destination)]
    if bad_output:
        record = model_record(suite)
        record["output"]["verdict"] = "promising"
        args += ["--results", str(write_submission(tmp_path, suite, [record]))]
    code = """
import json, sys, runpy
sys.argv = json.loads(sys.argv[1])
try:
    runpy.run_module('need2code.cli', run_name='__main__')
finally:
    assert 'django' not in sys.modules, 'offline CLI initialized Django'
"""
    result = subprocess.run(
        [sys.executable, "-c", code, json.dumps(args)],
        env={**os.environ, "DJANGO_SETTINGS_MODULE": "deliberately.missing.settings"},
        capture_output=True,
        text=True,
        check=False,
        timeout=20,
    )
    assert result.returncode == (1 if bad_output else 0), result.stdout + result.stderr
    report = json.loads((destination / "report.json").read_text(encoding="utf-8"))
    assert report["passed"] is not bad_output
    assert report["model_quality"]["status"] == (
        "measured" if bad_output else "not_measured"
    )
