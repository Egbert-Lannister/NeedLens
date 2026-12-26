"""Public feedback imports. Parsing precedes the owner-checked write transaction."""

import math
import re
from datetime import UTC, datetime, timedelta
from email.utils import parsedate_to_datetime

from django.contrib.auth.decorators import login_required
from django.core.paginator import Paginator
from django.db import transaction
from django.db.models import Count, F, OuterRef, Subquery
from django.http import JsonResponse
from django.shortcuts import get_object_or_404, redirect, render
from django.utils import timezone
from django.views.decorators.http import require_http_methods

from need2code.compat import JS_SPACE_PATTERN, js_trim, utf16_slice
from need2code.parsers.table import parse_upload
from need2code.research.identity import stringify

from .http import ApiError, json_value, read_json, row_data
from .models import (
    EvidenceSource,
    Project,
    PublicComment,
    SignalImportDraft,
    ValidationInsight,
)
from .project_setup import material_inventory
from .views import api_user

SOURCE_TYPES = (
    "public_comment",
    "competitor_review",
    "community",
    "app_store",
    "google_play",
    "xiaohongshu",
    "zhihu",
    "g2",
    "capterra",
    "chromestore",
    "indiehackers",
    "twitter",
    "linkedin",
    "github",
    "reddit",
    "other",
)
CANDIDATES = {
    "content": ("content", "comment", "review", "text", "body", "正文", "评论", "评价"),
    "author": ("author", "user", "username", "name", "用户", "作者"),
    "rating": ("rating", "score", "stars", "评分"),
    "url": ("url", "link", "permalink", "链接"),
    "publishedAt": (
        "published_at",
        "publishedat",
        "date",
        "created_at",
        "time",
        "时间",
        "日期",
    ),
    "competitorName": (
        "competitor",
        "competitor_name",
        "product",
        "app",
        "brand",
        "竞品",
        "产品",
    ),
}


def js_text(value):
    if value is None:
        return ""
    if isinstance(value, bool):
        return "true" if value else "false"
    if isinstance(value, (int, float)):
        return stringify(value)
    if isinstance(value, list):
        return ",".join(js_text(v) if v is not None else "" for v in value)
    if isinstance(value, dict):
        return "[object Object]"
    return str(value)


def normalize_text(value):
    text = js_trim(
        re.sub(r" {2,}", " ", js_text(value).replace("\r\n", "\n").replace("\t", " "))
    )
    # SQLite text must be Unicode scalar values, including when the JS slice
    # boundary splits a surrogate pair. UTF-8 transport replaces that half.
    return (
        utf16_slice(text, 0, 4000)
        .encode("utf-16-le", "surrogatepass")
        .decode("utf-16-le", "replace")
    )


def source_type(value):
    value = js_trim(js_text(value))
    return value if value in SOURCE_TYPES else "other"


def guess_mapping(headers):
    result = {}
    for target, candidates in CANDIDATES.items():
        for header in headers:
            if JS_SPACE_PATTERN.sub("_", js_trim(header.lower())) in candidates:
                result[target] = header
                break
    return result


def rating(value):
    if value is None:
        return None
    try:
        number = float(js_text(value).strip() or "0")
        return number if math.isfinite(number) else None
    except ValueError:
        return None


