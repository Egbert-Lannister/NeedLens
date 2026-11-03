"""Original material identities and immutable version links, committed together."""

import json
import re
import unicodedata
from urllib.parse import parse_qs, urlsplit

from django.db import connection

from need2code.compat import JS_SPACE_PATTERN, iso_milliseconds, js_trim
from need2code.core.models import (
    ExtractedContent,
    PublicComment,
    ResearchEvidence,
    SurveyResponse,
)

from .access import authorize_evidence
from .identity import bound_hash, text_hash
from .memory import content_hash, save_version
from .persistence import ResearchError
from .urls import canonical_url


def identity(item):
    content = text_hash(
        js_trim(
            JS_SPACE_PATTERN.sub(
                " ", unicodedata.normalize("NFKC", item["text"]).lower()
            )
        )
    )
    try:
        url = canonical_url(item.get("canonicalUrl") or item["url"])
    except ValueError:
        url = js_trim(item.get("canonicalUrl") or item["url"])
    upstream = item.get("parentId") or url or content
    parsed = urlsplit(url)
    source = item["sourceId"]
    params = parse_qs(parsed.query)
    reddit = re.search(r"/comments/([^/]+)", parsed.path)
    topic = re.search(r"/t/(?:[^/]+/)?(\d+)", parsed.path)
    repo = (
        "/".join(part for part in parsed.path.split("/") if part)
        if parsed.hostname == "github.com"
        else ""
    )
    video = params.get("v", [""])[0] or (
        parsed.path[1:] if parsed.hostname == "youtu.be" else ""
    )
    if repo:
        upstream = "repo:" + "/".join(repo.split("/")[:2])
    elif reddit:
        upstream = "thread:" + reddit[1]
    elif topic and source in ("v2ex", "discourse"):
        upstream = f"{parsed.hostname}/topic:{topic[1]}"
    elif source == "hackernews":
        upstream = "thread:" + (
            params.get("id", [""])[0] or item.get("parentId") or url
        )
    elif source == "youtube" and video:
        upstream = "video:" + video
    elif item.get("canonicalUrl"):
        upstream = url
    independent = f"{source}:{upstream}"
    if item["kind"] == "product_description":
        apple = re.search(r"/id(\d+)(?:/|$)", parsed.path)
        app = params.get("id", [""])[0]
        if source == "appstore" and parsed.hostname == "apps.apple.com" and apple:
            independent = f"appstore:product:{apple[1]}"
        elif (
            source == "googleplay"
            and parsed.hostname == "play.google.com"
            and parsed.path == "/store/apps/details"
            and re.fullmatch(r"[a-zA-Z][a-zA-Z0-9_.]*", app)
        ):
            independent = f"googleplay:product:{app}"
    base = text_hash(
        f"{source}|{item.get('externalId') or url}|{item['kind']}|{content}"
    )
    return {
        "contentHash": content,
        "independentKey": independent,
        "dedupeKey": text_hash(base + content_hash(item)),
    }


def store(run, revision, inputs, hypothesis_ids):
    if not connection.in_atomic_block:
        raise ResearchError("EVIDENCE_WRITE_REQUIRES_TRANSACTION", 500)
    authorize_evidence(run.projectId.userId_id, run.projectId_id, inputs)
    saved = []
    for item in inputs:
        if not js_trim(item.get("text", "")):
            continue
        item = {**item}
        if "researchAnalysisV1" in (item.get("metadata") or {}):
            item["metadata"] = {
                key: value
                for key, value in item["metadata"].items()
                if key != "researchAnalysisV1"
            }
        keys = identity(item)
        row, created = ResearchEvidence.objects.get_or_create(
            runId=run,
            revision=revision,
            dedupeKey=keys["dedupeKey"],
            defaults={
                **keys,
                "sourceId": item["sourceId"],
                "kind": item["kind"],
                "url": item["url"],
                "data": json.dumps(item, ensure_ascii=False),
                "hypothesisIds": json.dumps(list(dict.fromkeys(hypothesis_ids))),
            },
        )
        if not created:
            from .legacy_materials import extend_collection

            existing = json.loads(row.data)
            updated = extend_collection(existing, hypothesis_ids)
            linked = list(
                dict.fromkeys([*json.loads(row.hypothesisIds), *hypothesis_ids])
            )
            row.hypothesisIds = json.dumps(linked)
            row.data = json.dumps(updated, ensure_ascii=False)
            row.save(update_fields=["hypothesisIds", "data"])
        save_version(run.projectId.userId_id, run.projectId_id, item, row.pk)
        saved.append(row.pk)
    return saved


