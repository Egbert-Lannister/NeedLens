import copy
import json
from pathlib import Path

import pytest

from need2code.research.identity import bound_hash
from need2code.research.legacy_bound import (
    brief,
    evaluation,
    locators,
    qualifications,
    reviews,
)
from need2code.research.persistence import ResearchError

BASELINE = json.loads(
    (
        Path(__file__).parents[1] / "migration_baseline/bound-review-vectors.json"
    ).read_text(encoding="utf-8")
)


@pytest.mark.parametrize("case", BASELINE["evaluations"])
def test_frozen_typescript_evaluation_and_decision_brief(case):
    plan, result, evidence = (
        copy.deepcopy(case[k]) for k in ("plan", "evaluation", "evidence")
    )
    before = bound_hash(case)
    evaluation.verify(result, plan, evidence)
    brief.verify(case["brief"], plan, result, evidence)
    assert bound_hash(case) == before

    def reseal(changed):
        seal = changed["boundEvaluation"]
        seal["compileHash"] = bound_hash(
            {
                "evaluation": {
                    k: changed[k] for k in evaluation.NORMATIVE if k in changed
                },
                "proof": {k: v for k, v in seal.items() if k != "compileHash"},
            }
        )

    changed = copy.deepcopy(result)
    changed["hypotheses"][0]["supportingEvidenceIds"] = ["invented-source"]
    reseal(changed)
    with pytest.raises(ResearchError, match="BOUND_CITATION_ROLE_PROJECTION_CHANGED"):
        evaluation.verify(changed, plan, evidence)
    changed = copy.deepcopy(result)
    changed["boundEvaluation"]["reviews"][0]["status"] = "uncertain"
    reseal(changed)
    with pytest.raises(ResearchError, match="BOUND_REVIEW_STALE_OR_INVALID"):
        evaluation.verify(changed, plan, evidence)
    changed = copy.deepcopy(evidence)
    changed[0]["text"] = "Different original"
    with pytest.raises(ResearchError, match="BOUND_EVALUATION_SEAL_SCOPE"):
        evaluation.verify(result, plan, changed)
    changed = copy.deepcopy(case["brief"])
    changed["review"]["checks"].pop()
    with pytest.raises(ResearchError, match="DECISION_BRIEF_REVIEW_COVERAGE"):
        brief.verify(changed, plan, result, evidence)
    changed = copy.deepcopy(case["brief"])
    changed["content"]["recommendation"]["headline"] = "A replacement recommendation"
    with pytest.raises(ResearchError, match="DECISION_BRIEF_CHANGED_CONTENT"):
        brief.verify(changed, plan, result, evidence)


@pytest.mark.parametrize("case", BASELINE["slices"])
def test_frozen_typescript_utf16_locators(case):
    assert (
        locators.slices(case["text"], case["maxLength"], case["maxFragments"])
        == case["expected"]
    )


@pytest.mark.parametrize("case", BASELINE["cases"])
def test_frozen_typescript_statement_reviews(case):
    context = copy.deepcopy(case["input"])
    statement = context["statements"][0]
    before = bound_hash([statement, case["review"], context])
    reviews.verify(statement, case["review"], context)
    assert (
        qualifications.materialize(
            statement["bindings"], [q["ref"] for q in statement["qualifications"]]
        )
        == statement["qualifications"]
    )
    assert locators.register(statement, 0) == case["review"]["locatorUnit"]
    assert before == bound_hash([statement, case["review"], context])

    changed = copy.deepcopy(case["review"])
    changed["locatorCheck"]["assertions"][0]["quoteRefs"] = []
    with pytest.raises(ResearchError):
        reviews.verify(statement, changed, context)
    changed = copy.deepcopy(case["review"])
    # Re-sealing a tampered normalized review cannot manufacture an anchor.
    changed["locatorCheck"]["assertions"][0]["quoteRefs"] = ["s9:b0:q0"]
    with pytest.raises(ResearchError):
        reviews.verify(statement, changed, context)
    changed = copy.deepcopy(case["review"])
    changed["locatorCheck"]["qualificationChecks"][-1]["quoteRefs"] = []
    changed["check"]["qualificationChecks"][-1]["quoteRefs"] = []
    with pytest.raises(ResearchError, match="BOUND_QUALIFICATION_ABSENCE_COVERAGE"):
        reviews.verify(statement, changed, context)
    changed = copy.deepcopy(case["review"])
    changed["locatorCheck"]["applicability"]["counterevidence"] = "omitted"
    changed["check"]["applicability"]["counterevidence"] = "omitted"
    changed["status"] = "needs_revision"
    with pytest.raises(ResearchError, match="BOUND_OMISSION_WITNESS_DISPOSITION"):
        reviews.verify(statement, changed, context)
    changed = copy.deepcopy(statement)
    changed["qualifications"][0]["text"] = (
        "Replacement statement with broader permission"
    )
    with pytest.raises(ResearchError, match="BOUND_QUALIFICATION_REGISTRY_CHANGED"):
        reviews.verify(changed, case["review"], context)