def published_at(value):
    if not value:
        return None
    raw = js_trim(js_text(value))
    if len(raw) > 128:
        return None
    try:
        date = datetime.fromisoformat(raw)
    except ValueError:
        # Common Excel display dates and the legacy JS calendar overflow rule.
        numeric = re.fullmatch(r"(\d{1,4})[/-](\d{1,2})[/-](\d{1,4})", raw)
        if numeric:
            first, second, third = numeric.groups()
            year, month, day = (
                (int(first), int(second), int(third))
                if len(first) == 4
                else (int(third), int(first), int(second))
            )
            if len(first) != 4 and len(third) <= 2:
                year += 2000 if year < 50 else 1900
            try:
                if not 1 <= day <= 31:
                    return None
                return datetime(year, month, 1, tzinfo=UTC) + timedelta(days=day - 1)
            except (ValueError, OverflowError):
                return None
        try:
            date = parsedate_to_datetime(raw)
        except (ValueError, TypeError, OverflowError):
            return None
    date = date.replace(tzinfo=UTC) if date.tzinfo is None else date.astimezone(UTC)
    return date.replace(microsecond=date.microsecond // 1000 * 1000)


def mapped_comments(rows, mapping):
    comments = []
    for row in rows:
        content = normalize_text(row.get(mapping.get("content")))
        if not content:
            continue
        metadata = dict(row)
        if mapping.get("competitorName"):
            metadata["competitorName"] = js_text(
                row.get(mapping["competitorName"])
            ).strip()
        comments.append(
            {
                "content": content,
                "author": js_text(row.get(mapping.get("author"))).strip() or None,
                "rating": rating(row.get(mapping.get("rating"))),
                "url": js_text(row.get(mapping.get("url"))).strip() or None,
                "publishedAt": published_at(row.get(mapping.get("publishedAt"))),
                "metadata": stringify(metadata),
            }
        )
    return comments


def pasted_comments(body):
    text = js_text(body.get("text", body.get("pasted_text", ""))).replace("\r\n", "\n")
    comments = [
        {"content": normalize_text(part)}
        for part in re.split(r"\n{2,}|\n[-*]\s+|\n\d+[.)]\s+", text)
        if normalize_text(part)
    ]
    entries = body.get("comments", [])
    if not isinstance(entries, list) or len(entries) > 10000:
        raise ApiError("Invalid comments", 413)
    for row in entries:
        if not isinstance(row, dict):
            raise ApiError("Each comment must be an object")
        content = normalize_text(row.get("content", row.get("text", row.get("review"))))
        if content:
            comments.append(
                {
                    "content": content,
                    "author": js_text(row.get("author")) or None,
                    "rating": 0
                    if "rating" in row and row["rating"] is None
                    else rating(row.get("rating")),
                    "url": js_text(row.get("url")) or None,
                    "publishedAt": published_at(row.get("published_at")),
                    "metadata": stringify(row),
                }
            )
    return comments


def insert_source(owner_id, project_id, kind, name, comments, description=None):
    if not name:
        raise ApiError("source_name is required")
    if not comments:
        raise ApiError(
            "No valid comments found. Add a content/comment/review column or paste comments."
        )
    if len(comments) > 10000:
        raise ApiError("Import exceeds 10000 rows", 413)
    with transaction.atomic():
        # First operation obtains SQLite's writer lock, then rechecks ownership.
        if not Project.objects.filter(pk=project_id, userId_id=owner_id).update(
            title=F("title")
        ):
            get_object_or_404(Project, pk=project_id, userId_id=owner_id)
        source = EvidenceSource.objects.create(
            projectId_id=project_id, type=kind, name=name, description=description
        )
        PublicComment.objects.bulk_create(
            [
                PublicComment(
                    projectId_id=project_id,
                    sourceId=source,
                    sourceType=kind,
                    sourceName=name,
                    **comment,
                )
                for comment in comments
            ],
            batch_size=200,
        )
        return {"source_id": source.pk, "imported": len(comments)}


def sources_data(project_id):
    counts = dict(
        PublicComment.objects.filter(projectId_id=project_id)
        .values("sourceId_id")
        .annotate(n=Count("id"))
        .values_list("sourceId_id", "n")
    )
    latest = (
        ValidationInsight.objects.filter(
            projectId_id=project_id, sourceId_id=OuterRef("pk")
        )
        .order_by("-createdAt", "-id")
        .values("pk")[:1]
    )
    latest_ids = (
        EvidenceSource.objects.filter(projectId_id=project_id)
        .annotate(latest_id=Subquery(latest))
        .values("latest_id")
    )
    insights = {
        row.sourceId_id: row_data(row)
        for row in ValidationInsight.objects.filter(pk__in=latest_ids)
    }
    return [
        {
            **row_data(row),
            "_count": {"publicComments": counts.get(row.pk, 0)},
            "validationInsights": [insights[row.pk]] if row.pk in insights else [],
        }
        for row in EvidenceSource.objects.filter(projectId_id=project_id).order_by(
            "-createdAt", "-id"
        )
    ]


def create_draft(owner_id, project_id, kind, name, file):
    if file is None:
        raise ApiError("file is required")
    if not name:
        raise ApiError("source_name is required")
    table = parse_upload(file)
    headers, rows = table["headers"], table["rows"]
    if not headers or not rows:
        raise ApiError("No rows found in file")
    mapping = guess_mapping(headers)
    with transaction.atomic():
        if not Project.objects.filter(pk=project_id, userId_id=owner_id).update(
            title=F("title")
        ):
            get_object_or_404(Project, pk=project_id, userId_id=owner_id)
        draft = SignalImportDraft.objects.create(
            projectId_id=project_id,
            sourceType=kind,
            sourceName=name,
            fileName=file.name,
            headers=stringify(headers),
            previewRows=stringify(rows[:10]),
            rows=stringify(rows),
            guessedMapping=stringify(mapping),
        )
    return {
        "draft_id": draft.pk,
        "headers": headers,
        "preview_rows": rows[:10],
        "guessed_mapping": mapping,
        "total_rows": len(rows),
    }


def confirm_draft(owner_id, project_id, body):
    draft_id = body.get("draft_id", body.get("draftId"))
    mapping = body.get("mapping", {})
    if not isinstance(draft_id, str) or not draft_id:
        raise ApiError("draft_id is required")
    if (
        not isinstance(mapping, dict)
        or not isinstance(mapping.get("content"), str)
        or not mapping["content"]
    ):
        raise ApiError("content mapping is required")
    with transaction.atomic():
        owned = SignalImportDraft.objects.filter(
            pk=draft_id,
            projectId_id=project_id,
            projectId__userId_id=owner_id,
            status="preview",
        )
        if not owned.update(status=F("status")):
            raise ApiError("Import draft not found", 404)
        draft = owned.get()
        headers = json_value(draft.headers, [])
        if any(
            key not in CANDIDATES
            or not isinstance(value, str)
            or (value and value not in headers)
            for key, value in mapping.items()
        ):
            raise ApiError("Mapping must refer to a column in this draft")
        result = insert_source(
            owner_id,
            project_id,
            draft.sourceType,
            draft.sourceName,
            mapped_comments(json_value(draft.rows, []), mapping),
            f"Imported from {draft.fileName}" if draft.fileName else None,
        )
        owned.update(status="confirmed", updatedAt=timezone.now())
        return result


@api_user
@require_http_methods(["GET", "POST"])
def collection(request, project_id):
    get_object_or_404(Project, pk=project_id, userId=request.user)
    if request.method == "GET":
        return JsonResponse({"sources": sources_data(project_id)})
    body = read_json(request)
    return JsonResponse(
        insert_source(
            request.user.pk,
            project_id,
            source_type(body.get("source_type", body.get("sourceType"))),
            normalize_text(body.get("source_name", body.get("sourceName"))),
            pasted_comments(body),
            js_text(body.get("description")) or None,
        )
    )


@api_user
@require_http_methods(["POST"])
def upload(request, project_id, preview=False):
    get_object_or_404(Project, pk=project_id, userId=request.user)
    kind, name = (
        source_type(request.POST.get("source_type")),
        normalize_text(request.POST.get("source_name")),
    )
    file = request.FILES.get("file")
    if preview:
        return JsonResponse(create_draft(request.user.pk, project_id, kind, name, file))
    if file is None:
        raise ApiError("file is required")
    table = parse_upload(file)
    # Direct import historically accepted per-row aliases, whereas the preview
    # workflow intentionally uses one explicit mapping for the whole table.
    legacy = {
        **CANDIDATES,
        "content": CANDIDATES["content"][:4] + CANDIDATES["content"][5:],
        "author": ("author", "user", "name", "用户", "作者"),
        "url": ("url", "link", "链接"),
        "publishedAt": ("published_at", "date", "created_at", "时间", "日期"),
    }
    comments = []
    for row in table["rows"]:
        normalized = {key.lower().strip(): (key, value) for key, value in row.items()}
        mapping = {}
        for target, candidates in legacy.items():
            if target == "competitorName":
                continue
            for key in candidates:
                if key in normalized and js_text(normalized[key][1]).strip():
                    mapping[target] = normalized[key][0]
                    break
        comments.extend(mapped_comments([row], mapping))
    return JsonResponse(
        insert_source(
            request.user.pk,
            project_id,
            kind,
            name,
            comments,
            f"Imported from {file.name}",
        )
    )


@api_user
@require_http_methods(["POST"])
def confirm(request, project_id):
    get_object_or_404(Project, pk=project_id, userId=request.user)
    return JsonResponse(confirm_draft(request.user.pk, project_id, read_json(request)))


@login_required
@require_http_methods(["GET", "POST"])
def page(request, project_id):
    project = get_object_or_404(Project, pk=project_id, userId=request.user)
    error, status = "", 200
    if request.method == "POST":
        try:
            action = request.POST.get("action")
            if action == "upload":
                create_draft(
                    request.user.pk,
                    project_id,
                    source_type(request.POST.get("source_type")),
                    normalize_text(request.POST.get("source_name")),
                    request.FILES.get("file"),
                )
            elif action == "confirm":
                confirm_draft(
                    request.user.pk,
                    project_id,
                    {
                        "draft_id": request.POST.get("draft_id"),
                        "mapping": {
                            key: request.POST.get(key)
                            for key in CANDIDATES
                            if request.POST.get(key)
                        },
                    },
                )
            elif action == "paste":
                insert_source(
                    request.user.pk,
                    project_id,
                    source_type(request.POST.get("source_type")),
                    normalize_text(request.POST.get("source_name")),
                    pasted_comments(request.POST),
                )
            else:
                raise ApiError("Unknown action")
        except ApiError as exc:
            error, status = str(exc), exc.status
        else:
            return redirect(request.path)
    drafts = []
    for draft in SignalImportDraft.objects.filter(
        projectId=project, status="preview"
    ).order_by("-createdAt")[:20]:
        mapping = json_value(draft.guessedMapping, {})
        headers = json_value(draft.headers, [])
        drafts.append(
            {
                "id": draft.pk,
                "name": draft.fileName,
                "headers": headers,
                "rows": [
                    [row.get(h, "") for h in headers]
                    for row in json_value(draft.previewRows, [])
                ],
                "mapping": [
                    {"key": key, "selected": mapping.get(key)} for key in CANDIDATES
                ],
            }
        )
    comments = PublicComment.objects.filter(projectId=project).order_by(
        "-createdAt", "-id"
    )
    if request.GET.get("source"):
        comments = comments.filter(sourceId_id=request.GET["source"])
    return render(
        request,
        "signals.html",
        {
            "project": project,
            "materials": material_inventory(project),
            "sources": sources_data(project_id),
            "source_types": SOURCE_TYPES,
            "drafts": drafts,
            "comments": Paginator(comments, 30).get_page(request.GET.get("page")),
            "error": error,
        },
        status=status,
    )
