import json
import os
import subprocess
import sys
import threading
import uuid
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import pytest
from django.db import close_old_connections, transaction

from need2code.compat import iso_milliseconds
from need2code.core import models as m
from need2code.research import approval, evidence, foreground, legacy_approval, memory
from need2code.research.identity import stringify
from need2code.research.persistence import ResearchError
from need2code.research.policies import EXECUTION_POLICIES


@pytest.mark.django_db(transaction=True)
@pytest.mark.parametrize(
    "scenario", ["empty", "replay", "old-replay", "old-changed", "revoked"]
)
def test_legacy_plan_confirmation_memory_recovery_and_authorization(
    scenario, monkeypatch, tmp_path
):
    if scenario == "revoked":
        # SQLite :memory: is local to each connection. A real file database is
        # required to test revocation concurrently with the network request.
        script = """
import django, sys, pytest
django.setup()
from django.core.management import call_command
call_command('migrate', verbosity=0)
sys.path.insert(0, 'tests')
from test_legacy_approval_execution import exercise
with pytest.MonkeyPatch.context() as patch:
    exercise('revoked', patch)
"""
        result = subprocess.run(
            [sys.executable, "-c", script],
            check=False,
            env={
                **os.environ,
                "NEED2CODE_DATABASE": str(tmp_path / "legacy-approval.db"),
            },
            capture_output=True,
            timeout=50,
            creationflags=subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0,
        )
        assert result.returncode == 0, result.stderr.decode(errors="replace")
    else:
        exercise(scenario, monkeypatch)


