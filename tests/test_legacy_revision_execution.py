import json
import threading
import uuid
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import pytest
from django.utils import timezone
from test_legacy_evaluation_execution import fixture, output

from need2code.compat import iso_milliseconds
from need2code.core import models as m
from need2code.research import (
    approval,
    foreground,
    insights,
    legacy_analysis,
    legacy_evaluation,
    legacy_revisions,
)
from need2code.research.identity import stringify
from need2code.research.legacy_bound import analysis_scope, evaluation
from need2code.research.persistence import ResearchError


def terminal(owner):
    project, run = fixture(owner)
    base = next(
        c
        for c in json.loads(
            Path("migration_baseline/bound-transition-vectors.json").read_text("utf-8")
        )
        if c["result"].get("evaluation")
        and c["work"].get("qualificationDraftPolicy")
        and c["work"]["selections"][0]["role"] == "context"
    )
    source, result = base["input"], base["result"]["evaluation"]
    evaluation.verify(result, source["plan"], source["evidence"])
    snapshot = m.ResearchSnapshot.objects.create(
        runId=run,
        revision=1,
        plan=stringify(source["plan"]),
        evidence=stringify(source["evidence"]),
        evaluation=stringify(result),
        report="Frozen original report",
        artifacts='{"report":"Frozen original report"}',
        approvedAt=timezone.now(),
    )
    m.ResearchEvaluation.objects.create(
        runId=run, revision=1, round=1, data=stringify(result), newEvidenceCount=0
    )
    state = json.loads(run.researchState)
    state["snapshotId"] = snapshot.pk
    run.researchState, run.status, run.currentStage, run.approvalStatus = (
        stringify(state),
        "completed",
        "complete",
        "approved",
    )
    run.save(
        update_fields=["researchState", "status", "currentStage", "approvalStatus"]
    )
    return project, run, snapshot


def command(run, **fields):
    run.refresh_from_db()
    return {
        "expectedRevision": json.loads(run.researchState)["revision"],
        "expectedUpdatedAt": iso_milliseconds(run.updatedAt),
        "idempotencyKey": uuid.uuid4().hex,
        **fields,
    }


@pytest.mark.django_db(transaction=True)
@pytest.mark.parametrize("exclude", [False, True])
def test_original_revision_can_exclude_but_cannot_reuse_withdrawn_memory(exclude):
    from django.db import transaction

    from need2code.research import memory

    owner = m.User.objects.create(
        id="reuse-owner", email="withdrawn-original@example.test"
    )
    project, run, snapshot = terminal(owner)
    old = m.ResearchEvidence.objects.filter(runId=run).order_by("id").first()
    source_project = m.Project.objects.create(userId=owner, title="Withdrawn origin")
    with transaction.atomic():
        memory.save_version(owner.pk, source_project.pk, json.loads(old.data), None)
    version = m.ResearchDocumentVersion.objects.get(
        documentId__originProjectId=source_project.pk
    )
    m.ResearchEvidenceLink.objects.create(
        evidenceId=old.pk, versionId=version, projectId=project.pk
    )
    original_hash = legacy_revisions.snapshot_hash(snapshot)
    draft = insights.mutate(
        owner.pk,
        project.pk,
        run.pk,
        command(
            run,
            action="draftCorrections",
            items=[
                {
                    "kind": "irrelevant" if exclude else "interpretation",
                    "hypothesisId": "h1",
                    "evidenceId": old.pk,
                    "reason": "The shared material is no longer authorized.",
                }
            ],
        ),
    )
    request = command(run, action="applyCorrections", draftId=draft["draftId"])
    if exclude:
        assert insights.mutate(owner.pk, project.pk, run.pk, request)["revision"] == 2
        copy = m.ResearchEvidence.objects.get(
            runId=run, revision=2, dedupeKey=old.dedupeKey
        )
        assert json.loads(copy.data)["metadata"]["excluded"] is True
    else:
        with pytest.raises(ResearchError, match="MEMORY_ACCESS_REVOKED"):
            insights.mutate(owner.pk, project.pk, run.pk, request)
        assert not m.ResearchEvidence.objects.filter(runId=run, revision=2).exists()
    snapshot.refresh_from_db()
    assert legacy_revisions.snapshot_hash(snapshot) == original_hash


