import copy
import json
import threading
import uuid
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import pytest
from django.utils import timezone

from need2code.compat import iso_milliseconds
from need2code.core import models as m
from need2code.research import (
    foreground,
    legacy_analysis,
    legacy_evaluation,
    legacy_recovery,
    legacy_replanning,
    legacy_reporting,
)
from need2code.research.identity import stringify
from need2code.research.legacy_bound import (
    analysis_scope,
    bound_work,
    evaluation,
    progress,
)
from need2code.research.policies import EXECUTION_POLICIES


def fixture(owner, factual=False, version=4, with_brief=False):
    vectors = json.loads(
        Path("migration_baseline/bound-transition-vectors.json").read_text("utf-8")
    )
    base = next(
        c
        for c in vectors
        if bool(c["work"].get("qualificationDraftPolicy")) == (version == 4)
        and c["work"].get("reportPresentationPolicy") == "separate-audit-v1"
        and c["work"]["stage"] == "draft"
        and (c["work"]["selections"][0]["role"] == "support") == factual
    )
    source = copy.deepcopy(base["input"])
    plan = source["plan"]
    if with_brief:
        sample = json.loads(
            Path("migration_baseline/bound-review-vectors.json").read_text("utf-8")
        )["evaluations"][0]
        plan["decisionFrame"] = sample["plan"]["decisionFrame"]
    project = m.Project.objects.create(userId=owner, title="Original evaluation")
    state = {
        **EXECUTION_POLICIES,
        "revision": 1,
        "round": 1,
        "planVersion": 1,
        "answers": {},
        "messages": [],
        "markets": plan["markets"],
        "sourceIds": plan["sourceIds"],
        "sourceStatuses": source["sourceStatuses"],
        "lastEvidenceCount": 0,
        "noProgressRounds": 0,
        "informationKeys": [],
        "informationProgress": progress.empty(),
    }
    if version == 3:
        state["executionPolicyBundle"] = "research-execution-v3"
        state.pop("qualificationDraftPolicy")
    run = m.ValidationRun.objects.create(
        id=source["reviewScope"]["runId"],
        projectId=project,
        engineVersion=3,
        objective=plan["objective"],
        status="running",
        currentStage="evaluating",
        researchState=stringify(state),
    )
    m.ResearchPlan.objects.create(
        runId=run,
        revision=1,
        version=1,
        data=stringify(plan),
        approvedAt=timezone.now(),
    )
    for item in source["evidence"]:
        m.ResearchEvidence.objects.create(
            id=item["id"],
            runId=run,
            revision=1,
            dedupeKey=item["id"],
            contentHash=item["contentHash"],
            independentKey=item["independentKey"],
            sourceId=item["sourceId"],
            kind=item["kind"],
            url=item["url"],
            data=stringify(item),
            hypothesisIds=stringify(item["hypothesisIds"]),
        )
    for item in source["claims"]:
        m.ResearchClaimV3.objects.create(
            runId=run.pk,
            revision=1,
            hypothesisId=item["hypothesisId"],
            language=item["language"],
            region=item.get("region"),
            semanticKey=item["storageKey"],
            statement=item["statement"],
            data=stringify(item),
        )
    for key in source["processedKeys"]:
        m.ResearchProcessedEvidenceV3.objects.create(
            runId=run.pk, revision=1, evidenceId=key
        )
    # The original factual fixture adds originals after its census. Complete that
    # synthetic prerequisite explicitly; production must send it back to analysis.
    if factual:
        context, claims, rows, _ = legacy_analysis.inputs(run, state)
        for row, original in zip(rows, context["evidence"], strict=True):
            works = [
                w
                for chunk in analysis_scope.chunks([original])
                for hypothesis in plan["hypotheses"]
                if (w := analysis_scope.work_for(context, chunk, hypothesis["id"]))
                is not None
            ]
            updated = analysis_scope.register(
                original, works, [c for c in claims if row.pk in c["evidenceIds"]]
            )
            row.data = stringify(updated)
            row.hypothesisIds = stringify(updated["hypothesisIds"])
            row.save(update_fields=["data", "hypothesisIds"])
            for work in works:
                m.ResearchProcessedEvidenceV3.objects.get_or_create(
                    runId=run.pk, revision=1, evidenceId=work["key"]
                )
    for gap in source["gaps"]:
        m.ResearchGapV3.objects.create(
            runId=run.pk,
            revision=1,
            gapKey=gap["id"],
            hypothesisId=gap["hypothesisId"],
            kind=gap["kind"],
            language=gap["language"],
            region=gap.get("region"),
            status=gap["status"],
            data=stringify(gap),
        )
    return project, run


