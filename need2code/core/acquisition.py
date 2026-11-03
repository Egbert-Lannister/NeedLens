"""Bounded, explicitly requested Discovery pages with SQLite response replay."""

import json
import re
import uuid
from datetime import timedelta
from urllib.parse import urlsplit

from django.db import transaction
from django.utils import timezone
from django.utils.dateparse import parse_datetime

from need2code.compat import iso_milliseconds
from need2code.research.identity import bound_hash, stringify
from need2code.sources import configuration, deep
from need2code.sources.catalog import accepts_url, source_catalog
from need2code.sources.github import target as github_target
from need2code.sources.language import annotate
from need2code.sources.transport import parse_public_url

from .business_calls import lock_project
from .http import ApiError
from .models import (
    DiscoveredSource,
    DiscoveryQuery,
    EvidenceSource,
    ExtractedContent,
    Project,
    PublicComment,
    ResearchMemoryOperation,
)

PROTOCOL = "python-discovery-page-v1"


def source_for(url):
    return next(
        (
            source["id"]
            for source in source_catalog()
            if source["domains"] and accepts_url(source["id"], url)
        ),
        "web",
    )


def prepare(owner, project, feature, body):
    language = "en" if body.get("lang") == "en" else "zh"
    if feature == "github":
        limit = body.get("limit", 50)
        include_comments = body.get(
            "include_comments", body.get("includeComments", True)
        )
        if (
            type(limit) is not int
            or not 1 <= limit <= 100
            or type(include_comments) is not bool
        ):
            raise ApiError(
                "GitHub limit must be 1–100 and include_comments must be boolean"
            )
        urls = next(
            (
                body[key]
                for key in (
                    "repo_urls",
                    "repoUrls",
                    "github_repo_urls",
                    "githubRepoUrls",
                )
                if key in body
            ),
            None,
        )
        if urls is None:
            urls = [body.get("repo_url", body.get("repoUrl", ""))]
        if (
            not isinstance(urls, list)
            or not 1 <= len(urls) <= 3
            or any(not isinstance(url, str) for url in urls)
        ):
            raise ApiError("Supply one to three public repository URLs")
        scopes = [github_target(url.strip().removesuffix(".git")) for url in urls]
        if any(scope["issue"] for scope in scopes) or len(
            {scope["web"].lower() for scope in scopes}
        ) != len(scopes):
            raise ApiError("Supply distinct repository URLs, not issue URLs")
        repository_sources = []
        for scope in scopes:
            repository_source = (
                DiscoveredSource.objects.filter(projectId=project, url=scope["web"])
                .order_by("createdAt", "id")
                .first()
            )
            if not repository_source:
                repository_source = DiscoveredSource.objects.create(
                    projectId=project,
                    title=scope["name"],
                    url=scope["web"],
                    platform="github.com",
                    sourceType="issue",
                    selected=True,
                )
            repository_sources.append(repository_source.pk)
        prepared = prepare(
            owner, project, "extract", {**body, "source_ids": repository_sources}
        )
        for item in prepared["requests"]:
            if item["pages"] == 0 and not item["skip"]:
                item["request"] = {
                    **item["request"],
                    "kind": "replies",
                    "limit": limit,
                    "includeComments": include_comments,
                }
            elif (
                item["request"].get("limit", limit) != limit
                or item["request"].get("includeComments", include_comments)
                != include_comments
            ):
                raise ApiError(
                    "Continue using the original repository page limit and comment option",
                    409,
                )
        prepared["repo_urls"] = [scope["web"] for scope in scopes]
        return prepared
    if feature == "search":
        value = body.get("keywords", body.get("keyword_list"))
        if isinstance(value, dict):
            value = [
                word
                for group in value.values()
                if isinstance(group, list)
                for word in group
            ]
        if (
            not isinstance(value, list)
            or not value
            or len(value) > 48
            or any(
                not isinstance(word, str) or not word.strip() or len(word) > 1000
                for word in value
            )
        ):
            raise ApiError("At least one bounded keyword is required")
        keywords = list(dict.fromkeys(word.strip() for word in value))[:8]
        limit = body.get("limit", 20)
        if type(limit) is not int or not 1 <= limit <= 40:
            raise ApiError("Search limit must be 1–40")
        return {
            "requests": [
                {
                    "sourceId": "web",
                    "request": {
                        "kind": "discover",
                        "query": " OR ".join(keywords),
                        "language": language,
                    },
                    "checkpoint": None,
                }
            ],
            "keywords": keywords,
            "limit": limit,
        }
    if feature == "extract":
        ids = body.get("source_ids", body.get("sourceIds"))
        if (
            not isinstance(ids, list)
            or not 1 <= len(ids) <= 3
            or any(not isinstance(key, str) for key in ids)
            or len(set(ids)) != len(ids)
        ):
            raise ApiError(
                "Select one to three distinct source IDs per foreground batch"
            )
        if type(body.get("continue", False)) is not bool:
            raise ApiError("continue must be a boolean")
        sources = {
            row.pk: row
            for row in DiscoveredSource.objects.filter(pk__in=ids, projectId=project)
        }
        if set(sources) != set(ids):
            raise ApiError("Source not found", 404)
        requests = []
        for key in ids:
            source = sources[key]
            parse_public_url(source.url)
            checkpoint = ResearchMemoryOperation.objects.filter(
                userId=owner, scope="discovery-checkpoint:" + project.pk, key=key
            ).first()
            saved = json.loads(checkpoint.result) if checkpoint else None
            if saved and saved["url"] != source.url:
                raise ApiError("Source URL changed after its saved checkpoint", 409)
            if body.get("continue"):
                if not saved or not saved.get("continuation"):
                    raise ApiError("Source has no saved continuation", 409)
                if saved.get("pages", 1) >= 20:
                    raise ApiError("Source page budget exhausted", 409)
                if saved.get("retryNotBefore", "") > iso_milliseconds(timezone.now()):
                    raise ApiError(
                        "Source requested a retry delay", 503, "SOURCE_RETRY_NOT_BEFORE"
                    )
            request = (
                saved["request"]
                if saved
                else {"kind": "extract", "url": source.url, "language": language}
            )
            requests.append(
                {
                    "sourceId": source_for(source.url),
                    "discoveredId": key,
                    "url": source.url,
                    "request": request,
                    "checkpoint": saved.get("continuation")
                    if saved and body.get("continue")
                    else None,
                    "pages": saved.get("pages", 0)
                    if saved and body.get("continue")
                    else 0,
                    "skip": bool(
                        saved and not body.get("continue") and source.extracted
                    ),
                    "checkpointHash": bound_hash(saved),
                }
            )
        return {"requests": requests}
    raise ApiError("Unknown acquisition operation", 404)


