"""Evidence coverage is derived from adjudicated gaps in the current evaluation."""

import json

import pytest

from need2code.core.models import Project, ResearchEvaluation, User, ValidationRun
from need2code.research.canvas import build_canvas_snapshot
from need2code.research.evidence_coverage import evidence_coverage


def assessment(*statuses):
    return {
        "sufficiency": "insufficient",
        "opportunity": "unknown",
        "gaps": [
            {"id": str(i), "status": status, "reviewVerdict": "passed"}
            for i, status in enumerate(statuses)
        ],
    }


def test_coverage_counts_verified_answers_and_keeps_the_qualitative_assessment():
    evaluation = assessment("answered", "open", "user_required", "answered")
    evaluation["gaps"][1]["proposalStatus"] = "answered"
    evaluation["gaps"][3]["reviewVerdict"] = "rejected"
    run = {"research": {"evaluation": evaluation}}
    for language, label in (("zh", "证据覆盖率"), ("en", "Evidence coverage")):
        result = build_canvas_snapshot(run, language)["result"]
        assert result["score"] == 25
        assert result["scoreUnit"] == "%"
        assert label in result["scoreLabel"] and "1/4" in result["scoreLabel"]
        assert len(result["rows"]) == 2
    evaluation.update(score=0, scoreLabel="Original rating")
    result = build_canvas_snapshot(run, "en")["result"]
    assert result["score"] == 0 and result["scoreUnit"] == ""
    assert result["scoreLabel"] == "Original rating"


def test_missing_incomplete_and_duplicate_requirements_are_not_scored():
    gap = assessment("answered")["gaps"][0]
    for gaps in (None, [], [None], [gap, gap], [{}], [{**gap, "reviewVerdict": None}]):
        assert evidence_coverage({"gaps": gaps}) is None
    assert evidence_coverage(assessment("open"))["score"] == 0
    assert evidence_coverage(assessment("answered"))["score"] == 100
    almost = assessment(*(["answered"] * 671 + ["open"]))
    assert evidence_coverage(almost)["score"] == 99.9


@pytest.mark.django_db
def test_api_and_canvas_use_the_same_saved_round_without_changing_the_evaluation(
    client,
):
    owner = User.objects.create(email="coverage@example.invalid")
    client.force_login(owner)
    project = Project.objects.create(userId=owner, title="Coverage")
    run = ValidationRun.objects.create(
        projectId=project,
        objective="Source coverage",
        engineVersion=3,
        status="completed",
        researchState=json.dumps(
            {"revision": 2, "foregroundProtocol": "python-foreground-v1"}
        ),
    )
    latest = assessment("answered", "answered", "open")
    latest["compileHash"] = "unchanged"
    for revision, number, value in (
        (1, 3, assessment("answered")),
        (2, 1, assessment("open")),
        (2, 2, latest),
    ):
        ResearchEvaluation.objects.create(
            runId=run,
            revision=revision,
            round=number,
            data=json.dumps(value),
            newEvidenceCount=0,
        )
    url = f"/api/projects/{project.pk}/agent/runs/{run.pk}"
    detail = client.get(url).json()["run"]
    assert detail["research"]["evaluation"] == latest
    coverage = detail["research"]["evidenceCoverage"]
    assert coverage == {"answered": 2, "total": 3, "score": 66.7}
    assert build_canvas_snapshot(detail)["result"]["score"] == coverage["score"]

    for flag in ("purged", "contentBlock"):
        run.researchState = json.dumps({"revision": 2, flag: True})
        run.save(update_fields=["researchState"])
        detail = client.get(url).json()["run"]
        assert "evidenceCoverage" not in detail["research"]
        assert build_canvas_snapshot(detail)["result"] is None
