"""Authorized hybrid retrieval; index data is disposable, call receipts are not."""

import json
import re
from collections import defaultdict
from dataclasses import replace
from typing import Any

from django.db import connection, transaction
from django.db.models import Sum
from django.db.models.functions import Length

from need2code.core.embedding_models import (
    ResearchEmbeddingBatch,
    ResearchEmbeddingChunk,
)
from need2code.core.models import ResearchMemoryOperation

from . import embedding_client, evidence_corpus
from .embedding_config import configured_target, namespace
from .identity import bound_hash, stringify, text_hash
from .persistence import ResearchError, fence
from .reads import owned_run

PROTOCOL = "research-hybrid-retrieval-v1"
MAX_CHUNKS = 20000
MAX_VECTOR_BYTES = 64 * 1024 * 1024
BATCH_SIZE = 32
CJK_QUERY = re.compile(
    r"[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\U00020000-\U000323af]+"
)


def chunks(item):
    """1000 Unicode characters, 150 overlap, exact original UTF-16 positions."""
    text = item["text"]
    offsets = [0]
    for char in text:
        offsets.append(offsets[-1] + (2 if ord(char) > 0xFFFF else 1))
    for start in range(0, len(text), 850):
        end = min(start + 1000, len(text))
        value = text[start:end]
        yield {
            "evidence_id": item["id"],
            "material_hash": bound_hash(item),
            "start": offsets[start],
            "end": offsets[end],
            "text": value,
            "text_hash": text_hash(value),
        }
        if end == len(text):
            break


def _rows(run, state, scope):
    items, rows = {}, []
    for batch in evidence_corpus.iter_authorized_batches(
        run, state, evidence_ids=[entry["id"] for entry in scope["evidence"]]
    ):
        for item in batch:
            items[item["id"]] = item
            rows.extend(chunks(item))
            if len(rows) > MAX_CHUNKS:
                return items, [], "chunk_limit"
    return items, rows, None


def _record(row):
    value = {
        "id": row.pk,
        "ownerId": row.owner_id,
        "runId": row.run_id,
        "revision": row.revision,
        "workHash": row.work_hash,
        "logicalTaskKey": row.logical_task_key,
        "ordinal": row.ordinal,
        "purpose": row.purpose,
        "request": json.loads(row.request),
        "target": json.loads(row.target),
        "bindings": json.loads(row.bindings),
    }
    if bound_hash(value) != row.record_hash:
        raise ResearchError("EMBEDDING_BATCH_CHANGED", 409)
    return value


def _batch(call, work, target, texts, bindings, purpose, authorize):
    request = {"model": target["model"], "input": texts, "encoding_format": "float"}
    logical = bound_hash(
        [
            PROTOCOL,
            work["logicalTaskKey"],
            target,
            purpose,
            bindings,
            text_hash(stringify(request)),
        ]
    )
    key = bound_hash([call.run_id, call.revision, logical])
    value = {
        "id": key,
        "ownerId": call.owner_id,
        "runId": call.run_id,
        "revision": call.revision,
        "workHash": bound_hash(work),
        "logicalTaskKey": logical,
        "ordinal": 0,
        "purpose": purpose,
        "request": request,
        "target": target,
        "bindings": bindings,
    }
    with transaction.atomic():
        fence(call.run_id, call.owner_id, call.lease_token, call.revision)
        authorize()
        row, _ = ResearchEmbeddingBatch.objects.get_or_create(
            pk=key,
            defaults={
                "owner_id": call.owner_id,
                "run_id": call.run_id,
                "revision": call.revision,
                "work_hash": bound_hash(work),
                "logical_task_key": logical,
                "ordinal": 0,
                "purpose": purpose,
                "request": stringify(request),
                "target": stringify(target),
                "bindings": stringify(bindings),
                "record_hash": bound_hash(value),
            },
        )
        if _record(row) != value:
            raise ResearchError("EMBEDDING_BATCH_CHANGED", 409)
    return row, replace(call, logical_task_key=logical, ordinal=0, purpose=purpose)


