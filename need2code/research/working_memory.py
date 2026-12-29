"""Traceable, read-only research working memory over retained domain records.

Only identities and hashes are frozen. Prose is reconstructed from currently
authorized originals and replayed semantic/fidelity receipts when requested.
New turns, attempts and originals do not change an existing memory snapshot;
changing or revoking one of its dependencies makes it unusable.
"""

import json
from collections import defaultdict
from itertools import batched, islice
from typing import Any

from django.db.models import BinaryField, Count, Q, Sum
from django.db.models.expressions import RawSQL
from django.db.models.functions import Cast, Coalesce, Length

from need2code.core import models as m

from . import agent_actions, analysis, approval, collection, evidence_corpus
from .identity import bound_hash, stringify, text_hash
from .persistence import ResearchError
from .plans import parse_plan
from .session_store import MESSAGE_TOOL, SESSION_TOOL, TURN_TOOL

PROTOCOL = "research-working-memory-v1"
MAX_ROWS = 10000
MAX_READ_BYTES = 32 * 1024 * 1024
MAX_RECORD_BYTES = 1024 * 1024
MAX_SNAPSHOT_BYTES = 4 * 1024 * 1024
MAX_PAGE_BYTES = 32 * 1024
MAX_WORKS_PER_ORIGINAL = 2048
MAX_TOTAL_WORKS = 100000
_TABLES: dict[str, tuple[Any, tuple[str, ...]]] = {
    "claims": (m.ResearchClaimV3, ("data",)),
    "gaps": (
        m.ResearchGapV3,
        ("gapKey", "hypothesisId", "kind", "language", "region", "status", "data"),
    ),
    "processed": (m.ResearchProcessedEvidenceV3, ("evidenceId",)),
    "tasks": (m.ResearchTask, ("taskKey", "spec")),
    "steps": (m.AgentStep, ("input", "output", "status", "tool")),
    "outcomes": (m.ResearchMemoryOperation, ("key", "requestHash", "result")),
}
_FIELDS = {
    "protocol",
    "ownerId",
    "projectId",
    "runId",
    "revision",
    "planVersion",
    "plan",
    "correctionsHash",
    "evidence",
    "dependencies",
    "coverage",
    "memoryHash",
    *_TABLES,
}


class _Budget:
    def __init__(self):
        self.rows = 0
        self.bytes = 0

    def read(self, query, fields):
        sizes = [Length(Cast(name, BinaryField())) for name in fields]
        size = sum((Coalesce(value, 0) for value in sizes), 0)
        query = query.annotate(memory_size=size)
        stats = query.aggregate(count=Count("pk"), size=Sum("memory_size"))
        self.rows += stats["count"]
        self.bytes += stats["size"] or 0
        if (
            self.rows > MAX_ROWS
            or self.bytes > MAX_READ_BYTES
            or query.filter(memory_size__gt=MAX_RECORD_BYTES).exists()
        ):
            raise ResearchError("WORKING_MEMORY_LIMIT", 413)
        return list(query.only("id", *fields).order_by("id"))


def _query(run, state, name):
    model, _ = _TABLES[name]
    if name == "steps":
        return (
            model.objects.filter(runId=run)
            .filter(
                Q(status="completed", completedAt__isnull=False)
                | Q(status__in=("failed", "interrupted"))
            )
            .exclude(
                tool__in=(
                    SESSION_TOOL,
                    TURN_TOOL,
                    MESSAGE_TOOL,
                    "research_agent_decision",
                    "research_parallel",
                )
            )
            .annotate(
                memory_revision=RawSQL(
                    "CASE WHEN json_valid(input) THEN json_extract(input, '$.revision') END",
                    [],
                ),
                memory_protocol=RawSQL(
                    "CASE WHEN json_valid(input) THEN json_extract(input, '$.protocol') END",
                    [],
                ),
            )
            .filter(
                memory_revision=state["revision"],
                memory_protocol="python-foreground-v1",
            )
        )
    if name == "outcomes":
        return model.objects.filter(
            userId=run.projectId.userId_id,
            scope=f"research-outcome:v1:{run.pk}:{state['revision']}",
        )
    return model.objects.filter(runId=run.pk, revision=state["revision"])


