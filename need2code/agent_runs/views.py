"""Authenticated HTTP boundary for research runs and explicit scheduling."""

from django.db import transaction
from django.http import HttpResponse, JsonResponse
from django.shortcuts import get_object_or_404
from django.views.decorators.cache import never_cache
from django.views.decorators.http import require_http_methods

from need2code.core.http import read_json, research_errors
from need2code.core.models import Project, ValidationRun
from need2code.core.views import api_user
from need2code.research import insights, reads

from . import services, store


def _detail(request, project_id, run_id, *, status=200):
    with transaction.atomic():
        data = {
            "run": reads.run_detail(request.user.pk, project_id, run_id),
            "execution": services.execution(request.user.pk, project_id, run_id),
        }
    return JsonResponse(data, status=status)


@api_user
@research_errors
@never_cache
@require_http_methods(["GET", "POST"])
def insight_api(request, project_id, run_id):
    result = None
    if request.method == "POST":
        result = services.insight(
            request.user.pk, project_id, run_id, read_json(request, maximum=512000)
        )
    with transaction.atomic():
        data = {"insights": insights.read(request.user.pk, project_id, run_id)}
        if result is not None:
            data.update(
                result=result, run=reads.run_detail(request.user.pk, project_id, run_id)
            )
    return JsonResponse(data)


@api_user
@research_errors
@never_cache
@require_http_methods(["GET", "POST"])
def runs(request, project_id):
    get_object_or_404(Project, pk=project_id, userId=request.user)
    if request.method == "POST":
        run_id = services.create(request.user.pk, project_id, read_json(request))
        return _detail(request, project_id, run_id, status=201)
    fields = (
        "id",
        "projectId",
        "engineVersion",
        "status",
        "currentStage",
        "approvalStatus",
        "createdAt",
        "updatedAt",
        "error",
    )
    return JsonResponse(
        {
            "default_engine": 3,
            "runs": [
                reads.summary(run)
                for run in ValidationRun.objects.filter(projectId_id=project_id)
                .only(*fields)
                .order_by("-createdAt")[:10]
            ],
        }
    )


@api_user
@research_errors
@never_cache
@require_http_methods(["GET"])
def detail(request, project_id, run_id):
    return _detail(request, project_id, run_id)


@api_user
@research_errors
@never_cache
@require_http_methods(["GET"])
def execution(request, project_id, run_id):
    return JsonResponse(
        {"execution": services.execution(request.user.pk, project_id, run_id)}
    )


@api_user
@research_errors
@never_cache
@require_http_methods(["GET"])
def status_api(request, project_id, run_id):
    from need2code.research.identity import bound_hash

    from . import status

    data = status.read(
        request.user.pk,
        project_id,
        run_id,
        language=request.session.get("language", "zh"),
    )
    etag = '"' + bound_hash(data) + '"'
    response = (
        HttpResponse(status=304)
        if request.headers.get("If-None-Match") == etag
        else JsonResponse(data)
    )
    response["ETag"] = etag
    response["Vary"] = "Cookie"
    return response


@api_user
@research_errors
@require_http_methods(["POST"])
def queue(request, project_id, run_id):
    job = services.enqueue(request.user.pk, project_id, run_id, read_json(request))
    return JsonResponse({"execution": store.summary(job)}, status=202)


@api_user
@research_errors
@require_http_methods(["POST"])
def budget(request, project_id, run_id):
    services.extend_budget(request.user.pk, project_id, run_id, read_json(request))
    return _detail(request, project_id, run_id)


@api_user
@research_errors
@require_http_methods(["POST"])
def subagent_message(request, project_id, run_id, step_id):
    from need2code.research import agent_messages

    message = agent_messages.enqueue(
        request.user.pk,
        project_id,
        run_id,
        step_id,
        read_json(request, maximum=128000),
    )
    return JsonResponse({"message": message}, status=202)


@api_user
@research_errors
@never_cache
@require_http_methods(["GET"])
def snapshot(request, project_id, run_id, snapshot_id):
    data = reads.snapshot_export(request.user.pk, project_id, run_id, snapshot_id)
    response = JsonResponse(data)
    response["Content-Disposition"] = (
        f'attachment; filename="research-r{data["revision"]}-audit.json"'
    )
    return response


@api_user
@research_errors
@require_http_methods(["POST"])
def upgrade(request, project_id, run_id):
    from need2code.research.upgrade import create

    created = create(request.user.pk, project_id, run_id, read_json(request))
    return _detail(request, project_id, created, status=201)


@api_user
@research_errors
@require_http_methods(["POST"])
def stop(request, project_id, run_id, action):
    services.stop(request.user.pk, project_id, run_id, action, read_json(request))
    return _detail(request, project_id, run_id)


@api_user
@research_errors
@require_http_methods(["POST"])
def clarify(request, project_id, run_id):
    services.input(request.user.pk, project_id, run_id, "clarify", read_json(request))
    return _detail(request, project_id, run_id)


@api_user
@research_errors
@require_http_methods(["PUT"])
def edit_plan(request, project_id, run_id):
    services.input(request.user.pk, project_id, run_id, "plan", read_json(request))
    return _detail(request, project_id, run_id)


@api_user
@research_errors
@require_http_methods(["POST"])
def advance(request, project_id, run_id):
    services.advance(request.user.pk, project_id, run_id, read_json(request))
    return _detail(request, project_id, run_id)


@api_user
@research_errors
@require_http_methods(["POST"])
def resume(request, project_id, run_id):
    services.resume(request.user.pk, project_id, run_id, read_json(request))
    return _detail(request, project_id, run_id)


@api_user
@research_errors
@require_http_methods(["POST"])
def approve_plan(request, project_id, run_id):
    services.approve_plan(request.user.pk, project_id, run_id, read_json(request))
    return _detail(request, project_id, run_id)


@api_user
@research_errors
@require_http_methods(["POST"])
def approve(request, project_id, run_id):
    services.approve_conclusion(request.user.pk, project_id, run_id, read_json(request))
    return _detail(request, project_id, run_id)