def frozen_calls(run, state, work):
    from .context_tools import authorize_scope

    scope = work.get("agentRuntime", {}).get("scope", {})
    if scope.get("protocol") != "research-context-v3":
        return []
    authorize_scope(run, state, scope)
    result = []
    for row in ResearchEmbeddingBatch.objects.filter(
        owner_id=run.projectId.userId_id,
        run=run,
        revision=state["revision"],
        work_hash=bound_hash(work),
    ).order_by("created_at", "id"):
        value = _record(row)
        result.append(
            {
                "stepId": row.pk,
                "logicalTaskKey": value["logicalTaskKey"],
                "ordinal": value["ordinal"],
                "purpose": value["purpose"],
                "requestSha256": text_hash(row.request),
                "target": value["target"],
                "request": value["request"],
                "embeddingBatch": True,
            }
        )
    return result


def quality_bindings(run, revision):
    """Exact stored requests for the existing DB/usage audit, never new calls."""
    result = []
    query = ResearchEmbeddingBatch.objects.filter(
        owner_id=run.projectId.userId_id, run=run, revision=revision
    )
    if (
        query.count() > 10000
        or (query.aggregate(size=Sum(Length("request")))["size"] or 0)
        > 32 * 1024 * 1024
    ):
        raise ResearchError("EMBEDDING_BATCH_LIMIT", 413)
    for row in query.order_by("created_at", "id"):
        value = _record(row)
        result.append(
            {
                "stepId": row.pk,
                "ownerId": value["ownerId"],
                "runId": value["runId"],
                "revision": revision,
                "logicalTaskKey": value["logicalTaskKey"],
                "ordinal": value["ordinal"],
                "purpose": value["purpose"],
                "requestSha256": text_hash(row.request),
                "target": value["target"],
                "targetLabel": "embedding/" + value["target"]["model"],
                "request": value["request"],
                "workHash": value["workHash"],
                "embeddingBatch": True,
            }
        )
    return result


def _query_rows(run, scope, identity):
    return ResearchEmbeddingChunk.objects.filter(
        owner_id=scope["ownerId"],
        run=run,
        revision=scope["revision"],
        namespace=namespace(identity, scope["retrieval"]["configuration"]),
    )


def _progress(call, scope, status, required, indexed, reason, authorize):
    value = {
        "protocol": "research-embedding-index-progress-v1",
        "scope": scope,
        "status": status,
        "required_chunks": required,
        "indexed_chunks": indexed,
        "reason": reason,
    }
    with transaction.atomic():
        fence(call.run_id, call.owner_id, call.lease_token, call.revision)
        authorize()
        ResearchMemoryOperation.objects.update_or_create(
            userId=call.owner_id,
            scope=f"research-retrieval:v1:{call.run_id}:{call.revision}:index",
            key=scope["scopeHash"],
            defaults={"requestHash": bound_hash(value), "result": stringify(value)},
        )


def _authorize_receipt_scope(run, state, scope):
    from . import context_tools, working_memory

    if (
        scope["ownerId"] != run.projectId.userId_id
        or scope["runId"] != run.pk
        or scope["revision"] != state["revision"]
        or scope["plan"] != context_tools._plan(run, state)[0]
    ):
        raise ResearchError("CONTEXT_SCOPE_CHANGED")
    evidence_corpus.verify(run, state, scope["evidence"], scope["dependencies"])
    working_memory.authorize(run, state, scope["workingMemory"])
    target = configured_target(run.projectId.userId_id, required=False)
    frozen = scope["retrieval"]
    if frozen["target"] is not None and (
        target is None
        or target.identity() != frozen["target"]
        or target.configuration() != frozen["configuration"]
    ):
        raise ResearchError("EMBEDDING_TARGET_CHANGED")


def _receipt(call, work, scope, arguments, result, authorize):
    value = {
        "protocol": "research-retrieval-receipt-v1",
        "run_id": call.run_id,
        "revision": call.revision,
        "work_hash": bound_hash(work),
        "scope": scope,
        "query": arguments.query,
        "hypothesis_id": arguments.hypothesis_id,
        "cursor": arguments.cursor,
        "mode": result["retrieval_mode"],
        "reason": result.get("retrieval_reason"),
        "index_complete": result["index_complete"],
        "covered_count": scope["corpus"]["active_count"],
        "omitted_reasons": result.get("omission_reasons", []),
        "evidence_refs": [
            {
                "evidence_id": item["evidence_id"],
                "content_hash": item["content_hash"],
                "start": item["excerpt"]["start"],
                "end": item["excerpt"]["end"],
            }
            for item in result["evidence"]
        ],
        "rewrites": result.get("rewrites", []),
    }
    digest = bound_hash(value)
    with transaction.atomic():
        fence(call.run_id, call.owner_id, call.lease_token, call.revision)
        authorize()
        ResearchMemoryOperation.objects.get_or_create(
            userId=call.owner_id,
            scope=f"research-retrieval:v1:{call.run_id}:{call.revision}",
            key=digest,
            defaults={"requestHash": digest, "result": stringify(value)},
        )
    return result