def imported_record(row, metadata, *, page=False):
    if (
        not isinstance(metadata, dict)
        or metadata.get("originProtocol") != "python-discovery-page-v1"
        or "sourceRecord" not in metadata
    ):
        return None
    record = metadata["sourceRecord"]
    if (
        not isinstance(record, dict)
        or not all(
            isinstance(record.get(key), str)
            for key in (
                "sourceId",
                "kind",
                "url",
                "language",
                "retrievedAt",
                "method",
                "completeness",
            )
        )
        or record["sourceId"] != metadata.get("sourceId")
        or record["kind"] != metadata.get("evidenceKind")
        or record["url"] != row.url
        or bound_hash([record, row.content]) != metadata.get("sourceRecordHash")
        or bound_hash([record["url"], record.get("externalId"), row.content])
        != metadata.get("originalIdentity")
    ):
        raise ResearchError("IMPORTED_SOURCE_PROVENANCE_CHANGED")
    return {
        **record,
        "text": row.content,
        "externalId": row.pk,
        "method": "existing_page_import" if page else "existing_project_import",
        "metadata": {
            **record.get("metadata", {}),
            "imported": True,
            "originProtocol": "python-discovery-page-v1",
            "sourceMetadata": metadata,
        },
    }


def project_materials(run, *, legacy=False):
    def material(text, **fields):
        return {
            "text": text,
            "language": "zh" if re.search(r"[\u3400-\u9fff]", text) else "en",
            "completeness": "partial",
            **fields,
        }

    represented_pages = set()
    for row in (
        PublicComment.objects.filter(projectId_id=run.projectId_id)
        .order_by("createdAt", "id")
        .iterator()
    ):
        try:
            source_metadata = json.loads(row.metadata or "{}")
        except (TypeError, ValueError):
            source_metadata = {}
        if not isinstance(source_metadata, dict):
            source_metadata = {}
        if (
            not legacy
            and source_metadata.get("originProtocol") == "python-discovery-page-v1"
        ):
            represented_pages.add((row.url, row.content))
        source_record = None if legacy else imported_record(row, source_metadata)
        if source_record is not None:
            yield source_record
            continue
        yield material(
            row.content,
            sourceId="manual",
            externalId=row.pk,
            url=row.url or f"manual:{row.pk}",
            kind="manual",
            author=row.author,
            **(
                {"publishedAt": iso_milliseconds(row.publishedAt)}
                if row.publishedAt
                else {}
            ),
            retrievedAt=iso_milliseconds(row.createdAt),
            method="existing_project_import",
            metadata={
                "originalSourceType": row.sourceType,
                "sourceName": row.sourceName,
                "imported": True,
                **({"sourceMetadata": source_metadata} if not legacy else {}),
            },
        )
    for page in (
        ExtractedContent.objects.filter(projectId_id=run.projectId_id)
        .order_by("createdAt", "id")
        .iterator()
    ):
        if js_trim(page.content) and (page.url, page.content) not in represented_pages:
            try:
                page_metadata = json.loads(page.metadata or "{}")
            except (TypeError, ValueError):
                page_metadata = {}
            source_record = (
                None if legacy else imported_record(page, page_metadata, page=True)
            )
            if source_record is not None:
                yield source_record
                continue
            yield material(
                page.content,
                sourceId="web",
                externalId=page.pk,
                url=page.url,
                **({"title": page.title} if page.title else {}),
                kind="article",
                retrievedAt=iso_milliseconds(page.createdAt),
                method="existing_page_import",
            )
    for response in (
        SurveyResponse.objects.filter(surveyId__projectId_id=run.projectId_id)
        .order_by("submittedAt", "id")
        .iterator()
    ):
        yield material(
            response.answers,
            sourceId="survey",
            externalId=response.pk,
            url=f"survey:{response.surveyId_id}/{response.pk}",
            kind="survey",
            completeness="full",
            retrievedAt=iso_milliseconds(response.submittedAt),
            method="survey_response",
            parentId=response.respondentId or response.pk,
        )