def exercise(scenario, monkeypatch):
    calls, entered, proceed = [], threading.Event(), threading.Event()

    class Model(BaseHTTPRequestHandler):
        def log_message(self, *_):
            pass

        def do_POST(self):
            request = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
            calls.append(request)
            payload = json.loads(request["messages"][1]["content"])
            if scenario == "revoked":
                entered.set()
                assert proceed.wait(20)
            value = {
                "results": [
                    {
                        "versionId": item["versionId"],
                        "relevant": True,
                        "rationale": "Original workflow is relevant",
                        "marketMatches": True,
                        "targetMatches": True,
                        "staleRisk": False,
                        "limitations": ["Stored original only"],
                    }
                    for item in payload["candidates"]
                ]
            }
            body = json.dumps(
                {
                    "choices": [
                        {
                            "message": {"content": stringify(value)},
                            "finish_reason": "stop",
                        }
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
            email="legacy-memory@example.test",
            llmProvider="openai",
            llmApiKey="synthetic",
            llmBaseUrl=f"http://127.0.0.1:{server.server_port}/v1",
            llmModel="fixture",
        )
        origin = m.Project.objects.create(userId=owner, title="Origin")
        target = m.Project.objects.create(userId=owner, title="Target")

        def guard(revision=0, **extra):
            return {
                "expectedRevision": revision,
                "idempotencyKey": uuid.uuid4().hex,
                **extra,
            }

        group = memory.group_name(owner.pk, guard(name="Original source group"))["id"]
        for project in (origin, target):
            memory.move(owner.pk, guard(projectId=project.pk, groupId=group))
        source = m.ValidationRun.objects.create(
            projectId=origin,
            engineVersion=3,
            objective="Source",
            status="completed",
            researchState='{"revision":1}',
        )
        if scenario != "empty":
            with transaction.atomic():
                evidence.store(
                    source,
                    1,
                    [
                        {
                            "sourceId": "web",
                            "kind": "discussion",
                            "url": "https://example.test/original",
                            "text": "Our original research notes lose context.",
                            "language": "en",
                            "retrievedAt": "2026-01-02T00:00:00.000Z",
                            "completeness": "full",
                        }
                    ],
                    [],
                )
        vector = next(
            item
            for item in json.loads(
                Path("migration_baseline/legacy-planning-vectors.json").read_text(
                    "utf-8"
                )
            )
            if item["name"] == "valid"
            and item["policy"] == "bounded-narrative-v1"
            and item["input"]["markets"][0]["language"] == "en"
        )
        plan = vector["expected"]["plan"]
        state = {
            **EXECUTION_POLICIES,
            "revision": 1,
            "round": 1,
            "planVersion": 1,
            "answers": {},
            "messages": [],
            "markets": plan["markets"],
            "sourceIds": plan["sourceIds"],
        }
        run = m.ValidationRun.objects.create(
            projectId=target,
            engineVersion=3,
            objective=plan["objective"],
            status="awaiting_plan",
            currentStage="planning",
            researchState=stringify(state),
        )
        row = m.ResearchPlan.objects.create(
            runId=run, revision=1, version=1, data=stringify(plan)
        )

        def body(**extra):
            run.refresh_from_db()
            return guard(1, expectedUpdatedAt=iso_milliseconds(run.updatedAt), **extra)

        if scenario in ("replay", "old-replay", "old-changed"):
            original = legacy_approval.commit

            def crash(*args):
                original(*args)
                raise RuntimeError("after business writes")

            monkeypatch.setattr(legacy_approval, "commit", crash)
            with pytest.raises(RuntimeError, match="after business writes"):
                approval.approve_plan(owner.pk, target.pk, run.pk, body(version=1))
            row.refresh_from_db()
            assert (
                row.approvedAt is None
                and not m.ResearchTask.objects.filter(runId=run).exists()
            )
            assert not m.ResearchMemoryUsage.objects.filter(runId=run.pk).exists()
            monkeypatch.setattr(legacy_approval, "commit", original)
            if scenario.startswith("old-"):
                run.refresh_from_db()
                original_state = json.loads(run.researchState)
                original_state.pop(legacy_approval.MARKER)
                run.researchState, run.status = (
                    stringify(original_state),
                    "awaiting_plan",
                )
                run.save(update_fields=["researchState", "status"])
                if scenario == "old-changed":
                    original_candidates = legacy_approval.candidates
                    monkeypatch.setattr(
                        legacy_approval,
                        "candidates",
                        lambda r: [
                            {**item, "contentHash": "0" * 64}
                            for item in original_candidates(r)
                        ],
                    )
                    with pytest.raises(
                        ResearchError,
                        match="LEGACY_MEMORY_APPLICABILITY_CONTEXT_CHANGED",
                    ):
                        foreground.resume(owner.pk, target.pk, run.pk, body())
                    assert len(calls) == 1
                    row.refresh_from_db()
                    assert row.approvedAt is None
                    return
            foreground.resume(owner.pk, target.pk, run.pk, body())
            foreground.advance(owner.pk, target.pk, run.pk, body())
        elif scenario == "revoked":
            errors = []
            request = body(version=1)

            def invoke():
                close_old_connections()
                try:
                    approval.approve_plan(owner.pk, target.pk, run.pk, request)
                except BaseException as error:  # noqa: BLE001 - surface worker errors to the test
                    errors.append(error)
                finally:
                    close_old_connections()

            worker = threading.Thread(target=invoke)
            worker.start()
            assert entered.wait(10), errors
            document = m.ResearchDocument.objects.get(originProjectId=origin.pk)
            memory.share_or_revoke(
                owner.pk,
                guard(
                    document.revision,
                    action="revoke",
                    documentId=document.pk,
                    groupId=group,
                ),
            )
            proceed.set()
            worker.join(20)
            assert not worker.is_alive() and len(errors) == 1
            assert (
                isinstance(errors[0], ResearchError)
                and errors[0].code == "MEMORY_ACCESS_REVOKED"
            )
            row.refresh_from_db()
            assert row.approvedAt is None
            assert not m.ResearchEvidence.objects.filter(runId=run).exists()
            assert not m.ResearchTask.objects.filter(runId=run).exists()
            assert not m.ResearchMemoryUsage.objects.filter(runId=run.pk).exists()
            assert m.ResearchUsage.objects.get(runId=run).totalTokens == 37
            with pytest.raises(ResearchError, match="MEMORY_ACCESS_REVOKED"):
                foreground.resume(owner.pk, target.pk, run.pk, body())
            return
        else:
            # An empty FTS result never needs a model configuration or call.
            owner.llmApiKey = None
            owner.save(update_fields=["llmApiKey"])
            request = body(version=1)
            approval.approve_plan(owner.pk, target.pk, run.pk, request)
            approval.approve_plan(owner.pk, target.pk, run.pk, request)
        assert len(calls) == (0 if scenario == "empty" else 1)
        run.refresh_from_db()
        row.refresh_from_db()
        assert (
            run.status == "running"
            and run.currentStage == "executing"
            and row.approvedAt
        )
        assert m.ResearchGapV3.objects.filter(runId=run.pk).count() == 7
        assert m.ResearchTask.objects.filter(runId=run).count() == 1
        assert (
            m.AgentDecision.objects.filter(runId=run, decision="PLAN_APPROVED").count()
            == 1
        )
        assert all(
            json.loads(run.researchState)[key] == value
            for key, value in EXECUTION_POLICIES.items()
        )
        if scenario in ("replay", "old-replay"):
            item = json.loads(m.ResearchEvidence.objects.get(runId=run).data)
            assert item["metadata"]["memory"]["applicabilityAsOf"] == iso_milliseconds(
                row.createdAt
            )
            assert item["metadata"]["memory"]["inheritedConclusion"] is False
            assert m.ResearchMemoryUsage.objects.filter(runId=run.pk).count() == 1
    finally:
        proceed.set()
        server.shutdown()
        server.server_close()
        thread.join()