def output(payload):
    if "knownUrls" in payload:
        return {"tasks": []}
    if payload.get("protocol") == "decision-brief-v1":
        if "fragments" in payload:
            return {
                "checks": [
                    {
                        "id": id,
                        "verdict": "bounded",
                        "reason": "Synthetic scope check only.",
                    }
                    for id in [
                        *[f["id"] for f in payload["fragments"]],
                        *payload["globalChecks"],
                    ]
                ]
            }
        sample = json.loads(
            Path("migration_baseline/bound-review-vectors.json").read_text("utf-8")
        )["evaluations"][0]
        content = copy.deepcopy(sample["brief"]["content"])
        content["recommendation"]["statementIds"] = [
            s["id"] for s in payload["sourceStatements"]
        ]
        if not payload["sourceStatements"]:
            content["recommendation"]["optionId"] = "hold"
        return content
    if "selections" in payload:
        return {
            "statements": [
                {
                    "kind": "fact",
                    "role": s["role"],
                    "text": s["quote"],
                    "selectionRefs": [s["ref"]],
                    **(
                        {"optionalQualifications": []}
                        if payload.get("qualificationDraftPolicy")
                        else {"qualificationRefs": []}
                        if "qualificationRegistry" in payload
                        else {}
                    ),
                }
                for s in payload["selections"]
            ]
        }
    if "units" in payload:
        return {
            "checks": [
                {
                    "statementRef": u["statementRef"],
                    "atomic": True,
                    "assertions": [
                        {
                            "fragmentRef": f["fragmentRef"],
                            "assessment": "supported",
                            "quoteRefs": [
                                q["quoteRef"]
                                for original in u["originals"]
                                for q in original["quotes"]
                            ],
                        }
                        for f in u["fragments"]
                    ],
                    "applicability": {
                        "hypothesisFit": "contextual"
                        if u["role"] == "context"
                        else "direct",
                        "audienceFit": "match",
                        **{
                            key: "preserved"
                            for key in ("actor", "market", "role", "modality")
                        },
                        "counterevidence": "not_applicable",
                    },
                    "omissionWitnesses": [],
                    "qualificationChecks": [
                        {
                            "qualificationRef": q["qualificationRef"],
                            "assessment": "warranted",
                            "quoteRefs": [
                                quote["quoteRef"]
                                for original in u["originals"]
                                if original["selectionRef"] == q["selectionRef"]
                                for quote in original["quotes"]
                            ],
                            "reason": "Synthetic engineering check only.",
                        }
                        for q in u.get("qualifications", [])
                    ],
                    "reason": "Synthetic engineering check only.",
                    "limitations": [],
                }
                for u in payload["units"]
            ]
        }
    if "allowedDefiniteStatus" in payload:
        return {
            "status": "supported"
            if payload["allowedDefiniteStatus"]
            else "insufficient",
            "statementIds": [s["id"] for s in payload["statements"]],
            "gaps": [
                {
                    "gapId": g["gapId"],
                    "status": "user_required"
                    if g["kind"] == "payment_behavior"
                    else "answered"
                    if payload["allowedDefiniteStatus"]
                    else "open",
                    "statementIds": []
                    if g["kind"] == "payment_behavior"
                    else [s["id"] for s in payload["statements"]],
                }
                for g in payload["gaps"]
            ],
        }
    if "proposed" in payload:
        return {
            "hypothesisResolved": payload["proposed"]["status"] != "insufficient",
            "gaps": [
                {"gapId": g["gapId"], "resolved": g["status"] == "answered"}
                for g in payload["proposed"]["gaps"]
            ],
        }
    return {
        "sufficiency": "insufficient",
        "opportunity": "uncertain",
        "statementIds": [s["id"] for s in payload["statements"]],
    }