def _row_hash(row, fields):
    return bound_hash({"id": row.pk, **{name: getattr(row, name) for name in fields}})


def _references(rows, fields):
    return [{"id": row.pk, "sha256": _row_hash(row, fields)} for row in rows]


def _history_rows(run, state, budget, reasons):
    """Select size metadata before bodies; large history cannot block research."""
    fields = _TABLES["steps"][1]
    size = sum((Coalesce(Length(Cast(name, BinaryField())), 0) for name in fields), 0)
    query = _query(run, state, "steps").annotate(memory_size=size)
    if query.filter(memory_size__gt=MAX_RECORD_BYTES).exists():
        reasons.add("oversized_history_steps")
    eligible = query.filter(memory_size__lte=MAX_RECORD_BYTES)
    remaining_rows = max(0, MAX_ROWS - budget.rows)
    remaining_bytes = max(0, min(MAX_READ_BYTES // 2, MAX_READ_BYTES - budget.bytes))
    selected = []
    metadata = list(
        eligible.order_by("-sequence", "id").values_list("pk", "memory_size")[
            : remaining_rows + 1
        ]
    )
    if len(metadata) > remaining_rows:
        reasons.add("history_step_budget")
    for key, used in metadata[:remaining_rows]:
        if used > remaining_bytes:
            reasons.add("history_step_budget")
            continue
        remaining_bytes -= used
        selected.append(key)
    return budget.read(query.filter(pk__in=selected), fields)


def _plan(run, state):
    if run.currentStage == "planning":
        return None, None
    row = collection.plan_row(run, state)
    return {"id": row.pk, "sha256": text_hash(row.data)}, parse_plan(
        json.loads(row.data)
    )


def _scope(run, state):
    agent_actions._authorize_run(run, state)
    if state.get("purged"):
        raise ResearchError("SOURCE_PURGED", 403)
    return {
        "ownerId": run.projectId.userId_id,
        "projectId": run.projectId_id,
        "runId": run.pk,
        "revision": state["revision"],
        "planVersion": state["planVersion"],
    }


def freeze(run, state, *, materials=None):
    """Freeze content-free dependency identities without writing or model calls.

    ``materials`` optionally reuses a caller's already-authorized corpus. The
    dependency graph is still reauthorized, so passing data cannot grant access.
    """
    scope = _scope(run, state)
    plan, _ = _plan(run, state)
    if materials is None:
        corpus = evidence_corpus.scan(run, state)
    else:
        items = list(materials)
        corpus = evidence_corpus.scan(
            run, state, evidence_ids=[item["id"] for item in items]
        )
        if {entry["id"]: entry["sha256"] for entry in corpus["evidence"]} != {
            item["id"]: bound_hash(item) for item in items
        }:
            raise ResearchError("WORKING_MEMORY_CHANGED", 409)
    budget = _Budget()
    reasons = set(corpus["truncationReasons"])
    refs = {}
    for name, (_, fields) in _TABLES.items():
        if name == "steps":
            continue
        rows = budget.read(_query(run, state, name), fields)
        refs[name] = _references(rows, fields)
    refs["steps"] = _references(
        _history_rows(run, state, budget, reasons), _TABLES["steps"][1]
    )
    result = {
        "protocol": PROTOCOL,
        **scope,
        "plan": plan,
        "correctionsHash": bound_hash(state.get("corrections", [])),
        "evidence": corpus["evidence"],
        "dependencies": corpus["dependencies"],
        **{name: refs[name] for name in _TABLES},
        "coverage": {
            "complete": not bool(reasons),
            "reasons": sorted(reasons),
        },
    }
    result["memoryHash"] = bound_hash(result)
    validate(result)
    return result


def validate(snapshot):
    """Validate a host-frozen snapshot; this is not itself authorization."""
    try:
        if (
            not isinstance(snapshot, dict)
            or set(snapshot) != _FIELDS
            or snapshot["protocol"] != PROTOCOL
            or snapshot["memoryHash"]
            != bound_hash(
                {key: value for key, value in snapshot.items() if key != "memoryHash"}
            )
            or len(stringify(snapshot).encode("utf-8")) > MAX_SNAPSHOT_BYTES
            or not isinstance(snapshot["coverage"], dict)
            or set(snapshot["coverage"]) != {"complete", "reasons"}
            or type(snapshot["coverage"]["complete"]) is not bool
            or not isinstance(snapshot["coverage"]["reasons"], list)
            or any(
                not isinstance(reason, str)
                for reason in snapshot["coverage"]["reasons"]
            )
        ):
            raise ValueError()
        for name in ("evidence", *_TABLES):
            refs = snapshot[name]
            if not isinstance(refs, list) or len(refs) > MAX_ROWS:
                raise ValueError()
            ids = set()
            for ref in refs:
                if (
                    not isinstance(ref, dict)
                    or set(ref) != {"id", "sha256"}
                    or not isinstance(ref["id"], str)
                    or not ref["id"]
                    or ref["id"] in ids
                    or not isinstance(ref["sha256"], str)
                    or len(ref["sha256"]) != 64
                ):
                    raise ValueError()
                ids.add(ref["id"])
    except (ValueError, TypeError, KeyError, AttributeError, RecursionError):
        raise ResearchError("WORKING_MEMORY_CHANGED", 409) from None


def _hydrate(run, state, snapshot, *, materials=None):
    validate(snapshot)
    if any(snapshot[key] != value for key, value in _scope(run, state).items()):
        raise ResearchError("WORKING_MEMORY_CHANGED", 409)
    plan_binding, plan = _plan(run, state)
    if (
        plan_binding != snapshot["plan"]
        or bound_hash(state.get("corrections", [])) != snapshot["correctionsHash"]
    ):
        raise ResearchError("WORKING_MEMORY_CHANGED", 409)
    originals = {}
    corpus = evidence_corpus.scan(
        run,
        state,
        evidence_ids=[ref["id"] for ref in snapshot["evidence"]],
        visit=lambda item: originals.update({item["id"]: item}),
    )
    if (
        not evidence_corpus.frozen_evidence_matches(
            snapshot["evidence"], corpus["evidence"], originals
        )
        or corpus["dependencies"] != snapshot["dependencies"]
        or corpus["truncationReasons"]
    ):
        raise ResearchError("WORKING_MEMORY_CHANGED", 409)
    # Never trust caller-provided bodies over the database, even when a caller
    # has just checked the outer context manifest.
    if materials is not None:
        supplied = {item["id"]: bound_hash(item) for item in materials}
        if any(
            supplied.get(key) != bound_hash(item) for key, item in originals.items()
        ):
            raise ResearchError("WORKING_MEMORY_CHANGED", 409)
    budget, tables = _Budget(), {}
    for name, (_, fields) in _TABLES.items():
        ids = [ref["id"] for ref in snapshot[name]]
        rows = budget.read(_query(run, state, name).filter(pk__in=ids), fields)
        if _references(rows, fields) != snapshot[name]:
            raise ResearchError("WORKING_MEMORY_CHANGED", 409)
        tables[name] = rows
    return plan, originals, tables


def authorize(run, state, snapshot, *, materials=None):
    """Revalidate every frozen dependency before context is sent or replayed."""
    _hydrate(run, state, snapshot, materials=materials)


def _material_ref(item, versions):
    return {
        "evidence_id": item["id"],
        "material_sha256": bound_hash(item),
        "content_sha256": item["contentHash"],
        "independent_key_sha256": bound_hash(item["independentKey"]),
        "version_ids": sorted(versions.get(item["id"], [])),
    }


def _finding(row, claim, observation, original):
    citation = observation["citation"]
    return {
        "id": "finding:" + observation["ref"],
        "kind": "finding",
        "hypothesis_id": observation["hypothesisId"],
        "language": observation["language"],
        "region": observation.get("region"),
        "role": observation["role"],
        "statement": observation["statement"][:1600],
        "statement_truncated": len(observation["statement"]) > 1600,
        "statement_sha256": text_hash(observation["statement"]),
        "limitations": [value[:240] for value in observation["limitations"][:8]],
        "original": original,
        "claim": {"id": row.pk, "sha256": text_hash(row.data)},
        "analysis_work_key": claim["analysisWorkKey"],
        "observation_ref": observation["ref"],
        "observation_sha256": bound_hash(observation),
        "review_hash": observation["reviewHash"],
        "semantic_input_hash": claim["semanticReview"]["inputHash"],
        "fidelity_input_hash": claim["quoteFidelity"]["inputHash"],
        "citation": {
            "start": citation.get("start"),
            "end": citation.get("end"),
            "sha256": bound_hash(citation),
            "quote_sha256": text_hash(citation["quote"]),
        },
        "authority": "reviewed_observation_not_permission",
    }


def _gain_binding(finding):
    """Rebuild the existing receipt identity; reading it never awards a gain."""
    scope = [
        finding["hypothesis_id"],
        finding["language"],
        analysis.region(finding["region"]),
    ]
    original = finding["original"]
    return {
        "key": bound_hash(
            [
                scope,
                original["independent_key_sha256"],
                original["content_sha256"],
                finding["role"],
            ]
        ),
        "observation_ref": finding["observation_ref"],
        "observation_sha256": finding["observation_sha256"],
        "claim_id": finding["claim"]["id"],
        "role": finding["role"],
        "scope": scope,
        "review_hash": finding["review_hash"],
        "semantic_input_hash": finding["semantic_input_hash"],
        "fidelity_input_hash": finding["fidelity_input_hash"],
        "material": original,
    }


def _step(
    row, run, state, plan, plan_binding, originals, tasks, *, observed_failure=False
):
    """Recognize a committed path from the same frozen domain identity checks."""
    try:
        work, output = json.loads(row.input), json.loads(row.output or "{}")
        context, identity = work["context"], work["identity"]
        if (
            work["protocol"] != "python-foreground-v1"
            or work["runId"] != run.pk
            or work["ownerId"] != run.projectId.userId_id
            or work["revision"] != state["revision"]
            or identity
            != {
                "protocol": work["protocol"],
                "runId": run.pk,
                "revision": state["revision"],
                "stage": work["stage"],
                "round": identity["round"],
                "planVersion": state["planVersion"],
                "input": context,
            }
            or work["logicalTaskKey"] != bound_hash(identity)
            or work["requestSha256"] != text_hash(stringify(work["request"]))
            or not observed_failure
            and (
                output.get("revision") != state["revision"]
                or output.get("workHash") != bound_hash(work)
                or row.status == "failed"
                and output.get("isolated") is not True
                or row.status == "interrupted"
            )
            or observed_failure
            and row.status not in {"failed", "interrupted"}
        ):
            return None
        kind = work.get("agentAction", {}).get("candidate", {}).get("kind")
        if kind not in {
            "collect_page",
            "analyze",
            "semantic",
            "fidelity",
            "transition",
        }:
            return None
        references, task_ref, hypothesis_ids = [], None, []
        if context.get("protocol") == collection.PROTOCOL:
            if (
                context["planId"] != plan_binding["id"]
                or context["planHash"] != plan_binding["sha256"]
            ):
                return None
            task = tasks.get(context.get("taskId"))
            if context.get("taskId"):
                if task is None or text_hash(task.spec) != context["specHash"]:
                    return None
                spec = json.loads(task.spec)
                parse_plan({**plan, "tasks": [spec]})
                hypothesis_ids = spec["hypothesisIds"]
                task_ref = {
                    "id": task.pk,
                    "spec_sha256": text_hash(task.spec),
                    "key": task.taskKey,
                }
        elif context.get("protocol") == analysis.PROTOCOL:
            if bound_hash(context["plan"]) != bound_hash(plan) or context.get(
                "corrections", []
            ) != state.get("corrections", []):
                return None
            used = (
                [context["material"]]
                if context["phase"] == "analysis"
                else context.get("materials", [])
            )
            if any(originals.get(item["id"]) != item for item in used):
                return None
            references = [item["id"] for item in used]
            hypothesis_ids = [
                context["work"]["hypothesis"]["id"]
                if context["phase"] == "analysis"
                else context["claim"]["hypothesisId"]
            ]
        else:
            return None
        if any(
            key not in {item["id"] for item in plan["hypotheses"]}
            for key in hypothesis_ids
        ):
            return None
        return {
            "id": "attempt:" + row.pk,
            "kind": "attempt",
            "action": kind,
            "status": row.status + "_uncommitted"
            if observed_failure
            else ("committed" if row.status == "completed" else "isolated_failure"),
            "step_id": row.pk,
            "logical_task_key": work["logicalTaskKey"],
            "work_hash": bound_hash(work),
            "task": task_ref,
            "evidence_ids": references,
            "hypothesis_ids": sorted(set(hypothesis_ids)),
            "target_gap_ids": work.get("agentAction", {})
            .get("candidate", {})
            .get("gap_ids", []),
            "outcome": "not_recorded",
            "gain_availability": "not_recorded",
            "authority": "historical_attempt_not_retry_permission",
        }
    except (ValueError, TypeError, KeyError, AttributeError, ResearchError):
        return None


def _original_work(run, state, plan, originals):
    """Project only this read's hydrated originals, preserving per-item limits."""
    from . import analysis_budget

    if not originals:
        return
    manifest = (
        state.get("analysisAdmission") if analysis_budget.enabled(state) else None
    )
    sealed_hash = manifest.get("materialsHash") if isinstance(manifest, dict) else None
    batch_size = evidence_corpus.BATCH_SIZE if sealed_hash else 1
    for chunk in batched(originals.values(), batch_size):
        batch = list(chunk)
        # Keep lazy legacy enumeration and large bodies on the single-item path.
        # A matching materialsHash triggers a complete policy replay in works().
        # Never turn that replay into a subset projection or vice versa.
        if (
            len(batch) == 1
            or sum(len(item["text"]) for item in batch)
            > evidence_corpus.MAX_RECORD_CHARS
            or bound_hash(batch) == sealed_hash
            or any(bound_hash([item]) == sealed_hash for item in batch)
        ):
            for item in batch:
                units = analysis.works(run, state, plan, [item])
                yield item["id"], list(islice(units, MAX_WORKS_PER_ORIGINAL + 1))
            continue

        # works() validates the sealed plan, manifest and every material hash
        # once per batch. Its admission order can interleave multiple originals.
        grouped: dict[str, list[dict]] = defaultdict(list)
        for unit in analysis.works(run, state, plan, batch):
            group = grouped[unit["evidenceId"]]
            if len(group) <= MAX_WORKS_PER_ORIGINAL:
                group.append(unit)
        for item in batch:
            yield item["id"], grouped[item["id"]]


def _entries(run, state, snapshot, plan, originals, tables):
    from .agent_observation import _reviewed

    entries: list[dict[str, Any]] = []
    reasons = set(snapshot["coverage"]["reasons"])
    if plan is None:
        return entries, reasons
    versions = defaultdict(list)
    for link in m.ResearchEvidenceLink.objects.filter(evidenceId__in=originals):
        versions[link.evidenceId].append(link.versionId_id)
    bindings = {key: _material_ref(item, versions) for key, item in originals.items()}
    processed = {row.evidenceId for row in tables["processed"]}
    scopes: dict[tuple[str, str, str], dict[str, list[str]]] = defaultdict(
        lambda: {"support": [], "oppose": []}
    )
    work_keys = {}
    limited_originals = set()
    total_works = 0
    for evidence_id, units in _original_work(run, state, plan, originals):
        if len(units) > MAX_WORKS_PER_ORIGINAL:
            reasons.add("analysis_work_limit")
            limited_originals.add(evidence_id)
            continue
        total_works += len(units)
        if total_works > MAX_TOTAL_WORKS:
            raise ResearchError("WORKING_MEMORY_LIMIT", 413)
        for unit in units:
            if unit["key"] in processed:
                work_keys[unit["key"]] = (
                    evidence_id,
                    {"hypothesis": unit["hypothesis"], "market": unit["market"]},
                )
    findings = {}
    for row in tables["claims"]:
        try:
            claim = json.loads(row.data)
            ids = claim["evidenceIds"]
            if len(ids) != 1 or ids[0] not in originals:
                reasons.add("unavailable_claim_original")
                continue
            if ids[0] in limited_originals:
                continue
            observations, failures = _reviewed(
                [row], originals[ids[0]], plan, state, processed
            )
            if failures:
                reasons.add("technical_review_failures")
            for observation in observations:
                entry = _finding(row, claim, observation, bindings[ids[0]])
                entries.append(entry)
                findings[entry["observation_ref"]] = entry
                if entry["role"] in {"support", "oppose"}:
                    scope = (
                        entry["hypothesis_id"],
                        entry["language"],
                        analysis.region(entry["region"]),
                    )
                    scopes[scope][entry["role"]].append(entry["id"])
        except (ValueError, TypeError, KeyError, AttributeError, ResearchError):
            reasons.add("pending_or_invalid_reviews")
    for scope, roles in scopes.items():
        if roles["support"] and roles["oppose"]:
            entries.append(
                {
                    "id": "conflict:" + bound_hash(list(scope)),
                    "kind": "conflict",
                    "hypothesis_id": scope[0],
                    "language": scope[1],
                    "region": scope[2],
                    "status": "support_and_oppose_unresolved",
                    "support_refs": sorted(roles["support"])[:32],
                    "oppose_refs": sorted(roles["oppose"])[:32],
                    "support_count": len(roles["support"]),
                    "oppose_count": len(roles["oppose"]),
                    "references_truncated": any(
                        len(refs) > 32 for refs in roles.values()
                    ),
                    "authority": "coexisting_observations_not_resolved_verdict",
                }
            )
    registered_gaps = {row.gapKey: row for row in tables["gaps"]}
    for gap in approval.gaps(plan):
        row = registered_gaps.get(gap["id"])
        entries.append(
            {
                "id": "gap:" + (row.pk if row else gap["id"]),
                "kind": "gap",
                "hypothesis_id": gap["hypothesisId"],
                "language": gap["language"],
                "region": gap.get("region"),
                "gap_key": gap["id"],
                "gap_kind": gap["kind"],
                "status": "open"
                if row is not None and row.status == "open"
                else "unknown",
                "record_sha256": _row_hash(row, _TABLES["gaps"][1]) if row else None,
                "authority": "registered_gap_not_new_research_permission",
            }
        )
    for key in sorted(processed & work_keys.keys()):
        evidence_id, unit = work_keys[key]
        entries.append(
            {
                "id": "processed:" + key,
                "kind": "processed",
                "hypothesis_id": unit["hypothesis"]["id"],
                "language": unit["market"]["language"],
                "region": unit["market"].get("region"),
                "analysis_work_key": key,
                "original": bindings[evidence_id],
                "status": "analysis_committed",
                "authority": "work_done_not_verified_finding",
            }
        )
    tasks = {row.pk: row for row in tables["tasks"]}
    steps = {row.pk: row for row in tables["steps"]}
    attempts = {}
    for row in tables["steps"]:
        entry = _step(row, run, state, plan, snapshot["plan"], originals, tasks)
        if entry is not None:
            entries.append(entry)
            attempts[row.pk] = entry
    for row in tables["outcomes"]:
        try:
            event = json.loads(row.result)
            entry = attempts.get(event["step_id"])
            uncommitted = entry is None
            if entry is None and event.get("status") == "failed":
                failed_step = steps.get(event["step_id"])
                if failed_step is not None:
                    entry = _step(
                        failed_step,
                        run,
                        state,
                        plan,
                        snapshot["plan"],
                        originals,
                        tasks,
                        observed_failure=True,
                    )
            if (
                entry is None
                or row.requestHash != bound_hash(event)
                or row.key != event["event_id"]
                or event["protocol"] != "research-investigation-outcomes-v1"
                or event["run_id"] != run.pk
                or event["revision"] != state["revision"]
                or event["work_hash"] != entry["work_hash"]
                or event["logical_task_key"] != entry["logical_task_key"]
                or event["kind"] != entry["action"]
                or entry["status"] != "committed"
                and event["status"] != "failed"
                or event["plan_hash"] != bound_hash(plan)
                or event["corrections_hash"] != snapshot["correctionsHash"]
                or any(
                    bindings.get(item["evidence_id"]) != item
                    for item in event["materials"]
                )
                or any(
                    gain["observation_ref"] not in findings
                    or _gain_binding(findings[gain["observation_ref"]]) != gain
                    for gain in event["verified_observations"]
                )
                or any(
                    gain not in event["verified_observations"]
                    for gain in event["gains"]
                )
                or bool(event["verified_observations"])
                and (entry["action"] != "fidelity" or event["status"] != "completed")
            ):
                reasons.add(
                    "unrepresented_attempt"
                    if entry is None
                    else "invalid_outcome_receipt"
                )
                continue
            entry.update(
                {
                    "outcome": event["outcome"],
                    "gain_availability": event["coverage"],
                    "outcome_event_id": event["event_id"],
                    "outcome_sha256": row.requestHash,
                    "verified_observation_refs": [
                        item["observation_ref"]
                        for item in event["verified_observations"]
                    ],
                    "first_gain_keys": [gain["key"] for gain in event["gains"]],
                    "gain_attribution": "historical_receipt_not_new_gain",
                }
            )
            if uncommitted:
                entries.append(entry)
                attempts[event["step_id"]] = entry
        except (ValueError, TypeError, KeyError, AttributeError):
            reasons.add("invalid_outcome_receipt")
    if set(steps) - attempts.keys():
        reasons.add("unrepresented_attempt")
    return entries, reasons


def read_page(
    run,
    state,
    snapshot,
    *,
    kind="all",
    query="",
    hypothesis_id=None,
    cursor=None,
    limit=8,
    materials=None,
):
    """Read a deterministic page; cursors bind the exact snapshot and filters."""
    if (
        not isinstance(kind, str)
        or kind not in {"all", "finding", "conflict", "gap", "processed", "attempt"}
        or not isinstance(query, str)
        or len(query) > 160
        or type(limit) is not int
        or not 1 <= limit <= 8
        or hypothesis_id is not None
        and (not isinstance(hypothesis_id, str) or not 1 <= len(hypothesis_id) <= 160)
    ):
        raise ResearchError("WORKING_MEMORY_INVALID_QUERY", 400)
    plan, originals, tables = _hydrate(run, state, snapshot, materials=materials)
    if hypothesis_id is not None and hypothesis_id not in {
        item["id"] for item in (plan or {}).get("hypotheses", [])
    }:
        raise ResearchError("CONTEXT_REFERENCE_UNAVAILABLE", 404)
    entries, reasons = _entries(run, state, snapshot, plan, originals, tables)
    selected = [
        entry
        for entry in entries
        if (kind == "all" or entry["kind"] == kind)
        and (
            hypothesis_id is None
            or entry.get("hypothesis_id") == hypothesis_id
            or hypothesis_id in entry.get("hypothesis_ids", [])
        )
        and query.casefold() in stringify(entry).casefold()
    ]
    selected.sort(
        key=lambda entry: (
            {"conflict": 0, "finding": 1, "gap": 2, "attempt": 3, "processed": 4}[
                entry["kind"]
            ],
            0 if entry.get("role") == "oppose" else 1,
            entry["id"],
        )
    )
    query_hash = bound_hash([snapshot["memoryHash"], kind, query, hypothesis_id])
    offset = 0
    if cursor is not None:
        try:
            prefix, position = cursor.split(":")
            offset = int(position)
            if (
                prefix != query_hash
                or str(offset) != position
                or not 0 <= offset <= len(selected)
            ):
                raise ValueError()
        except (ValueError, TypeError, AttributeError):
            raise ResearchError("WORKING_MEMORY_INVALID_CURSOR", 400) from None
    page: list[dict[str, Any]] = []
    for entry in selected[offset : offset + limit]:
        if len(stringify([*page, entry]).encode("utf-8")) > MAX_PAGE_BYTES - 2048:
            if not page:
                raise ResearchError("WORKING_MEMORY_RESULT_LIMIT", 413)
            break
        page.append(entry)
    end = offset + len(page)
    result = {
        "protocol": PROTOCOL,
        "memory_hash": snapshot["memoryHash"],
        "entries": page,
        "next_cursor": f"{query_hash}:{end}" if end < len(selected) else None,
        "total_matches": len(selected),
        "coverage": "frozen_authorized_records",
        "complete": not bool(reasons),
        "limitations": sorted(reasons),
        "authority": "derived_memory_never_replaces_originals_or_approval",
    }
    # A revoke/change during reconstruction cannot release a formerly valid page.
    authorize(run, state, snapshot)
    return result
