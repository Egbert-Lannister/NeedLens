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
from need2code.research import approval, foreground, model_client, reads
from need2code.research.identity import stringify
from need2code.research.persistence import ResearchError
from need2code.research.policies import EXECUTION_POLICIES

BASE = json.loads(
    Path("migration_baseline/legacy-handoff-vectors.json").read_text("utf-8")
)


@pytest.mark.django_db(transaction=True)
@pytest.mark.parametrize("verdict", ["proposal_only", "contains_factual_claim"])
def test_legacy_mvp_review_crash_atomic_publication_and_receipt(verdict, monkeypatch):
    case = copy.deepcopy(BASE["fixture"])
    calls = []

    class Model(BaseHTTPRequestHandler):
        def log_message(self, *_):
            pass

        def do_POST(self):
            request = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
            calls.append(request)
            if len(calls) == 1:
                content = '{"features":[],"features":[]}'
            elif len(calls) == 2:
                content = stringify(BASE["calls"][0]["data"])
            else:
                value = copy.deepcopy(BASE["calls"][1]["data"])
                value["checks"][0]["verdict"] = verdict
                content = stringify(value)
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
            email="legacy-mvp@example.test",
            llmProvider="openai",
            llmApiKey="synthetic",
            llmBaseUrl=f"http://127.0.0.1:{server.server_port}/v1",
            llmModel="fixture",
        )
        project = m.Project.objects.create(userId=owner, title="Legacy MVP")
        state = {
            **EXECUTION_POLICIES,
            "revision": 1,
            "round": 1,
            "planVersion": 1,
            "snapshotId": "legacy-mvp-snapshot",
        }
        run = m.ValidationRun.objects.create(
            id="synthetic-run",
            projectId=project,
            engineVersion=3,
            objective="Legacy MVP",
            status="awaiting_approval",
            currentStage="reporting",
            approvalStatus="requested",
            researchState=stringify(state),
        )
        m.ResearchPlan.objects.create(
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
            id="legacy-mvp-snapshot",
            runId=run,
            revision=1,
            plan=stringify(case["plan"]),
            evidence=stringify(case["evidence"]),
            evaluation=stringify(case["evaluation"]),
            report="# Frozen report",
            artifacts=stringify({"report": "# Frozen report"}),
        )

        def body(**extra):
            run.refresh_from_db()
            return {
                "expectedRevision": 1,
                "expectedUpdatedAt": iso_milliseconds(run.updatedAt),
                "idempotencyKey": uuid.uuid4().hex,
                **extra,
            }

        assert (
            reads.run_detail(owner.pk, project.pk, run.pk)["research"][
                "legacyMvpSupported"
            ]
            is True
        )
        approval.approve_conclusion(
            owner.pk,
            project.pk,
            run.pk,
            body(approved=True, mode="mvp", snapshotId=snapshot.pk),
        )
        original = m.AiOutput.objects.get_or_create

        def crash(**kwargs):
            raise RuntimeError("Lost at artifact publication")

        if verdict == "proposal_only":
            monkeypatch.setattr(m.AiOutput.objects, "get_or_create", crash)
            with pytest.raises(RuntimeError, match="Lost at artifact publication"):
                foreground.advance(owner.pk, project.pk, run.pk, body())
        else:
            with pytest.raises(
                ResearchError, match="BOUND_HANDOFF_DESIGN_CONTAINS_UNVERIFIED"
            ):
                foreground.advance(owner.pk, project.pk, run.pk, body())
        assert (
            len(calls) == 3 and m.ResearchUsage.objects.filter(runId=run).count() == 3
        )
        repair = json.loads(calls[1]["messages"][1]["content"])
        assert repair["validation"]["jsonFailure"] == "duplicate_keys"
        assert repair["jsonStructureInstruction"].startswith(
            "Return a single complete JSON object."
        )
        assert (
            json.loads(calls[2]["messages"][1]["content"]) == BASE["calls"][1]["input"]
        )
        snapshot.refresh_from_db()
        assert (
            json.loads(snapshot.artifacts) == {"report": "# Frozen report"}
            and m.AiOutput.objects.count() == 0
        )
        monkeypatch.setattr(m.AiOutput.objects, "get_or_create", original)

        async def forbidden(*args, **kwargs):
            pytest.fail("Completed responses must replay without model requests")

        monkeypatch.setattr(model_client, "_request", forbidden)
        if verdict != "proposal_only":
            with pytest.raises(
                ResearchError, match="BOUND_HANDOFF_DESIGN_CONTAINS_UNVERIFIED"
            ):
                foreground.resume(owner.pk, project.pk, run.pk, body())
            assert m.AiOutput.objects.count() == 0
            return
        foreground.resume(owner.pk, project.pk, run.pk, body())
        advance = body()
        foreground.advance(owner.pk, project.pk, run.pk, advance)
        foreground.advance(owner.pk, project.pk, run.pk, advance)
        run.refresh_from_db()
        snapshot.refresh_from_db()
        assert (
            run.status == "completed"
            and run.currentStage == "complete"
            and m.AiOutput.objects.count() == 4
        )
        assert m.ResearchUsage.objects.filter(runId=run).count() == 3
        artifacts = json.loads(snapshot.artifacts)
        assert (
            artifacts["prd"] == BASE["expected"]["prd"]
            and artifacts["prompt"] == BASE["expected"]["prompt"]
        )
        exported = reads.snapshot_export(owner.pk, project.pk, run.pk, snapshot.pk)
        assert exported["artifactVerification"]["boundHandoff"] == {
            "status": "verified"
        }
        artifacts["prd"] = "An invented successful result"
        snapshot.artifacts = stringify(artifacts)
        snapshot.save(update_fields=["artifacts"])
        exported = reads.snapshot_export(owner.pk, project.pk, run.pk, snapshot.pk)
        assert (
            exported["artifactVerification"]["boundHandoff"]["error"]
            == "LEGACY_HANDOFF_CONTENT_CHANGED"
        )
        assert exported["artifacts"]["prd"] == artifacts["prd"]
        assert (
            "prd"
            not in reads.run_detail(owner.pk, project.pk, run.pk)["research"][
                "artifacts"
            ]
        )
    finally:
        server.shutdown()
        server.server_close()
        thread.join()