@pytest.mark.django_db(transaction=True)
@pytest.mark.parametrize("mode", ["report", "experiment"])
def test_legacy_report_resume_approval_and_completion_preserve_protocol(
    monkeypatch, mode
):
    import uuid

    from django.test import Client
    from django.utils import timezone

    from need2code.compat import iso_milliseconds
    from need2code.core import models as m
    from need2code.research import approval, controls, foreground, model_client, reads
    from need2code.research.identity import stringify
    from need2code.research.policies import EXECUTION_POLICIES

    case = copy.deepcopy(BASELINE["evaluations"][0])
    owner = m.User.objects.create(
        id="synthetic-owner", email="legacy-resume@example.test"
    )
    project = m.Project.objects.create(userId=owner, title="Legacy report")
    state = {
        **EXECUTION_POLICIES,
        "revision": 1,
        "round": 1,
        "planVersion": 1,
        "snapshotId": "synthetic-snapshot",
    }
    run = m.ValidationRun.objects.create(
        id="synthetic-run",
        projectId=project,
        engineVersion=3,
        objective="Legacy report",
        status="awaiting_approval",
        currentStage="reporting",
        approvalStatus="requested",
        researchState=stringify(state),
    )
    plan = m.ResearchPlan.objects.create(
        runId=run,
        revision=1,
        version=1,
        data=stringify(case["plan"]),
        approvedAt=timezone.now(),
    )
    m.ResearchEvaluation.objects.create(
        runId=run,
        revision=1,
        round=1,
        newEvidenceCount=1,
        data=stringify(case["evaluation"]),
    )
    snapshot = m.ResearchSnapshot.objects.create(
        id="synthetic-snapshot",
        runId=run,
        revision=1,
        plan=plan.data,
        evaluation=stringify(case["evaluation"]),
        evidence=stringify(case["evidence"]),
        report="# Saved historical report",
        artifacts=stringify(
            {
                "report": "# Saved historical report",
                "decisionBrief": case["brief"],
                "decisionBriefMarkdown": "UNSEALED MARKDOWN MUST NOT RENDER",
            }
        ),
    )
    original = (snapshot.plan, snapshot.evaluation, snapshot.evidence, snapshot.report)

    async def forbidden(*args, **kwargs):
        pytest.fail("Saving a verified historical report must not call the model")

    monkeypatch.setattr(model_client, "_request", forbidden)

    def body(**extra):
        run.refresh_from_db()
        return {
            "expectedRevision": 1,
            "expectedUpdatedAt": iso_milliseconds(run.updatedAt),
            "idempotencyKey": uuid.uuid4().hex,
            **extra,
        }

    client = Client()
    client.force_login(owner)
    data = reads.run_detail(owner.pk, project.pk, run.pk)
    assert data["research"]["legacyReportSupported"] is True
    assert "decisionBriefMarkdown" not in data["research"]["artifacts"]
    page_url = f"/projects/{project.pk}/research/{run.pk}"
    page = client.get(page_url)
    assert page.status_code == 200 and b"data-decision-brief" not in page.content
    assert b"UNSEALED MARKDOWN" not in page.content
    report_url = page_url + "/content/report"
    assert f'data-research-content-url="{report_url}"'.encode() in page.content
    report = client.get(
        report_url,
        HTTP_X_RESEARCH_CONTENT_VERSION=page.context["live_status"]["content_version"],
    )
    assert report.status_code == 200 and b"data-decision-brief" in report.content
    assert b"# Saved historical report" in report.content
    assert b"UNSEALED MARKDOWN" not in report.content
    controls.stop(owner.pk, project.pk, run.pk, "pause", body())
    resume = body()
    foreground.resume(owner.pk, project.pk, run.pk, resume)
    foreground.resume(owner.pk, project.pk, run.pk, resume)
    run.refresh_from_db()
    assert run.status == "awaiting_approval"

    snapshot.refresh_from_db()
    assert snapshot.approvedAt is None
    if mode == "experiment":
        m.ResearchExperimentV3.objects.create(
            runId=run.pk,
            revision=1,
            data=stringify(BASELINE["experiments"][1]["parsed"][0]),
        )
    approve = body(approved=True, snapshotId=snapshot.pk, mode=mode)
    approval.approve_conclusion(owner.pk, project.pk, run.pk, approve)
    approval.approve_conclusion(owner.pk, project.pk, run.pk, approve)
    run.refresh_from_db()
    assert run.status == "running" and run.currentStage == "artifacts"
    advance = body()
    foreground.advance(owner.pk, project.pk, run.pk, advance)
    foreground.advance(owner.pk, project.pk, run.pk, advance)
    run.refresh_from_db()
    snapshot.refresh_from_db()
    assert (
        snapshot.plan,
        snapshot.evaluation,
        snapshot.evidence,
        snapshot.report,
    ) == original
    assert (
        run.status == "completed"
        and run.currentStage == "complete"
        and run.serverAdvance is False
    )
    assert run.leaseToken is None and run.leaseUntil is None
    saved_state = json.loads(run.researchState)
    assert (
        saved_state == {**state, "artifactMode": mode}
        and "foregroundProtocol" not in saved_state
    )
    assert m.ResearchUsage.objects.filter(runId=run).count() == 0
    assert m.AiOutput.objects.filter(projectId=project).count() == (
        4 if mode == "experiment" else 2
    )
    if mode == "experiment":
        assert json.loads(snapshot.artifacts)["prd"].startswith(
            BASELINE["experiments"][1]["expected"]["prd"]
        )
    assert m.AgentDecision.objects.filter(runId=run, decision="APPROVED").count() == 1
    assert (
        reads.snapshot_export(owner.pk, project.pk, run.pk, snapshot.pk)[
            "verification"
        ]["evaluation"]
        == "verified"
    )

    # A changed original still exports verbatim, explicitly unverified, and can
    # never become executable by reusing a valid old compiled evaluation seal.
    changed = copy.deepcopy(case["evidence"])
    changed[0]["text"] = "Changed original body"
    snapshot.evidence = stringify(changed)
    snapshot.save(update_fields=["evidence"])
    export = reads.snapshot_export(owner.pk, project.pk, run.pk, snapshot.pk)
    assert export["verification"] == {
        "evaluation": "unverified",
        "error": "BOUND_EVALUATION_SEAL_SCOPE",
    }
    run.status, run.currentStage = "paused", "artifacts"
    run.save(update_fields=["status", "currentStage"])
    with pytest.raises(ResearchError, match="BOUND_EVALUATION_SEAL_SCOPE"):
        foreground.resume(owner.pk, project.pk, run.pk, body())


