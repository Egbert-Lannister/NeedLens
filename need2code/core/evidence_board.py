"""Owner-scoped evidence board, preserving signal provenance and legacy counts."""

from django.contrib.auth.decorators import login_required
from django.db.models import Count
from django.http import JsonResponse
from django.shortcuts import get_object_or_404, render
from django.views.decorators.http import require_GET

from . import github_aggregation, worth_score
from .http import json_value
from .models import (
    AiOutput,
    AlternativeSignal,
    EvidenceSource,
    ExtractedContent,
    Project,
    PublicComment,
    SearchDemandSignal,
    Survey,
    SurveyResponse,
    ValidationInsight,
)
from .views import api_user


def items(value, key):
    result = value.get(key, []) if isinstance(value, dict) else []
    return result if isinstance(result, list) else []


def parsed(row):
    value = json_value(row.content, {}) if row else {}
    return value if isinstance(value, dict) else {}


def strength(count, confidence):
    return (
        "high"
        if confidence == "high" and count >= 50
        else "medium_high"
        if confidence in ("high", "medium_high") and count >= 20
        else "medium"
        if count >= 10 or confidence == "medium"
        else "low"
    )


def picked(value):
    result = []
    for item in (
        items(value, "pain_points")
        + items(value, "switching_signals")
        + items(value, "mvp_opportunities")
    )[:6]:
        text = (
            item
            if isinstance(item, str)
            else next(
                (
                    item[key]
                    for key in ("theme", "signal", "opportunity", "rationale")
                    if item.get(key) is not None
                ),
                "",
            )
            if isinstance(item, dict)
            else ""
        )
        if text:
            result.append(str(text))
    return result


