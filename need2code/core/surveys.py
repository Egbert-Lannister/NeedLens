import hashlib
import json
import secrets
from datetime import timedelta

from django.conf import settings
from django.contrib.auth.decorators import login_required
from django.db import transaction
from django.http import HttpResponse, JsonResponse
from django.shortcuts import get_object_or_404, redirect, render
from django.utils import timezone
from django.views.decorators.http import require_http_methods

from . import survey_service
from .http import ApiError, api_errors, json_value, row_data
from .models import Project, Survey, SurveyQuestion, SurveyResponse
from .views import api_user, payload


@api_user
@require_http_methods(["GET", "PATCH"])
def detail(request, survey_id):
    survey = get_object_or_404(Survey, pk=survey_id, projectId__userId=request.user)
    if request.method == "PATCH":
        survey_service.edit(survey, payload(request))
        return JsonResponse({"survey": survey_service.survey_data(survey)})
    responses = [
        {**row_data(r), "answers": json_value(r.answers, {})}
        for r in SurveyResponse.objects.filter(surveyId=survey).order_by(
            "-submittedAt"
        )[:100]
    ]
    return JsonResponse(
        {"survey": survey_service.survey_data(survey), "responses": responses}
    )


@api_user
@require_http_methods(["POST"])
def publish(request, survey_id):
    with transaction.atomic():
        # Acquire the SQLite write lock before reading mutable survey state.
        changed = Survey.objects.filter(
            pk=survey_id, projectId__userId=request.user
        ).update(updatedAt=timezone.now())
        if not changed:
            return JsonResponse({"error": "Not found"}, status=404)
        survey = Survey.objects.get(pk=survey_id)
        if not SurveyQuestion.objects.filter(surveyId=survey).exists():
            return JsonResponse({"error": "Survey requires questions"}, status=400)
        survey.publicId = survey.publicId or secrets.token_urlsafe(18)
        survey.status = "published"
        survey.publishedAt = timezone.now()
        survey.closedAt = None
        survey.save(update_fields=["publicId", "status", "publishedAt", "closedAt"])
        Project.objects.filter(pk=survey.projectId_id).update(
            status="survey_published", updatedAt=timezone.now()
        )
    return JsonResponse(
        {
            "public_id": survey.publicId,
            "public_url": request.build_absolute_uri("/s/" + survey.publicId),
            "survey": row_data(survey),
        }
    )


@api_user
@require_http_methods(["POST"])
def close(request, survey_id):
    count = Survey.objects.filter(pk=survey_id, projectId__userId=request.user).update(
        status="closed", closedAt=timezone.now(), updatedAt=timezone.now()
    )
    return JsonResponse(
        {"ok": True} if count else {"error": "Not found"}, status=200 if count else 404
    )


@api_errors
@require_http_methods(["GET"])
def public(request, public_id):
    survey = get_object_or_404(
        Survey, publicId=public_id, status__in=["published", "closed"]
    )
    return JsonResponse({"survey": survey_service.survey_data(survey, public=True)})


@api_errors
@require_http_methods(["POST"])
def respond(request, public_id):
    return submit_response(request, public_id, payload(request))


def submit_response(request, public_id, data):
    answers = data.get("answers")
    if not isinstance(answers, dict):
        raise ApiError("Invalid response")
    with transaction.atomic():
        changed = Survey.objects.filter(publicId=public_id, status="published").update(
            updatedAt=timezone.now()
        )
        if not changed:
            return JsonResponse(
                {"error": "Survey not available", "closed": True}, status=403
            )
        survey = Survey.objects.get(publicId=public_id)
        questions = list(SurveyQuestion.objects.filter(surveyId=survey))
        keys = {q.id for q in questions}
        if set(answers) - keys or any(
            q.required and answers.get(q.id) in (None, "", []) for q in questions
        ):
            return JsonResponse({"error": "Invalid or missing answers"}, status=400)
        for q in questions:
            value = answers.get(q.id)
            if value in (None, "", []):
                continue
            options = json_value(q.options, [])
            if q.type == "multiple_choice":
                if not isinstance(value, list) or any(
                    not isinstance(v, str) or v not in options for v in value
                ):
                    raise ApiError("Invalid multiple choice answer")
            elif q.type == "single_choice":
                if not isinstance(value, str) or value not in options:
                    raise ApiError("Invalid choice answer")
            elif (
                isinstance(value, bool)
                or not isinstance(value, (str, int, float))
                or len(str(value)) > 64000
            ):
                raise ApiError("Invalid answer")
        ip_hash = hashlib.sha256(
            (settings.SECRET_KEY + request.META.get("REMOTE_ADDR", "unknown")).encode()
        ).hexdigest()
        agent = request.META.get("HTTP_USER_AGENT", "")[:1024]
        if SurveyResponse.objects.filter(
            surveyId=survey,
            ipHash=ip_hash,
            userAgent=agent,
            submittedAt__gte=timezone.now() - timedelta(seconds=60),
        ).exists():
            return JsonResponse(
                {"error": "Please wait before submitting again"}, status=429
            )
        SurveyResponse.objects.create(
            surveyId=survey,
            answers=json.dumps(answers, ensure_ascii=False),
            source=str(data.get("source", "h5"))[:200],
            respondentId=str(data.get("respondent_id") or secrets.token_urlsafe(12))[
                :200
            ],
            referrer=str(data.get("referrer", ""))[:2048],
            ipHash=ip_hash,
            userAgent=agent,
        )
        Project.objects.filter(pk=survey.projectId_id).update(
            status="responses_collected", updatedAt=timezone.now()
        )
    return JsonResponse(
        {
            "ok": True,
            "thank_you_message": survey.thankYouMessage
            or "Thank you for your feedback!",
        }
    )


