"""Project overview for the setup pages, without reading material bodies."""

import re

from django.db.models.expressions import RawSQL

from .http import json_value
from .models import ExtractedContent, PublicComment, SurveyResponse, ValidationRun


def material_inventory(project):
    counts = {
        "comments": PublicComment.objects.filter(projectId=project).count(),
        "pages": ExtractedContent.objects.filter(projectId=project)
        .exclude(content="")
        .count(),
        "responses": SurveyResponse.objects.filter(surveyId__projectId=project).count(),
    }
    return {**counts, "total": sum(counts.values())}


def active_research(project):
    # Match the creation guard even for paused runs or older, unfinished work.
    return (
        ValidationRun.objects.filter(projectId=project, engineVersion=3)
        .exclude(status__in=["completed", "cancelled"])
        .order_by("-createdAt")
        .values("id", "objective")
        .first()
    )


def previous_setup(project, sources):
    """Read only the last run's objective and original source choices."""
    previous = (
        ValidationRun.objects.filter(projectId=project)
        .order_by("-createdAt")
        .annotate(
            scope=RawSQL(
                "CASE WHEN json_valid(researchState) THEN "
                "json_extract(researchState, '$.sourceIds', '$.projectMaterialsOnly', '$.purged') END",
                [],
            )
        )
        .values("objective", "scope")
        .first()
    )
    if not previous or not previous["objective"]:
        return None
    scope = json_value(previous["scope"])
    if not scope or scope[2]:
        return None
    source_ids, only, _ = scope
    selected = set()
    if not only and isinstance(source_ids, list):
        selected = {item for item in source_ids if isinstance(item, str)}
    return {
        "objective": previous["objective"],
        "materials_only": bool(only),
        "sources": {s["id"]: s["name"] for s in sources if s["id"] in selected},
    }


def recommended_sources(project, sources):
    """Use project context and catalog capabilities without probing external sites."""
    text = " ".join(
        value or ""
        for value in (
            project.title,
            project.ideaDescription,
            project.targetUsers,
            project.problemStatement,
            project.keyQuestions,
        )
    ).casefold()
    candidates: set[str] = set()
    if re.search(
        r"开发|代码|程序员|开源|编程|\b(api|developer\w*|coding|github|open source)\b",
        text,
    ):
        candidates.update(("github", "stackoverflow", "hackernews"))
    if re.search(
        r"手机|移动端|应用商店|安卓|\b(apps?|android|ios|mobile|iphone)\b", text
    ):
        candidates.update(("appstore", "googleplay"))
    if re.search(r"浏览器|插件|扩展|\b(chrome|extension\w*)\b", text):
        candidates.update(("chromestore", "github"))
    if re.search(r"企业|竞品|定价|替代品|\b(saas|b2b|competitor\w*|pricing)\b", text):
        candidates.update(("g2", "capterra", "producthunt"))
    if re.search(r"中文|国内|中国|微信", text):
        candidates.update(("wechat", "v2ex"))
    if not candidates:
        candidates.update(("web", "producthunt", "hackernews"))
    return {
        source["id"]: source["name"]
        for source in sources
        if source["id"] in candidates
        and source["discover"] != "url_only"
        and source["auth"] in {"none", "optional_key"}
        and source["extractKinds"]
    }
