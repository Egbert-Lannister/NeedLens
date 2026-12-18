"""Bounded streaming access to the entire current, authorized research corpus.

The small manifests contain identities, not original text. Page limits constrain
disclosure rather than silently restricting which originals can be searched.
"""

from django.db.models import Count, Sum
from django.db.models.functions import Length

from need2code.core.models import ResearchEvidence, ResearchEvidenceLink

from . import access
from .identity import bound_hash, text_hash
from .persistence import ResearchError
from .reads import evidence_data, owned_run

MAX_RECORD_CHARS = 256 * 1024
MAX_CORPUS_ROWS = 10000
MAX_CORPUS_CHARS = 16 * 1024 * 1024
BATCH_SIZE = 32


def _query(run, state, evidence_ids=None):
    owned_run(run.projectId.userId_id, run.projectId_id, run.pk)
    query = ResearchEvidence.objects.filter(runId=run, revision=state["revision"])
    if evidence_ids is not None:
        query = query.filter(pk__in=evidence_ids)
    return query.annotate(corpus_size=Length("data") + Length("hypothesisIds"))


def coverage(run, state, *, evidence_ids=None):
    """SQL preflight prevents hydrating an unbounded or oversized corpus."""
    query = _query(run, state, evidence_ids)
    totals = query.aggregate(count=Count("pk"), chars=Sum("corpus_size"))
    if totals["count"] > MAX_CORPUS_ROWS or (totals["chars"] or 0) > MAX_CORPUS_CHARS:
        raise ResearchError("CONTEXT_CORPUS_LIMIT", 413)
    oversized = query.filter(corpus_size__gt=MAX_RECORD_CHARS).count()
    return {
        "total_count": totals["count"],
        "oversized_count": oversized,
        "truncationReasons": ["oversized_evidence"] if oversized else [],
    }


def _guard():
    remaining_rows = MAX_CORPUS_ROWS
    remaining_chars = MAX_CORPUS_CHARS
    seen: dict[str, set[str]] = {}

    def check(query):
        nonlocal remaining_rows, remaining_chars
        model = query.model._meta.label
        checked = seen.setdefault(model, set())
        query = query.exclude(pk__in=checked)
        stats = query.aggregate(count=Count("pk"), chars=Sum(Length("data")))
        remaining_rows -= stats["count"]
        remaining_chars -= stats["chars"] or 0
        if remaining_rows < 0 or remaining_chars < 0:
            raise ResearchError("CONTEXT_CORPUS_LIMIT", 413)
        checked.update(query.values_list("pk", flat=True))

    return check


def dependencies(run, items, *, read_guard=None):
    """Bind every transitive authorized version, including conclusion sources."""
    references = {
        reference for item in items if (reference := access._memory_version(item))
    }
    for link in ResearchEvidenceLink.objects.filter(
        evidenceId__in=[item["id"] for item in items]
    ):
        if link.projectId != run.projectId_id:
            raise ResearchError("MEMORY_ACCESS_REVOKED", 403)
        references.add(link.versionId_id)
    versions = (
        access.authorized_versions(
            run.projectId.userId_id,
            run.projectId_id,
            references,
            read_guard=read_guard or _guard(),
        )
        if references
        else {}
    )
    return [
        {
            "versionId": key,
            "documentId": version.documentId_id,
            "contentHash": version.contentHash,
            "dataHash": text_hash(version.data),
        }
        for key, version in sorted(versions.items())
    ]


def _active(row):
    try:
        item = evidence_data(row)
        # Purging deliberately removes the original text and metadata. A new
        # corpus omits this tombstone; an older manifest still fails verification.
        if item.get("purged") is True:
            return None
        metadata = item.get("metadata", {})
        if not isinstance(metadata, dict) or not isinstance(item.get("text"), str):
            raise TypeError()
        if item.get("purged") or any(
            metadata.get(key) is True for key in ("excluded", "deleted", "superseded")
        ):
            return None
        return item
    except (ValueError, TypeError, KeyError, AttributeError):
        raise ResearchError("CORRUPT_EVIDENCE", 409) from None


def iter_authorized_batches(run, state, *, evidence_ids=None, with_dependencies=False):
    """Stream active originals in stable order, authorizing before exposing data.

    Call coverage() to report excluded oversized originals. Global capacity
    failures are explicit errors, never an apparently empty evidence corpus.
    """
    coverage(run, state, evidence_ids=evidence_ids)
    rows = (
        _query(run, state, evidence_ids)
        .filter(corpus_size__lte=MAX_RECORD_CHARS)
        .order_by("createdAt", "id")
    )
    batch = []
    guard = _guard()
    for row in rows.iterator(chunk_size=BATCH_SIZE):
        item = _active(row)
        if item is not None:
            batch.append(item)
        if len(batch) >= BATCH_SIZE:
            bindings = dependencies(run, batch, read_guard=guard)
            yield (batch, bindings) if with_dependencies else batch
            batch = []
    if batch:
        bindings = dependencies(run, batch, read_guard=guard)
        yield (batch, bindings) if with_dependencies else batch


def scan(run, state, *, evidence_ids=None, visit=None):
    """Build a content-free manifest; optional visit sees each authorized item."""
    result = coverage(run, state, evidence_ids=evidence_ids)
    entries = []
    versions: dict[str, dict] = {}
    for items, bindings in iter_authorized_batches(
        run, state, evidence_ids=evidence_ids, with_dependencies=True
    ):
        for binding in bindings:
            key = binding["versionId"]
            if key in versions and versions[key] != binding:
                raise ResearchError("CONTEXT_EVIDENCE_CHANGED", 409)
            versions[key] = binding
        for item in items:
            entries.append({"id": item["id"], "sha256": bound_hash(item)})
            if visit is not None:
                visit(item)
    return {
        **result,
        "active_count": len(entries),
        "evidence": entries,
        "dependencies": [versions[key] for key in sorted(versions)],
    }


def matches_frozen_record(item, digest):
    """A hypothesis id appended after the frozen list still identifies that original."""
    if bound_hash(item) == digest:
        return True
    identifiers = item.get("hypothesisIds")
    if not isinstance(identifiers, list):
        return False
    for length in range(len(identifiers) - 1, -1, -1):
        if bound_hash({**item, "hypothesisIds": identifiers[:length]}) == digest:
            return True
    return False


def frozen_evidence_matches(frozen, current, items):
    """Same ids, in order. Only trailing hypothesis ids may change a frozen hash."""
    if len(frozen) != len(current):
        return False
    for previous, entry in zip(frozen, current):
        if previous.get("id") != entry.get("id"):
            return False
        if previous.get("sha256") == entry.get("sha256"):
            continue
        item = items.get(previous["id"])
        if item is None or not matches_frozen_record(item, previous.get("sha256")):
            return False
    return True


def verify(run, state, evidence, expected_dependencies):
    """Reauthorize even unused/historically read originals before any replay."""
    items = {}

    def remember(item):
        items[item["id"]] = item

    current = scan(
        run,
        state,
        evidence_ids=[entry["id"] for entry in evidence],
        visit=remember,
    )
    if (
        not frozen_evidence_matches(evidence, current["evidence"], items)
        or current["dependencies"] != expected_dependencies
        or current["truncationReasons"]
    ):
        raise ResearchError("CONTEXT_EVIDENCE_CHANGED", 409)
