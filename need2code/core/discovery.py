"""Owner-scoped discovery history, selection, and query-batch removal."""

import json
import uuid

from django.contrib.auth.decorators import login_required
from django.db import transaction
from django.db.models import Count, F
from django.http import JsonResponse
from django.shortcuts import get_object_or_404, redirect, render
from django.utils import timezone
from django.views.decorators.http import require_http_methods

from need2code.compat import iso_milliseconds
from need2code.research.identity import stringify
from need2code.research.persistence import ResearchError
from need2code.sources import configuration
from need2code.sources.transport import SourceError

from .http import ApiError, json_value, read_json
from .models import (
    AlternativeSignal,
    DiscoveredSource,
    DiscoveryQuery,
    ExtractedContent,
    Project,
    PublicComment,
    ResearchMemoryOperation,
    ValidationInsight,
)
from .views import api_user


def source_data(source, include_extracted=False):
    data = {
        "id": source.pk,
        "query_id": source.queryId_id,
        "title": source.title,
        "url": source.url,
        "snippet": source.snippet,
        "platform": source.platform,
        "source_type": source.sourceType,
        "relevance_score": source.relevanceScore,
        "selected": source.selected,
        "created_at": iso_milliseconds(source.createdAt),
    }
    if include_extracted:
        data["extracted"] = source.extracted
    return data


def selected_sources(project_id, query_id=None):
    rows = DiscoveredSource.objects.filter(projectId_id=project_id)
    if query_id:
        rows = rows.filter(queryId_id=query_id)
    return rows.order_by("-relevanceScore", "-createdAt", "-id")


def history(project_id):
    counts = dict(
        DiscoveredSource.objects.filter(projectId_id=project_id)
        .values("queryId_id")
        .annotate(n=Count("id"))
        .values_list("queryId_id", "n")
    )
    search = (
        ValidationInsight.objects.filter(
            projectId_id=project_id, type="search_demand_analysis"
        )
        .order_by("-createdAt")
        .first()
    )
    alternative = (
        ValidationInsight.objects.filter(
            projectId_id=project_id, type="alternative_signal_analysis"
        )
        .order_by("-createdAt")
        .first()
    )
    alternative_data = None
    if alternative:
        raw = json_value(alternative.content, {})
        raw = raw if isinstance(raw, dict) else {}
        alternative_data = {
            **raw,
            "alternative_signals": raw.get("alternative_signals")
            if isinstance(raw.get("alternative_signals"), list)
            else [],
            "summary": str(
                raw.get("summary", "No alternative signal analysis available yet.")
            ),
            "risks": [str(item) for item in raw.get("risks", [])]
            if isinstance(raw.get("risks"), list)
            else [],
            "next_steps": [str(item) for item in raw.get("next_steps", [])]
            if isinstance(raw.get("next_steps"), list)
            else [],
        }
    return {
        "queries": [
            {
                "id": query.pk,
                "query": query.query,
                "provider": query.provider,
                "status": query.status,
                "source_count": counts.get(query.pk, 0),
                "created_at": iso_milliseconds(query.createdAt),
            }
            for query in DiscoveryQuery.objects.filter(
                projectId_id=project_id
            ).order_by("-createdAt", "-id")
        ],
        "sources": [
            source_data(source, True) for source in selected_sources(project_id)
        ],
        "analysis": json_value(
            search.content,
            {
                "search_demand_signals": [],
                "content_opportunities": [],
                "seo_opportunities": [],
                "summary": "No search demand analysis available yet.",
            },
        )
        if search
        else None,
        "analysis_updated_at": iso_milliseconds(search.createdAt) if search else None,
        "alternative_analysis": alternative_data,
        "extracted_count": ExtractedContent.objects.filter(
            projectId_id=project_id
        ).count(),
        "alternative_count": AlternativeSignal.objects.filter(
            projectId_id=project_id
        ).count(),
        "providers": configuration.status(Project.objects.get(pk=project_id).userId_id),
        "acquisition_status": "python-discovery-page-v1",
    }


def select_source(owner_id, project_id, source_id, selected):
    if type(selected) is not bool:
        raise ApiError("selected must be a boolean")
    with transaction.atomic():
        owned = DiscoveredSource.objects.filter(
            pk=source_id, projectId_id=project_id, projectId__userId_id=owner_id
        )
        if not owned.update(selected=selected, updatedAt=timezone.now()):
            raise ApiError("Source not found", 404)
        return source_data(owned.get())


def remove_query(owner_id, project_id, query_id):
    from .business_calls import lock_project

    with transaction.atomic():
        lock_project(owner_id, project_id)
        query = DiscoveryQuery.objects.filter(
            pk=query_id, projectId_id=project_id, projectId__userId_id=owner_id
        )
        if not query.update(status=F("status")):
            raise ApiError("Query batch not found", 404)
        sources = DiscoveredSource.objects.filter(
            projectId_id=project_id, queryId_id=query_id
        )
        ids = set(sources.values_list("pk", flat=True))
        count = len(ids)
        # Remove the live batch and its replay bodies. Research snapshots and
        # explicitly retained memory versions remain immutable historical data.
        comment_ids = []
        for row in PublicComment.objects.filter(projectId_id=project_id).only(
            "id", "metadata"
        ):
            metadata = json_value(row.metadata, {})
            if isinstance(metadata, dict) and metadata.get("discoverySourceId") in ids:
                comment_ids.append(row.pk)
        PublicComment.objects.filter(pk__in=comment_ids).delete()
        ResearchMemoryOperation.objects.filter(
            userId=owner_id,
            scope=f"discovery-checkpoint:{project_id}",
            key__in=ids,
        ).delete()
        for operation in ResearchMemoryOperation.objects.filter(
            userId=owner_id,
            scope__startswith=f"project-source:{project_id}:",
        ):
            record = json.loads(operation.result)
            if record.get("status") == "purged":
                continue
            requests = record.get("input", {}).get("requests", [])
            if record.get("queryId") != query_id and not any(
                item.get("discoveredId") in ids for item in requests
            ):
                continue
            operation.result = stringify(
                {
                    "protocol": record["protocol"],
                    "status": "purged",
                    "purgedAt": iso_milliseconds(timezone.now()),
                    "reason": "discovery_query_deleted",
                    "attempts": record.get("attempts", []),
                }
            )
            operation.save(update_fields=["result"])
        sources.delete()
        query.delete()
        return {"query_id": query_id, "deleted_source_count": count}


