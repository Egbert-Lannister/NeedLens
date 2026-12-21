"""Post-hoc audit must never become a general response-repair mechanism."""

import copy
import json

import pytest

from scripts import audit_judge_markdown_quotes as audit
from scripts import judge_live_product_comparison as primary


def manifest():
    return {
        "protocol": primary.PROTOCOL,
        "experiment_id": "six-case-test",
        "tasks": [
            {"case_id": f"case-{i}", "objective": "Assess a product."} for i in range(6)
        ],
        "judge": {
            "model": primary.MODEL,
            "orders": ["AB", "BA"],
            "dimensions": primary.DIMENSIONS,
        },
    }


def attempt(
    order, *, excerpt="Strong evidence supports a limited trial.", bad_score=False
):
    payload = {
        "reports": {
            label: {
                "final_report_present": arm == "codex",
                "report_markdown": "Strong **evidence** supports a limited trial."
                if arm == "codex"
                else "",
                "source_urls": [],
            }
            for label, arm in order.items()
        },
        "source_snapshots": [],
    }
    value = {
        "reports": {
            label: {
                "dimensions": {
                    name: {
                        "score": (5 if bad_score else 3) if arm == "codex" else 0,
                        "reason": "Limited evidence."
                        if arm == "codex"
                        else "No report.",
                        "report_excerpt": excerpt if arm == "codex" else "",
                    }
                    for name in primary.DIMENSIONS
                },
                "source_verification": {
                    "status": "unverifiable",
                    "reason": "No source bodies were supplied.",
                },
                "uncertainties": ["Unverified market size."],
            }
            for label, arm in order.items()
        },
        "preference": next(label for label, arm in order.items() if arm == "codex"),
        "preference_reason": "Only one final report was delivered.",
        "uncertainty": "The report's claims are not independently verified.",
    }
    request = {
        "messages": [
            {"role": "system", "content": "Synthetic test"},
            {"role": "user", "content": json.dumps(payload)},
        ]
    }
    saved = {
        "status": "failed",
        "order": order,
        "payload_sha256": primary.digest(payload),
        "request_sha256": primary.digest(request),
        "request": request,
        "raw_response": {
            "choices": [
                {"finish_reason": "stop", "message": {"content": json.dumps(value)}}
            ]
        },
    }
    return saved, payload


def write_fixture(path, *, missing_last=False):
    path.mkdir()
    registered = manifest()
    primary.write_json(path / "manifest.json", registered)
    for task in registered["tasks"]:
        directory = path / task["case_id"]
        directory.mkdir()
        primary.write_json(
            directory / "inputs.json",
            {"need2code": {"delivered": False}, "codex": {"delivered": True}},
        )
        for index, order in enumerate(
            primary.case_orders(registered, task["case_id"]), 1
        ):
            if missing_last and task["case_id"] == "case-5" and index == 2:
                continue
            saved, payload = attempt(order)
            primary.write_json(directory / f"judge-{index}.json", saved)
            primary.write_json(directory / f"payload-{index}.json", payload)
    return registered


def test_bold_only_normalization_uses_copies_and_preserves_other_fields():
    saved, payload = attempt({"A": "need2code", "B": "codex"})
    before = copy.deepcopy((saved, payload))
    result = audit.validate_attempt(saved, payload)
    assert result["strict_status"] == "invalid"
    assert result["sensitivity_status"] == "only_bold_markers_resolved"
    assert (saved, payload) == before
    normalized = result["normalized_copy"]
    primary.validate_judgment(normalized["judgment"], normalized["payload"])
    original_value = primary.parse_json(
        saved["raw_response"]["choices"][0]["message"]["content"]
    )
    assert normalized["judgment"] == original_value  # the quotes already omitted **
    assert (
        normalized["payload"]["reports"]["B"]["report_markdown"]
        == "Strong evidence supports a limited trial."
    )
    assert len(result["quote_differences"]) == 6