@pytest.mark.django_db(transaction=True)
@pytest.mark.parametrize(
    "failed_phase,factual,version,with_brief",
    [
        (None, False, 4, False),
        (None, True, 4, False),
        ("review", False, 4, False),
        ("draft", False, 4, False),
        (None, False, 3, True),
        (None, False, 4, True),
    ],
)
def test_original_evaluation_durable_replay_and_content_failure(
    failed_phase, factual, version, with_brief, monkeypatch
):
    calls = []

    class Model(BaseHTTPRequestHandler):
        def log_message(self, *_):
            pass

        def do_POST(self):
            request = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
            calls.append(request)
            payload = json.loads(request["messages"][1]["content"])
            payload = payload.get("originalInput", payload)
            value = (
                {}
                if failed_phase == "review"
                and "units" in payload
                or failed_phase == "draft"
                and "selections" in payload
                else output(payload)
            )
            raw = json.dumps(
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
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(raw)))
            self.end_headers()
            self.wfile.write(raw)

    server = ThreadingHTTPServer(("127.0.0.1", 0), Model)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    try:
        owner = m.User.objects.create(
            id="reuse-owner",
            email="old-evaluation@example.test",
            llmProvider="openai",
            llmApiKey="synthetic",
            llmBaseUrl=f"http://127.0.0.1:{server.server_port}/v1",
            llmModel="fixture",
        )
        project, run = fixture(
            owner, factual=factual, version=version, with_brief=with_brief
        )

        def body():
            run.refresh_from_db()
            return {
                "expectedRevision": 1,
                "expectedUpdatedAt": iso_milliseconds(run.updatedAt),
                "idempotencyKey": uuid.uuid4().hex,
            }

        commit = legacy_evaluation.commit

        def crash(*args):
            commit(*args)
            raise RuntimeError("evaluation writes rolled back")

        monkeypatch.setattr(legacy_evaluation, "commit", crash)
        with pytest.raises(RuntimeError, match="rolled back"):
            foreground.advance(owner.pk, project.pk, run.pk, body())
        run.refresh_from_db()
        saved = json.loads(run.researchState)
        assert saved.get("evaluationWork") is None
        step = m.AgentStep.objects.get(pk=saved[legacy_evaluation.MARKER]["stepId"])
        work = json.loads(step.input)
        assert not work["analysisPending"]
        assert len(calls) == 1
        monkeypatch.setattr(legacy_evaluation, "commit", commit)
        foreground.resume(owner.pk, project.pk, run.pk, body())
        request = body()
        foreground.advance(owner.pk, project.pk, run.pk, request)
        foreground.advance(owner.pk, project.pk, run.pk, request)
        assert (
            len(calls) == 1 and m.ResearchUsage.objects.filter(runId=run).count() == 1
        )
        run.refresh_from_db()
        if failed_phase == "draft":
            assert run.status == "failed" and run.error == "BOUND_EVALUATION_BLOCKED"
            before = run.researchState
            from need2code.research.persistence import ResearchError

            with pytest.raises(ResearchError, match="BOUND_EVALUATION_BLOCKED"):
                foreground.resume(owner.pk, project.pk, run.pk, body())
            run.refresh_from_db()
            assert run.researchState == before and len(calls) == 1
            return
        # A second loss after the independent review must also replay the response.
        monkeypatch.setattr(legacy_evaluation, "commit", crash)
        with pytest.raises(RuntimeError, match="rolled back"):
            foreground.advance(owner.pk, project.pk, run.pk, body())
        count = len(calls)
        monkeypatch.setattr(legacy_evaluation, "commit", commit)
        foreground.resume(owner.pk, project.pk, run.pk, body())
        foreground.advance(owner.pk, project.pk, run.pk, body())
        assert len(calls) == count
        for _ in range(40):
            run.refresh_from_db()
            if run.currentStage != "evaluating":
                break
            foreground.advance(owner.pk, project.pk, run.pk, body())
        run.refresh_from_db()
        assert (
            run.currentStage in ("replanning", "reporting") and run.status == "running"
        )
        state = json.loads(run.researchState)
        assert state["evaluationWork"]["status"] == "completed"
        source, _, _, _ = legacy_evaluation.inputs(run, state)
        committed_source = json.loads(
            m.AgentStep.objects.filter(
                runId=run, stage="evaluating", status="completed"
            )
            .order_by("-sequence")
            .first()
            .input
        )["source"]
        bound_work.verify(committed_source, state["evaluationWork"])
        row = m.ResearchEvaluation.objects.get(runId=run, revision=1, round=1)
        result = json.loads(row.data)
        evaluation.verify(result, source["plan"], source["evidence"])
        assert result["informationGainAudit"]["measurement"] == "measured"
        assert len(calls) == m.ResearchUsage.objects.filter(runId=run).count()
        assert all(
            r["status"] == ("failed" if failed_phase else "pass")
            for r in result["boundEvaluation"]["reviews"]
        )
        for handler in (legacy_replanning, legacy_reporting):
            run.refresh_from_db()
            if run.currentStage != handler.NODE:
                continue
            original_commit = handler.commit

            def rollback(*args, original_commit=original_commit):
                original_commit(*args)
                raise RuntimeError("report pipeline transaction rolled back")

            monkeypatch.setattr(handler, "commit", rollback)
            with pytest.raises(RuntimeError, match="transaction rolled back"):
                foreground.advance(owner.pk, project.pk, run.pk, body())
            count = len(calls)
            assert not m.ResearchSnapshot.objects.filter(runId=run).exists()
            monkeypatch.setattr(handler, "commit", original_commit)
            foreground.resume(owner.pk, project.pk, run.pk, body())
            request = body()
            foreground.advance(owner.pk, project.pk, run.pk, request)
            foreground.advance(owner.pk, project.pk, run.pk, request)
            assert len(calls) == count
        run.refresh_from_db()
        assert run.status == "awaiting_approval" and run.approvalStatus == "requested"
        snapshot = m.ResearchSnapshot.objects.get(runId=run)
        artifacts = json.loads(snapshot.artifacts)
        assert "Collection disclosure" in snapshot.report
        assert ("decisionBrief" in artifacts) == with_brief
        legacy_recovery.command(
            owner.pk,
            project.pk,
            run.pk,
            {**body(), "approved": True, "mode": "report", "snapshotId": snapshot.pk},
            "approve",
        )
        count = len(calls)
        foreground.advance(owner.pk, project.pk, run.pk, body())
        run.refresh_from_db()
        assert run.status == "completed" and run.currentStage == "complete"
        assert len(calls) == count == m.ResearchUsage.objects.filter(runId=run).count()
    finally:
        server.shutdown()
        server.server_close()
        thread.join(5)