@pytest.mark.parametrize("case", BASELINE["experiments"])
def test_legacy_experiment_schema_and_handoff_match_typescript(case):
    from need2code.research.legacy_bound import experiments

    assert [experiments.parse(card, case["plan"]) for card in case["cards"]] == case[
        "parsed"
    ]
    assert experiments.render(case["plan"], case["cards"]) == case["expected"]
    invalid = copy.deepcopy(case["cards"])
    invalid[0]["features"][0]["hypothesisId"] = "unregistered-hypothesis"
    with pytest.raises(ResearchError, match="INVALID_LEGACY_EXPERIMENT"):
        experiments.render(case["plan"], invalid)
    invalid = copy.deepcopy(case["cards"][0])
    invalid["metrics"][0]["proposed"] = 1
    with pytest.raises(ResearchError, match="INVALID_LEGACY_EXPERIMENT"):
        experiments.parse(invalid)
    invalid = copy.deepcopy(case["cards"][0])
    invalid["textPolicy"], invalid["title"] = "bounded-narrative-v1", "😀" * 1025
    with pytest.raises(ResearchError, match="INVALID_LEGACY_EXPERIMENT"):
        experiments.parse(invalid)
    invalid["title"] = "😀" * 1024
    assert experiments.parse(invalid)["title"] == invalid["title"]
