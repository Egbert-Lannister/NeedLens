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
from need2code.research import foreground, legacy_planning, model_client, reads
from need2code.research.identity import stringify
from need2code.research.persistence import ResearchError
from need2code.research.policies import EXECUTION_POLICIES

VECTORS = json.loads(
    Path("migration_baseline/legacy-planning-vectors.json").read_text("utf-8")
)


@pytest.mark.django_db(transaction=True)
@pytest.mark.parametrize("failure", ["commit", "unknown"])
def test_legacy_planning_repair_and_original_step_recovery(failure, monkeypatch):
    vector = next(
        item
        for item in VECTORS
        if item["name"] == "scope_repair"
        and item["policy"] == "bounded-narrative-v1"
        and item["input"]["markets"][0]["language"] == "en"
    )
    calls = []
    outputs = [vector["responses"][0], {}, vector["responses"][1]]

    class Model(BaseHTTPRequestHandler):
        def log_message(self, *_):
            pass

        def do_POST(self):
            calls.append(
                json.loads(self.rfile.read(int(self.headers["Content-Length"])))
            )
            content = stringify(outputs[min(len(calls) - 1, len(outputs) - 1)])
            body = json.dumps(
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
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

    server = ThreadingHTTPServer(("127.0.0.1", 0), Model)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    try:
        owner = m.User.objects.create(
            id="synthetic-owner",
            email="legacy-plan@example.test",
            llmProvider="openai",
            llmApiKey="synthetic",
            llmBaseUrl=f"http://127.0.0.1:{server.server_port}/v1",
            llmModel="fixture",
        )
        project = m.Project.objects.create(userId=owner, **vector["input"]["project"])
        state = {
            **EXECUTION_POLICIES,
            "revision": 1,
            "round": 1,
            "planVersion": 0,
            "answers": vector["input"]["answers"],
            "messages": [],
            "markets": vector["input"]["markets"],
            "sourceIds": ["web"],
        }
        run = m.ValidationRun.objects.create(
            projectId=project,
            engineVersion=3,
            objective=vector["input"]["objective"],
            status="failed",
            currentStage="planning",
            researchState=stringify(state),
        )
        saved_input = {
            **copy.deepcopy(vector["input"]),
            "history": [
                {"role": "user", "content": legacy_planning.PREFERENCE_PREFIX + "[]"}
            ],
        }
        old_step = m.AgentStep.objects.create(
            runId=run,
            sequence=1,
            stage="planning",
            tool="research_planning",
            status="running",
            input=stringify({"revision": 1, "round": 1, "planningInput": saved_input}),
            output='{"retained":"original output"}',
            error="old process stopped",
        )
        before = (old_step.input, old_step.output, old_step.error)

        def body(**extra):
            run.refresh_from_db()
            return {
                "expectedRevision": 1,
                "expectedUpdatedAt": iso_milliseconds(run.updatedAt),
                "idempotencyKey": uuid.uuid4().hex,
                **extra,
            }

        resume = body()
        foreground.resume(owner.pk, project.pk, run.pk, resume)
        foreground.resume(owner.pk, project.pk, run.pk, resume)
        assert not calls
        original_commit = legacy_planning.commit
        original_request = model_client._request
        if failure == "commit":

            def crash(*args):
                original_commit(*args)
                raise RuntimeError("after original plan creation")

            monkeypatch.setattr(legacy_planning, "commit", crash)
            with pytest.raises(RuntimeError):
                foreground.advance(owner.pk, project.pk, run.pk, body())
            assert (
                len(calls) == 3
                and not m.ResearchPlan.objects.filter(runId=run).exists()
            )
            monkeypatch.setattr(legacy_planning, "commit", original_commit)
        else:

            class ProcessLost(BaseException):
                pass

            async def lose_response(*args, **kwargs):
                await original_request(*args, **kwargs)
                raise ProcessLost()

            monkeypatch.setattr(model_client, "_request", lose_response)
            with pytest.raises(ProcessLost):
                foreground.advance(owner.pk, project.pk, run.pk, body())
            assert (
                len(calls) == 1
                and not m.ResearchUsage.objects.filter(runId=run).exists()
            )
            # The retry uses the same request, so repeat the lost provider reply.
            outputs.insert(1, outputs[0])
            monkeypatch.setattr(model_client, "_request", original_request)
            m.ValidationRun.objects.filter(pk=run.pk).update(
                leaseUntil=timezone.now() - timedelta(seconds=1)
            )
            with pytest.raises(ResearchError, match="RESUME_REQUIRED"):
                foreground.advance(owner.pk, project.pk, run.pk, body())
        foreground.resume(owner.pk, project.pk, run.pk, body())
        # Model target changes invalidate the frozen work, without another call.
        owner.llmModel = "different"
        owner.save(update_fields=["llmModel"])
        with pytest.raises(ResearchError, match="FROZEN_WORK_CHANGED"):
            foreground.advance(owner.pk, project.pk, run.pk, body())
        owner.llmModel = "fixture"
        owner.save(update_fields=["llmModel"])
        request = body()
        foreground.advance(owner.pk, project.pk, run.pk, request)
        foreground.advance(owner.pk, project.pk, run.pk, request)
        assert len(calls) == (3 if failure == "commit" else 4)
        assert calls[0] == legacy_planning.planning_model.request(
            "fixture", saved_input
        )
        final_plan = m.ResearchPlan.objects.get(runId=run)
        assert json.loads(final_plan.data) == vector["expected"]["plan"]
        run.refresh_from_db()
        after = json.loads(run.researchState)
        assert run.status == "awaiting_plan" and run.serverAdvance is False
        assert after["revision"] == 1 and after["planVersion"] == 1
        assert all(after[key] == value for key, value in EXECUTION_POLICIES.items())
        old_step.refresh_from_db()
        assert (old_step.input, old_step.output, old_step.error) == before
        assert old_step.status == "recovered"
        assert reads.usage_data(run, owner.pk)["unknownOutcomeModelCalls"] == (
            1 if failure == "unknown" else 0
        )
    finally:
        server.shutdown()
        server.server_close()
        thread.join()
