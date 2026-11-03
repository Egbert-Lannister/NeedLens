import re

from django.db import transaction
from django.http import JsonResponse
from django.shortcuts import get_object_or_404
from django.utils import timezone
from django.views.decorators.http import require_http_methods

from need2code.compat import utf16_length, utf16_slice
from need2code.research.identity import stringify
from need2code.research.memory_deletion import delete_project

from .http import ApiError, api_errors, read_json, row_data
from .models import (
    AiOutput,
    Hypothesis,
    Project,
    Survey,
    SurveyQuestion,
    SurveyResponse,
)
from .research_views import research_errors
from .views import api_user

FIELDS = (
    "title",
    "ideaDescription",
    "targetUsers",
    "problemStatement",
    "currentAlternatives",
    "expectedSolution",
    "expectedPricing",
    "keyQuestions",
)


def values(data):
    result = {}
    for field in FIELDS:
        snake = re.sub(r"(?<!^)(?=[A-Z])", "_", field).lower()
        if snake in data or field in data:
            result[field] = data.get(snake, data.get(field))
    return result


def survey_data(survey, questions=False):
    result = row_data(survey)
    result["_count"] = {
        "responses": SurveyResponse.objects.filter(surveyId=survey).count()
    }
    if questions:
        result["questions"] = [
            row_data(q)
            for q in SurveyQuestion.objects.filter(surveyId=survey).order_by(
                "orderIndex"
            )
        ]
    return result


def project_data(project, detail=False):
    result = row_data(project)
    result["surveys"] = [
        survey_data(s, detail)
        for s in Survey.objects.filter(projectId=project).order_by("-createdAt")
    ]
    result["responseCount"] = sum(s["_count"]["responses"] for s in result["surveys"])
    if detail:
        result["hypotheses"] = [
            row_data(h)
            for h in Hypothesis.objects.filter(projectId=project).order_by("orderIndex")
        ]
        result["aiOutputs"] = [
            row_data(o)
            for o in AiOutput.objects.filter(projectId=project).order_by("-createdAt")
        ]
    return result


@api_user
@api_errors
@require_http_methods(["GET", "POST"])
def collection(request):
    if request.method == "GET":
        return JsonResponse(
            {
                "projects": [
                    project_data(p)
                    for p in Project.objects.filter(userId=request.user).order_by(
                        "-updatedAt"
                    )
                ]
            }
        )
    fields = values(read_json(request))
    idea = fields.get("ideaDescription")
    if not isinstance(idea, str) or not 1 <= utf16_length(idea.strip()) <= 50000:
        raise ApiError(
            "Provide a product idea or research question (1–50,000 characters)."
        )
    fields = {
        field: utf16_slice(value, 0, 50000) if isinstance(value, str) else ""
        for field, value in fields.items()
    }
    fields["ideaDescription"] = idea.strip()
    fields["title"] = utf16_slice(
        fields.get("title", "").strip(), 0, 200
    ) or utf16_slice(idea.strip(), 0, 60)
    project = Project.objects.create(userId=request.user, **fields)
    return JsonResponse({"id": project.pk, "status": project.status})


@api_user
@api_errors
@research_errors
@require_http_methods(["GET", "PATCH", "DELETE"])
def detail(request, project_id):
    if request.method == "DELETE":
        body = read_json(request)
        body = {
            key: body[key]
            for key in (
                "expectedRevision",
                "idempotencyKey",
                "impactToken",
                "confirmed",
                "mode",
            )
            if key in body
        }
        return JsonResponse(
            delete_project(
                request.user.pk,
                {
                    **body,
                    "mode": body.get("mode", "retain_shared_public"),
                    "projectId": project_id,
                },
            )
        )
    project = get_object_or_404(Project, pk=project_id, userId=request.user)
    if request.method == "PATCH":
        data = read_json(request)
        fields = values(data)
        if "status" in data:
            fields["status"] = data["status"]
        if any(
            value is not None
            and (not isinstance(value, str) or utf16_length(value) > 50000)
            for value in fields.values()
        ):
            raise ApiError("Invalid project fields")
        if any(
            key in fields and not fields[key]
            for key in ("title", "ideaDescription", "status")
        ):
            raise ApiError("Required project field is empty")
        Project.objects.filter(pk=project.pk, userId=request.user).update(
            **fields, updatedAt=timezone.now()
        )
        project.refresh_from_db()
    return JsonResponse({"project": project_data(project, detail=True)})


@api_user
@api_errors
@require_http_methods(["PUT"])
def hypotheses(request):
    data = read_json(request)
    project = get_object_or_404(
        Project, pk=data.get("project_id", data.get("projectId")), userId=request.user
    )
    items = data.get("hypotheses")
    if not isinstance(items, list) or len(items) > 100:
        raise ApiError("Invalid hypotheses")
    saved = []
    for index, item in enumerate(items):
        if (
            not isinstance(item, dict)
            or not isinstance(item.get("hypothesis"), str)
            or not item["hypothesis"].strip()
        ):
            raise ApiError("Each hypothesis needs text")
        related = item.get("related_questions", [])
        if not isinstance(related, list) or any(
            not isinstance(q, str) for q in related
        ):
            raise ApiError("Invalid related questions")
        optional = {
            field: item.get(wire)
            for field, wire in (
                ("whyItMatters", "why_it_matters"),
                ("validationMethod", "validation_method"),
                ("riskLevel", "risk_level"),
            )
        }
        if any(v is not None and not isinstance(v, str) for v in optional.values()):
            raise ApiError("Invalid hypothesis fields")
        order = item.get("order_index", index)
        if type(order) is not int:
            raise ApiError("Invalid hypothesis order")
        saved.append(
            Hypothesis(
                projectId=project,
                hypothesis=item["hypothesis"],
                relatedQuestions=stringify(related),
                orderIndex=order,
                **optional,
            )
        )
    with transaction.atomic():
        Project.objects.filter(pk=project.pk, userId=request.user).update(
            updatedAt=timezone.now()
        )
        Hypothesis.objects.filter(projectId=project).delete()
        Hypothesis.objects.bulk_create(saved)
    return JsonResponse(
        {"hypotheses": [row_data(h) for h in sorted(saved, key=lambda h: h.orderIndex)]}
    )
