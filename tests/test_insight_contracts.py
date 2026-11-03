import copy
import json
import uuid

import pytest
from django.utils import timezone

from need2code.compat import iso_milliseconds
from need2code.core import models as m
from need2code.research import experiments, insights
from need2code.research.identity import stringify
from need2code.research.persistence import ResearchError
from need2code.research.policies import FOREGROUND_PROTOCOL, PYTHON_POLICIES


@pytest.fixture
def saved_run():
    owner = m.User.objects.create(email=uuid.uuid4().hex + "@example.test")
    project = m.Project.objects.create(userId=owner, title="Correction contracts")
    state = {
        **PYTHON_POLICIES,
        "foregroundProtocol": FOREGROUND_PROTOCOL,
        "revision": 1,
        "round": 1,
        "planVersion": 1,
    }
    run = m.ValidationRun.objects.create(
        projectId=project,
        engineVersion=3,
        status="awaiting_approval",
        currentStage="reporting",
        researchState=stringify(state),
    )
    plan = {
        "objective": "Inspect a workflow",
        "targetUsers": "Researchers",
        "markets": [{"language": "en", "priority": 1}],
        "hypotheses": [
            {
                "id": "h",
                "question": "Does the workflow help?",
                "importance": "core",
                "requiresDirectFeedback": True,
            }
        ],
        "sourceIds": ["web"],
        "tasks": [],
        "assumptions": [],
    }
    m.ResearchPlan.objects.create(
        runId=run,
        revision=1,
        version=1,
        approvedAt=timezone.now(),
        data=stringify(plan),
    )
    material = {
        "sourceId": "web",
        "url": "https://example.test/original",
        "text": "I lose my original research notes.",
        "kind": "discussion",
        "language": "en",
        "metadata": {},
    }
    original = m.ResearchEvidence.objects.create(
        runId=run,
        revision=1,
        dedupeKey="frozen",
        contentHash="frozen",
        independentKey="original",
        sourceId="web",
        kind="discussion",
        url=material["url"],
        data=stringify(material),
        hypothesisIds='["h"]',
    )
    # These tests exercise version/authorization mutations only. Evaluator tests
    # separately verify real compiled snapshots and the end-to-end model path.
    snapshot = m.ResearchSnapshot.objects.create(
        runId=run,
        revision=1,
        plan=stringify(plan),
        evaluation="{}",
        evidence=stringify([{**material, "id": original.pk}]),
        report="Saved original report",
    )
    return owner, project, run, plan, original, snapshot


def body(run, action, **extra):
    run.refresh_from_db()
    return {
        "action": action,
        "expectedRevision": json.loads(run.researchState)["revision"],
        "expectedUpdatedAt": iso_milliseconds(run.updatedAt),
        "idempotencyKey": uuid.uuid4().hex,
        **extra,
    }


@pytest.mark.django_db(transaction=True)
@pytest.mark.parametrize(
    "kind",
    [
        "interpretation",
        "audience",
        "marketing",
        "repost",
        "outdated",
        "irrelevant",
        "restore",
    ],
)
def test_all_correction_kinds_revise_without_rewriting_history(saved_run, kind):
    owner, project, run, _plan, original, snapshot = saved_run
    if kind == "restore":
        value = json.loads(original.data)
        value["metadata"] = {"excluded": True, "exclusionKind": "irrelevant"}
        original.data = stringify(value)
        original.save(update_fields=["data"])
    before = original.data
    request = body(
        run,
        "draftCorrections",
        items=[
            {
                "kind": kind,
                "hypothesisId": "h",
                "evidenceId": original.pk,
                "reason": "An explicit user correction",
            }
        ],
    )
    draft = insights.mutate(owner.pk, project.pk, run.pk, request)
    assert insights.mutate(owner.pk, project.pk, run.pk, request) == draft
    apply = body(run, "applyCorrections", draftId=draft["draftId"])
    result = insights.mutate(owner.pk, project.pk, run.pk, apply)
    assert insights.mutate(owner.pk, project.pk, run.pk, apply) == result
    assert result["revision"] == 2
    original.refresh_from_db()
    snapshot.refresh_from_db()
    assert original.data == before and snapshot.report == "Saved original report"
    copied = m.ResearchEvidence.objects.get(runId=run, revision=2)
    metadata = json.loads(copied.data)["metadata"]
    assert bool(metadata.get("excluded")) == (kind not in ("interpretation", "restore"))
    assert json.loads(copied.data)["text"] == json.loads(before)["text"]
    assert m.ResearchCorrectionV3.objects.get(pk=draft["draftId"]).appliedRevision == 2
    assert m.ResearchRevisionV3.objects.filter(runId=run.pk).count() == 1