def _reserve_rewrites(call, scope, arguments, authorize):
    """A lease-fenced, persistent allowance; replay cannot mint more variants."""
    variants = getattr(arguments, "query_variants", [])
    trigger = getattr(arguments, "rewrite_trigger", None)
    if not variants:
        if trigger is not None:
            raise ResearchError("CONTEXT_REWRITE_INVALID", 400)
        return []
    normalized = lambda value: " ".join(value.casefold().split())
    normalized_variants = [normalized(value) for value in variants]
    if (
        not arguments.query.strip()
        or trigger is None
        or any(
            not value or value == normalized(arguments.query)
            for value in normalized_variants
        )
        or len(set(normalized_variants)) != len(variants)
    ):
        raise ResearchError("CONTEXT_REWRITE_INVALID", 400)
    operation_scope = f"research-retrieval:v1:{call.run_id}:{call.revision}:rewrites"
    root = {
        "scope_hash": scope["scopeHash"],
        "query": normalized(arguments.query),
        "hypothesis_id": arguments.hypothesis_id,
    }
    key = bound_hash(root)
    with transaction.atomic():
        fence(call.run_id, call.owner_id, call.lease_token, call.revision)
        authorize()
        row = ResearchMemoryOperation.objects.filter(
            userId=call.owner_id, scope=operation_scope, key=key
        ).first()
        value: dict[str, Any] = (
            json.loads(row.result) if row else {"root": root, "rewrites": []}
        )
        if row and (row.requestHash != bound_hash(value) or value.get("root") != root):
            raise ResearchError("CONTEXT_REWRITE_CHANGED", 409)
        existing = {normalized(item["query"]): item for item in value["rewrites"]}
        additions = [query for query in variants if normalized(query) not in existing]
        if len(existing) + len(additions) > 2:
            raise ResearchError("CONTEXT_REWRITE_BUDGET_EXHAUSTED", 409)
        if additions:
            # Triggers must have a host-visible basis, not just a model assertion.
            supported = trigger == "unresolved_gap" and any(
                gap["status"] == "open"
                and (
                    arguments.hypothesis_id is None
                    or gap["hypothesisId"] == arguments.hypothesis_id
                )
                for gap in scope["state"]["gaps"]
            )
            if not supported and trigger in {"no_hits", "repeated_hits"}:
                prior = []
                receipt_query = (
                    ResearchMemoryOperation.objects.filter(
                        userId=call.owner_id,
                        scope=f"research-retrieval:v1:{call.run_id}:{call.revision}",
                    )
                    .annotate(receipt_size=Length("result"))
                    .order_by("-createdAt", "id")
                )
                read_bytes = 0
                for identity, size in receipt_query.values_list("pk", "receipt_size")[
                    :100
                ]:
                    read_bytes += size
                    if read_bytes > 16 * 1024 * 1024:
                        raise ResearchError("CONTEXT_REWRITE_HISTORY_LIMIT", 413)
                    prior_row = ResearchMemoryOperation.objects.get(pk=identity)
                    receipt = json.loads(prior_row.result)
                    if prior_row.requestHash != bound_hash(receipt):
                        raise ResearchError("EMBEDDING_RECEIPT_CHANGED", 409)
                    if (
                        receipt["scope"]["scopeHash"] == scope["scopeHash"]
                        and normalized(receipt["query"]) == root["query"]
                        and receipt["hypothesis_id"] == arguments.hypothesis_id
                    ):
                        prior.append(receipt)
                    if len(prior) == 2:
                        break
                supported = bool(prior) and (
                    (trigger == "no_hits" and not prior[0]["evidence_refs"])
                    or (
                        trigger == "repeated_hits"
                        and len(prior) == 2
                        and prior[0]["evidence_refs"] == prior[1]["evidence_refs"]
                    )
                )
            if not supported:
                raise ResearchError("CONTEXT_REWRITE_TRIGGER_UNSUPPORTED", 409)
            value["rewrites"].extend(
                {"query": query, "trigger": trigger} for query in additions
            )
            ResearchMemoryOperation.objects.update_or_create(
                userId=call.owner_id,
                scope=operation_scope,
                key=key,
                defaults={"requestHash": bound_hash(value), "result": stringify(value)},
            )
        return [
            next(
                item
                for item in value["rewrites"]
                if normalized(item["query"]) == normalized(query)
            )
            for query in variants
        ]


