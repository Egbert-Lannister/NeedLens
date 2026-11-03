import json
import secrets

from django.contrib.auth.decorators import login_required
from django.http import JsonResponse
from django.shortcuts import redirect, render
from django.views.decorators.cache import never_cache
from django.views.decorators.http import require_http_methods

from need2code.research import memory, memory_deletion
from need2code.research.persistence import ResearchError

from .http import api_errors, read_json
from .research_views import research_errors
from .views import api_user


def dispatch(owner, body):
    action = body.get("action")
    if action == "preview_move":
        memory.require("groupId" in body)
        return memory.preview_move(owner, body.get("projectId"), body["groupId"])
    if action == "move":
        return memory.move(owner, body)
    if action == "preview_revoke":
        return memory.preview_revoke(owner, body.get("documentId"), body.get("groupId"))
    if action in ("share", "revoke"):
        return memory.share_or_revoke(owner, body)
    if action == "preference":
        return memory.preference(owner, body)
    if action == "backfill":
        return memory.backfill(owner, body)
    if action == "preview_purge":
        return memory_deletion.preview_purge(owner, body.get("documentId"))
    if action == "purge":
        return memory_deletion.purge(owner, body)
    if action == "preview_project_delete":
        return memory_deletion.project_impact(owner, body.get("projectId"))
    raise ResearchError("MEMORY_INVALID_ACTION", 400)


@api_user
@api_errors
@research_errors
@never_cache
@require_http_methods(["GET", "POST"])
def groups(request):
    if request.method == "GET":
        return JsonResponse({"groups": memory.list_groups(request.user.pk)})
    body = read_json(request)
    body = {
        key: body[key]
        for key in ("name", "expectedRevision", "idempotencyKey")
        if key in body
    }
    return JsonResponse({"group": memory.group_name(request.user.pk, body)}, status=201)


@api_user
@api_errors
@research_errors
@never_cache
@require_http_methods(["GET", "POST"])
def group(request, group_id):
    if request.method == "GET":
        return JsonResponse(
            memory.preview_move(request.user.pk, request.GET.get("projectId"), group_id)
        )
    body = read_json(request)
    if body.get("action") == "rename":
        return JsonResponse(memory.group_name(request.user.pk, body, group_id))
    if body.get("action") == "join":
        return JsonResponse(memory.move(request.user.pk, {**body, "groupId": group_id}))
    raise ResearchError("MEMORY_INVALID_ACTION", 400)


@api_user
@api_errors
@research_errors
@never_cache
@require_http_methods(["GET", "POST"])
def api(request):
    if request.method == "POST":
        return JsonResponse(dispatch(request.user.pk, read_json(request)))
    project_id = memory.identifier(request.GET.get("projectId"))
    if request.GET.get("versionId"):
        return JsonResponse(
            memory.read_version(request.user.pk, project_id, request.GET["versionId"])
        )
    return JsonResponse(memory.list_memory(request.user.pk, project_id))


@login_required
@never_cache
@require_http_methods(["GET", "POST"])
def page(request, project_id):
    owner = request.user.pk
    context = {"project_id": project_id, "operation_key": secrets.token_urlsafe(24)}
    status = 200
    try:
        context["project"] = memory.owned_project(owner, project_id)
        if request.method == "POST":
            body = request.POST.dict()
            body.pop("csrfmiddlewaretoken", None)
            body["projectId"] = project_id
            action = body.get("action")
            if "expectedRevision" in body:
                body["expectedRevision"] = int(body["expectedRevision"])
            for key in ("confirmed", "allowPrivate", "revoke"):
                if key in body:
                    body[key] = body[key] == "true"
            if "groupId" in body and not body["groupId"]:
                body["groupId"] = None
            if action == "create_group":
                memory.group_name(
                    owner,
                    {
                        key: body.get(key)
                        for key in ("name", "expectedRevision", "idempotencyKey")
                    },
                )
            elif action == "delete_project":
                memory_deletion.delete_project(owner, body)
                return redirect("/dashboard")
            elif isinstance(action, str) and action.startswith("preview_"):
                context["preview"] = dispatch(owner, body)
                context["preview_action"] = action.removeprefix("preview_")
                context["preview_text"] = json.dumps(
                    context["preview"], ensure_ascii=False, indent=2
                )
            else:
                dispatch(owner, body)
            if "preview" not in context:
                return redirect(request.path)
        if request.GET.get("versionId"):
            context["version_text"] = json.dumps(
                memory.read_version(owner, project_id, request.GET["versionId"]),
                ensure_ascii=False,
                indent=2,
            )
        context.update(memory.list_memory(owner, project_id))
        context["groups"] = memory.list_groups(owner)
    except ResearchError as error:
        context["error"], status = error.code, error.status
    except (ValueError, TypeError):
        context["error"], status = "MEMORY_INVALID_INPUT", 400
    return render(request, "memory/project.html", context, status=status)