@api_user
@require_http_methods(["GET"])
def detail(request, project_id):
    get_object_or_404(Project, pk=project_id, userId=request.user)
    return JsonResponse(history(project_id))


@api_user
@require_http_methods(["GET"])
def sources(request, project_id):
    get_object_or_404(Project, pk=project_id, userId=request.user)
    return JsonResponse(
        {
            "sources": [
                source_data(row)
                for row in selected_sources(project_id, request.GET.get("query_id"))
            ]
        }
    )


@api_user
@require_http_methods(["PATCH"])
def source(request, project_id, source_id):
    get_object_or_404(Project, pk=project_id, userId=request.user)
    return JsonResponse(
        {
            "source": select_source(
                request.user.pk,
                project_id,
                source_id,
                read_json(request).get("selected"),
            )
        }
    )


@api_user
@require_http_methods(["DELETE"])
def query(request, project_id, query_id):
    get_object_or_404(Project, pk=project_id, userId=request.user)
    return JsonResponse(remove_query(request.user.pk, project_id, query_id))


@login_required
@require_http_methods(["GET", "POST"])
def page(request, project_id):
    project = get_object_or_404(Project, pk=project_id, userId=request.user)
    error, status = "", 200
    if request.method == "POST":
        try:
            action = request.POST.get("action")
            if action == "select":
                if request.POST.get("selected") not in ("true", "false"):
                    raise ApiError("selected must be a boolean")
                select_source(
                    request.user.pk,
                    project_id,
                    request.POST.get("source_id"),
                    request.POST["selected"] == "true",
                )
            elif action == "delete" and request.POST.get("confirmed") == "yes":
                remove_query(request.user.pk, project_id, request.POST.get("query_id"))
            elif action in ("search", "extract", "github"):
                body = {
                    "idempotencyKey": request.POST.get("idempotencyKey"),
                    "lang": request.session.get("language", "zh"),
                    "keywords": [
                        line.strip()
                        for line in request.POST.get("keywords", "").splitlines()
                        if line.strip()
                    ],
                    "source_ids": request.POST.getlist("source_ids"),
                    "continue": request.POST.get("continue") == "yes",
                    "retryUnknown": request.POST.get("retryUnknown") == "yes",
                    "repo_urls": [
                        line.strip()
                        for line in request.POST.get("repo_urls", "").splitlines()
                        if line.strip()
                    ],
                    "auto_analyze": False,
                }
                acquire(request.user.pk, project_id, action, body)
            else:
                raise ApiError("Confirm query deletion before submitting")
        except ApiError as exc:
            error, status = str(exc), exc.status
        else:
            return redirect(request.path)
    return render(
        request,
        "discovery.html",
        {
            "project": project,
            "discovery": history(project_id),
            "error": error,
            "idempotency_key": request.POST.get("idempotencyKey") or uuid.uuid4().hex,
        },
        status=status,
    )


def acquire(owner, project, feature, body):
    from . import acquisition

    try:
        return acquisition.run(owner, project, feature, body)
    except ResearchError as exc:
        raise ApiError(exc.code, exc.status, exc.code) from None
    except SourceError as exc:
        raise ApiError(
            str(exc),
            503 if exc.status in ("needs_configuration", "overloaded") else 400,
            exc.status,
        ) from None


@api_user
@require_http_methods(["POST"])
def acquisition_api(request, project_id, feature):
    from need2code.research.identity import bound_hash

    from . import business_ai

    body = read_json(request)
    auto = body.get("auto_analyze", body.get("autoAnalyze", True))
    if type(auto) is not bool:
        raise ApiError("auto_analyze must be a boolean")
    result = acquire(request.user.pk, project_id, feature, body)
    if auto and feature in ("extract", "github"):
        successes, failures = [], []
        for source_id in result.get("analyze_source_ids", []):
            try:
                analysis = business_ai.run(
                    request.user.pk,
                    project_id,
                    "public-signals",
                    {
                        "source_id": source_id,
                        "idempotencyKey": "acquisition-analysis:"
                        + bound_hash(
                            [
                                feature,
                                {k: v for k, v in body.items() if k != "retryUnknown"},
                                source_id,
                            ]
                        ),
                        "lang": body.get("lang", "zh"),
                        "retryUnknown": body.get("retryUnknown", False),
                    },
                )
                successes.append(analysis["insight_id"])
            except ApiError as exc:
                failures.append(str(exc))
        if successes:
            result["analysis"] = {
                "status": "success",
                "insight_id": successes[-1],
                "warnings": failures,
            }
        elif failures:
            result["analysis"] = {"status": "failed", "warning": failures[0]}
    return JsonResponse(result)