def public_receipts(run, state):
    """On-demand trace metadata only; invalid/withdrawn content is never shown."""
    owned_run(run.projectId.userId_id, run.projectId_id, run.pk)
    entries, unavailable = [], 0
    query = ResearchMemoryOperation.objects.filter(
        userId=run.projectId.userId_id,
        scope=f"research-retrieval:v1:{run.pk}:{state['revision']}",
    ).annotate(receipt_size=Length("result"))
    rows = list(
        query.order_by("-createdAt", "id").values_list("pk", "receipt_size")[:21]
    )
    read_bytes, size_limited = 0, False
    for identity, size in rows[:20]:
        read_bytes += size
        if read_bytes > 16 * 1024 * 1024:
            size_limited = True
            break
        row = ResearchMemoryOperation.objects.get(pk=identity)
        try:
            value = json.loads(row.result)
            if row.requestHash != bound_hash(value) or row.key != row.requestHash:
                raise ResearchError("EMBEDDING_RECEIPT_CHANGED")
            scope = value["scope"]
            _authorize_receipt_scope(run, state, scope)
            entries.append(
                {
                    key: value[key]
                    for key in (
                        "query",
                        "mode",
                        "reason",
                        "index_complete",
                        "evidence_refs",
                        "covered_count",
                        "omitted_reasons",
                        "rewrites",
                    )
                }
                | {"receipt_hash": row.requestHash}
            )
        except (ValueError, KeyError, TypeError, ResearchError):
            unavailable += 1
    index = None
    progress = (
        ResearchMemoryOperation.objects.filter(
            userId=run.projectId.userId_id,
            scope=f"research-retrieval:v1:{run.pk}:{state['revision']}:index",
        )
        .annotate(receipt_size=Length("result"))
        .filter(receipt_size__lte=8 * 1024 * 1024)
        .order_by("-createdAt", "id")
        .first()
    )
    if progress:
        try:
            value = json.loads(progress.result)
            if (
                progress.requestHash != bound_hash(value)
                or progress.key != value["scope"]["scopeHash"]
            ):
                raise ResearchError("EMBEDDING_RECEIPT_CHANGED")
            _authorize_receipt_scope(run, state, value["scope"])
            index = {
                key: value[key]
                for key in ("status", "required_chunks", "indexed_chunks", "reason")
            }
        except (ValueError, KeyError, TypeError, ResearchError):
            unavailable += 1
    return {
        "protocol": "research-retrieval-history-v1",
        "entries": entries,
        "unavailable_count": unavailable,
        "truncated": len(rows) > 20 or size_limited,
        "index": index,
    }


def _put_vectors(run, scope, target, rows, batch_id, vectors, authorize):
    import numpy as np

    if not vectors:
        return
    dimension = len(vectors[0])
    if len(rows) * dimension * 4 > MAX_VECTOR_BYTES:
        raise ResearchError("EMBEDDING_INDEX_LIMIT", 413)
    with transaction.atomic():
        authorize()
        for row, vector in zip(rows, vectors, strict=True):
            array = np.asarray(vector, dtype="<f4")
            if not np.isfinite(array).all() or array.shape != (dimension,):
                raise ResearchError("EMBEDDING_VECTOR_INVALID", 422)
            ResearchEmbeddingChunk.objects.update_or_create(
                pk=row["id"],
                defaults={
                    **{
                        key: row[key]
                        for key in (
                            "evidence_id",
                            "material_hash",
                            "start",
                            "end",
                            "text",
                            "text_hash",
                        )
                    },
                    "owner_id": scope["ownerId"],
                    "run": run,
                    "revision": scope["revision"],
                    "namespace": namespace(target, scope["retrieval"]["configuration"]),
                    "dimensions": dimension,
                    "vector": array.tobytes(),
                    "batch_id": batch_id,
                },
            )
        authorize()