def run(owner, project_id, feature, body):
    identity = {key: value for key, value in body.items() if key != "retryUnknown"}
    key = body.get("idempotencyKey", "automatic:" + bound_hash(identity))
    if (
        not isinstance(key, str)
        or not key.strip()
        or len(key) > 200
        or type(body.get("retryUnknown", False)) is not bool
    ):
        raise ApiError("Invalid acquisition idempotency key")
    scope = f"project-source:{project_id}:{feature}"
    token = uuid.uuid4().hex
    with transaction.atomic():
        project = lock_project(owner, project_id)
        operation = ResearchMemoryOperation.objects.filter(
            userId=owner, scope=scope, key=key
        ).first()
        if operation:
            if operation.requestHash != bound_hash(identity):
                raise ApiError("Idempotency key reused", 409, "IDEMPOTENCY_CONFLICT")
            record = json.loads(operation.result)
            if record.get("protocol") != PROTOCOL:
                raise ApiError("Unknown acquisition checkpoint protocol", 409)
            if record["status"] == "purged":
                raise ApiError(
                    "Acquisition material was permanently deleted", 410, "SOURCE_PURGED"
                )
            if record["status"] == "complete":
                return record["result"]
        else:
            prepared = prepare(owner, project, feature, body)
            record = {
                "protocol": PROTOCOL,
                "status": "prepared",
                "input": prepared,
                "inputHash": bound_hash(prepared),
                "responses": {},
                "attempts": [],
                "providers": configuration.status(owner),
            }
            if feature == "search":
                query = DiscoveryQuery.objects.create(
                    projectId=project,
                    query=" | ".join(prepared["keywords"]),
                    provider="pending",
                    status="pending",
                )
                record["queryId"] = query.pk
        if record["inputHash"] != bound_hash(record["input"]):
            raise ApiError("Acquisition input checksum mismatch", 409)
        lock, _ = ResearchMemoryOperation.objects.get_or_create(
            userId=owner,
            scope="project-source-lock",
            key=project_id,
            defaults={"requestHash": "", "result": "{}"},
        )
        current = json.loads(lock.result)
        if current.get("leaseUntil", "") > iso_milliseconds(timezone.now()):
            raise ApiError(
                "Another source batch is in progress", 409, "SOURCE_BATCH_IN_FLIGHT"
            )
        complete_responses = len(record["responses"]) == len(
            record["input"]["requests"]
        )
        if not complete_responses and record["providers"] != configuration.status(
            owner
        ):
            raise ApiError("Source configuration changed during recovery", 409)
        if (
            record["status"] == "running"
            and not complete_responses
            and not body.get("retryUnknown")
        ):
            raise ApiError(
                "Previous source request outcome is unknown; explicitly retry it",
                409,
                "SOURCE_OUTCOME_UNKNOWN",
            )
        if len(record["attempts"]) >= 3 and not complete_responses:
            raise ApiError("Source batch retry budget exhausted", 409)
        lease = {
            "token": token,
            "leaseUntil": iso_milliseconds(timezone.now() + timedelta(seconds=150)),
        }
        lock.result = stringify(lease)
        lock.save(update_fields=["result"])
        if not complete_responses:
            record["attempts"].append({**lease, "previousStatus": record["status"]})
        record["status"] = "running"
        if operation:
            operation.result = stringify(record)
            operation.save(update_fields=["result"])
        else:
            operation = ResearchMemoryOperation.objects.create(
                userId=owner,
                scope=scope,
                key=key,
                requestHash=bound_hash(identity),
                result=stringify(record),
            )
        operation_id = operation.pk
    try:
        for index, item in enumerate(record["input"]["requests"]):
            if str(index) in record["responses"]:
                continue
            if item.get("skip"):
                response = {"status": "skipped", "evidence": [], "warnings": []}
            else:
                client = configuration.collector(
                    owner,
                    source_id=item["sourceId"],
                    kind=item["request"]["kind"],
                    cancelled=lambda: (
                        not Project.objects.filter(
                            pk=project_id, userId_id=owner
                        ).exists()
                        or operation_purged(owner, operation_id)
                    ),
                )
                response = deep.collect_page(
                    item["sourceId"],
                    owner,
                    item["request"],
                    item.get("checkpoint"),
                    collector=client,
                )
            with transaction.atomic():
                lock_project(owner, project_id)
                assert_operation(owner, operation_id)
                assert_lease(owner, project_id, token)
                record["responses"][str(index)] = response
                ResearchMemoryOperation.objects.filter(pk=operation_id).update(
                    result=stringify(record)
                )
        with transaction.atomic():
            project = lock_project(owner, project_id)
            assert_operation(owner, operation_id)
            assert_lease(owner, project_id, token)
            result = commit(owner, project, feature, record)
            record.update(status="complete", result=result)
            ResearchMemoryOperation.objects.filter(pk=operation_id).update(
                result=stringify(record)
            )
        return result
    finally:
        with transaction.atomic():
            Project.objects.filter(pk=project_id, userId_id=owner).update(
                updatedAt=timezone.now()
            )
            final_lock = ResearchMemoryOperation.objects.filter(
                userId=owner, scope="project-source-lock", key=project_id
            ).first()
            if final_lock and json.loads(final_lock.result).get("token") == token:
                final_lock.result = "{}"
                final_lock.save(update_fields=["result"])


