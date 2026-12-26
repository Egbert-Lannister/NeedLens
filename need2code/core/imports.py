import json

from django.contrib.auth.decorators import login_required
from django.db import transaction
from django.db.models import F
from django.http import JsonResponse
from django.shortcuts import get_object_or_404, redirect, render
from django.utils import timezone
from django.views.decorators.http import require_http_methods

from need2code.parsers.table import parse_upload, validate_rows
from need2code.research.identity import stringify

from .http import ApiError, json_value, read_json
from .models import (
    ImportedResponseFile,
    Project,
    Survey,
    SurveyQuestion,
    SurveyResponse,
)
from .project_setup import material_inventory
from .views import api_user


def upload_response(request):
    project = get_object_or_404(
        Project, pk=request.POST.get("project_id"), userId=request.user
    )
    survey_id = request.POST.get("survey_id") or None
    survey = (
        get_object_or_404(Survey, pk=survey_id, projectId=project)
        if survey_id
        else None
    )
    file = request.FILES.get("file")
    if file is None:
        raise ApiError("project_id and file required")
    table = parse_upload(file)
    rows, headers = table["rows"], table["headers"]
    return ImportedResponseFile.objects.create(
        projectId=project,
        surveyId=survey.pk if survey else None,
        fileName=file.name,
        fileType="csv" if file.name.lower().endswith(".csv") else "xlsx",
        rowCount=len(rows),
        preview=stringify({"headers": headers, "preview": rows[:10], "all_rows": rows}),
        status="preview",
    )


@api_user
@require_http_methods(["POST"])
def upload(request):
    record = upload_response(request)
    table = json.loads(record.preview)
    return JsonResponse(
        {
            "import_id": record.pk,
            "row_count": record.rowCount,
            "preview": table["preview"],
            "headers": table["headers"],
        }
    )


@api_user
@require_http_methods(["GET"])
def preview(request, import_id):
    record = get_object_or_404(
        ImportedResponseFile, pk=import_id, projectId__userId=request.user
    )
    table = json_value(record.preview, {})
    return JsonResponse(
        {
            "import_id": record.pk,
            "file_name": record.fileName,
            "row_count": record.rowCount,
            "status": record.status,
            "headers": table.get("headers", []),
            "preview_rows": table.get("preview", []),
            "total_rows": len(table.get("all_rows", []))
            if "all_rows" in table
            else record.rowCount,
        }
    )


def confirm_import(owner_id, import_id, data):
    with transaction.atomic():
        # Write lock makes the state check and response insertion indivisible.
        changed = ImportedResponseFile.objects.filter(
            pk=import_id, projectId__userId_id=owner_id
        ).update(status=F("status"))
        if not changed:
            get_object_or_404(
                ImportedResponseFile, pk=import_id, projectId__userId_id=owner_id
            )
        record = ImportedResponseFile.objects.get(pk=import_id)
        if record.status == "confirmed":
            return {"imported": record.rowCount, "already_confirmed": True}
        if record.status != "preview":
            raise ApiError(
                "Import already confirmed or changed; refresh before retrying", 409
            )
        survey = (
            Survey.objects.filter(
                pk=record.surveyId, projectId_id=record.projectId_id
            ).first()
            if record.surveyId
            else Survey.objects.filter(projectId_id=record.projectId_id)
            .order_by("-createdAt")
            .first()
        )
        if survey is None:
            raise ApiError("No survey for project")
        preview = json_value(record.preview, {})
        rows = data.get("rows", preview.get("all_rows", preview.get("preview", [])))
        validate_rows(rows)
        SurveyResponse.objects.bulk_create(
            [
                SurveyResponse(surveyId=survey, answers=stringify(row), source="import")
                for row in rows
            ],
            batch_size=200,
        )
        ImportedResponseFile.objects.filter(pk=record.pk).update(
            status="confirmed", rowCount=len(rows)
        )
        Project.objects.filter(pk=record.projectId_id, userId_id=owner_id).update(
            status="responses_collected", updatedAt=timezone.now()
        )
        return {"imported": len(rows)}


@api_user
@require_http_methods(["POST"])
def confirm(request, import_id):
    return JsonResponse(
        confirm_import(request.user.pk, import_id, read_json(request, 11 * 1024 * 1024))
    )


@login_required
@require_http_methods(["GET", "POST"])
def page(request, project_id):
    project = get_object_or_404(Project, pk=project_id, userId=request.user)
    error = ""
    if request.method == "POST":
        try:
            if request.POST.get("action") == "confirm":
                record = get_object_or_404(
                    ImportedResponseFile,
                    pk=request.POST.get("import_id"),
                    projectId=project,
                )
                preview = json_value(record.preview, {})
                mappings = {
                    h: request.POST.get("column_" + str(i), h)
                    for i, h in enumerate(preview.get("headers", []))
                }
                if len(set(mappings.values())) != len(mappings):
                    raise ApiError("Each column must map to a different answer")
                rows = [
                    {mappings[k]: v for k, v in row.items()}
                    for row in preview.get("all_rows", [])
                ]
                confirm_import(request.user.pk, record.pk, {"rows": rows})
            else:
                # The path owns the project; do not trust a submitted project_id.
                request.POST = request.POST.copy()
                request.POST["project_id"] = project.pk
                upload_response(request)
        except ApiError as exc:
            error = str(exc)
        else:
            return redirect(request.path)
    records = []
    for record in ImportedResponseFile.objects.filter(projectId=project).order_by(
        "-createdAt"
    )[:20]:
        table = json_value(record.preview, {})
        survey = (
            Survey.objects.filter(pk=record.surveyId, projectId=project).first()
            if record.surveyId
            else Survey.objects.filter(projectId=project).order_by("-createdAt").first()
        )
        records.append(
            {
                "record": record,
                "headers": table.get("headers", []),
                "rows": [list(row.values()) for row in table.get("preview", [])],
                "questions": SurveyQuestion.objects.filter(surveyId=survey).order_by(
                    "orderIndex"
                )
                if survey
                else [],
            }
        )
    return render(
        request,
        "imports.html",
        {
            "project": project,
            "materials": material_inventory(project),
            "records": records,
            "surveys": Survey.objects.filter(projectId=project),
            "error": error,
        },
    )