def _rank(run, scope, target, rows, query, vector):
    """Owner/corpus prefilter precedes both BM25 and cosine selection."""
    import numpy as np

    wanted = {row["id"] for row in rows}
    # unicode61 indexes unspaced Chinese sentences as whole tokens. Preserve
    # exact substring matches as a bounded additional channel over the already
    # authorized originals; do not rewrite index text, hashes or source offsets.
    cjk_terms = list(dict.fromkeys(CJK_QUERY.findall(query)))[:32]
    cjk_matches = []
    if cjk_terms:
        for row in rows:
            matched = sum(term in row["text"] for term in cjk_terms)
            if matched:
                cjk_matches.append((-matched, row["id"]))
        cjk_matches.sort()
    cjk = [key for _, key in cjk_matches[:50]]
    lexical = []
    terms = re.findall(r"\w+", query, flags=re.UNICODE)[:32]
    if terms and wanted:
        # Index candidates are exactly this frozen corpus. The SQL subquery is
        # owner/run/revision/namespace scoped; stale/additional IDs are removed
        # before top-k, not after a global top-k could hide legitimate matches.
        with connection.cursor() as cursor:
            placeholders = ",".join(["%s"] * len(wanted))
            cursor.execute(
                'SELECT chunkId FROM "ResearchEmbeddingFts" JOIN "ResearchEmbeddingChunk" c ON c.id=chunkId '
                'WHERE "ResearchEmbeddingFts" MATCH %s AND c.owner_id=%s AND c.run_id=%s AND c.revision=%s AND c.namespace=%s '
                f'AND c.id IN ({placeholders}) ORDER BY bm25("ResearchEmbeddingFts"), chunkId LIMIT 50',
                [
                    " OR ".join('"' + term.replace('"', '""') + '"' for term in terms),
                    scope["ownerId"],
                    run.pk,
                    scope["revision"],
                    namespace(target, scope["retrieval"]["configuration"]),
                    *sorted(wanted),
                ],
            )
            lexical = [row[0] for row in cursor.fetchall()]
    semantic: list[tuple[float, str]] = []
    query_vector = np.asarray(vector, dtype=np.float32)
    norm = np.linalg.norm(query_vector)
    if not np.isfinite(norm) or norm == 0:
        raise ResearchError("EMBEDDING_VECTOR_INVALID", 422)
    query_vector /= norm
    buffer = []

    def score(batch):
        matrix = np.stack(
            [np.frombuffer(bytes(row.vector), dtype="<f4") for row in batch]
        )
        norms = np.linalg.norm(matrix, axis=1)
        if (
            not np.isfinite(matrix).all()
            or not np.isfinite(norms).all()
            or np.any(norms == 0)
        ):
            raise ResearchError("EMBEDDING_INDEX_INVALID", 409)
        scores = (matrix / norms[:, None]) @ query_vector
        return [
            (float(value), row.pk) for value, row in zip(scores, batch, strict=True)
        ]

    for row in (
        _query_rows(run, scope, target)
        .filter(pk__in=wanted)
        .only("id", "vector", "dimensions")
        .iterator(chunk_size=128)
    ):
        if (
            row.dimensions != len(vector)
            or row.vector is None
            or len(row.vector) != row.dimensions * 4
        ):
            raise ResearchError("EMBEDDING_DIMENSIONS_CHANGED", 409)
        buffer.append(row)
        if len(buffer) == 128:
            semantic = sorted(
                [*semantic, *score(buffer)], key=lambda value: (-value[0], value[1])
            )[:50]
            buffer = []
    if buffer:
        semantic = sorted(
            [*semantic, *score(buffer)], key=lambda value: (-value[0], value[1])
        )[:50]
    combined: dict[str, float] = defaultdict(float)
    for ranked in (lexical, cjk, [key for _, key in semantic]):
        for position, key in enumerate(ranked, 1):
            combined[key] += 1 / (60 + position)
    return sorted(combined, key=lambda key: (-combined[key], key)), combined


