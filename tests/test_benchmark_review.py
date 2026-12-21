"""Human review must remain explicit, complete, and bound to the draft."""

import copy
import json
import subprocess
import sys
from pathlib import Path

import pytest

from need2code.research import benchmark as b
from need2code.research import benchmark_review as review


@pytest.fixture
def case():
    return b.BenchmarkCase.model_validate(
        {
            "protocol": b.CASE_PROTOCOL,
            "id": "pilot-example",
            "built_at": "2026-11-26",
            "build_log": [],
            "question": {
                "id": "pilot-example",
                "split": "development",
                "objective": "Would freelancers pay for an invoice tool?",
                "language": "en",
                "source_ids": ["hackernews"],
                "queries": {"hackernews": ["invoice"]},
            },
            "documents": [
                {
                    "id": "d1",
                    "source_id": "hackernews",
                    "url": "https://example.invalid/1",
                    "candidate": {},
                    "discovered_by": ["invoice"],
                    "extract_status": "partial",
                    "evidence": [
                        {
                            "id": "d1:0",
                            "role": "original",
                            "independent_group": "author-1",
                            "raw": {
                                "url": "https://example.invalid/1",
                                "text": "I use a free spreadsheet. I do not pay for invoice software.",
                            },
                        }
                    ],
                }
            ],
            "labels": {
                "status": "draft_model",
                "reviewer": "codex-draft",
                "annotation": "A user's workaround is not evidence of paying intent.",
                "facts": [
                    {
                        "id": "free_workaround",
                        "statement": "One user uses a free spreadsheet.",
                        "evidence_ids": ["d1:0"],
                        "support_quotes": {"d1:0": "I use a free spreadsheet."},
                        "role": "oppose",
                        "critical": True,
                    }
                ],
                "accepted_verdicts": ["insufficient"],
                "direct_feedback_sufficient": False,
            },
        }
    )


def filled(case):
    value = review.review_template(case)
    value.update(reviewer="test-human", reviewed_at="2026-11-26", decision="approved")
    value["checks"] = {key: True for key in review.CHECKS}
    for fact in value["facts"]:
        fact["decision"] = "approved"
    return value


def test_template_is_not_human_approval(case):
    value = review.review_template(case)
    assert value["decision"] == "pending"
    assert all(flag is None for flag in value["checks"].values())
    assert value["facts"][0]["decision"] == "pending"
    with pytest.raises(b.BenchmarkError, match="human reviewer"):
        review.validate_review(case, value)


@pytest.mark.parametrize(
    "change",
    [
        "stale",
        "missing_check",
        "unresolved",
        "missing_fact",
        "duplicate_fact",
        "machine",
        "date",
        "pending_fact",
    ],
)
def test_signoff_rejects_incomplete_or_stale_review(case, change):
    value = filled(case)
    if change == "stale":
        value["case_hashes"]["labels_sha256"] = "0" * 64
    elif change == "missing_check":
        value["checks"].pop("source_independence")
    elif change == "unresolved":
        value["unresolved_issues"] = ["Check user identity"]
    elif change == "missing_fact":
        value["facts"] = []
    elif change == "duplicate_fact":
        value["facts"].append(copy.deepcopy(value["facts"][0]))
    elif change == "machine":
        value["reviewer"] = "codex-draft"
    elif change == "date":
        value["reviewed_at"] = "yesterday"
    else:
        value["facts"][0]["decision"] = "pending"
    with pytest.raises(b.BenchmarkError):
        review.validate_review(case, value)


def test_corpus_or_label_edit_invalidates_review(case):
    value = filled(case)
    updated = case.model_copy(deep=True)
    updated.documents[0].evidence[0].independent_group = "merged-author"
    with pytest.raises(b.BenchmarkError, match="stale"):
        review.validate_review(updated, value)
    updated = case.model_copy(deep=True)
    updated.labels.accepted_verdicts = ["mixed"]
    with pytest.raises(b.BenchmarkError, match="stale"):
        review.validate_review(updated, value)


def test_approval_creates_a_new_suite_and_preserves_original(case, tmp_path):
    source, reviews, target = [
        tmp_path / name for name in ("draft", "reviews", "reviewed")
    ]
    original = b.write_case(case, source)
    original_bytes = original.read_bytes()
    review.export_reviews(source, reviews)
    assert case.documents[0].evidence[0].body in (reviews / f"{case.id}.md").read_text(
        encoding="utf-8"
    )
    with pytest.raises(b.BenchmarkError):
        review.approve_labels(source, reviews, target)
    assert not target.exists()
    (reviews / f"{case.id}.review.json").write_text(
        json.dumps(filled(case)), encoding="utf-8"
    )
    result = review.approve_labels(source, reviews, target)
    assert result["approved_cases"] == 1
    assert original.read_bytes() == original_bytes
    approved = b.load_suite(target)[0]
    assert approved.labels.status == "reviewed"
    assert approved.labels.reviewer == "test-human"
    assert approved.documents == case.documents
    audit = b.read_json(target / "label-approval.json")["cases"][0]
    assert audit["review"]["case_hashes"] == b.case_hashes(case)
    assert audit["approved_case_hashes"] == b.case_hashes(approved)
    with pytest.raises(b.BenchmarkError, match="already exists"):
        review.approve_labels(source, reviews, target)


def test_validation_distinguishes_empty_status_from_missing_originals(case, tmp_path):
    case.documents[0].extract_status = "failed"
    b.write_case(case, tmp_path)
    result = review.validate_suite(tmp_path)
    assert result["cases"][0]["originals"] == 1
    assert result["cases"][0]["documents_without_originals"] == []
    assert result["reviewed_cases"] == 0 and result["model_quality"] == "not_measured"


