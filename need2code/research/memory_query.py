"""Question-specific applicability of currently authorized immutable originals."""

import json
import re

from django.db import connection
from django.utils import timezone
from pydantic import Field, ValidationError

from need2code.compat import iso_milliseconds, utf16_length, utf16_slice
from need2code.core.models import (
    AgentStep,
    ResearchDocumentVersion,
    ResearchEvidenceLink,
    ResearchMemoryUsage,
)

from . import delivery_policy, evidence
from .access import accessible_documents, authorize_version
from .analysis import Strict, Text
from .collection import plan_row
from .definition import prepare_model_work
from .identity import bound_hash, text_hash
from .memory import memory_tokens
from .model_client import strict_json
from .persistence import ResearchError
from .reading_priority import _CONTRAST, _normalize, _terms
from .source_profile import profile

PROTOCOL = "memory-originals-v2"
EXCERPT_PROTOCOL = "memory-originals-v3"
MAX_CANDIDATES = 30
_BOUNDARY = re.compile(r"[。！？\n]|[.!?](?=\s)")
_LIMIT = re.compile(
    r"但|例外|仅限|不适用|未能|无效|不支持|限制|模拟|虚构|"
    r"\b(?:only|except|unless|but|however|limited|limitations?|simulated)\b"
)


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
        "protocol": EXCERPT_PROTOCOL
        if _excerpt_policy(json.loads(run.researchState))
        else PROTOCOL,
        "asOf": iso_milliseconds(created_at),
        "candidates": selected,
    }


def _excerpt_policy(state):
    return (
        delivery_policy.adaptive(state)
        and state["deliveryPolicy"]["config"]["analysisProfile"]
        in delivery_policy.BACKGROUND_VERSIONS
    )


def _instructions(reference, state):
    # Older approvals keep their exact prompt, even before the first attempt.
    if "protocol" not in reference:
        return ""
    if reference["protocol"] == EXCERPT_PROTOCOL and _excerpt_policy(state):
        return (
            "Return one JSON object. Assess applicability only. Excerpts are exact "
            "UTF-16 [start,end) ranges. Never join gaps or infer absence. Note "
            "missing context and qualifications. Full originals still require review."
        )
    if reference["protocol"] != PROTOCOL:
        raise ResearchError("MEMORY_QUERY_CHANGED")
    return "Return a single JSON object matching the supplied schema."


def _excerpts(text, plan):
    """Show provenance, topical detail and caveats, never a synthetic quotation."""
    questions = " ".join(h["question"] for h in plan["hypotheses"])
    topic = _terms(_normalize(questions or plan["objective"]))
    scope = _terms(_normalize(" ".join(t.get("query") or "" for t in plan["tasks"])))
    # Partition by code point so astral characters cannot be split. Persist
    # only offsets in the original, never in the normalized matching string.
    blocks = []
    start = offset = 0
    while start < len(text):
        end = min(len(text), start + 200)
        if end < len(text):
            boundaries = _BOUNDARY.finditer(text, start + 100, end)
            end = max((b.end() for b in boundaries), default=end)
        part = text[start:end]
        normalized = _normalize(part)
        terms = _terms(normalized)
        score = 3 * len(topic & terms) + len(scope & terms)
        limit = bool(_CONTRAST.search(normalized) or _LIMIT.search(normalized))
        blocks.append((score, limit, offset, part))
        offset += utf16_length(part)
        start = end
    best = max(range(len(blocks)), key=lambda i: blocks[i][:2])
    selected = {0, best}
    # Include a related qualification, even after a page of unrelated text.
    # Otherwise retain context following the strongest passage.
    related = [
        i
        for i, (score, limit, _, _) in enumerate(blocks)
        if i not in selected and limit and (score or abs(i - best) == 1)
    ]
    if related:
        selected.add(max(related, key=lambda i: (abs(i - best) == 1, blocks[i][0])))
    elif best + 1 < len(blocks):
        selected.add(best + 1)
    if len(blocks) <= 3:
        selected = set(range(len(blocks)))
    ranges: list[dict] = []
    for i in sorted(selected):
        _, _, pos, part = blocks[i]
        end = pos + utf16_length(part)
        if ranges and ranges[-1]["end"] == pos:
            ranges[-1]["text"] += part
            ranges[-1]["end"] = end
        else:
            ranges.append({"start": pos, "end": end, "text": part})
    return {"excerpts": ranges, "lengthUtf16": offset}, len(selected) < len(blocks)


def prepare(run, state, target, *, context_only=False):
    reference = state.get("memoryQuery")
    if not reference:
        raise ResearchError("MEMORY_QUERY_NOT_REGISTERED")
    instructions = _instructions(reference, state)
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
        text = original["text"]
        if reference.get("protocol") == EXCERPT_PROTOCOL:
            preview, partial = _excerpts(text, plan)
        else:
            preview = {"text": utf16_slice(text, 0, 5000)}
            partial = utf16_length(text) > 5000
        payload["candidates"].append(
            {
                "versionId": version.pk,
                "source": original["url"],
                "kind": original["kind"],
                **preview,
                "language": original["language"],
                "market": original.get("market"),
                "publishedAt": original.get("publishedAt"),
                "collectedAt": original.get("retrievedAt"),
                "excerptIsPartial": partial,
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
    _instructions(context["reference"], state)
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