def card():
    return {
        "template": "interview",
        "title": "Inspect one original task",
        "hypothesisIds": ["h1"],
        "audience": "Makers",
        "recruitment": "User invites consenting participants",
        "steps": ["Record the original action"],
        "questions": ["What happened?"],
        "metrics": [
            {
                "name": "example",
                "definition": "One recorded action",
                "decisionRule": "Review one example",
                "proposed": True,
            }
        ],
        "risks": [],
        "materials": [],
        "features": [
            {
                "name": "Observation log",
                "hypothesisId": "h1",
                "kind": "experiment",
                "measurement": "Preserve the original response",
            }
        ],
        "limitations": ["Not verified payment"],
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
def test_legacy_correction_revision_keeps_snapshot_and_scoped_completions(kind):
    owner = m.User.objects.create(id="reuse-owner", email="revision@example.test")
    project, run, snapshot = terminal(owner)
    saved = legacy_revisions.snapshot_hash(snapshot)
    old = m.ResearchEvidence.objects.filter(runId=run).order_by("id").first()
    spec = {
        "id": "followup",
        "kind": "extract",
        "sourceId": "web",
        "url": old.url,
        "language": "en",
        "hypothesisIds": ["h1"],
        "rationale": "Continue one original",
    }
    checkpoint = m.CollectionCheckpointV3.objects.create(
        runId=run.pk,
        revision=1,
        taskKey="original-checkpoint",
        sourceId="web",
        request=stringify(spec),
        state='{"cursor":"preserved"}',
    )
    task = m.ResearchTask.objects.create(
        runId=run,
        revision=1,
        round=1,
        taskKey="original-task",
        status="completed",
        spec=stringify({**spec, "checkpointId": checkpoint.pk}),
        result='{"status":"partial"}',
    )
    request = command(
        run,
        action="draftCorrections",
        items=[
            {
                "kind": kind,
                "hypothesisId": "h1",
                "evidenceId": old.pk,
                "reason": "User interpretation; not new evidence",
            }
        ],
    )
    drafted = insights.mutate(owner.pk, project.pk, run.pk, request)
    assert insights.mutate(owner.pk, project.pk, run.pk, request) == drafted
    apply = command(run, action="applyCorrections", draftId=drafted["draftId"])
    changed = insights.mutate(owner.pk, project.pk, run.pk, apply)
    assert changed["revision"] == 2
    assert insights.mutate(owner.pk, project.pk, run.pk, apply) == changed
    run.refresh_from_db()
    state = json.loads(run.researchState)
    assert (
        "snapshotId" not in state
        and state["revision"] == 2
        and run.currentStage == "analyzing"
    )
    assert "boundEvaluation" not in state["baseEvaluation"]
    assert state["scopeReuseParent"]["snapshotHash"] == saved
    snapshot.refresh_from_db()
    assert legacy_revisions.snapshot_hash(snapshot) == saved
    parent = legacy_evaluation.parent(run, state)
    assert parent["snapshotId"] == snapshot.pk
    new_checkpoint = m.CollectionCheckpointV3.objects.get(runId=run.pk, revision=2)
    copied_task = m.ResearchTask.objects.get(runId=run, revision=2)
    assert (
        json.loads(copied_task.spec)["checkpointId"]
        == new_checkpoint.pk
        != checkpoint.pk
    )
    assert (
        copied_task.result == task.result and new_checkpoint.state == checkpoint.state
    )
    source, _, _, _ = legacy_analysis.inputs(run, state)
    pending = analysis_scope.select(source)
    assert all(w["hypothesisId"] in state["dirtyHypothesisIds"] for w in pending)
    assert {c["evidenceId"] for c in state["corrections"]} <= {
        e["id"]
        for e in legacy_revisions.legacy_materials.read_rows(
            m.ResearchEvidence.objects.filter(runId=run, revision=2)
        )
    }
    if kind == "interpretation":
        assert state["dirtyHypothesisIds"] == ["h1"] and pending
        assert m.ResearchClaimV3.objects.filter(
            runId=run.pk, revision=2, hypothesisId="h2"
        ).exists()
        assert m.ResearchProcessedEvidenceV3.objects.filter(
            runId=run.pk, revision=2
        ).exists()


@pytest.mark.django_db(transaction=True)
@pytest.mark.parametrize("observed,region", [(False, None), (True, None)])
def test_legacy_confirmed_experiment_result_enters_new_revision(observed, region):
    owner = m.User.objects.create(
        id="reuse-owner", email="experiment-result@example.test"
    )
    project, run, snapshot = terminal(owner)
    saved_hash = legacy_revisions.snapshot_hash(snapshot)
    design = insights.mutate(
        owner.pk,
        project.pk,
        run.pk,
        command(
            run,
            action="saveExperiment",
            card=card(),
            expectedExperimentVersion=0,
            thresholdsConfirmed=False,
        ),
    )
    result = {
        "kind": "observed" if observed else "self_report",
        "observations": "The participant described one manual export.",
        "metrics": [],
        "sources": [],
        "limitations": ["One account"],
        "attested": True,
    }
    body = command(
        run,
        action="submitExperimentResult",
        experimentId=design["experimentId"],
        experimentVersion=1,
        language="en",
        directObservationConfirmed=observed,
        result=result,
    )
    with pytest.raises(ResearchError, match="EXPERIMENT_NOT_CONFIRMED"):
        insights.mutate(owner.pk, project.pk, run.pk, body)
    ready = insights.mutate(
        owner.pk,
        project.pk,
        run.pk,
        command(
            run,
            action="saveExperiment",
            experimentId=design["experimentId"],
            card=card(),
            expectedExperimentVersion=1,
            thresholdsConfirmed=True,
        ),
    )
    body = command(
        run,
        action="submitExperimentResult",
        experimentId=design["experimentId"],
        experimentVersion=ready["version"],
        language="en",
        directObservationConfirmed=observed,
        result=result,
    )
    submitted = insights.mutate(owner.pk, project.pk, run.pk, body)
    assert (
        submitted["revision"] == 2
        and insights.mutate(owner.pk, project.pk, run.pk, body) == submitted
    )
    row = m.ResearchExperimentResultV3.objects.get(pk=submitted["resultId"])
    assert row.experimentVersion == 2 and row.appliedRevision == 2
    material = next(
        json.loads(r.data)
        for r in m.ResearchEvidence.objects.filter(runId=run, revision=2)
        if json.loads(r.data).get("method") == "user_submitted_experiment"
    )
    assert material["metadata"]["directFeedbackVerified"] is observed
    assert material["metadata"]["paymentVerified"] is False
    assert material["metadata"]["marketAttribution"] == "unknown"
    assert (
        m.ResearchExperimentVersionV3.objects.filter(
            experimentId=design["experimentId"]
        ).count()
        == 2
    )
    snapshot.refresh_from_db()
    assert legacy_revisions.snapshot_hash(snapshot) == saved_hash


@pytest.mark.django_db(transaction=True)
def test_corrected_legacy_revision_completes_and_reuses_only_unchanged_scope():
    calls = []

    class Model(BaseHTTPRequestHandler):
        def log_message(self, *_):
            pass

        def do_POST(self):
            request = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
            payload = json.loads(request["messages"][1]["content"])
            payload = payload.get("originalInput", payload)
            calls.append(payload)
            if "outputLimits" in payload:
                value = {
                    "claims": [],
                    "scopeCoverage": payload["outputLimits"]["requiredScopeCoverage"],
                }
            else:
                value = output(payload)
            data = json.dumps(
                {
                    "choices": [
                        {
                            "message": {"content": stringify(value)},
                            "finish_reason": "stop",
                        }
                    ],
                    "usage": {
                        "prompt_tokens": 30,
                        "completion_tokens": 20,
                        "total_tokens": 50,
                    },
                }
            ).encode()
            self.send_response(200)
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)

    server = ThreadingHTTPServer(("127.0.0.1", 0), Model)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    try:
        owner = m.User.objects.create(
            id="reuse-owner",
            email="corrected-pipeline@example.test",
            llmProvider="openai",
            llmApiKey="synthetic",
            llmBaseUrl=f"http://127.0.0.1:{server.server_port}/v1",
            llmModel="fixture",
        )
        project, run, snapshot = terminal(owner)
        original_hash = legacy_revisions.snapshot_hash(snapshot)
        draft = insights.mutate(
            owner.pk,
            project.pk,
            run.pk,
            command(
                run,
                action="draftCorrections",
                items=[
                    {
                        "kind": "interpretation",
                        "hypothesisId": "h1",
                        "reason": "Reassess only this interpretation.",
                    }
                ],
            ),
        )
        insights.mutate(
            owner.pk,
            project.pk,
            run.pk,
            command(run, action="applyCorrections", draftId=draft["draftId"]),
        )
        for _ in range(50):
            run.refresh_from_db()
            if run.status == "awaiting_approval":
                break
            assert run.status == "running", run.error
            foreground.advance(owner.pk, project.pk, run.pk, command(run))
        run.refresh_from_db()
        assert run.status == "awaiting_approval"
        current = m.ResearchSnapshot.objects.get(runId=run, revision=2)
        result = json.loads(current.evaluation)
        evaluation.verify(
            result, json.loads(current.plan), json.loads(current.evidence)
        )
        receipts = result["boundEvaluation"]["scopeReceipts"]
        assert any(
            r.get("reusedFrom", {}).get("snapshotId") == snapshot.pk for r in receipts
        )
        analysis_calls = [c for c in calls if "outputLimits" in c]
        assert analysis_calls and all(
            c["outputLimits"]["allowedHypothesisIds"] == ["h1"] for c in analysis_calls
        )
        approval.approve_conclusion(
            owner.pk,
            project.pk,
            run.pk,
            command(run, approved=True, mode="report", snapshotId=current.pk),
        )
        foreground.advance(owner.pk, project.pk, run.pk, command(run))
        run.refresh_from_db()
        assert run.status == "completed"
        snapshot.refresh_from_db()
        assert legacy_revisions.snapshot_hash(snapshot) == original_hash
        assert m.ResearchUsage.objects.filter(runId=run, revision=2).count() == len(
            calls
        )
        view = insights.read(owner.pk, project.pk, run.pk)
        assert len(view["conclusions"]) == len(result["hypotheses"])
        assert view["semanticReviewSummary"] == result["semanticReviewSummary"]
        assert len(view["comparison"]) == 1
        assert view["comparison"][0]["fromRevision"] == 1
        assert view["comparison"][0]["reason"] == "correction"
    finally:
        server.shutdown()
        server.server_close()
        thread.join()
