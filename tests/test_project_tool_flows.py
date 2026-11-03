"""Every remaining project tool: real HTTP, atomic commit, replay and owner scope."""

import json
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import pytest
from django.test import Client, override_settings

from need2code.core import business_ai, evidence_board
from need2code.core import models as m
from need2code.core.http import ApiError
from need2code.research.identity import stringify


def response(feature, payload):
    if feature in ("generate-prd", "generate-coding-prompt"):
        return {
            "markdown": "# Proposed implementation\n\nUse Django templates. Validate original material before implementation. No production work has been performed."
        }
    if feature == "generate-keywords":
        return {
            k: ["manual workflow"]
            for k in (
                "problem_keywords",
                "tool_keywords",
                "alternative_keywords",
                "competitor_keywords",
                "community_keywords",
                "english_keywords",
            )
        }
    if feature == "analyze-responses":
        return {
            "analysis": {
                "executive_summary": "Synthetic self-reported workflow data.",
                "sample_quality": "Synthetic responses; not customer validation.",
                "target_user_fit": "Unverified",
                "demand_strength": "Unknown",
                "top_pains": ["Manual workflow"],
                "alternatives": ["Spreadsheet"],
                "willingness_to_pay": "No verified payment",
                "feature_priorities": ["Check original notes"],
                "risks": ["Synthetic sample"],
                "conclusion": "wait",
                "next_steps": ["Conduct independent validation"],
                "full_markdown": "# Synthetic analysis\nNo verified market finding.",
            },
            "mvp_features": {
                k: [] for k in ("must_have", "should_have", "could_have", "not_now")
            },
        }
    if feature == "summarize":
        return {
            "demand_strength": "medium",
            "main_evidence": ["Synthetic imported material"],
            "risks": ["No independent customer validation"],
            "conflicts": [],
            "recommended_next_steps": ["Inspect originals"],
            "mvp_implications": ["Proposed discovery only"],
            "summary": "Synthetic evidence board.",
        }
    original = payload["originals"][0]
    if feature == "analyze-search-demand":
        return {
            "search_demand_signals": [
                {
                    "keyword": "workflow",
                    "intent": "problem",
                    "strength": "low",
                    "source": original["id"],
                    "evidence": original["content"],
                }
            ],
            "content_opportunities": [],
            "seo_opportunities": [],
            "summary": "One synthetic search clue, not payment.",
        }
    return {
        "alternative_signals": [
            {
                "description": "Manually preserving notes",
                "tool_or_method": "Spreadsheet",
                "pain_level": "medium",
                "source": original["id"],
                "evidence": original["content"],
            }
        ],
        "summary": "One synthetic workaround",
        "risks": ["Self-report"],
        "next_steps": ["Validate independently"],
    }