def build(project):
    insights = list(
        ValidationInsight.objects.filter(projectId=project).order_by(
            "-createdAt", "-id"
        )
    )
    by_type: dict[str, ValidationInsight] = {}
    by_source: dict[str, ValidationInsight] = {}
    for row in insights:
        by_type.setdefault(row.type, row)
        if row.sourceId_id:
            by_source.setdefault(row.sourceId_id, row)
    outputs: dict[str, AiOutput] = {}
    for output in AiOutput.objects.filter(projectId=project).order_by(
        "-createdAt", "-id"
    ):
        outputs.setdefault(output.type, output)
    survey = (
        Survey.objects.filter(projectId=project).order_by("-createdAt", "-id").first()
    )
    survey_count = (
        SurveyResponse.objects.filter(surveyId=survey).count() if survey else 0
    )
    survey_analysis = parsed(outputs.get("analysis_report"))
    signals = [
        {
            "type": "survey",
            "label": "Survey feedback",
            "evidence_count": survey_count,
            "strength": strength(
                survey_count,
                "high"
                if survey_count >= 30
                else "medium"
                if survey_count >= 10
                else "low",
            ),
            "summary": str(
                survey_analysis.get("executive_summary")
                or survey_analysis.get("summary")
                or (
                    f"{survey_count} survey responses collected."
                    if survey_count
                    else "No survey responses collected yet."
                )
            ),
        }
    ]
    sources = list(
        EvidenceSource.objects.filter(projectId=project).order_by("-createdAt", "-id")
    )
    counts_by_source = dict(
        PublicComment.objects.filter(projectId=project)
        .values("sourceId_id")
        .annotate(n=Count("id"))
        .values_list("sourceId_id", "n")
    )
    public = []
    repos = []
    for source in sources:
        count = counts_by_source.get(source.pk, 0)
        insight = by_source.get(source.pk)
        data = parsed(insight)
        confidence = data.get("confidence", "low")
        if confidence not in ("low", "medium", "medium_high", "high"):
            confidence = "low"
        if source.type == "github_issue":
            repos.append(
                github_aggregation.repo(
                    {
                        "id": source.pk,
                        "name": source.name,
                        "description": source.description,
                    },
                    list(
                        PublicComment.objects.filter(
                            projectId=project, sourceId=source
                        ).values("metadata")
                    ),
                    data,
                )
            )
        elif source.type != "extracted_content":
            public.append(
                {
                    "type": source.type,
                    "label": source.name,
                    "source_id": source.pk,
                    "evidence_count": count,
                    "strength": strength(count, confidence),
                    "summary": insight.summary
                    if insight and insight.summary is not None
                    else data.get(
                        "summary",
                        "No reliable public comment analysis is available yet.",
                    ),
                    "confidence": confidence,
                    "main_evidence": picked(data),
                    "next_steps": items(data, "next_steps"),
                }
            )
    signals.extend(public)
    search_count = SearchDemandSignal.objects.filter(projectId=project).count()
    extracted_count = ExtractedContent.objects.filter(projectId=project).count()
    alternative_count = AlternativeSignal.objects.filter(projectId=project).count()
    search = parsed(by_type.get("search_demand_analysis"))
    alternative = parsed(by_type.get("alternative_signal_analysis"))
    if search_count or search:
        high = sum(
            isinstance(item, dict) and item.get("strength") in ("high", "medium_high")
            for item in items(search, "search_demand_signals")
        )
        signals.append(
            {
                "type": "search_demand",
                "label": "Search demand signals",
                "evidence_count": search_count,
                "strength": "medium_high"
                if high >= 3
                else "medium"
                if high >= 1 or search_count >= 5
                else "low",
                "summary": search.get(
                    "summary",
                    f"{search_count} preliminary search demand signals collected.",
                ),
                "disclaimer": "Search signals indicate users may be actively looking for related information. This is not proof of payment intent.",
                "main_evidence": [
                    f"{item.get('keyword', '')} ({item.get('intent') or 'unknown'}, {item.get('strength') or 'low'})"
                    for item in items(search, "search_demand_signals")[:5]
                    if isinstance(item, dict)
                ],
                "risks": [
                    "Search snippets are preliminary clues, not strong demand proof.",
                    "Do not treat search activity as payment intent.",
                ],
                "next_steps": items(search, "content_opportunities")[:4],
            }
        )
    if extracted_count:
        extracted_source = next(
            (source for source in sources if source.type == "extracted_content"), None
        )
        data = parsed(by_source.get(extracted_source.pk)) if extracted_source else {}
        signals.append(
            {
                "type": "extracted_content",
                "label": "Extracted URL content",
                "evidence_count": extracted_count,
                "strength": "medium_high"
                if extracted_count >= 5
                else "medium"
                if extracted_count >= 2
                else "low",
                "summary": data.get("summary", f"{extracted_count} pages extracted."),
                "main_evidence": picked(data)[:5],
                "risks": [
                    "Marketing or landing pages may look relevant but not prove user pain.",
                    "Extracted content is still weaker than direct survey or payment signals.",
                ],
                "next_steps": items(data, "next_steps")[:4],
            }
        )
    repos.reverse()  # Original aggregation orders repositories oldest first.
    github = github_aggregation.aggregate(repos)
    github_count = sum(repo["record_count"] for repo in repos)
    if github_count:
        confidence = (
            "high"
            if any(repo["confidence"] == "high" for repo in repos)
            else "medium_high"
            if any(repo["confidence"] == "medium_high" for repo in repos)
            else "medium"
        )
        assert github is not None
        attribution = github["attribution_line"]
        patterns = github["cross_repo_common_patterns"]
        signals.append(
            {
                "type": "github_issues",
                "label": f"GitHub issues ({len(repos)} repos)"
                if len(repos) > 1
                else "GitHub issues",
                "repo_count": len(repos),
                "evidence_count": github_count,
                "strength": strength(github_count, confidence),
                "summary": "Cross-repo patterns: "
                + "; ".join(p["pattern"] for p in patterns[:3])
                if patterns
                else " | ".join(r["summary"] for r in repos),
                "main_evidence": [
                    attribution,
                    *[
                        p["pattern"] + " (" + " + ".join(p["repos"]) + ")"
                        for p in patterns[:4]
                    ],
                ],
                "cross_repo_common_patterns": patterns,
                "repo_specific_noise": github["repo_specific_noise"],
                "bug_noise": github["bug_noise"],
                "disclaimer": github["disclaimer"],
                "per_repo": repos,
                "risks": [
                    "GitHub feedback may reflect developer-specific pain only.",
                    "Do not attribute multi-repo totals to one repo.",
                    "Do not treat records as proof of broad paid demand.",
                ],
                "next_steps": [
                    "Prioritize cross-repo common patterns over latest-repo narrative.",
                    "Exclude repo-specific noise from MVP scope.",
                ],
            }
        )
    high_pain = sum(
        isinstance(item, dict) and item.get("pain_level") in ("high", "medium")
        for item in items(alternative, "alternative_signals")
    )
    alternatives = [
        f"{item.get('tool_or_method') or 'Workaround'}: {item.get('description', '')} ({item.get('pain_level') or 'medium'})"
        for item in items(alternative, "alternative_signals")[:5]
        if isinstance(item, dict)
    ]
    signals.append(
        {
            "type": "alternative_signals",
            "label": "Existing workarounds",
            "evidence_count": alternative_count,
            "strength": "medium_high"
            if alternative_count >= 4 and high_pain >= 2
            else "medium"
            if alternative_count >= 2 or high_pain >= 1
            else "low",
            "summary": alternative.get("summary")
            or (
                f"{alternative_count} alternative/workaround signals identified."
                if alternative_count
                else "No existing workarounds detected yet — run alternative extraction or paste competitor workflows."
            ),
            "main_evidence": alternatives,
            "risks": items(alternative, "risks")[:4]
            if "risks" in alternative
            else [
                "Missing workaround signals makes it harder to prove users already feel this pain."
                if not alternative_count
                else "Workaround signals suggest pain, but switching cost may still be high."
            ],
            "next_steps": items(alternative, "next_steps")[:4]
            if "next_steps" in alternative
            else [
                "Extract alternatives from imported pages / GitHub, or document how users cope today."
            ],
        }
    )
    warnings = []
    if (
        not github_count
        and not survey_count
        and not any(item["evidence_count"] for item in public)
    ):
        warnings.append({"id": "empty_evidence", "severity": "high"})
    elif len(repos) == 1 and github_count:
        warnings.append({"id": "single_repo", "severity": "high"})
    if not alternative_count:
        warnings.append({"id": "no_alternatives", "severity": "medium"})
    counts = {
        "survey_responses": survey_count,
        "public_comments": sum(item["evidence_count"] for item in public),
        "github_records": github_count,
        "github_repos": len(repos),
        "search_signals": search_count,
        "extracted_pages": extracted_count,
        "alternatives": alternative_count,
    }
    summary = parsed(by_type.get("evidence_board_summary"))
    stored = summary.get("worth_score")
    worth = (
        stored
        if isinstance(stored, dict)
        and isinstance(stored.get("score"), (int, float))
        and isinstance(stored.get("grade"), str)
        and isinstance(stored.get("breakdown"), list)
        else worth_score.compute(counts, summary.get("demand_strength", "medium"))
    )
    evidence = items(survey_analysis, "top_pains")[:4] + [
        item for signal in signals[1:] for item in items(signal, "main_evidence")[:4]
    ]
    risks = (
        items(survey_analysis, "risks")[:4]
        + (["Survey sample is still small."] if survey_count < 10 else [])
        + (["No public or competitor comment signal yet."] if not public else [])
        + [item for signal in signals for item in items(signal, "risks")]
    )
    steps = items(survey_analysis, "next_steps")[:4] + [
        item for signal in signals for item in items(signal, "next_steps")
    ]
    return {
        "project": {
            "id": project.pk,
            "title": project.title,
            "idea_description": project.ideaDescription,
        },
        "signals": signals,
        "github_repos_summary": github,
        "bias_warnings": warnings,
        "workarounds": {
            "count": alternative_count,
            "items": alternatives,
            "empty": alternative_count == 0,
        },
        "main_evidence": evidence,
        "risks": risks,
        "next_steps": steps or ["Collect more evidence from non-friend target users."],
        "worth_score": worth,
        "action_plan": parsed(outputs["action_plan"])
        if "action_plan" in outputs
        else None,
        "ai_summary": summary or None,
    }


@api_user
@require_GET
def api(request, project_id):
    return JsonResponse(
        build(get_object_or_404(Project, pk=project_id, userId=request.user))
    )


@login_required
@require_GET
def page(request, project_id):
    project = get_object_or_404(Project, pk=project_id, userId=request.user)
    return render(
        request, "evidence_board.html", {"project": project, "board": build(project)}
    )
