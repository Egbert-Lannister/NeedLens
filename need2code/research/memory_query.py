"""Question-specific applicability of currently authorized immutable originals."""

import json

from django.db import connection
from django.utils import timezone
from pydantic import Field, ValidationError

from need2code.compat import iso_milliseconds, utf16_slice
from need2code.core.models import (
    AgentStep,
    ResearchDocumentVersion,
    ResearchEvidenceLink,
    ResearchMemoryUsage,
)

from . import evidence
from .access import accessible_documents, authorize_version
from .analysis import Strict, Text
from .collection import plan_row
from .definition import prepare_model_work
from .identity import bound_hash, text_hash
from .memory import memory_tokens
from .model_client import strict_json
from .persistence import ResearchError
from .source_profile import profile

PROTOCOL = "memory-originals-v2"
MAX_CANDIDATES = 30


class Assessment(Strict):
    versionId: str
    relevant: bool
    rationale: Text
    marketMatches: bool
    targetMatches: bool
    staleRisk: bool
    limitations: list[str] = Field(max_length=12)


class Assessments(Strict):
    results: list[Assessment] = Field(max_length=MAX_CANDIDATES)


def _usable(item):
    return (
        item.get("kind") != "search_snippet"
        and isinstance(item.get("text"), str)
        and bool(item["text"].strip())
        and not any(
            (item.get("metadata") or {}).get(key) is True
            for key in ("deleted", "superseded", "excluded")
        )
        and not profile(item)["discoveryOnly"]
    )


def candidates(run):
    tokens = memory_tokens(run.objective)[:30]
    if not tokens:
        return []
    documents = accessible_documents(run.projectId.userId_id, run.projectId_id).filter(
        kind="evidence"
    )
    # Models intentionally have no reverse managers; query the original links
    # explicitly so same-project imports are not sent through a duplicate call.
    from need2code.core.models import ResearchEvidence

    linked = ResearchEvidenceLink.objects.filter(
        evidenceId__in=ResearchEvidence.objects.filter(runId=run).values("id")
    ).values("versionId_id")
    permitted = (
        ResearchDocumentVersion.objects.filter(
            pk__in=documents.values("currentVersionId")
        )
        .exclude(pk__in=linked)
        .values("id")
    )
    sql, parameters = permitted.query.sql_with_params()
    expression = " OR ".join('"' + token.replace('"', '""') + '"' for token in tokens)
    found = []
    with connection.cursor() as cursor:
        cursor.execute(
            'SELECT versionId FROM "ResearchMemoryFts" WHERE "ResearchMemoryFts" MATCH %s AND versionId IN ('
            + sql
            + ") ORDER BY rank, rowid",
            [expression, *parameters],
        )
        # A page of discovery leads may hide usable originals further down.
        # Follow FTS order, never the database's ordering of opaque version IDs.
        while rows := cursor.fetchmany(MAX_CANDIDATES):
            ids = [row[0] for row in rows]
            versions = ResearchDocumentVersion.objects.in_bulk(ids)
            for key in ids:
                version = versions.get(key)
                if not version or not _usable(json.loads(version.data)):
                    continue
                found.append(
                    {
                        "versionId": version.pk,
                        "dataHash": text_hash(version.data),
                        "contentHash": version.contentHash,
                    }
                )
                if len(found) == MAX_CANDIDATES:
                    return found
    return found


def new_reference(run, created_at):
    """Freeze eligible originals and the request protocol together at approval."""
    selected = candidates(run)
    if not selected:
        return None
    return {
        "protocol": PROTOCOL,
        "asOf": iso_milliseconds(created_at),
        "candidates": selected,
    }


def _instructions(reference):
    # Older approvals keep their exact prompt, even before the first attempt.
    if "protocol" not in reference:
        return ""
    if reference["protocol"] != PROTOCOL:
        raise ResearchError("MEMORY_QUERY_CHANGED")
    return "Return a single JSON object matching the supplied schema."


