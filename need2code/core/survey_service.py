import csv
import io

from django.db import transaction
from django.utils import timezone

from need2code.compat import iso_milliseconds
from need2code.research.identity import stringify

from .http import ApiError, json_value, row_data
from .models import Survey, SurveyQuestion, SurveyResponse

QUESTION_TYPES = ("single_choice", "multiple_choice", "text", "rating", "number")


def survey_data(survey, public=False):
    questions = SurveyQuestion.objects.filter(surveyId=survey).order_by("orderIndex")
    if public:
        return {
            "id": survey.id,
            "title": survey.title,
            "description": survey.description,
            "status": survey.status,
            "thank_you_message": survey.thankYouMessage,
            "questions": [
                {
                    "id": q.id,
                    "type": q.type,
                    "title": q.title,
                    "description": q.description,
                    "required": q.required,
                    "options": json_value(q.options, []),
                    "order_index": q.orderIndex,
                }
                for q in questions
            ],
        }
    return {**row_data(survey), "questions": [row_data(q) for q in questions]}


def edit(survey, data):
    changes = {}
    for field, alias in (
        ("title", "title"),
        ("description", "description"),
        ("thankYouMessage", "thank_you_message"),
    ):
        if field in data or alias in data:
            value = data.get(alias, data.get(field))
            if value is not None and (not isinstance(value, str) or len(value) > 10000):
                raise ApiError("Invalid survey text")
            if field == "title" and not value:
                raise ApiError("Survey title is required")
            changes[field] = value
    incoming = data.get("questions")
    prepared = []
    if incoming is not None:
        if not isinstance(incoming, list) or len(incoming) > 100:
            raise ApiError("Invalid questions")
        ids = set()
        for index, q in enumerate(incoming):
            if (
                not isinstance(q, dict)
                or q.get("type") not in QUESTION_TYPES
                or not isinstance(q.get("title"), str)
                or not q["title"].strip()
            ):
                raise ApiError("Invalid question")
            if type(q.get("required", False)) is not bool:
                raise ApiError("Invalid required flag")
            options = q.get("options", [])
            if (
                not isinstance(options, list)
                or len(options) > 100
                or any(not isinstance(o, str) or len(o) > 1000 for o in options)
            ):
                raise ApiError("Invalid question options")
            if q.get("id"):
                if not isinstance(q["id"], str) or q["id"] in ids:
                    raise ApiError("Duplicate question id")
                ids.add(q["id"])
            extra = {
                field: q.get(alias, q.get(field))
                for field, alias in (
                    ("description", "description"),
                    ("validationGoal", "validation_goal"),
                    ("analysisHint", "analysis_hint"),
                )
            }
            if any(v is not None and not isinstance(v, str) for v in extra.values()):
                raise ApiError("Invalid question text")
            order = q.get("order_index", index)
            if type(order) is not int or not 0 <= order <= 10000:
                raise ApiError("Invalid question order")
            prepared.append(
                (
                    q.get("id"),
                    dict(
                        type=q["type"],
                        title=q["title"],
                        required=q.get("required", False),
                        options=stringify(options),
                        orderIndex=order,
                        **extra,
                    ),
                )
            )
    with transaction.atomic():
        # SQLite lock before reading question identities and existing responses.
        Survey.objects.filter(pk=survey.pk).update(updatedAt=timezone.now())
        if incoming is not None:
            existing = set(
                SurveyQuestion.objects.filter(surveyId=survey).values_list(
                    "pk", flat=True
                )
            )
            if any(qid and qid not in existing for qid, _ in prepared):
                raise ApiError("Question does not belong to this survey")
            if SurveyResponse.objects.filter(surveyId=survey).exists() and existing != {
                qid for qid, _ in prepared
            }:
                raise ApiError(
                    "Question IDs cannot change after responses are collected",
                    409,
                    "SURVEY_HAS_RESPONSES",
                )
            SurveyQuestion.objects.filter(surveyId=survey).exclude(
                pk__in=[qid for qid, _ in prepared if qid]
            ).delete()
            for qid, fields in prepared:
                if qid:
                    SurveyQuestion.objects.filter(pk=qid, surveyId=survey).update(
                        **fields, updatedAt=timezone.now()
                    )
                else:
                    SurveyQuestion.objects.create(surveyId=survey, **fields)
        if changes:
            Survey.objects.filter(pk=survey.pk).update(**changes)
        survey.refresh_from_db()
    return survey


def export_text(survey, plain=False):
    lines = (
        [survey.title, survey.description or "", "---"]
        if plain
        else ["# " + survey.title, ""]
    )
    if not plain and survey.description:
        lines.extend([survey.description, ""])
    for index, q in enumerate(
        SurveyQuestion.objects.filter(surveyId=survey).order_by("orderIndex"), 1
    ):
        suffix = (" (required)" if plain else " *") if q.required else ""
        lines.append(("" if plain else "## ") + f"{index}. {q.title}{suffix}")
        if q.description:
            lines.append(("   " if plain else "") + q.description)
        if not plain and q.validationGoal:
            lines.append("> Validates: " + q.validationGoal)
        lines.extend(
            ("   - " if plain else "- [ ] ") + option
            for option in json_value(q.options, [])
        )
        if not plain:
            lines.append("")
    return "\n".join(lines)


def export_responses(survey):
    questions = list(
        SurveyQuestion.objects.filter(surveyId=survey).order_by("orderIndex")
    )
    output = io.StringIO(newline="")
    writer = csv.writer(output, lineterminator="\r\n")
    writer.writerow(
        ["response_id", "submitted_at", "source", *[q.title for q in questions]]
    )
    for r in (
        SurveyResponse.objects.filter(surveyId=survey)
        .order_by("submittedAt")
        .iterator()
    ):
        answers = json_value(r.answers, {})
        values = [answers.get(q.pk, answers.get(q.title, "")) for q in questions]
        cells = [
            "; ".join(map(str, v))
            if isinstance(v, list)
            else ""
            if v is None
            else str(v)
            for v in values
        ]
        writer.writerow([r.pk, iso_milliseconds(r.submittedAt), r.source or "", *cells])
    return output.getvalue()
