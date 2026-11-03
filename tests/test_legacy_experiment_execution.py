import copy
import json
import threading
import uuid
from datetime import timedelta
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import pytest
from django.utils import timezone

from need2code.compat import iso_milliseconds
from need2code.core import models as m
from need2code.research import (
    approval,
    foreground,
    insights,
    model_client,
)
from need2code.research.identity import stringify
from need2code.research.persistence import ResearchError
from need2code.research.policies import EXECUTION_POLICIES

BASELINE = json.loads(
    Path("migration_baseline/bound-review-vectors.json").read_text("utf-8")
)


@pytest.mark.django_db(transaction=True)
@pytest.mark.parametrize("failure", ["commit", "unknown"])
@pytest.mark.parametrize("mode", ["handoff", "insight-completed", "insight-awaiting"])
def test_legacy_experiment_exact_repair_and_crash_replay(monkeypatch, failure, mode):
    case = copy.deepcopy(BASELINE["evaluations"][0])
    calls = []
    card = {
        k: v
        for k, v in BASELINE["experiments"][0]["parsed"][0].items()
        if k != "textPolicy"
    }
    cards = [
        {**card, "template": template}
        for template in (
            "interview",
            "prototype",
            "concierge_trial",
            "behavior_payment",
        )
    ]

    class Model(BaseHTTPRequestHandler):
        def log_message(self, *_):
            pass

        def do_POST(self):
            calls.append(
                json.loads(self.rfile.read(int(self.headers["Content-Length"])))
            )
            content = "{}" if len(calls) == 1 else stringify({"experiments": cards})
            raw = json.dumps(
                {
                    "choices": [
                        {"message": {"content": content}, "finish_reason": "stop"}
                    ],
                    "usage": {
                        "prompt_tokens": 20,
                        "completion_tokens": 17,
                        "total_tokens": 37,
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
            id="synthetic-owner",
            email="legacy-design@example.test",
            llmProvider="openai",
            llmApiKey="synthetic",
            llmBaseUrl=f"http://127.0.0.1:{server.server_port}/v1",
            llmModel="fixture",
        )
        project = m.Project.objects.create(userId=owner, title="Legacy design")
        state = {
            **EXECUTION_POLICIES,
            "revision": 1,
            "round": 1,
            "planVersion": 1,
            "snapshotId": "legacy-snapshot",
            "answers": {},
            "messages": [],
        }
        run = m.ValidationRun.objects.create(
            id="synthetic-run",
            projectId=project,
            engineVersion=3,
            objective="Legacy design",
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
            id="legacy-snapshot",
            runId=run,
            revision=1,
            plan=plan.data,
            evidence=stringify(case["evidence"]),
            evaluation=stringify(case["evaluation"]),
            report="# Historical report",
            artifacts=stringify(
                {"report": "# Historical report", "decisionBrief": case["brief"]}
            ),
        )

        def body(**extra):
            run.refresh_from_db()
            return {
                "expectedRevision": 1,
                "expectedUpdatedAt": iso_milliseconds(run.updatedAt),
                "idempotencyKey": uuid.uuid4().hex,
                **extra,
            }

        if mode == "handoff":
            approval.approve_conclusion(
                owner.pk,
                project.pk,
                run.pk,
                body(approved=True, mode="experiment", snapshotId=snapshot.pk),
            )
        elif mode == "insight-completed":
            run.status, run.currentStage = "completed", "complete"
            run.save(update_fields=["status", "currentStage"])
        design_request = body(action="draftExperiments")

        def start():
            if mode == "handoff":
                foreground.advance(owner.pk, project.pk, run.pk, body())
            else:
                insights.mutate(owner.pk, project.pk, run.pk, design_request)

        original_create = m.ResearchExperimentV3.objects.create

        def crash(**kwargs):
            raise RuntimeError("Lost after durable model response")

        original_request = model_client._request
        if failure == "commit":
            monkeypatch.setattr(m.ResearchExperimentV3.objects, "create", crash)
            with pytest.raises(RuntimeError, match="Lost after durable"):
                start()
            assert (
                len(calls) == 2
                and m.ResearchUsage.objects.filter(runId=run).count() == 2
            )
            assert (
                m.ResearchUsage.objects.filter(runId=run, status="failed").count() == 1
            )
        else:

            class ProcessLost(BaseException):
                pass

            async def lose_response(*args, **kwargs):
                await original_request(*args, **kwargs)
                raise ProcessLost()

            monkeypatch.setattr(model_client, "_request", lose_response)
            with pytest.raises(ProcessLost):
                start()
            assert (
                len(calls) == 1
                and m.ResearchUsage.objects.filter(runId=run).count() == 0
            )
            run.refresh_from_db()
            # Simulate an actual process disappearing and its lease expiring.
            run.leaseUntil = timezone.now() - timedelta(seconds=1)
            run.save(update_fields=["leaseUntil"])
            with pytest.raises(ResearchError, match="MODEL_RECOVERY_RESUME_REQUIRED"):
                foreground.advance(owner.pk, project.pk, run.pk, body())
            owner.llmModel = "changed-target"
            owner.save(update_fields=["llmModel"])
            with pytest.raises(
                ResearchError,
                match="FROZEN_WORK_CHANGED"
                if mode == "handoff"
                else "LEGACY_EXPERIMENT_DESIGN_CONTEXT_CHANGED",
            ):
                foreground.resume(owner.pk, project.pk, run.pk, body())
            owner.llmModel = "fixture"
            owner.save(update_fields=["llmModel"])
            monkeypatch.setattr(model_client, "_request", original_request)
        assert m.ResearchExperimentV3.objects.filter(runId=run.pk).count() == 0
        if failure == "commit":
            first = json.loads(calls[0]["messages"][1]["content"])
            repair = json.loads(calls[1]["messages"][1]["content"])
            assert repair["originalInput"] == first and repair["invalidOutput"] == "{}"
            assert repair["validation"]["issues"] == [
                {
                    "code": "invalid_type",
                    "path": ["experiments"],
                    "constraints": {"expected": "array"},
                }
            ]
            assert calls[0]["messages"][0] == calls[1]["messages"][0]
        step = m.AgentStep.objects.get(runId=run)
        frozen = step.input
        monkeypatch.setattr(m.ResearchExperimentV3.objects, "create", original_create)

        async def forbidden(*args, **kwargs):
            pytest.fail("Stored legacy response replay must not call the model")

        if failure == "commit":
            monkeypatch.setattr(model_client, "_request", forbidden)
        resume = body()
        foreground.resume(owner.pk, project.pk, run.pk, resume)
        foreground.resume(owner.pk, project.pk, run.pk, resume)
        advance = body()
        foreground.advance(owner.pk, project.pk, run.pk, advance)
        foreground.advance(owner.pk, project.pk, run.pk, advance)
        assert m.ResearchExperimentV3.objects.filter(runId=run.pk).count() == 4
        assert m.ResearchExperimentVersionV3.objects.filter(runId=run.pk).count() == 4
        step.refresh_from_db()
        assert step.input == frozen and step.status == "completed"
        assert m.ResearchUsage.objects.filter(runId=run).count() == (
            2 if failure == "commit" else 1
        )
        assert len(calls) == 2
        if failure == "unknown":
            attempts = list(
                m.ResearchMemoryOperation.objects.filter(
                    userId=owner.pk, scope__startswith=f"research-model:v1:{run.pk}:"
                )
            )
            assert sorted(json.loads(row.result)["status"] for row in attempts) == [
                "response",
                "started",
            ]
            assert calls[0] == calls[1]
            from need2code.research.reads import usage_data

            assert usage_data(run, owner.pk)["unknownOutcomeModelCalls"] == 1
        monkeypatch.setattr(model_client, "_request", forbidden)
        if mode != "handoff":
            run.refresh_from_db()
            assert (run.status, run.currentStage) == (
                ("completed", "complete")
                if mode == "insight-completed"
                else ("awaiting_approval", "reporting")
            )
            final_state = json.loads(run.researchState)
            allowed = final_state.pop("allowedUnknownAttemptIds")
            assert allowed == []
            assert final_state == state
            replay = insights.mutate(owner.pk, project.pk, run.pk, design_request)
            assert len(replay["experimentIds"]) == 4 and replay["revision"] == 1
            assert m.ResearchExperimentV3.objects.filter(runId=run.pk).count() == 4
            snapshot.refresh_from_db()
            assert snapshot.artifacts == stringify(
                {"report": "# Historical report", "decisionBrief": case["brief"]}
            )
            return
        foreground.advance(owner.pk, project.pk, run.pk, body())
        run.refresh_from_db()
        snapshot.refresh_from_db()
        assert run.status == "completed" and run.currentStage == "complete"
        assert json.loads(run.researchState) == {**state, "artifactMode": "experiment"}
        assert "UNVALIDATED" in json.loads(snapshot.artifacts)["prd"]
        assert snapshot.plan == plan.data and snapshot.evaluation == stringify(
            case["evaluation"]
        )
    finally:
        server.shutdown()
        server.server_close()
        thread.join()