def prepare(run, state, target, *, context_only=False):
    reference = state.get("memoryQuery")
    if not reference:
        raise ResearchError("MEMORY_QUERY_NOT_REGISTERED")
    instructions = _instructions(reference)
    plan = json.loads(plan_row(run, state).data)
    context = {"reference": reference, "plan": plan}
    payload = {
        "query": run.objective,
        "markets": plan["markets"],
        "targetUsers": plan["targetUsers"],
        "asOf": reference["asOf"],
        "candidates": [],
    }
    for item in reference["candidates"]:
        version = authorize_version(
            run.projectId.userId_id, run.projectId_id, item["versionId"]
        )
        if (
            text_hash(version.data) != item["dataHash"]
            or version.contentHash != item["contentHash"]
        ):
            raise ResearchError("MEMORY_VERSION_CHANGED")
        original = json.loads(version.data)
        payload["candidates"].append(
            {
                "versionId": version.pk,
                "source": original["url"],
                "kind": original["kind"],
                "text": utf16_slice(original["text"], 0, 5000),
                "language": original["language"],
                "market": original.get("market"),
                "publishedAt": original.get("publishedAt"),
                "collectedAt": original.get("retrievedAt"),
                "excerptIsPartial": len(
                    original["text"].encode("utf-16-le", "surrogatepass")
                )
                > 10000,
            }
        )
    return prepare_model_work(
        purpose="memory_applicability",
        instructions=instructions,
        context=context,
        target=target,
        skill_name="research-memory",
        payload=payload,
        contract=Assessments,
        context_only=context_only,
    )


def authorize(run, state, work):
    context = work["context"]
    if state.get("memoryQuery") != context["reference"] or bound_hash(
        json.loads(plan_row(run, state).data)
    ) != bound_hash(context["plan"]):
        raise ResearchError("MEMORY_QUERY_CHANGED")
    for item in context["reference"]["candidates"]:
        version = authorize_version(
            run.projectId.userId_id, run.projectId_id, item["versionId"]
        )
        if (
            text_hash(version.data) != item["dataHash"]
            or version.contentHash != item["contentHash"]
        ):
            raise ResearchError("MEMORY_VERSION_CHANGED")


def validate(raw, context):
    try:
        value = Assessments.model_validate(strict_json(raw)).model_dump()
    except (ValueError, ValidationError):
        raise ResearchError("INVALID_MEMORY_ASSESSMENT", 422) from None
    if [item["versionId"] for item in value["results"]] != [
        item["versionId"] for item in context["reference"]["candidates"]
    ]:
        raise ResearchError("MEMORY_ASSESSMENT_COVERAGE", 422)
    return value["results"]


def commit(run, state, values):
    context = json.loads(
        AgentStep.objects.get(pk=state["foregroundWork"]["stepId"]).input
    )["context"]
    count = 0
    for item in values:
        if (
            not all(item[key] for key in ("relevant", "marketMatches", "targetMatches"))
            or count >= 12
        ):
            continue
        version = authorize_version(
            run.projectId.userId_id, run.projectId_id, item["versionId"]
        )
        original = json.loads(version.data)
        if not any(
            m["language"] == original["language"]
            and (
                not m.get("region")
                or m["region"] == original.get("market")
                and original.get("metadata", {}).get("marketVerified") is True
            )
            for m in context["plan"]["markets"]
        ):
            continue
        original["metadata"] = {
            **original.get("metadata", {}),
            "memory": {
                "documentId": version.documentId_id,
                "versionId": version.pk,
                "originProjectId": version.documentId.originProjectId,
                "applicabilityAsOf": context["reference"]["asOf"],
                "checkedAt": iso_milliseconds(timezone.now()),
                "applicability": item["rationale"],
                "limitations": item["limitations"],
                "staleRisk": item["staleRisk"],
                "inheritedConclusion": False,
            },
        }
        evidence.store(
            run,
            state["revision"],
            [original],
            [h["id"] for h in context["plan"]["hypotheses"]],
        )
        ResearchMemoryUsage.objects.create(
            userId=run.projectId.userId_id,
            documentId=version.documentId_id,
            versionId=version.pk,
            targetProjectId=run.projectId_id,
            runId=run.pk,
            rationale=item["rationale"],
        )
        count += 1
    state.pop("memoryQuery", None)
    run.currentStage = "executing"
