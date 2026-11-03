import json
import threading
import uuid
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import pytest
from django.db import transaction
from django.utils import timezone

from need2code.compat import iso_milliseconds
from need2code.core import models as m
from need2code.research import evidence, foreground, legacy_analysis, legacy_inflight
from need2code.research.identity import bound_hash, stringify, text_hash
from need2code.research.legacy_bound import (
    claims_model,
    fidelity_model,
    inflight,
    semantic_model,
)
from need2code.research.persistence import ResearchError
from need2code.research.policies import EXECUTION_POLICIES


@pytest.mark.django_db(transaction=True)
@pytest.mark.parametrize(
    "empty,failed_phase,inherited",
    [
        (False, None, 0),
        (True, None, 0),
        (False, "semantic_review", 0),
        (False, "quote_fidelity", 0),
        (False, None, 2),
        (False, None, 3),
    ],
)
def test_original_analysis_registers_each_scope_and_replays_after_commit_loss(
    empty, failed_phase, inherited, monkeypatch
):
    calls = []

    class Model(BaseHTTPRequestHandler):
        def log_message(self, *_):
            pass

        def do_POST(self):
            request = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
            calls.append(request)
            payload = json.loads(request["messages"][1]["content"])
            if "originalInput" in payload:
                payload = payload["originalInput"]
            if "units" in payload:
                phase = (
                    "quote_fidelity" if "exactQuote" in payload else "semantic_review"
                )
                value = (
                    {}
                    if failed_phase == phase
                    else (
                        {
                            "checks": [
                                {
                                    "unitRef": u["unitRef"],
                                    "candidateRelation": "preserved",
                                    "fields": [
                                        {
                                            "fieldRef": f["fieldRef"],
                                            "assertions": [
                                                {
                                                    "fragment": f["text"],
                                                    "assessment": "interpretive",
                                                    "quoteSnippets": [],
                                                }
                                            ],
                                        }
                                        for f in u["fields"]
                                    ],
                                    "applicability": {
                                        "audienceFit": "uncertain",
                                        "hypothesisFit": "contextual",
                                        "proposedRole": "context",
                                        "reason": "Unverified population.",
                                        "quoteSnippets": [],
                                    },
                                }
                                for u in payload["units"]
                            ]
                        }
                        if phase == "quote_fidelity"
                        else {
                            "reviews": [
                                {
                                    "unitRef": u["unitRef"],
                                    "audienceFit": "uncertain",
                                    "grounding": "qualified",
                                    "role": "context",
                                    "groundedStatement": "The author describes manual exports.",
                                    "reason": "Public self-report.",
                                    "limitations": ["Unverified audience"],
                                }
                                for u in payload["units"]
                            ]
                        }
                    )
                )
                self.reply(value)
                return
            value = {
                "claims": []
                if empty
                else [
                    {
                        "hypothesisId": coverage["hypothesisId"],
                        "semanticKey": "manual-export",
                        "statement": "The author describes repeated manual exports.",
                        "stance": "context",
                        "passageRefs": coverage["passageRefs"],
                        "limitations": ["Public self-report"],
                        "relation": "new",
                    }
                    for coverage in payload["outputLimits"]["requiredScopeCoverage"]
                ],
                "scopeCoverage": payload["outputLimits"]["requiredScopeCoverage"],
            }
            self.reply(value)

        def reply(self, value):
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
            self.send_header("Content-Length", str(len(raw)))
            self.end_headers()
            self.wfile.write(raw)

    server = ThreadingHTTPServer(("127.0.0.1", 0), Model)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    try:
        owner = m.User.objects.create(
            email="old-analysis@example.test",
            llmProvider="openai",
            llmApiKey="synthetic",
            llmBaseUrl=f"http://127.0.0.1:{server.server_port}/v1",
            llmModel="fixture",
        )
        project = m.Project.objects.create(userId=owner, title="Original analysis")
        base = json.loads(
            Path("migration_baseline/analysis-scope-vectors.json").read_text("utf-8")
        )[0]["input"]
        plan = base["plan"]
        plan["hypotheses"] = plan["hypotheses"][:3]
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
            projectId=project,
            engineVersion=3,
            objective=plan["objective"],
            status="failed",
            currentStage="analyzing",
            researchState=stringify(state),
        )
        m.ResearchPlan.objects.create(
            runId=run,
            revision=1,
            version=1,
            data=stringify(plan),
            approvedAt=timezone.now(),
        )
        item = {
            key: value
            for key, value in base["evidence"][0].items()
            if key not in ("id", "contentHash", "independentKey", "hypothesisIds")
        }
        with transaction.atomic():
            evidence.store(run, 1, [item], ["h1"])
        original = m.ResearchEvidence.objects.get(runId=run)
        original_data = original.data
        old_step = m.AgentStep.objects.create(
            runId=run,
            stage="analyzing",
            tool="research_analyzing",
            sequence=1,
            status="running",
            input='{"revision":1,"round":1}',
            output='{"retained":"source audit"}',
            error="old process stopped",
        )
        saved = (old_step.input, old_step.output, old_step.error)

        def body():
            run.refresh_from_db()
            return {
                "expectedRevision": 1,
                "expectedUpdatedAt": iso_milliseconds(run.updatedAt),
                "idempotencyKey": uuid.uuid4().hex,
            }

        def register_inherited():
            run.refresh_from_db()
            current = json.loads(run.researchState)
            work, _ = legacy_analysis.build(run, current)
            context, claims, _, _ = legacy_analysis.inputs(run, current)
            source = {
                "sourceManifestSha256": "a" * 64,
                "sourceExecution": "synthetic-" + work["kind"],
                "sourceRequestSha256": "b" * 64,
                "sourceCodeSha256": "c" * 64,
                "targetCodeSha256": "d" * 64,
                "sourceCallNumber": 3,
            }
            registration = {
                "protocol": inflight.PROTOCOL,
                "ownerId": owner.pk,
                "runId": run.pk,
                "revision": 1,
                "kind": work["kind"],
                "taskKeys": legacy_inflight.keys(work),
                "source": source,
                "contextSha256": inflight.context_hash(
                    {
                        "ownerId": owner.pk,
                        "runId": run.pk,
                        "revision": 1,
                        "state": current,
                        "plan": context["plan"],
                        "evidence": context["evidence"],
                        "claims": claims,
                        "processedKeys": context["processedKeys"],
                    }
                ),
                "registeredAt": iso_milliseconds(timezone.now()),
                "status": "ready",
                "logicalTaskKey": work["logicalTaskKey"],
                "requestSha256": text_hash(stringify(work["request"])),
                "mappingSha256": "e" * 64,
            }
            prior = {
                "protocol": "reviewed-source-transition-v2",
                **source,
                "priorPhysicalAttempts": inherited,
                "lastObservedAt": registration["registeredAt"],
                "sourceTaskKeys": registration["taskKeys"],
                "successorTaskKeys": registration["taskKeys"],
                "mappingSha256": registration["mappingSha256"],
            }
            m.ResearchMemoryOperation.objects.create(
                userId=owner.pk,
                scope=f"research-model-transition:v1:{run.pk}:1",
                key=bound_hash(
                    [
                        source["sourceManifestSha256"],
                        source["sourceExecution"],
                        source["sourceCallNumber"],
                    ]
                ),
                requestHash=registration["mappingSha256"],
                result=stringify(
                    {
                        "protocol": prior["protocol"],
                        "logicalTaskKey": work["logicalTaskKey"],
                        "sourceRequestSha256": source["sourceRequestSha256"],
                        "targetRequestSha256": registration["requestSha256"],
                        "originalOutcome": "unknown",
                        "responseReused": False,
                    }
                ),
            )
            scope = f"research-model:v1:{run.pk}:1:{work['logicalTaskKey']}:0"
            for index in range(1, inherited + 1):
                attempt = {
                    "protocol": "persistent-model-attempts-v1",
                    "runId": run.pk,
                    "revision": 1,
                    "logicalTaskKey": work["logicalTaskKey"],
                    "ordinal": 0,
                    "purpose": next(legacy_analysis.sequence(work))["purpose"],
                    "physicalAttempt": index,
                    "requestSha256": registration["requestSha256"],
                    "targetSha256": bound_hash(work["target"]),
                    "leaseTokenSha256": "f" * 64,
                    "status": "inherited_unknown"
                    if index == inherited
                    else "inherited_retry",
                    "startedAt": prior["lastObservedAt"],
                    "unknownOutcomePossible": True,
                    "predecessor": prior,
                }
                m.ResearchMemoryOperation.objects.create(
                    userId=owner.pk,
                    scope=scope,
                    key=str(index),
                    requestHash=bound_hash(
                        {
                            k: attempt[k]
                            for k in ("requestSha256", "targetSha256", "purpose")
                        }
                    ),
                    result=stringify(attempt),
                )
            current["inflightWork"] = registration
            run.researchState = stringify(current)
            run.save(update_fields=["researchState"])
            return scope

        inherited_scope = register_inherited() if inherited else None
        foreground.resume(owner.pk, project.pk, run.pk, body())
        if inherited == 3:
            with pytest.raises(
                ResearchError, match="MODEL_RECOVERY_PHYSICAL_BUDGET_EXHAUSTED"
            ):
                foreground.advance(owner.pk, project.pk, run.pk, body())
            assert not calls
            assert (
                m.ResearchMemoryOperation.objects.filter(scope=inherited_scope).count()
                == 3
            )
            run.refresh_from_db()
            assert json.loads(run.researchState)["inflightWork"]["status"] == "ready"
            return
        run.refresh_from_db()
        work = json.loads(
            m.AgentStep.objects.get(
                pk=json.loads(run.researchState)[legacy_analysis.MARKER]["stepId"]
            ).input
        )
        assert len(work["workKeys"]) == 3
        commit = legacy_analysis.commit

        def crash(*args):
            commit(*args)
            raise RuntimeError("analysis business writes rolled back")

        monkeypatch.setattr(legacy_analysis, "commit", crash)
        with pytest.raises(RuntimeError, match="rolled back"):
            foreground.advance(owner.pk, project.pk, run.pk, body())
        original.refresh_from_db()
        assert original.data == original_data
        assert not m.ResearchClaimV3.objects.filter(runId=run.pk).exists()
        assert not m.ResearchProcessedEvidenceV3.objects.filter(runId=run.pk).exists()
        assert (
            len(calls) == 1 and m.ResearchUsage.objects.filter(runId=run).count() == 1
        )
        monkeypatch.setattr(legacy_analysis, "commit", commit)
        foreground.resume(owner.pk, project.pk, run.pk, body())
        request = body()
        foreground.advance(owner.pk, project.pk, run.pk, request)
        foreground.advance(owner.pk, project.pk, run.pk, request)
        assert calls == [work["request"]]
        if inherited:
            run.refresh_from_db()
            assert "inflightWork" not in json.loads(run.researchState)
            assert (
                m.ResearchMemoryOperation.objects.filter(scope=inherited_scope).count()
                == 3
            )
            assert (
                m.ResearchMemoryAudit.objects.filter(
                    userId=owner.pk, action="research_inflight_work_committed"
                ).count()
                == 1
            )
        original.refresh_from_db()
        registry = json.loads(original.data)["metadata"]["researchAnalysisV1"]
        assert registry["collectionHypothesisIds"] == ["h1"]
        assert len(registry["registrations"]) == 3
        assert {row["outcome"] for row in registry["registrations"]} == {
            "no_candidate_claims" if empty else "candidate_claims"
        }
        assert set(
            m.ResearchProcessedEvidenceV3.objects.filter(runId=run.pk).values_list(
                "evidenceId", flat=True
            )
        ) == set(work["workKeys"])
        old_step.refresh_from_db()
        assert (old_step.input, old_step.output, old_step.error) == saved
        assert old_step.status == "recovered"
        if empty:
            foreground.advance(owner.pk, project.pk, run.pk, body())
            run.refresh_from_db()
            assert run.currentStage == "evaluating" and len(calls) == 1
        else:
            claims = list(m.ResearchClaimV3.objects.filter(runId=run.pk))
            assert len(claims) == 3
            for claim in claims:
                value = json.loads(claim.data)
                assert claims_model.current_identity(value)
                assert value["citations"] == [
                    {"evidenceId": original.pk, "quote": item["text"]}
                ]
                assert claim.semanticKey == value["storageKey"]
            for phase in ("semantic_review", "quote_fidelity"):
                if phase == "quote_fidelity" and failed_phase == "semantic_review":
                    break
                previous_calls = len(calls)
                if inherited:
                    register_inherited()
                    foreground.resume(owner.pk, project.pk, run.pk, body())
                monkeypatch.setattr(legacy_analysis, "commit", crash)
                with pytest.raises(RuntimeError, match="rolled back"):
                    foreground.advance(owner.pk, project.pk, run.pk, body())
                run.refresh_from_db()
                frozen = json.loads(
                    m.AgentStep.objects.get(
                        pk=json.loads(run.researchState)[legacy_analysis.MARKER][
                            "stepId"
                        ]
                    ).input
                )
                assert frozen["kind"] == phase and len(frozen["context"]["batch"]) == 3
                expected_calls = previous_calls + (2 if phase == failed_phase else 1)
                assert len(calls) == expected_calls
                for row in m.ResearchClaimV3.objects.filter(runId=run.pk):
                    assert (
                        "semanticReview"
                        if phase == "semantic_review"
                        else "quoteFidelityChecks"
                    ) not in json.loads(row.data)
                monkeypatch.setattr(legacy_analysis, "commit", commit)
                foreground.resume(owner.pk, project.pk, run.pk, body())
                request = body()
                foreground.advance(owner.pk, project.pk, run.pk, request)
                foreground.advance(owner.pk, project.pk, run.pk, request)
                assert len(calls) == expected_calls
                run.refresh_from_db()
                context, claims, _, _ = legacy_analysis.inputs(
                    run, json.loads(run.researchState)
                )
                source = {
                    **frozen["reviewInput"],
                    "claims": claims,
                    "evidence": context["evidence"],
                }
                units = semantic_model.units(source)
                assert len(units) == 3
                if phase == failed_phase:
                    model = (
                        semantic_model if phase == "semantic_review" else fidelity_model
                    )
                    assert all(model.current_failure(u, source) for u in units)
                elif phase == "semantic_review":
                    assert all(u.get("review") for u in units)
                else:
                    assert all(fidelity_model.current(u) for u in units)
            foreground.advance(owner.pk, project.pk, run.pk, body())
            run.refresh_from_db()
            assert run.currentStage == "evaluating" and len(calls) == expected_calls
            assert m.ResearchUsage.objects.filter(runId=run).count() == len(calls)
    finally:
        server.shutdown()
        server.server_close()
        thread.join()
