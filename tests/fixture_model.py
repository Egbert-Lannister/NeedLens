"""Deterministic local HTTP model fixture, never a production model adapter."""

import json
from http.server import BaseHTTPRequestHandler
from typing import ClassVar


def answer(request):
    system = request["messages"][0]["content"]
    payload = json.loads(request["messages"][1]["content"])
    if "availableDatasets" in payload:
        options = payload["availableDatasets"]
        keys = list(
            dict.fromkeys(
                [
                    "decision",
                    "metrics",
                    "gaps",
                    "roles",
                    *payload["requiredDatasets"],
                    "next_steps",
                ]
            )
        )
        return {
            "sections": [
                {
                    "dataset": key,
                    "chart": options[key]["charts"][0],
                    "width": "half" if key in ("roles", "gaps") else "full",
                }
                for key in keys
                if key in options
            ]
        }
    if (
        "questions" in payload
        and "evidence" in payload
        and "coverageLimitations" in payload
    ):
        questions = payload["questions"]
        if "draftDecision" in payload:
            return {
                "gapDecisions": {
                    kind: {
                        "verdict": "accept_all_listed",
                        "reason": "The limited conclusion matches the listed original.",
                    }
                    for kind in questions
                },
                "omissionsAccepted": True,
                "decisionAccepted": True,
                "reason": "The source gives no evidence about actual payment.",
            }
        return {
            "gapStatus": dict.fromkeys(questions, "open"),
            "evidenceUse": {
                key: {
                    "gaps": ["audience"],
                    "reason": "The source describes one researcher's workflow.",
                }
                for key in payload["evidence"]
            },
            "opportunity": "unknown",
            "optionId": (payload.get("decisionFrame") or {}).get(
                "options", [{"id": ""}]
            )[0]["id"],
            "needsPublicEvidence": False,
            "needsUserEvidence": True,
        }
    citations = payload.get("claim", {}).get("citations", [])
    if citations and "originalSegments" in citations[0]:
        return {
            "citations": [
                {
                    "citationIndex": item["citationIndex"],
                    "decision": "passed_direct_support_match",
                    "witnessIds": [next(iter(item["originalSegments"]))],
                    "reason": "The quoted speaker describes losing notes.",
                }
                for item in citations
            ]
        }
    if (
        "Choose exactly one of the server-authorized research candidates" in system
        or "Choose exactly one server-authorized research candidate from investigation.eligible_ids."
        in system
    ):
        assert payload["protocol"] == "research-agent-v1"
        if payload.get("observation_version") == 3:
            candidate = next(
                item
                for item in payload["candidates"]
                if item["id"] in payload["investigation"]["eligible_ids"]
            )
        else:
            candidate = next(
                item
                for item in payload["candidates"]
                if item["kind"] not in ("request_input", "propose_revision")
            )
        return {
            "candidate_id": candidate["id"],
            "summary": "Use the approved action to inspect the remaining evidence gap.",
            "gap_ids": candidate["gap_ids"],
        }
    if "Evaluate authorized ORIGINAL materials" in system:
        return {
            "results": [
                {
                    "versionId": row["versionId"],
                    "relevant": True,
                    "rationale": "Original material addresses the new evidence workflow question",
                    "marketMatches": True,
                    "targetMatches": True,
                    "staleRisk": True,
                    "limitations": [
                        "Historical observation; freshness must be checked"
                    ],
                }
                for row in payload["candidates"]
            ]
        }
    if "Design FOUR small UNVALIDATED" in system:
        hypothesis = payload["plan"]["hypotheses"][0]["id"]
        return {
            "experiments": [
                {
                    "template": template,
                    "title": "Proposed " + template,
                    "hypothesisIds": [hypothesis],
                    "audience": "Researchers; recruitment conditions to confirm",
                    "recruitment": "Only recruit after user authorization",
                    "steps": ["Agree thresholds before collecting observations"],
                    "questions": ["What happened in the most recent workflow?"],
                    "metrics": [
                        {
                            "name": "Observed task completion",
                            "definition": "Record the observed completion count",
                            "decisionRule": "Threshold to be agreed with the user",
                            "proposed": True,
                        }
                    ],
                    "risks": ["Small selected sample"],
                    "materials": ["Consent and note-taking form"],
                    "features": [
                        {
                            "name": "Record original notes",
                            "hypothesisId": hypothesis,
                            "kind": "experiment",
                            "measurement": "Retain original task observations",
                        }
                    ],
                    "limitations": ["Unvalidated proposed experiment"],
                }
                for template in (
                    "interview",
                    "prototype",
                    "concierge_trial",
                    "behavior_payment",
                )
            ]
        }
    if "You are a research planner" in system:
        result = {
            "questions": [],
            "plan": {
                "objective": payload["objective"],
                "targetUsers": "Researchers",
                "markets": payload["markets"],
                "hypotheses": [
                    {
                        "id": "h",
                        "question": "Does preserving original evidence reduce research rework?",
                        "importance": "core",
                        "requiresDirectFeedback": True,
                    }
                ],
                "sourceIds": payload["sourceIds"],
                "tasks": [],
                "assumptions": [
                    "Access to public sources is unavailable in this fixture"
                ],
                "decisionFrame": {
                    "protocol": "decision-frame-v1",
                    "question": "Investigate the proposed workflow?",
                    "stage": "explore",
                    "scope": "English-language research",
                    "investmentLimit": "To be agreed",
                    "options": [
                        {
                            "id": "interview",
                            "label": "Seek user evidence",
                            "action": "user_validation",
                        },
                        {"id": "hold", "label": "Defer", "action": "hold"},
                    ],
                },
            },
        }
        if payload.get("responseProtocol") in {
            "planning-response-v2",
            "planning-response-v3",
        }:
            for field in ("objective", "markets", "sourceIds", "autonomy"):
                result["plan"].pop(field, None)
        return result
    if "Extract at most 8 atomic claims" in system:
        return {
            "claims": [
                {
                    "semanticKey": "traceable-workflow",
                    "statement": payload["passages"][0]["quote"],
                    "stance": "support",
                    "passageRefs": [payload["passages"][0]["ref"]],
                    "limitations": [
                        "One imported self-report; no verified payment or population estimate"
                    ],
                    "relation": "new",
                }
            ],
            "reviewedPassageRefs": [item["ref"] for item in payload["passages"]],
        }
    if "Independently review EVERY citation" in system:
        qualifications = (
            {"limitationNote": "One self-report"}
            if '"limitationNote"' in system
            else {"limitations": ["One self-report"]}
        )
        return {
            "citations": [
                {
                    "citationIndex": index,
                    "audienceFit": "match",
                    "grounding": "explicit",
                    "role": "support",
                    "groundedStatement": item["quote"],
                    "reason": "The original explicitly describes the speaker's own workflow",
                    **qualifications,
                }
                for index, item in enumerate(payload["claim"]["citations"])
            ]
        }
    if "Verify EVERY phase-one groundedStatement" in system:
        return {
            "citations": [
                {
                    "citationIndex": index,
                    "verdict": "passed",
                    "effectiveRole": "support",
                    "audienceFit": "match",
                    "hypothesisFit": "direct",
                    "reason": "Exact original self-report",
                    "quoteSpans": [
                        {
                            "start": 0,
                            "end": len(item["quote"].encode("utf-16-le")) // 2,
                            "text": item["quote"],
                        }
                    ],
                }
                for index, item in enumerate(payload["claim"]["citations"])
            ]
        }
    if "Evaluate ONE hypothesis/market" in system:
        refs = [item["ref"] for item in payload["observations"]]
        return {
            "judgments": [
                {
                    "gapId": gap["id"],
                    "status": "open",
                    "observationRefs": refs if gap["kind"] == "pain_intensity" else [],
                }
                for gap in payload["requiredGaps"]
            ],
            "consideredRefs": refs,
            "omitted": [],
            "opportunity": "unknown",
            "optionId": "hold",
            "needsPublicEvidence": False,
            "needsUserEvidence": True,
            "suggestedTasks": [],
        }
    if "Independently verify each gap judgment" in system:
        return {
            "judgments": [
                {
                    "gapId": gap["id"],
                    "verdict": "passed",
                    "witnesses": [],
                    "reason": "The draft correctly retains the unanswered question",
                }
                for gap in payload["requiredGaps"]
            ],
            "omissionsAccepted": True,
            "decisionAccepted": True,
            "reason": "One original is insufficient and the draft does not claim otherwise",
        }
    if "Produce a PRD" in system:
        return {
            "prd": "# Proposed experiment\nThis is an unvalidated trial. Assumption: a traceable workflow may help. Build a local prototype; acceptance: the user can attach an original note and open its source. Budget and sample threshold remain undecided.",
            "prompt": "Implement a proposed local prototype for research notes. Treat all product assumptions as unvalidated. Do not contact participants or deploy. Test that each saved note retains its original source.",
            "actionPlan": "Proposal: agree measurement criteria, recruit only after explicit authorization, and record original feedback. No experiment has been executed.",
            "evidenceIds": [],
            "assumptions": ["The proposed workflow remains unvalidated"],
        }
    if "Independently review the proposed PRD" in system:
        return {
            "factsGrounded": True,
            "assumptionsLabeled": True,
            "scopePreserved": True,
            "noUnapprovedActions": True,
            "reason": "The documents contain only explicitly proposed work",
        }
    raise AssertionError("Unrecognized fixture request purpose")


class ModelHandler(BaseHTTPRequestHandler):
    calls: ClassVar[list] = []

    def log_message(self, *_args):
        pass

    def do_POST(self):
        request = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        self.calls.append(request)
        try:
            value = answer(request)
        except (AssertionError, KeyError, ValueError) as error:
            self.send_error(500, str(error))
            return
        content = json.dumps(
            {
                "choices": [
                    {"message": {"content": json.dumps(value)}, "finish_reason": "stop"}
                ],
                "usage": {
                    "prompt_tokens": 20,
                    "completion_tokens": 30,
                    "total_tokens": 50,
                },
            }
        ).encode()
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(content)))
        self.end_headers()
        self.wfile.write(content)