@pytest.mark.parametrize(
    "excerpt,bad_score",
    [
        ("Strong new evidence supports a limited trial.", False),
        ("Strong evidence  supports a limited trial.", False),
        ("Strong evidence supports a limited trial.", True),
    ],
)
def test_no_word_whitespace_or_score_repair(excerpt, bad_score):
    saved, payload = attempt(
        {"A": "need2code", "B": "codex"}, excerpt=excerpt, bad_score=bad_score
    )
    result = audit.validate_attempt(saved, payload)
    assert result["sensitivity_status"] == "still_invalid"
    assert "judgment" not in result


def test_strict_success_is_not_rewritten():
    saved, payload = attempt(
        {"A": "codex", "B": "need2code"},
        excerpt="Strong **evidence** supports a limited trial.",
    )
    saved["status"] = "valid"
    result = audit.validate_attempt(saved, payload)
    assert result["strict_status"] == "valid"
    assert result["sensitivity_status"] == "strict_valid"
    assert result["normalized_copy"] is None
    assert (
        "**"
        in result["judgment"]["reports"]["A"]["dimensions"]["coverage"][
            "report_excerpt"
        ]
    )


def test_binding_and_finish_reason_failures_cannot_be_repaired():
    saved, payload = attempt({"A": "codex", "B": "need2code"})
    changed = copy.deepcopy(payload)
    changed["reports"]["A"]["report_markdown"] += " Extra words."
    assert (
        audit.validate_attempt(saved, changed)["sensitivity_status"] == "still_invalid"
    )
    saved["raw_response"]["choices"][0]["finish_reason"] = "length"
    assert (
        audit.validate_attempt(saved, payload)["sensitivity_status"] == "still_invalid"
    )
    saved["status"] = "started"
    assert audit.validate_attempt(saved, payload)["sensitivity_status"] == "pending"


def test_six_case_fixed_denominator_original_bytes_unchanged_and_no_calls(
    tmp_path, monkeypatch
):
    root = tmp_path / "primary"
    write_fixture(root)
    originals = {p: p.read_bytes() for p in root.rglob("*.json")}
    monkeypatch.setattr(
        primary,
        "judge_once",
        lambda *args, **kwargs: pytest.fail("Audit must not call a model"),
    )
    report = audit.run_audit(root, tmp_path / "exploratory")
    assert report["analysis_notice"]["preregistered"] is False
    assert "AFTER" in audit.__doc__
    assert report["expected_cases"] == 6 and report["expected_attempt_slots"] == 12
    assert report["attempt_counts"] == {"only_bold_markers_resolved": 12}
    assert (
        report["strict_revalidation_aggregate"]["codex"]["delivery_adjusted_mean"]
        is None
    )
    exploratory = report["exploratory_bold_only_aggregate"]
    assert exploratory["need2code"]["delivery_adjusted_mean"] == 0
    assert exploratory["codex"]["delivery_adjusted_mean"] == 75
    assert exploratory["codex"]["complete_judgment_pairs"] == 6
    assert all(p.read_bytes() == content for p, content in originals.items())
    assert (
        tmp_path / "exploratory" / "case-0" / "exploratory-judgment-1.json"
    ).exists()


def test_pending_original_prevents_complete_experiment_aggregate(tmp_path):
    root = tmp_path / "primary"
    write_fixture(root, missing_last=True)
    report = audit.run_audit(root, tmp_path / "audit")
    assert report["status"] == "pending_original_calls"
    assert report["expected_cases"] == 6 and report["expected_attempt_slots"] == 12
    assert report["attempt_counts"]["pending"] == 1
    assert report["cases"][-1]["exploratory_pair"]["mean_scores"] is None
    for arm in primary.ARMS:
        aggregate = report["exploratory_bold_only_aggregate"][arm]
        assert aggregate["delivery_adjusted_mean"] is None
        assert aggregate["quality_on_completed"] is None
        assert aggregate["complete_experiment"] is False


def test_one_unresolved_attempt_does_not_allow_single_judgment_mean(tmp_path):
    root = tmp_path / "primary"
    registered = write_fixture(root)
    order = primary.case_orders(registered, "case-0")[1]
    saved, payload = attempt(order, excerpt="Invented statement.")
    primary.write_json(root / "case-0" / "judge-2.json", saved)
    primary.write_json(root / "case-0" / "payload-2.json", payload)
    report = audit.run_audit(root, tmp_path / "audit")
    assert report["status"] == "complete_with_unresolved_errors"
    assert report["cases"][0]["exploratory_pair"]["mean_scores"] is None
    assert (
        report["exploratory_bold_only_aggregate"]["codex"]["delivery_adjusted_mean"]
        is None
    )
    assert (
        report["exploratory_bold_only_aggregate"]["codex"]["quality_measured_cases"]
        == 5
    )