@api_user
@require_http_methods(["GET"])
def export(request, survey_id):
    survey = get_object_or_404(Survey, pk=survey_id, projectId__userId=request.user)
    plain = request.GET.get("format") == "text"
    response = HttpResponse(
        survey_service.export_text(survey, plain),
        content_type="text/plain; charset=utf-8",
    )
    ext = "txt" if plain else "md"
    response["Content-Disposition"] = f'attachment; filename="survey-{survey.pk}.{ext}"'
    return response


@api_user
@require_http_methods(["GET"])
def export_responses(request, survey_id):
    survey = get_object_or_404(Survey, pk=survey_id, projectId__userId=request.user)
    response = HttpResponse(
        survey_service.export_responses(survey), content_type="text/csv; charset=utf-8"
    )
    response["Content-Disposition"] = (
        f'attachment; filename="responses-{survey.pk}.csv"'
    )
    return response


@require_http_methods(["GET", "POST"])
def public_page(request, public_id):
    survey = get_object_or_404(
        Survey, publicId=public_id, status__in=["published", "closed"]
    )
    data = survey_service.survey_data(survey, public=True)
    error = ""
    thank_you = ""
    status = 200
    if request.method == "POST":
        answers = {
            q["id"]: request.POST.getlist(q["id"])
            if q["type"] == "multiple_choice"
            else request.POST.get(q["id"], "")
            for q in data["questions"]
        }
        try:
            response = submit_response(request, public_id, {"answers": answers})
            body = json.loads(response.content)
            if response.status_code == 200:
                thank_you = body["thank_you_message"]
            else:
                error = body["error"]
                status = response.status_code
        except ApiError as exc:
            error = str(exc)
            status = exc.status
    return render(
        request,
        "surveys/public.html",
        {"survey": data, "error": error, "thank_you": thank_you},
        status=status,
    )


@login_required
@require_http_methods(["GET", "POST"])
def editor(request, project_id):
    project = get_object_or_404(Project, pk=project_id, userId=request.user)
    survey = Survey.objects.filter(projectId=project).order_by("-createdAt").first()
    error = ""
    if request.method == "POST":
        action = request.POST.get("action")
        try:
            if action == "create" and survey is None:
                title = request.POST.get("title", "").strip()
                if not title:
                    raise ApiError("Survey title is required")
                survey = Survey.objects.create(projectId=project, title=title[:1000])
            elif survey and action in ("publish", "close"):
                response = (publish if action == "publish" else close)(
                    request, survey.pk
                )
                if response.status_code != 200:
                    raise ApiError(json.loads(response.content)["error"])
            elif survey and action == "save":
                survey_service.edit(survey, request.POST.dict())
            elif survey and action == "add_question":
                questions = survey_service.survey_data(survey, True)["questions"]
                questions.append(
                    {
                        "type": request.POST.get("type"),
                        "title": request.POST.get("question_title"),
                        "required": request.POST.get("required") == "on",
                        "options": [
                            v.strip()
                            for v in request.POST.get("options", "").splitlines()
                            if v.strip()
                        ],
                    }
                )
                survey_service.edit(survey, {"questions": questions})
            else:
                raise ApiError("Invalid action")
        except ApiError as exc:
            error = str(exc)
        else:
            return redirect(request.path)
    return render(
        request,
        "surveys/editor.html",
        {
            "project": project,
            "survey": survey,
            "questions": survey_service.survey_data(survey, True)["questions"]
            if survey
            else [],
            "response_count": SurveyResponse.objects.filter(surveyId=survey).count()
            if survey
            else 0,
            "error": error,
        },
    )