def test_review_export_rejects_path_escape(case, tmp_path):
    value = case.model_dump()
    value["id"] = value["question"]["id"] = "../escaped"
    source = tmp_path / "source" / "cases"
    source.mkdir(parents=True)
    (source / "invalid.json").write_text(json.dumps(value), encoding="utf-8")
    with pytest.raises(b.BenchmarkError, match="safe filenames"):
        review.export_reviews(source.parent, tmp_path / "reviews")
    assert not (tmp_path / "reviews").exists()


def test_output_review_does_not_invent_long_form_scores(case):
    result = review.output_review_template([case], [], {})
    assert result["status"] == "not_measured"
    assert result["cases"][0]["status"] == "no_run"
    assert all(row["score"] is None for row in result["cases"][0]["rubric"].values())


def test_cli_validation_and_draft_gate(case, tmp_path):
    b.write_case(case, tmp_path)
    command = [
        sys.executable,
        "-m",
        "need2code.cli",
        "benchmark-validate-suite",
        "--suite-dir",
        str(tmp_path),
    ]
    success = subprocess.run(
        command, capture_output=True, text=True, timeout=30, check=False
    )
    assert success.returncode == 0, success.stderr
    assert json.loads(success.stdout)["total_cases"] == 1
    denied = subprocess.run(
        [*command, "--require-reviewed"],
        capture_output=True,
        text=True,
        timeout=30,
        check=False,
    )
    assert denied.returncode == 2 and "Human-reviewed" in denied.stderr


def test_checked_in_pilot_has_six_original_grounded_drafts():
    directory = Path(__file__).resolve().parents[1] / "benchmarks" / "research-pilot-v1"
    result = review.validate_suite(directory)
    assert result["total_cases"] == 6 and result["reviewed_cases"] == 0
    assert all(
        row["split"] == "development" and row["facts"] >= 4 for row in result["cases"]
    )
    for case in b.load_suite(directory):
        source = b.load_case(
            directory.parent / "research-real-v1" / "cases" / f"{case.id}.json"
        )
        assert case.question == source.question
        assert [(e.id, e.raw) for e in case.evidence_index().values()] == [
            (e.id, e.raw) for e in source.evidence_index().values()
        ]


def test_manifest_rejects_missing_case_file(case, tmp_path):
    b.write_case(case, tmp_path)
    (tmp_path / "suite-manifest.json").write_text(
        json.dumps(
            {
                "protocol": "research-benchmark-suite-manifest-v1",
                "case_ids": [case.id, "missing-case"],
            }
        ),
        encoding="utf-8",
    )
    with pytest.raises(b.BenchmarkError, match="missing-case"):
        review.validate_suite(tmp_path)


def test_cli_score_subset_reuses_full_judgments_and_exports_review(case, tmp_path):
    suite = tmp_path / "suite"
    b.write_case(case, suite)
    other = case.model_copy(deep=True)
    other.id = other.question.id = "second-case"
    b.write_case(other, suite)
    runs = tmp_path / "runs"
    (runs / "runs").mkdir(parents=True)
    judgments = {}
    for current in (case, other):
        record = {
            "protocol": b.RESULT_PROTOCOL,
            "case_id": current.id,
            "config_id": "test",
            "status": "awaiting_approval",
            **b.case_hashes(current),
            "bundle": {
                "evaluation": {"data": {"opportunity": "insufficient", "scopes": []}},
                "materials": [],
                "observations": [],
            },
        }
        (runs / "runs" / f"{current.id}.json").write_text(
            json.dumps(record), encoding="utf-8"
        )
        judgments[current.id] = {
            "binding": b.judgment_binding(current, record),
            "mappings": {},
        }
    saved = tmp_path / "judgments.json"
    saved.write_text(
        json.dumps({"protocol": "research-benchmark-judgments-v1", "cases": judgments}),
        encoding="utf-8",
    )
    output = tmp_path / "score"
    result = subprocess.run(
        [
            sys.executable,
            "-m",
            "need2code.cli",
            "benchmark-score",
            "--suite-dir",
            str(suite),
            "--runs",
            str(runs),
            "--judgments",
            str(saved),
            "--only",
            case.id,
            "--output-dir",
            str(output),
        ],
        capture_output=True,
        text=True,
        timeout=30,
        check=False,
    )
    assert result.returncode == 0, result.stderr
    report = b.read_json(output / "report.json")
    assert report["coverage"]["expected"] == 1
    assert report["official"]["status"] == "not_measured"
    assert (output / "human-output-review.json").exists()


def test_cli_rejects_stale_runs_before_judge(case, tmp_path, monkeypatch):
    from argparse import Namespace

    from need2code import cli
    from need2code.research import benchmark_judge

    b.write_case(case, tmp_path / "suite")
    (tmp_path / "runs" / "runs").mkdir(parents=True)
    record = {
        "protocol": b.RESULT_PROTOCOL,
        "case_id": case.id,
        "config_id": "test",
        **b.case_hashes(case),
    }
    record["labels_sha256"] = "0" * 64
    (tmp_path / "runs" / "runs" / "case.json").write_text(
        json.dumps(record), encoding="utf-8"
    )

    def no_judge():
        raise AssertionError("Must reject stale runs before resolving a paid judge")

    monkeypatch.setattr(benchmark_judge, "judge_target", no_judge)
    args = Namespace(
        command="benchmark-score",
        suite_dir=tmp_path / "suite",
        only=None,
        runs=tmp_path / "runs",
        output_dir=tmp_path / "score",
        judgments=None,
        live_model=True,
    )
    with pytest.raises(b.BenchmarkError, match="changed labels_sha256"):
        cli._benchmark(args)
    assert not args.output_dir.exists()