@pytest.mark.django_db(transaction=True)
def test_restore_deleted_original_rolls_back_and_experiment_confirmation_is_exact(
    saved_run,
):
    owner, project, run, plan, original, _snapshot = saved_run
    value = json.loads(original.data)
    value["metadata"] = {"excluded": True, "deleted": True}
    original.data = stringify(value)
    original.save(update_fields=["data"])
    draft = insights.mutate(
        owner.pk,
        project.pk,
        run.pk,
        body(
            run,
            "draftCorrections",
            items=[
                {
                    "kind": "restore",
                    "hypothesisId": "h",
                    "evidenceId": original.pk,
                    "reason": "Try restore",
                }
            ],
        ),
    )
    with pytest.raises(ResearchError, match="DELETED_EVIDENCE"):
        insights.mutate(
            owner.pk,
            project.pk,
            run.pk,
            body(run, "applyCorrections", draftId=draft["draftId"]),
        )
    assert not m.ResearchRevisionV3.objects.filter(runId=run.pk).exists()
    assert m.ResearchEvidence.objects.filter(runId=run).count() == 1
    card = {
        "template": "interview",
        "title": "Proposed trial",
        "hypothesisIds": ["h"],
        "audience": "Researchers",
        "recruitment": "Confirm consent",
        "steps": ["Observe a task"],
        "questions": [],
        "metrics": [
            {
                "name": "Task count",
                "definition": "Observed count",
                "decisionRule": "User-defined threshold",
                "proposed": True,
            }
        ],
        "risks": [],
        "materials": [],
        "features": [
            {
                "name": "Record notes",
                "hypothesisId": "h",
                "kind": "experiment",
                "measurement": "Record original observations",
            }
        ],
        "limitations": ["Unvalidated proposal"],
    }
    duplicate = copy.deepcopy(card)
    duplicate["hypothesisIds"] = ["h", "h"]
    with pytest.raises(ResearchError, match="INVALID_EXPERIMENT_HYPOTHESIS"):
        experiments.parse_card(duplicate, plan)
    ready = insights.mutate(
        owner.pk,
        project.pk,
        run.pk,
        body(run, "saveExperiment", card=card, thresholdsConfirmed=True),
    )
    experiment = m.ResearchExperimentV3.objects.get(pk=ready["experimentId"])
    altered = json.loads(experiment.data)
    altered["metrics"][0]["decisionRule"] = "A different threshold"
    experiment.data = stringify(altered)
    experiment.save(update_fields=["data"])
    result = {
        "kind": "observed",
        "observations": "One user tried the task",
        "metrics": [],
        "sources": [],
        "limitations": ["Single observation"],
        "attested": True,
    }
    with pytest.raises(ResearchError, match="EXPERIMENT_CONFIRMED_VERSION_CHANGED"):
        insights.mutate(
            owner.pk,
            project.pk,
            run.pk,
            body(
                run,
                "submitExperimentResult",
                experimentId=experiment.pk,
                experimentVersion=1,
                result=result,
                directObservationConfirmed=True,
            ),
        )
    assert not m.ResearchExperimentResultV3.objects.filter(runId=run.pk).exists()
