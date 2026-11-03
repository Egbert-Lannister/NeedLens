"""The original bilingual share templates; generating copy never sends it."""

import json
from pathlib import Path
from string import Template

from django.contrib.auth.decorators import login_required
from django.http import JsonResponse
from django.shortcuts import get_object_or_404, render
from django.views.decorators.http import require_GET

from .http import ApiError
from .models import Project, Survey
from .views import api_user

LABELS = {
    "en": {
        "moments": "Moments / community",
        "dm": "Direct message",
        "interview": "Interview invite",
    },
    "zh": {"moments": "朋友圈 / 社群", "dm": "私信", "interview": "访谈邀请"},
}


def content(request, project):
    kind = request.GET.get("type", "moments")
    lang = (
        "en"
        if request.GET.get("lang", request.session.get("language")) == "en"
        else "zh"
    )
    if kind not in LABELS[lang]:
        raise ApiError("Unknown share copy type")
    survey = (
        Survey.objects.filter(projectId=project).order_by("-createdAt", "-id").first()
    )
    url = (
        request.build_absolute_uri("/s/" + survey.publicId)
        if survey and survey.publicId
        else "（请先发布 H5 问卷以获取链接）"
        if lang == "zh"
        else "(publish H5 survey first to get a link)"
    )
    target = (
        project.targetUsers
        if project.targetUsers is not None
        else "目标用户"
        if lang == "zh"
        else "target users"
    )
    templates = json.loads(
        Path(__file__).with_name("share_templates.json").read_text(encoding="utf-8")
    )
    copy = Template(templates[lang][kind]).substitute(
        productDirection=project.title,
        targetUsers=target,
        coreProblem=project.problemStatement
        if project.problemStatement is not None
        else project.ideaDescription,
        surveyUrl=url,
        userScenario=target,
    )
    return {"type": kind, "label": LABELS[lang][kind], "copy": copy, "survey_url": url}


@api_user
@require_GET
def api(request, project_id):
    project = get_object_or_404(Project, pk=project_id, userId=request.user)
    return JsonResponse(content(request, project))


@login_required
@require_GET
def page(request, project_id):
    project = get_object_or_404(Project, pk=project_id, userId=request.user)
    try:
        result = content(request, project)
    except ApiError as exc:
        return render(
            request,
            "share.html",
            {"project": project, "error": str(exc)},
            status=exc.status,
        )
    return render(request, "share.html", {"project": project, "result": result})
