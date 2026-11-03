from django.contrib.auth.decorators import login_required
from django.http import JsonResponse
from django.shortcuts import render
from django.views.decorators.cache import never_cache
from django.views.decorators.http import require_http_methods

from need2code.research.planning import readiness
from need2code.sources.browser import PROBES, service
from need2code.sources.catalog import source_catalog
from need2code.sources.transport import SourceError

from .http import read_json
from .views import api_user


def session_operation(owner, source, body):
    if (
        source not in PROBES
        or set(body) - {"action"}
        or body.get("action") not in ("status", "login", "logout")
    ):
        raise SourceError(
            "unsupported",
            "Use status, login or logout; manual login replaces configured-cookie import",
        )
    return service().request(owner, source, body["action"])


@api_user
@never_cache
@require_http_methods(["GET"])
def catalog(request):
    sources = source_catalog()
    return JsonResponse(
        {
            "sources": sources,
            "statuses": readiness([s["id"] for s in sources], request.user.pk),
        }
    )


@api_user
@never_cache
@require_http_methods(["GET", "POST"])
def session(request, source_id):
    try:
        body = {"action": "status"} if request.method == "GET" else read_json(request)
        return JsonResponse(session_operation(request.user.pk, source_id, body))
    except SourceError as error:
        status = (
            503
            if error.status in ("needs_configuration", "overloaded")
            else 400
            if error.status == "unsupported"
            else 502
        )
        return JsonResponse(
            {"error": str(error), "status": error.status}, status=status
        )


@login_required
@never_cache
@require_http_methods(["GET", "POST"])
def page(request):
    result, error, code = None, "", 200
    if request.method == "POST":
        try:
            result = session_operation(
                request.user.pk,
                request.POST.get("source"),
                {"action": request.POST.get("action")},
            )
        except SourceError as exc:
            error, code = (
                str(exc),
                503 if exc.status in ("needs_configuration", "overloaded") else 400,
            )
    sources = source_catalog()
    return render(
        request,
        "sources.html",
        {
            "sources": [
                {**row, "capability": readiness([row["id"]], request.user.pk)[0]}
                for row in sources
            ],
            "result": result,
            "error": error,
        },
        status=code,
    )