@pytest.mark.django_db(transaction=True)
@pytest.mark.parametrize(
    "feature",
    [
        "analyze-responses",
        "generate-prd",
        "generate-coding-prompt",
        "generate-keywords",
        "analyze-search-demand",
        "extract-alternatives",
        "summarize",
    ],
)
def test_project_tool_complete_transaction_replay_and_api(feature, monkeypatch):
    calls = []

    class Model(BaseHTTPRequestHandler):
        def log_message(self, *_):
            pass

        def do_POST(self):
            value = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
            calls.append(value)
            result = response(feature, json.loads(value["messages"][1]["content"]))
            raw = json.dumps(
                {
                    "choices": [
                        {
                            "message": {"content": stringify(result)},
                            "finish_reason": "stop",
                        }
                    ],
                    "usage": {
                        "prompt_tokens": 21,
                        "completion_tokens": 19,
                        "total_tokens": 40,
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
            email="project-tool@example.test",
            llmProvider="openai",
            llmApiKey="synthetic",
            llmBaseUrl=f"http://127.0.0.1:{server.server_port}/v1",
            llmModel="fixture",
        )
        project = m.Project.objects.create(userId=owner, title="Synthetic workflow")
        body = {
            "project_id": project.pk,
            "idempotencyKey": "project-tool-once",
            "lang": "en",
        }
        if feature in ("generate-prd", "generate-coding-prompt"):
            with pytest.raises(ApiError) as error:
                business_ai.run(owner.pk, project.pk, feature, body)
            assert error.value.code == "BUILD_PRD_BLOCKED" and not calls
        survey = m.Survey.objects.create(projectId=project, title="Synthetic survey")
        m.SurveyQuestion.objects.create(
            surveyId=survey, title="What happened?", type="text", orderIndex=0
        )
        m.SurveyResponse.objects.bulk_create(
            [
                m.SurveyResponse(
                    surveyId=survey, answers=stringify({"q": "Manual workflow"})
                )
                for _ in range(50)
            ]
        )
        source = m.EvidenceSource.objects.create(
            projectId=project, type="manual", name="Synthetic comments"
        )
        m.PublicComment.objects.bulk_create(
            [
                m.PublicComment(
                    projectId=project,
                    sourceId=source,
                    sourceType="manual",
                    content="I preserve original notes in a spreadsheet.",
                )
                for _ in range(50)
            ]
        )
        for i in range(10):
            item = m.DiscoveredSource.objects.create(
                projectId=project,
                title="Synthetic source",
                url=f"https://example.test/{i}",
                snippet="Manual workflow needs original notes.",
            )
            m.ExtractedContent.objects.create(
                projectId=project,
                discoveredSourceId=item,
                url=item.url,
                content=item.snippet,
            )
            m.SearchDemandSignal.objects.create(
                projectId=project,
                keyword="workflow",
                intent="problem",
                strength="low",
                source=item.pk,
                evidence=item.snippet,
            )
        for i in range(3):
            m.AlternativeSignal.objects.create(
                projectId=project,
                description=f"Old workaround {i}",
                toolOrMethod="Spreadsheet",
                painLevel="medium",
            )
        m.AiOutput.objects.create(
            projectId=project,
            type="prd",
            content='{"markdown":"Previously confirmed proposed scope"}',
        )
        if feature == "analyze-responses":
            body["survey_id"] = survey.pk
        if feature == "generate-coding-prompt":
            body.update(development_mode="patch_existing", tool="claude")
        assert evidence_board.build(project)["worth_score"]["grade"] in (
            "WEAK_GO",
            "STRONG_GO",
        )
        original = business_ai.commit
        counts = (
            m.AiOutput.objects.count(),
            m.ValidationInsight.objects.count(),
            m.SearchDemandSignal.objects.count(),
            m.AlternativeSignal.objects.count(),
        )

        def lost_commit(*args):
            original(*args)
            raise RuntimeError("after project business writes")

        monkeypatch.setattr(business_ai, "commit", lost_commit)
        with pytest.raises(RuntimeError, match="after project business writes"):
            business_ai.run(owner.pk, project.pk, feature, body)
        assert counts == (
            m.AiOutput.objects.count(),
            m.ValidationInsight.objects.count(),
            m.SearchDemandSignal.objects.count(),
            m.AlternativeSignal.objects.count(),
        )
        assert len(calls) == 1
        monkeypatch.setattr(business_ai, "commit", original)
        path = (
            f"/api/ai/{feature}"
            if feature
            in ("analyze-responses", "generate-prd", "generate-coding-prompt")
            else f"/api/projects/{project.pk}/evidence-board/summarize"
            if feature == "summarize"
            else f"/api/projects/{project.pk}/discovery/{feature}"
        )
        client = Client()
        client.force_login(owner)
        with override_settings(ALLOWED_HOSTS=["testserver"]):
            result = client.post(path, body, content_type="application/json")
            assert result.status_code == 200, result.content
            again = client.post(path, body, content_type="application/json")
            assert (
                again.status_code == 200
                and again.json() == result.json()
                and len(calls) == 1
            )
            client.force_login(
                m.User.objects.create(email="other-tool-owner@example.test")
            )
            assert (
                client.post(path, body, content_type="application/json").status_code
                == 404
            )
        row = m.ResearchMemoryOperation.objects.get(
            scope=f"project-model:{project.pk}:{feature}"
        )
        receipt = json.loads(row.result)
        assert receipt["status"] == "complete" and len(receipt["attempts"]) == 1
        assert receipt["attempts"][0]["usage"]["total_tokens"] == 40
        if feature == "generate-coding-prompt":
            assert (
                result.json()["development_mode"] == "patch_existing"
                and result.json()["tool"] == "claude"
            )
        if feature == "summarize":
            assert (
                m.AiOutput.objects.filter(projectId=project, type="action_plan").count()
                == 1
            )
        if feature in ("analyze-search-demand", "extract-alternatives"):
            archive = (
                "search_demand_archive"
                if feature == "analyze-search-demand"
                else "alternatives_archive"
            )
            assert (
                m.AiOutput.objects.filter(projectId=project, type=archive).count() == 1
            )
    finally:
        server.shutdown()
        server.server_close()
        thread.join()
