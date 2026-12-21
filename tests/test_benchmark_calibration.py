"""Human judge calibration cannot reuse unbound or changed observations."""

import copy

import pytest

from need2code.research import benchmark as b
from need2code.research import benchmark_calibration as calibration


def sample(case_id="pilot"):
    case = b.BenchmarkCase.model_validate(
        {
            "protocol": b.CASE_PROTOCOL,
            "id": case_id,
            "built_at": "2026-11-26",
            "build_log": [],
            "question": {
                "id": case_id,
                "split": "development",
                "objective": "Is this worth building?",
                "language": "en",
                "source_ids": ["hackernews"],
                "queries": {"hackernews": ["backlog"]},
            },
            "documents": [
                {
                    "id": "d1",
                    "source_id": "hackernews",
                    "url": "https://example.invalid/1",
                    "candidate": {},
                    "discovered_by": ["backlog"],
                    "extract_status": "available",
                    "evidence": [
                        {
                            "id": "d1:0",
                            "role": "original",
                            "independent_group": "person-1",
                            "raw": {
                                "url": "https://example.invalid/1",
                                "text": "I never read my backlog.",
                            },
                        }
                    ],
                }
            ],
            "labels": {
                "status": "reviewed",
                "reviewer": "human-labeler",
                "annotation": "A user's experience.",
                "facts": [
                    {
                        "id": "backlog",
                        "statement": "One user does not read the backlog.",
                        "evidence_ids": ["d1:0"],
                        "support_quotes": {"d1:0": "never read"},
                        "role": "support",
                        "critical": True,
                    }
                ],
                "accepted_verdicts": ["insufficient"],
                "direct_feedback_sufficient": False,
            },
        }
    )
    observations = [
        {
            "ref": f"o{index}",
            "sha256": str(index) * 64,
            "data": {
                "statement": f"Observation {index}",
                "citation": {
                    "evidenceId": "m1",
                    "quote": "never read",
                    "start": 2,
                    "end": 12,
                },
            },
        }
        for index in range(3)
    ]
    record = {
        "protocol": b.RESULT_PROTOCOL,
        "case_id": case_id,
        "config_id": "system-a",
        **b.case_hashes(case),
        "status": "awaiting_approval",
        "bundle": {"observations": observations},
    }
    judged = {
        "binding": b.judgment_binding(case, record),
        "mappings": {"o0": "backlog", "o1": None, "o2": "backlog"},
    }
    return case, record, judged


@pytest.fixture
def documents():
    case, record, judged = sample()
    human = calibration.calibration_template([case], [record], {case.id: judged})
    human["reviewer"] = "Human Reviewer"
    human["cases"][case.id]["mappings"] = {"o0": "backlog", "o1": None}
    return {
        "protocol": calibration.JUDGMENTS_PROTOCOL,
        "cases": {case.id: judged},
    }, human


def test_template_is_blind_and_does_not_mark_observations_reviewed():
    case, record, judged = sample()
    template = calibration.calibration_template([case], [record], {case.id: judged})
    assert template["reviewer"] == ""
    row = template["cases"][case.id]
    assert row["mappings"] == {}
    assert "judge" not in row
    assert row["reference_facts"] == [fact.model_dump() for fact in case.labels.facts]
    assert row["observations"] == record["bundle"]["observations"]
    assert row["binding"] == judged["binding"]
    template["reviewer"] = "Human Reviewer"
    with pytest.raises(b.BenchmarkError, match="No human-reviewed observations"):
        calibration.calibrate_human(
            {"protocol": calibration.JUDGMENTS_PROTOCOL, "cases": {case.id: judged}},
            template,
        )


def test_reviewed_subset_including_explicit_null_counts_only_selected_observations(
    documents,
):
    judged, human = documents
    result = calibration.calibrate_human(judged, human)
    assert result["observations"] == 2 and result["reviewed_cases"] == 1
    assert result["agreement"] == 1.0
    assert result["accept_judge"] is False
    assert result["reviewer"] == "Human Reviewer"


def test_empty_case_mapping_does_not_count_as_reviewed(documents):
    judged, human = documents
    case, record, extra = sample("other")
    judged["cases"][case.id] = extra
    human["cases"].update(
        calibration.calibration_template([case], [record], {case.id: extra})["cases"]
    )
    result = calibration.calibrate_human(judged, human)
    assert result["reviewed_cases"] == 1 and result["unreviewed_cases"] == ["other"]


@pytest.mark.parametrize(
    "reviewer", ["", " ", "codex", "codex-draft", "model:judge", "your-name", False]
)
def test_rejects_missing_or_machine_reviewer(documents, reviewer):
    judged, human = documents
    human["reviewer"] = reviewer
    with pytest.raises(b.BenchmarkError, match="human reviewer"):
        calibration.calibrate_human(judged, human)


@pytest.mark.parametrize(
    "field", ["record_sha256", "observations_sha256", "labels_sha256"]
)
def test_rejects_bindings_from_another_run_or_label_version(documents, field):
    judged, human = documents
    human["cases"]["pilot"]["binding"][field] = "f" * 64
    with pytest.raises(b.BenchmarkError, match="stale"):
        calibration.calibrate_human(judged, human)


def test_rejects_old_unbound_human_protocol(documents):
    judged, human = documents
    human["protocol"] = "research-benchmark-human-mappings-v1"
    with pytest.raises(b.BenchmarkError, match="new calibration template"):
        calibration.calibrate_human(judged, human)


def test_rejects_unknown_cases_instead_of_silently_dropping_them(documents):
    judged, human = documents
    human["cases"]["unknown"] = copy.deepcopy(human["cases"]["pilot"])
    with pytest.raises(b.BenchmarkError, match="unknown cases"):
        calibration.calibrate_human(judged, human)


@pytest.mark.parametrize(
    "mapping",
    [{"unknown": None}, {"o0": "invented"}, {"o0": False}, {"o0": []}, {"o0": {}}, []],
)
def test_rejects_unknown_observations_and_invalid_mapping_values(documents, mapping):
    judged, human = documents
    human["cases"]["pilot"]["mappings"] = mapping
    with pytest.raises(b.BenchmarkError):
        calibration.calibrate_human(judged, human)


@pytest.mark.parametrize("section", ["reference_facts", "observations"])
def test_reference_payload_changes_are_not_hidden_by_matching_binding_fields(
    documents, section
):
    judged, human = documents
    if section == "reference_facts":
        human["cases"]["pilot"][section][0]["statement"] = "A changed reference fact"
    else:
        human["cases"]["pilot"][section][0]["data"]["statement"] = (
            "A changed observation"
        )
    with pytest.raises(b.BenchmarkError, match="changed"):
        calibration.calibrate_human(judged, human)


def test_template_skips_no_observation_cases_and_validates_supplied_judgments():
    case, record, judged = sample()
    record["bundle"]["observations"] = []
    judged = {"binding": b.judgment_binding(case, record), "mappings": {}}
    assert (
        calibration.calibration_template([case], [record], {case.id: judged})["cases"]
        == {}
    )
    judged.pop("binding")
    with pytest.raises(b.BenchmarkError, match="unbound"):
        calibration.calibration_template([case], [record], {case.id: judged})


def test_calibration_rejects_invalid_judgment_protocol_or_incomplete_predictions(
    documents,
):
    judged, human = documents
    with pytest.raises(b.BenchmarkError, match="judgment protocol"):
        calibration.calibrate_human({**judged, "protocol": "unknown"}, human)
    judged["cases"]["pilot"]["mappings"].pop("o2")
    with pytest.raises(b.BenchmarkError, match="every observation"):
        calibration.calibrate_human(judged, human)
