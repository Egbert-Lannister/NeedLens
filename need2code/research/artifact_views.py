"""Read-only presentation of the authoritative current saved-artifact projection."""

import re
from functools import wraps

from django.contrib.auth.decorators import login_required
from django.http import HttpResponse
from django.shortcuts import render
from django.utils.http import content_disposition_header
from django.utils.text import Truncator
from django.views.decorators.cache import never_cache
from django.views.decorators.http import require_GET

from . import reads
from .artifact_markdown import MarkdownLimitError, blocks
from .persistence import ResearchError

KINDS = {
    "report": ("研究报告", "Research report"),
    "prd": ("PRD", "PRD"),
    "prompt": ("Prompt", "Prompt"),
    "actionPlan": ("行动计划", "Action plan"),
}


def private_response(view):
    """Apply to successful, denied, unauthenticated and method-error responses."""

    @wraps(view)
    def wrapped(*args, **kwargs):
        response = view(*args, **kwargs)
        response["X-Content-Type-Options"] = "nosniff"
        response["Referrer-Policy"] = "no-referrer"
        # The existing base template has inline CSS, but scripts stay self-only.
        response["Content-Security-Policy"] = (
            "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; "
            "img-src 'none'; font-src 'none'; connect-src 'self'; "
            "object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'"
        )
        return response

    return never_cache(wrapped)


def report_title(objective):
    """Keep an initial question legible without losing access to its full scope."""
    if len(objective) > 64:
        first = re.match(r"[^?？\n]{4,99}[?？](?=\s|[^\x00-\x7f])", objective)
        if first and "://" not in first[0]:
            return first[0].strip()
    return Truncator(objective).chars(120)


def saved_artifacts(request, project_id, run_id, *, visual=False):
    # Never read snapshot.artifacts directly: snapshot_export intentionally keeps
    # unverified historical audit text, whereas run_detail filters display data.
    detail = reads.run_detail(
        request.user.pk,
        project_id,
        run_id,
        request.session.get("language", "zh") if visual else None,
    )
    research = detail.get("research", {})
    if research.get("purged"):
        raise ResearchError("SOURCE_PURGED", 410)
    if research.get("contentBlock"):
        raise ResearchError("ARTIFACT_CONTENT_BLOCKED", 409)
    snapshot_id = research.get("snapshotId")
    expected = request.GET.get("snapshot")
    if expected is not None and expected != snapshot_id:
        raise ResearchError("RESEARCH_CONTENT_CHANGED", 409)
    values = research.get("artifacts") if snapshot_id else None
    values = values if isinstance(values, dict) else {}
    english = request.session.get("language") == "en"
    available = [
        {"key": key, "title": labels[english], "content": values[key]}
        for key, labels in KINDS.items()
        if isinstance(values.get(key), str) and values[key].strip()
    ]
    return detail, research, available


def error_response(request, error):
    return render(
        request,
        "research/artifact_reader.html",
        {"error": error.code},
        status=error.status,
    )


@private_response
@login_required
@require_GET
def reader(request, project_id, run_id, kind=None):
    try:
        if kind is not None and kind not in KINDS:
            raise ResearchError("NOT_FOUND", 404)
        detail, research, available = saved_artifacts(
            request, project_id, run_id, visual=kind in (None, "report")
        )
        selected = next(
            (item for item in available if kind is None or item["key"] == kind), None
        )
        if kind is not None and selected is None:
            raise ResearchError("NOT_FOUND", 404)
    except ResearchError as error:
        return error_response(request, error)
    # A large document remains available verbatim in the raw view and download.
    large = selected is not None and len(selected["content"]) > 250_000
    formatted = []
    if selected and not large:
        try:
            formatted = blocks(selected["content"])
        except MarkdownLimitError:
            large = True
    return render(
        request,
        "research/artifact_reader.html",
        {
            "run": detail,
            "report_title": report_title(detail.get("objective") or ""),
            "project_id": project_id,
            "run_id": run_id,
            "revision": research.get("revision"),
            "snapshot_id": research.get("snapshotId"),
            "artifacts": available,
            "artifact": selected,
            "visual": research.get("visualReport")
            if selected and selected["key"] == "report"
            else None,
            "blocks": formatted,
            "raw_default": bool(selected and selected["key"] == "prompt") or large,
            "large_text": large,
        },
    )


@private_response
@login_required
@require_GET
def download(request, project_id, run_id, kind):
    try:
        if kind not in KINDS:
            raise ResearchError("NOT_FOUND", 404)
        _detail, research, available = saved_artifacts(request, project_id, run_id)
        selected = next((item for item in available if item["key"] == kind), None)
        if selected is None:
            raise ResearchError("NOT_FOUND", 404)
        revision = research.get("revision")
        if type(revision) is not int or revision < 1:
            raise ResearchError("INVALID_RESEARCH_REVISION", 409)
    except ResearchError as error:
        return error_response(request, error)
    response = HttpResponse(
        selected["content"].encode("utf-8"), content_type="text/markdown; charset=utf-8"
    )
    # Only a validated integer and fixed ASCII kind appear in the filename.
    response["Content-Disposition"] = content_disposition_header(
        True, f"need2code-r{revision}-{kind}.md"
    )
    return response