def test_existing_output_refused_before_writing(tmp_path):
    output = tmp_path / "existing"
    output.mkdir()
    with pytest.raises(primary.JudgeError, match="must be new"):
        audit.run_audit(tmp_path / "missing", output)
    assert not list(output.iterdir())


def empty_uncertainty(saved, label):
    result = copy.deepcopy(saved)
    value = primary.parse_json(
        result["raw_response"]["choices"][0]["message"]["content"]
    )
    value["reports"][label]["uncertainties"] = []
    result["raw_response"]["choices"][0]["message"]["content"] = json.dumps(value)
    return result


def test_v2_is_separate_and_preserves_empty_model_list():
    saved, payload = attempt(
        {"A": "need2code", "B": "codex"},
        excerpt="Strong **evidence** supports a limited trial.",
    )
    saved = empty_uncertainty(saved, "A")
    before = copy.deepcopy(saved)
    assert (
        audit.validate_attempt(saved, payload)["sensitivity_status"] == "still_invalid"
    )
    result = audit.validate_attempt_v2(saved, payload)
    assert result["sensitivity_status"] == "only_absent_uncertainty_resolved"
    assert result["bold_only_v1_status"] == "still_invalid"
    assert result["judgment"]["reports"]["A"]["uncertainties"] == []
    assert (
        result["software_validation_annotations"][0]["annotation_origin"] == "software"
    )
    validation = result["normalized_copy"]["software_validation_judgment"]
    assert validation["reports"]["A"]["uncertainties"][0].startswith(
        "SOFTWARE AUDIT ANNOTATION, NOT MODEL TEXT"
    )
    primary.validate_judgment(validation, payload)
    assert saved == before


def test_v2_can_resolve_both_rules_but_cannot_fix_present_report_uncertainty():
    saved, payload = attempt({"A": "need2code", "B": "codex"})
    absent_empty = empty_uncertainty(saved, "A")
    result = audit.validate_attempt_v2(absent_empty, payload)
    assert result["sensitivity_status"] == "bold_and_absent_uncertainty_resolved"
    assert result["judgment"]["reports"]["A"]["uncertainties"] == []
    assert (
        audit.validate_attempt_v2(empty_uncertainty(saved, "B"), payload)[
            "sensitivity_status"
        ]
        == "still_invalid"
    )
    invalid, payload = attempt({"A": "need2code", "B": "codex"}, bad_score=True)
    assert (
        audit.validate_attempt_v2(empty_uncertainty(invalid, "A"), payload)[
            "sensitivity_status"
        ]
        == "still_invalid"
    )


def test_v2_outputs_do_not_change_or_replace_v1(tmp_path):
    root = tmp_path / "primary"
    registered = write_fixture(root)
    for index, order in enumerate(primary.case_orders(registered, "case-0"), 1):
        saved, payload = attempt(order)
        absent = next(label for label, arm in order.items() if arm == "need2code")
        saved = empty_uncertainty(saved, absent)
        primary.write_json(root / "case-0" / f"judge-{index}.json", saved)
        primary.write_json(root / "case-0" / f"payload-{index}.json", payload)
    v1 = audit.run_audit(root, tmp_path / "v1")
    before = {p: p.read_bytes() for p in (tmp_path / "v1").rglob("*.json")}
    v2 = audit.run_audit(root, tmp_path / "v2", version=2)
    assert v1["status"] == "complete_with_unresolved_errors"
    assert v2["status"] == "complete_exploratory_audit"
    assert "exploratory_bold_only_aggregate" not in v2
    assert v2["exploratory_v2_aggregate"]["codex"]["delivery_adjusted_mean"] == 75
    assert v2["analysis_notice"]["version"] == 2
    assert (tmp_path / "v2" / "case-0" / "software-validation-only-1.json").exists()
    assert all(p.read_bytes() == content for p, content in before.items())