def operation_purged(owner, operation_id):
    row = ResearchMemoryOperation.objects.filter(pk=operation_id, userId=owner).first()
    return row is None or json.loads(row.result).get("status") == "purged"


def assert_operation(owner, operation_id):
    if operation_purged(owner, operation_id):
        raise ApiError("Acquisition material was deleted", 410, "SOURCE_PURGED")


def assert_lease(owner, project, token):
    lock = ResearchMemoryOperation.objects.filter(
        userId=owner, scope="project-source-lock", key=project
    ).first()
    if (
        not lock
        or json.loads(lock.result).get("token") != token
        or json.loads(lock.result).get("leaseUntil", "")
        < iso_milliseconds(timezone.now())
    ):
        raise ApiError(
            "Acquisition lease expired or was replaced", 409, "SOURCE_BATCH_FENCED"
        )


def commit(owner, project, feature, record):
    from .discovery import source_data

    source: DiscoveredSource | None

    if feature == "search":
        response = record["responses"]["0"]
        query = DiscoveryQuery.objects.filter(
            pk=record["queryId"], projectId=project
        ).first()
        if not query:
            raise ApiError("Query was deleted during collection", 409)
        created, seen = [], set()
        words = set(
            re.findall(r"\w+", " ".join(record["input"]["keywords"]).casefold())
        )
        for candidate in response.get("candidates", [])[: record["input"]["limit"]]:
            url = candidate.get("url", "")
            parse_public_url(url)
            if url in seen:
                continue
            seen.add(url)
            text = (
                candidate.get("title", "") + " " + candidate.get("snippet", "")
            ).casefold()
            score = round(
                100 * sum(word in text for word in words) / max(len(words), 1), 2
            )
            source = DiscoveredSource.objects.create(
                projectId=project,
                queryId=query,
                title=candidate.get("title") or url,
                url=url,
                snippet=candidate.get("snippet"),
                platform=urlsplit(url).hostname,
                sourceType="search_result",
                relevanceScore=score,
            )
            created.append(source_data(source))
        provider = record["providers"]["web_search_provider"]
        query.status = (
            "completed"
            if response["status"] in ("available", "empty", "partial")
            else "failed"
        )
        query.provider = provider or "unconfigured"
        query.updatedAt = timezone.now()
        query.save(update_fields=["status", "provider", "updatedAt"])
        return {
            "query_id": query.pk,
            "provider": query.provider,
            "sources": created,
            "status": response["status"],
            "warnings": response.get("warnings", []),
            "error": response.get("error"),
            "ranking": "python-keyword-overlap-v1",
        }
    extracted, skipped, failed, adapter_hits = 0, 0, 0, 0
    issues_imported, comments_imported = 0, 0
    statuses = []
    source_ids = []
    for index, item in enumerate(record["input"]["requests"]):
        response = record["responses"][str(index)]
        source = DiscoveredSource.objects.filter(
            pk=item["discoveredId"], projectId=project
        ).first()
        if not source or source.url != item["url"]:
            raise ApiError("Source changed while collection was running", 409)
        cp = ResearchMemoryOperation.objects.filter(
            userId=owner, scope="discovery-checkpoint:" + project.pk, key=source.pk
        ).first()
        saved = json.loads(cp.result) if cp else None
        if bound_hash(saved) != item["checkpointHash"]:
            raise ApiError("Source checkpoint changed", 409)
        status = {
            "source_id": source.pk,
            "status": response["status"],
            "coverage": response.get("coverage"),
            "warnings": response.get("warnings", []),
            "error": response.get("error"),
            "has_more": bool(response.get("continuation")),
        }
        statuses.append(status)
        if response["status"] == "skipped":
            skipped += 1
            continue
        if response["status"] not in ("available", "partial", "empty"):
            failed += 1
            continue
        originals = response.get("evidence", [])
        source_type = (
            "github_issue"
            if item["sourceId"] == "github"
            else "extracted_content"
            if item["sourceId"] in ("web", "rss")
            else item["sourceId"]
        )
        evidence_source, _ = EvidenceSource.objects.get_or_create(
            projectId=project,
            type=source_type,
            name=github_target(source.url)["name"]
            if item["sourceId"] == "github"
            else "Discovery · " + source.pk,
            defaults={"description": source.url},
        )
        source_ids.append(evidence_source.pk)
        new_records = 0
        for original in originals:
            if not original.get("text", "").strip():
                continue
            original = annotate(original)
            digest = bound_hash(
                [original.get("url"), original.get("externalId"), original["text"]]
            )
            metadata = {
                **original.get("metadata", {}),
                "originProtocol": PROTOCOL,
                "discoverySourceId": source.pk,
                "originalIdentity": digest,
                "sourceId": item["sourceId"],
                "evidenceKind": original.get("kind"),
                "externalId": original.get("externalId"),
                "parentId": original.get("parentId"),
                "coverage": response.get("coverage"),
                "method": original.get("method"),
                "completeness": original.get("completeness"),
                "sourceRecord": {
                    key: value for key, value in original.items() if key != "text"
                },
            }
            metadata["sourceRecordHash"] = bound_hash(
                [metadata["sourceRecord"], original["text"]]
            )
            old = PublicComment.objects.filter(
                projectId=project,
                sourceId=evidence_source,
                content=original["text"],
                url=original.get("url", source.url),
            )
            if any(
                json.loads(row.metadata or "{}").get("originalIdentity") == digest
                for row in old
            ):
                continue
            product_description = (
                item["sourceId"] == "github"
                and original.get("kind") == "product_description"
            )
            if (
                product_description
                and ExtractedContent.objects.filter(
                    projectId=project,
                    discoveredSourceId=source,
                    content=original["text"],
                    url=original.get("url", source.url),
                ).exists()
            ):
                continue
            if not product_description:
                PublicComment.objects.create(
                    projectId=project,
                    sourceId=evidence_source,
                    sourceType=item["sourceId"],
                    sourceName=source.title,
                    content=original["text"],
                    author=original.get("author"),
                    rating=original.get("rating"),
                    publishedAt=publication_date(original.get("publishedAt")),
                    url=original.get("url", source.url),
                    metadata=stringify(metadata),
                )
                issues_imported += item["sourceId"] == "github" and str(
                    original.get("externalId", "")
                ).startswith("issue:")
                comments_imported += item["sourceId"] == "github" and str(
                    original.get("externalId", "")
                ).startswith("comment:")
            if not original.get("parentId"):
                ExtractedContent.objects.create(
                    projectId=project,
                    discoveredSourceId=source,
                    title=original.get("title") or source.title,
                    url=original.get("url", source.url),
                    content=original["text"],
                    format="text",
                    provider=original.get("method", "python"),
                    metadata=stringify(metadata),
                )
            new_records += 1
        extracted += bool(new_records)
        skipped += not new_records
        adapter_hits += bool(originals) and item["sourceId"] != "web"
        source.extracted = source.extracted or bool(originals)
        source.updatedAt = timezone.now()
        source.save(update_fields=["extracted", "updatedAt"])
        saved = {
            "protocol": PROTOCOL,
            "url": source.url,
            "request": item["request"],
            "pages": item["pages"] + 1,
            "continuation": response.get("continuation"),
            "coverage": response.get("coverage"),
            "status": response["status"],
        }
        if response.get("retryAfterMs"):
            saved["retryNotBefore"] = iso_milliseconds(
                timezone.now()
                + timedelta(milliseconds=min(response["retryAfterMs"], 86400000))
            )
        ResearchMemoryOperation.objects.update_or_create(
            userId=owner,
            scope="discovery-checkpoint:" + project.pk,
            key=source.pk,
            defaults={
                "requestHash": bound_hash(item["request"]),
                "result": stringify(saved),
            },
        )
    result = {
        "extracted": extracted,
        "skipped": skipped,
        "failed": failed,
        "evidence_source_id": source_ids[0] if source_ids else None,
        "analyze_source_ids": source_ids,
        "site_adapter_hits": adapter_hits,
        "sources": statuses,
        "analysis": {
            "status": "skipped",
            "warning": "Originals are saved. Run the explicit analysis action to authorize a model call.",
        },
    }
    if feature == "github":
        urls = record["input"]["repo_urls"]
        succeeded = [
            status
            for status in statuses
            if status["status"] in ("available", "partial", "empty", "skipped")
        ]
        result.update(
            repo_urls=urls,
            repo_count=len(urls),
            imported_repo_count=len(succeeded),
            issues_imported=issues_imported,
            comments_imported=comments_imported,
            empty_import=issues_imported + comments_imported == 0,
            source_id=source_ids[0] if source_ids else None,
            imports=[
                {"repo_url": url, **status}
                for url, status in zip(urls, statuses, strict=True)
            ],
            owner=github_target(urls[0])["name"].split("/")[0],
            repo=github_target(urls[0])["name"].split("/")[1],
            warning="One bounded issue/comment page per repository. Continue explicitly while has_more is true; an empty page is not proof of no demand.",
        )
    return result


def publication_date(value):
    try:
        parsed = parse_datetime(value) if isinstance(value, str) else None
        return parsed if parsed and timezone.is_aware(parsed) else None
    except ValueError:
        return None