def search(
    *,
    call,
    work,
    scope,
    arguments,
    authorize,
    cancelled=lambda: False,
    before_call=lambda: None,
):
    from . import context_tools

    authorize()
    run = owned_run(scope["ownerId"], scope["projectId"], scope["runId"])
    state = json.loads(run.researchState)
    target = scope["retrieval"]["target"]
    configuration = scope["retrieval"]["configuration"]
    required, indexed = None, 0
    if arguments.cursor and not arguments.cursor.startswith(("hybrid:", "lexical:")):
        raise ResearchError("CONTEXT_INVALID_CURSOR", 400)
    offset, search_hash = context_tools._cursor_offset(
        arguments.cursor.split(":", 1)[1] if arguments.cursor else None,
        scope,
        arguments,
    )

    def lexical(reason):
        if arguments.cursor and arguments.cursor.startswith("hybrid:"):
            raise ResearchError("CONTEXT_RETRIEVAL_CHANGED", 409)
        lexical_args = arguments.model_copy(
            update={
                "cursor": arguments.cursor.removeprefix("lexical:")
                if arguments.cursor
                else None
            }
        )
        result = context_tools._full_find(run, state, scope, lexical_args)
        if result["next_cursor"]:
            result["next_cursor"] = "lexical:" + result["next_cursor"]
        result = {
            **result,
            "retrieval_mode": "lexical_only",
            "retrieval_reason": reason,
            "index_complete": False,
            "rewrites": rewrites,
        }
        authorize()
        _progress(call, scope, "degraded", required, indexed, reason, authorize)
        return _receipt(call, work, scope, arguments, result, authorize)

    _, plan = context_tools._plan(run, state)
    if arguments.hypothesis_id is not None and arguments.hypothesis_id not in {
        item["id"] for item in (plan or {}).get("hypotheses", [])
    }:
        raise ResearchError("CONTEXT_REFERENCE_UNAVAILABLE", 404)
    rewrites = _reserve_rewrites(call, scope, arguments, authorize)
    _progress(call, scope, "pending", required, indexed, None, authorize)
    if arguments.cursor and arguments.cursor.startswith("lexical:"):
        return lexical("continued_lexical_page")
    if target is None:
        return lexical("embedding_not_configured_at_freeze")
    configured = configured_target(call.owner_id)
    if configured.identity() != target or configured.configuration() != configuration:
        raise ResearchError("EMBEDDING_TARGET_CHANGED", 409)
    if not arguments.query:
        return lexical("empty_query")
    if scope["truncated"]:
        return lexical("incomplete_authorized_corpus")
    items, rows, reason = _rows(run, state, scope)
    if reason:
        return lexical(reason)
    required = len(rows)
    for row in rows:
        row["id"] = bound_hash(
            [
                namespace(target, configuration),
                run.pk,
                scope["revision"],
                row["evidence_id"],
                row["material_hash"],
                row["start"],
                row["end"],
                row["text_hash"],
            ]
        )
    query_rows = _query_rows(run, scope, target).filter(
        pk__in=[row["id"] for row in rows]
    )
    if (
        query_rows.aggregate(size=Sum(Length("vector")))["size"] or 0
    ) > MAX_VECTOR_BYTES:
        return lexical("vector_byte_limit")
    cached = set(query_rows.filter(vector__isnull=False).values_list("pk", flat=True))
    indexed = len(cached)
    _progress(call, scope, "building", required, indexed, None, authorize)
    missing = [row for row in rows if row["id"] not in cached]
    try:
        for start in range(0, len(missing), configuration["batch_size"]):
            batch = missing[start : start + configuration["batch_size"]]
            record, batch_call = _batch(
                call,
                work,
                target,
                [configuration["document_prefix"] + row["text"] for row in batch],
                [
                    {
                        key: row[key]
                        for key in (
                            "id",
                            "evidence_id",
                            "material_hash",
                            "start",
                            "end",
                            "text_hash",
                        )
                    }
                    for row in batch
                ],
                "embedding_document",
                authorize,
            )
            before_call()
            result = embedding_client.execute(
                batch_call,
                json.loads(record.request),
                target_identity=target,
                authorize=authorize,
                cancelled=cancelled,
            )
            dimension = len(result["value"][0])
            if len(rows) * dimension * 4 > MAX_VECTOR_BYTES:
                return lexical("vector_byte_limit")
            _put_vectors(
                run, scope, target, batch, record.pk, result["value"], authorize
            )
            indexed += len(batch)
            _progress(call, scope, "building", required, indexed, None, authorize)
        if _query_rows(run, scope, target).filter(
            pk__in=[row["id"] for row in rows], vector__isnull=False
        ).count() != len(rows):
            return lexical("index_incomplete")
        selected_rows = [
            row
            for row in rows
            if arguments.hypothesis_id is None
            or arguments.hypothesis_id in items[row["evidence_id"]]["hypothesisIds"]
        ]
        scores: dict[str, float] = defaultdict(float)
        query_attempts = []
        for query in [arguments.query, *getattr(arguments, "query_variants", [])]:
            record, query_call = _batch(
                call,
                work,
                target,
                [configuration["query_prefix"] + query],
                [{"scope_hash": scope["scopeHash"], "query_hash": text_hash(query)}],
                "embedding_query",
                authorize,
            )
            before_call()
            result = embedding_client.execute(
                query_call,
                json.loads(record.request),
                target_identity=target,
                authorize=authorize,
                cancelled=cancelled,
            )
            query_attempts.append(result["attemptId"])
            _, query_scores = _rank(
                run, scope, target, selected_rows, query, result["value"][0]
            )
            for key, score in query_scores.items():
                scores[key] += score
        ranked = sorted(scores, key=lambda key: (-scores[key], key))
    except ResearchError as error:
        # Permission, identity and unknown-outcome errors must not become a free
        # retry or stale lexical response. Known unavailable/invalid services
        # and finite budgets may explicitly degrade this read.
        if error.code.startswith("EMBEDDING_HTTP_") or error.code in {
            "EMBEDDING_RESPONSE_INVALID",
            "EMBEDDING_VECTOR_INVALID",
            "EMBEDDING_DIMENSIONS_CHANGED",
            "EMBEDDING_INDEX_INVALID",
            "AGENT_BUDGET_EXHAUSTED",
            "AGENT_EMBEDDING_BUDGET_EXHAUSTED",
            "EMBEDDING_BUDGET_EXHAUSTED",
        }:
            return lexical(error.code)
        _progress(call, scope, "degraded", required, indexed, error.code, authorize)
        raise
    by_id = {row["id"]: row for row in selected_rows}
    matches, seen = [], set()
    for key in ranked:
        row = by_id[key]
        if row["evidence_id"] in seen:
            continue
        seen.add(row["evidence_id"])
        item = items[row["evidence_id"]]
        matches.append(
            {
                **context_tools._metadata(item),
                "chunk_id": key,
                "excerpt": context_tools._chunk(
                    item["text"], row["start"], min(1000, row["end"] - row["start"])
                ),
                "rrf_score": scores[key],
            }
        )
    if offset > len(matches):
        raise ResearchError("CONTEXT_INVALID_CURSOR", 400)
    end = min(offset + arguments.limit, len(matches))
    result = {
        "evidence": matches[offset:end],
        "matched_count": len(matches),
        "next_cursor": "hybrid:" + context_tools._next_cursor(scope, search_hash, end)
        if end < len(matches)
        else None,
        "truncated": end < len(matches) or len(ranked) >= 50,
        "coverage": "frozen_authorized_corpus",
        "corpus": scope["corpus"],
        "retrieval_mode": "hybrid",
        "index_complete": True,
        "ranking": {
            "lexical_top_k": 50,
            "cjk_substring_top_k": 50,
            "vector_top_k": 50,
            "rrf_k": 60,
        },
        "omission_reasons": ["ranked_top_k_candidates"],
        "query_attempt_id": query_attempts[0],
        "query_attempt_ids": query_attempts,
        "rewrites": rewrites,
    }
    authorize()
    _progress(call, scope, "ready", required, indexed, None, authorize)
    return _receipt(
        call, work, scope, arguments, context_tools._bounded(result), authorize
    )
