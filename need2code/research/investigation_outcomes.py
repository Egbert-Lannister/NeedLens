"""Content-free, immutable investigation receipts over committed domain work.

Receipts describe observed work, not evidence or execution authority. Findings
are credited to a whole original-material chain and replayed against current
permissions and review seals when read. Historical receipts are never relabeled
as newly executed work. The optional ledger projection must come from the
existing database-bound quality ledger reader, never an uploaded JSON report.
"""

import json
from collections import Counter
from itertools import islice

from django.db import connection
from django.db.models import BinaryField, Count, Sum
from django.db.models.functions import Cast, Coalesce, Length
from django.utils import timezone

from need2code.compat import iso_milliseconds
from need2code.core import models as m

from . import access, analysis, collection, investigation_cycle, session_store
from .identity import bound_hash, stringify
from .persistence import ResearchError
from .reads import evidence_data

PROTOCOL = "research-investigation-outcomes-v1"
MAX_ROWS = 2048
MAX_EVENTS = 2048
MAX_MATERIALS = 256
MAX_RECORD_BYTES = 1024 * 1024
MAX_READ_BYTES = 8 * 1024 * 1024
KINDS = {"collect_page", "analyze", "semantic", "fidelity"}
_LIMITED = object()


def _scope(run, state):
    return f"research-outcome:v1:{run.pk}:{state['revision']}"


def _rows(query, *, limit=MAX_ROWS, field=None, read_guard=None):
    if read_guard is not None:
        read_guard(query)
    else:
        fields = [
            item.name
            for item in query.model._meta.concrete_fields
            if item.get_internal_type() in {"TextField", "CharField"}
        ]
        sizes = query.aggregate(
            outcome_count=Count("pk"),
            **{
                f"size_{index}": Coalesce(Sum(Length(Cast(name, BinaryField()))), 0)
                for index, name in enumerate(fields)
            },
        )
        count = sizes.pop("outcome_count")
        if count > limit or sum(sizes.values()) > MAX_READ_BYTES:
            raise ResearchError("INVESTIGATION_OUTCOME_LIMIT", 413)
    if field:
        query = query.annotate(outcome_size=Length(field))
        if query.filter(outcome_size__gt=MAX_RECORD_BYTES).exists():
            raise ResearchError("INVESTIGATION_OUTCOME_LIMIT", 413)
    values = list(query[: limit + 1])
    if len(values) > limit:
        raise ResearchError("INVESTIGATION_OUTCOME_LIMIT", 413)
    return values


def _enabled(state, work):
    return (
        investigation_cycle.enabled(state)
        and work.get("context", {}).get("protocol")
        in {collection.PROTOCOL, analysis.PROTOCOL}
        and work.get("agentAction", {}).get("candidate", {}).get("kind") in KINDS
    )


def _material_binding(row, versions):
    item = evidence_data(row)
    return {
        "evidence_id": row.pk,
        "material_sha256": bound_hash(item),
        "content_sha256": row.contentHash,
        "independent_key_sha256": bound_hash(row.independentKey),
        "version_ids": sorted(versions.get(row.pk, [])),
    }


def _materials(run, state, ids=None, *, read_guard=None):
    query = m.ResearchEvidence.objects.filter(runId=run, revision=state["revision"])
    if ids is not None:
        query = query.filter(pk__in=ids)
    rows = _rows(
        query.order_by("id"),
        limit=MAX_MATERIALS,
        field="data",
        read_guard=read_guard,
    )
    versions: dict[str, list[str]] = {}
    for link in _rows(
        m.ResearchEvidenceLink.objects.filter(evidenceId__in=[row.pk for row in rows]),
        read_guard=read_guard,
    ):
        versions.setdefault(link.evidenceId, []).append(link.versionId_id)
    return {row.pk: (row, _material_binding(row, versions)) for row in rows}


def before_commit(run, state, work):
    """Capture collection's existing identities inside its business transaction."""
    if not _enabled(state, work):
        return None
    if not connection.in_atomic_block:
        raise ResearchError("INVESTIGATION_OUTCOME_REQUIRES_TRANSACTION", 500)
    if work["agentAction"]["candidate"]["kind"] != "collect_page":
        return {}
    try:
        return {key: binding for key, (_, binding) in _materials(run, state).items()}
    except ResearchError as error:
        if error.code != "INVESTIGATION_OUTCOME_LIMIT":
            raise
        return _LIMITED


def _related_steps(run, work, step_id):
    """Associate durable tool conversation turns without trusting their prose."""
    ids, keys = {step_id}, {work["logicalTaskKey"]}
    sessions = _rows(
        m.AgentStep.objects.filter(pk=session_store.session_id(work), runId=run),
        limit=1,
        field="input",
    )
    if not sessions:
        return sorted(ids), sorted(keys)
    session = sessions[0]
    header, saved = json.loads(session.input), json.loads(session.output)
    if header.get("work") != work or header.get("workHash") != bound_hash(work):
        raise ResearchError("INVESTIGATION_OUTCOME_WORK_CHANGED")
    ids.add(session.pk)
    refs = saved.get("turns", [])
    if not isinstance(refs, list) or len(refs) > session_store.MAX_TURNS:
        raise ResearchError("INVESTIGATION_OUTCOME_LIMIT", 413)
    for row in _rows(
        m.AgentStep.objects.filter(runId=run, pk__in=[ref["stepId"] for ref in refs]),
        field="input",
    ):
        value = json.loads(row.input)
        if (
            value.get("sessionId") != session.pk
            or value.get("workHash") != bound_hash(work)
            or value.get("runId") != run.pk
            or value.get("revision") != work["revision"]
        ):
            raise ResearchError("INVESTIGATION_OUTCOME_WORK_CHANGED")
        ids.add(row.pk)
        keys.add(value["logicalTaskKey"])
    return sorted(ids), sorted(keys)


def _verified(run, state, work, materials, *, read_guard=None):
    """Credit only the claim just completing fidelity, never unrelated old work."""
    from .agent_observation import _reviewed

    context = work["context"]
    if context.get("phase") != "fidelity":
        return []
    rows = _rows(
        m.ResearchClaimV3.objects.filter(
            pk=context["claimId"], runId=run.pk, revision=state["revision"]
        ),
        field="data",
        read_guard=read_guard,
    )
    if len(rows) != 1:
        return []
    claim = json.loads(rows[0].data)
    ids = claim.get("evidenceIds", [])
    if len(ids) != 1 or ids[0] not in materials:
        return []
    row, binding = materials[ids[0]]
    original = evidence_data(row)
    access.authorize_evidence(
        run.projectId.userId_id, run.projectId_id, [original], read_guard=read_guard
    )
    # The caller checks this frozen plan against the retained approved plan.
    plan = context["plan"]
    units = list(islice(analysis.works(run, state, plan, [original]), MAX_ROWS + 1))
    if len(units) > MAX_ROWS:
        raise ResearchError("INVESTIGATION_OUTCOME_LIMIT", 413)
    expected = {unit["key"] for unit in units}
    processed = {
        row.evidenceId
        for row in _rows(
            m.ResearchProcessedEvidenceV3.objects.filter(
                runId=run.pk, revision=state["revision"], evidenceId__in=expected
            ),
            read_guard=read_guard,
        )
    }
    if not expected or not expected <= processed:
        return []
    try:
        observations, _ = _reviewed(rows, original, plan, state, processed)
    except (ResearchError, KeyError, TypeError, ValueError):
        return []  # Failed/uncertain review never earns verified evidence.
    result = []
    for item in observations:
        scope = [
            item["hypothesisId"],
            item["language"],
            analysis.region(item["region"]),
        ]
        result.append(
            {
                "key": bound_hash(
                    [
                        scope,
                        binding["independent_key_sha256"],
                        binding["content_sha256"],
                        item["role"],
                    ]
                ),
                "observation_ref": item["ref"],
                "observation_sha256": bound_hash(item),
                "claim_id": item["claimId"],
                "role": item["role"],
                "scope": scope,
                "review_hash": item["reviewHash"],
                "semantic_input_hash": claim["semanticReview"]["inputHash"],
                "fidelity_input_hash": claim["quoteFidelity"]["inputHash"],
                "material": binding,
            }
        )
    return result


def _stored(run, state, *, read_guard=None):
    values = []
    for row in _rows(
        m.ResearchMemoryOperation.objects.filter(
            userId=run.projectId.userId_id, scope=_scope(run, state)
        ).order_by("createdAt", "id"),
        field="result",
        read_guard=read_guard,
    ):
        value = json.loads(row.result)
        if (
            value.get("protocol") != PROTOCOL
            or value.get("run_id") != run.pk
            or value.get("revision") != state["revision"]
            or row.requestHash != bound_hash(value)
            or value.get("event_id") != row.key
        ):
            raise ResearchError("INVESTIGATION_OUTCOME_CHANGED")
        values.append(value)
    return values


def record_commit(run, state, work, step_id, before, *, result=None, error_code=None):
    """Write once; an instrumentation limit must not revoke legal domain work."""
    if before is None or not _enabled(state, work):
        return
    if not connection.in_atomic_block:
        raise ResearchError("INVESTIGATION_OUTCOME_REQUIRES_TRANSACTION", 500)
    if m.ResearchMemoryOperation.objects.filter(
        userId=run.projectId.userId_id,
        scope=_scope(run, state),
        key=bound_hash([PROTOCOL, _scope(run, state), "event_limit"]),
    ).exists():
        return
    if before is _LIMITED:
        _store(run, state, _unmeasured(run, state, work, step_id, error_code))
        return
    try:
        _record_commit(
            run, state, work, step_id, before, result=result, error_code=error_code
        )
    except ResearchError as error:
        if error.code != "INVESTIGATION_OUTCOME_LIMIT":
            raise
        _store(run, state, _unmeasured(run, state, work, step_id, error_code))


def _unmeasured(run, state, work, step_id, error_code):
    candidate = work["agentAction"]["candidate"]
    return {
        "protocol": PROTOCOL,
        "event_id": bound_hash([PROTOCOL, bound_hash(work), "unmeasured", error_code]),
        "run_id": run.pk,
        "revision": state["revision"],
        "recorded_at": iso_milliseconds(timezone.now()),
        "step_id": step_id,
        "work_hash": bound_hash(work),
        "logical_task_key": work["logicalTaskKey"],
        "execution_step_ids": [step_id],
        "execution_work_keys": [work["logicalTaskKey"]],
        "candidate_id": candidate["id"],
        "target_gap_ids": candidate["gap_ids"],
        "kind": candidate["kind"],
        "status": "failed" if error_code else "completed",
        "outcome": "unmeasured",
        "coverage": "limit_exceeded",
        "error_code": error_code,
        "failure_scope": "batch_not_committed"
        if error_code and work.get("delegation")
        else "action"
        if error_code
        else None,
        "source_status": None,
        "plan_hash": None,
        "corrections_hash": None,
        "batch_id": work.get("delegation", {}).get("batchId"),
        "parent_step_id": work.get("delegation", {}).get("parentStepId"),
        "materials": [],
        "new_materials": None,
        "changed_materials": None,
        "material_delta_basis": "not_measured",
        "gains": [],
        "verified_observations": [],
        "chains": [],
    }


def _store(run, state, value):
    scope = _scope(run, state)
    query = m.ResearchMemoryOperation.objects.filter(
        userId=run.projectId.userId_id, scope=scope
    )
    if query.filter(key=value["event_id"]).exists():
        return
    if query.count() >= MAX_EVENTS - 1:
        # Reserve one bounded marker for the rest of this revision. The marker
        # does not claim how many additional actions or gains were omitted.
        value = {
            **value,
            "event_id": bound_hash([PROTOCOL, scope, "event_limit"]),
            "coverage": "event_limit_exceeded",
            "outcome": "unmeasured",
            "materials": [],
            "gains": [],
            "verified_observations": [],
            "chains": [],
            "new_materials": None,
            "changed_materials": None,
        }
        if query.filter(key=value["event_id"]).exists():
            return
    m.ResearchMemoryOperation.objects.create(
        userId=run.projectId.userId_id,
        scope=scope,
        key=value["event_id"],
        requestHash=bound_hash(value),
        result=stringify(value),
    )


def _record_commit(run, state, work, step_id, before, *, result=None, error_code=None):
    candidate = work["agentAction"]["candidate"]
    kind = candidate["kind"]
    context = work["context"]
    ids = None
    if kind != "collect_page":
        originals = (
            [context["material"]]
            if context.get("phase") == "analysis"
            else context.get("materials", [])
        )
        ids = [item["id"] for item in originals]
    current = _materials(run, state, ids)
    changed = [
        key for key, (_, binding) in current.items() if before.get(key) != binding
    ]
    if kind == "collect_page":
        # Unchanged originals are still causal inputs of a duplicate source page.
        # Match the validated original identity, never arbitrary response IDs.
        from need2code.sources.language import annotate

        from .evidence import identity

        dedupes = {
            identity(annotate(item))["dedupeKey"]
            for item in (result or {}).get("evidence", [])
            if item.get("text", "").strip()
        }
        candidate_urls = {
            item["url"]
            for item in (result or {}).get("candidates", [])
            if item.get("snippet")
        }
        selected = {
            key: item
            for key, item in current.items()
            if item[0].dedupeKey in dedupes
            or item[0].kind == "search_snippet"
            and item[0].url in candidate_urls
        }
    else:
        selected = current
    prior = _stored(run, state)
    seen = {gain["key"] for event in prior for gain in event["gains"]}
    gains = []
    verified = _verified(run, state, work, selected) if error_code is None else []
    if error_code is None:
        for gain in verified:
            if gain["key"] not in seen:
                seen.add(gain["key"])
                gains.append(gain)
    bindings = [item[1] for item in selected.values()]
    source_failure = kind == "collect_page" and (result or {}).get("status") not in (
        None,
        "available",
        "partial",
        "empty",
    )
    status = "failed" if error_code or source_failure else "completed"
    execution_steps, execution_keys = _related_steps(run, work, step_id)
    # Failure is an observation of this frozen execution, not a new retry grant.
    # Retain multiple failures when an explicit resume made another call.
    attempts = list(
        m.ResearchMemoryOperation.objects.filter(
            userId=run.projectId.userId_id,
            scope__in=[
                f"research-model:v1:{run.pk}:{state['revision']}:{key}:0"
                for key in execution_keys
            ],
        )
        .order_by("id")
        .values_list("id", flat=True)
    )
    event_id = bound_hash(
        [PROTOCOL, bound_hash(work), status, error_code, attempts if error_code else []]
    )
    chains = []
    for gain in gains:
        matching = [
            event
            for event in prior
            if event["status"] == "completed"
            and any(
                binding["evidence_id"] == gain["material"]["evidence_id"]
                and binding["content_sha256"] == gain["material"]["content_sha256"]
                for binding in event["materials"]
            )
        ]
        chains.append(
            {
                "gain_key": gain["key"],
                "event_ids": [event["event_id"] for event in matching] + [event_id],
                "attribution": "shared_original_chain",
                "collection_recorded": any(
                    event["kind"] == "collect_page" for event in matching
                ),
                "historical_snapshot_event_ids": [
                    event["event_id"]
                    for event in matching
                    if gain["material"] not in event["materials"]
                ],
                "exclusive_causality_established": False,
            }
        )
    new_materials = (
        len([key for key in selected if key not in before])
        if kind == "collect_page"
        else 0
    )
    changed_materials = (
        len([key for key in selected if key in before and key in changed])
        if kind == "collect_page"
        else 0
    )
    outcome = (
        "failed"
        if status == "failed"
        else "verified_gain"
        if gains
        else "pending_verification"
        if kind == "semantic"
        or kind == "analyze"
        and (result or {}).get("claims")
        or new_materials
        or changed_materials
        else "duplicate_material"
        if kind == "collect_page" and selected
        else "no_new_verified_evidence"
    )
    plan = json.loads(collection.plan_row(run, state).data)
    value = {
        "protocol": PROTOCOL,
        "event_id": event_id,
        "run_id": run.pk,
        "revision": state["revision"],
        "recorded_at": iso_milliseconds(timezone.now()),
        "step_id": step_id,
        "work_hash": bound_hash(work),
        "logical_task_key": work["logicalTaskKey"],
        "execution_step_ids": execution_steps,
        "execution_work_keys": execution_keys,
        "candidate_id": candidate["id"],
        "target_gap_ids": candidate["gap_ids"],
        "kind": kind,
        "status": status,
        "outcome": outcome,
        "coverage": "recorded",
        "error_code": error_code,
        "failure_scope": "batch_not_committed"
        if error_code and work.get("delegation")
        else "action"
        if error_code
        else None,
        "source_status": (result or {}).get("status")
        if kind == "collect_page"
        else None,
        "plan_hash": bound_hash(plan),
        "corrections_hash": bound_hash(state.get("corrections", [])),
        "batch_id": work.get("delegation", {}).get("batchId"),
        "parent_step_id": work.get("delegation", {}).get("parentStepId"),
        "materials": bindings,
        "new_materials": new_materials,
        "changed_materials": changed_materials,
        "material_delta_basis": "batch_start_shared"
        if work.get("delegation")
        else "action_start",
        "gains": gains,
        "verified_observations": verified,
        "chains": chains,
    }
    existing = next((event for event in prior if event["event_id"] == event_id), None)
    if existing is not None:
        return  # Immutable receipt and timestamp survive response replay.
    if len(stringify(value).encode("utf-8")) > MAX_RECORD_BYTES:
        raise ResearchError("INVESTIGATION_OUTCOME_LIMIT", 413)
    _store(run, state, value)


def _cost(events, ledger_data):
    if ledger_data is None:
        return {
            "availability": "not_bound",
            "physical_attempts": None,
            "attempt_ids": [],
        }
    step_ids = {key for event in events for key in event["execution_step_ids"]}
    keys = {key for event in events for key in event["execution_work_keys"]}
    attempts = [
        item
        for item in ledger_data["attempts"]
        if step_ids.intersection(item["bound_step_ids"])
        or item["logical_task_key"] in keys
        and item["bound_step_ids"]
    ]
    bound_steps = {key for item in attempts for key in item["bound_step_ids"]}
    unbound_attempts = [
        item["id"]
        for item in ledger_data["attempts"]
        if item["logical_task_key"] in keys and not item["bound_step_ids"]
    ]
    missing_events = [
        event["event_id"]
        for event in events
        if not bound_steps.intersection(event["execution_step_ids"])
    ]
    complete = (
        not missing_events
        and not unbound_attempts
        and all(event["coverage"] == "recorded" for event in events)
    )
    usage_ids = {item["usage_id"] for item in attempts if item["usage_id"]}
    usage = [item for item in ledger_data["usage_records"] if item["id"] in usage_ids]
    result = {
        "availability": "database_bound" if complete else "partial_binding",
        "physical_attempts": len(attempts) if complete else None,
        "physical_attempts_lower_bound": len(attempts),
        "unbound_event_ids": missing_events,
        "unbound_attempt_ids": unbound_attempts,
        "model_attempts": sum(item["kind"] == "model" for item in attempts)
        if complete
        else None,
        "source_attempts": sum(item["kind"] == "source" for item in attempts)
        if complete
        else None,
        "attempt_ids": sorted(item["id"] for item in attempts),
        "unsettled_attempts": sum(not item["usage_id"] for item in attempts),
        "includes_coordinator_overhead": False,
    }
    for field in ("input_tokens", "output_tokens", "duration_ms", "estimated_cost_usd"):
        known = [item[field] for item in usage if item[field] is not None]
        result[field] = {
            "total": sum(known) if complete and len(known) == len(attempts) else None,
            "observed_subtotal": sum(known) if known else None,
            "measured_records": len(known),
        }
    return result


def read_run_outcomes(run, state, *, ledger_data=None, read_guard=None):
    """Read opaque receipts and revalidate current source/review authority.

    The caller must have selected an owner-scoped run. ``state['revision']`` may
    select a retained historical revision. Missing records are not backfilled.
    No source text or review prose is returned, including after revocation.
    """
    events = _stored(run, state, read_guard=read_guard)
    if not events:
        return {
            "protocol": PROTOCOL,
            "coverage": "not_recorded",
            "gain_unit": "first_verified_original_scope_role",
            "criticality": "requires_independent_human_labels",
            "events": [],
            "summary": {
                "events": 0,
                "invalidated_events": 0,
                "active_gains_by_role": {},
                "gains_availability": "not_recorded",
                "active_gains_total": None,
            },
            "first_current_verified_event": None,
            "recorded_action_cost": {
                **_cost([], None),
                "availability": "not_recorded",
            },
        }
    ids = {binding["evidence_id"] for event in events for binding in event["materials"]}
    materials = _materials(run, state, ids, read_guard=read_guard) if ids else {}
    valid_materials = {}
    for key, (row, binding) in materials.items():
        original = evidence_data(row)
        try:
            if original.get("purged") or any(
                original.get("metadata", {}).get(flag) is True
                for flag in ("deleted", "excluded", "superseded")
            ):
                continue
            access.authorize_evidence(
                run.projectId.userId_id,
                run.projectId_id,
                [original],
                read_guard=read_guard,
            )
            if binding["version_ids"]:
                access.authorized_versions(
                    run.projectId.userId_id,
                    run.projectId_id,
                    binding["version_ids"],
                    read_guard=read_guard,
                )
        except ResearchError as error:
            if error.code not in {
                "MEMORY_ACCESS_REVOKED",
                "NOT_FOUND",
                "SOURCE_PURGED",
                "CORRUPT_EVIDENCE",
            }:
                raise
            continue
        valid_materials[key] = binding
    steps = {
        row.pk: row
        for row in _rows(
            m.AgentStep.objects.filter(
                runId=run, pk__in=[event["step_id"] for event in events]
            ),
            field="input",
            read_guard=read_guard,
        )
    }
    plan_rows = _rows(
        m.ResearchPlan.objects.filter(
            runId=run, revision=state["revision"], approvedAt__isnull=False
        ),
        field="data",
        read_guard=read_guard,
    )
    plans = {bound_hash(json.loads(row.data)) for row in plan_rows}
    projected = []
    for event in events:
        step = steps.get(event["step_id"])
        work = json.loads(step.input) if step else {}
        valid = (
            not state.get("purged")
            and event["plan_hash"] in plans
            and event["corrections_hash"] == bound_hash(state.get("corrections", []))
            and bound_hash(work) == event["work_hash"]
            and all(
                valid_materials.get(item["evidence_id"]) == item
                for item in event["materials"]
            )
        )
        active, verified = [], []
        if valid and event["verified_observations"]:
            current_gains = _verified(
                run, state, work, materials, read_guard=read_guard
            )
            active = [gain for gain in event["gains"] if gain in current_gains]
            verified = [
                gain for gain in event["verified_observations"] if gain in current_gains
            ]
            valid = len(verified) == len(event["verified_observations"])
        projected.append(
            {
                **event,
                "validity": "unmeasured"
                if event["coverage"] != "recorded"
                else "current"
                if valid
                else "invalidated",
                "active_gains": active if valid else [],
                "active_verified_observations": verified if valid else [],
                "cost": _cost([event], ledger_data),
            }
        )
    by_id = {event["event_id"]: event for event in projected}
    for event in projected:
        event["chains"] = [
            {
                **chain,
                "cost": _cost(
                    [by_id[key] for key in chain["event_ids"] if key in by_id],
                    ledger_data,
                ),
            }
            for chain in event["chains"]
        ]
    first = next((event for event in projected if event["active_gains"]), None)
    partial = any(event["coverage"] != "recorded" for event in projected)
    counts = dict(
        Counter(gain["role"] for event in projected for gain in event["active_gains"])
    )
    return {
        "protocol": PROTOCOL,
        "coverage": "partial_recording" if partial else "recorded_cycle_commits",
        "gain_unit": "first_verified_original_scope_role",
        "criticality": "requires_independent_human_labels",
        "events": projected,
        "summary": {
            "events": len(projected),
            "invalidated_events": sum(
                event["validity"] == "invalidated" for event in projected
            ),
            "active_gains_by_role": None if partial else counts,
            "observed_active_gains_by_role": counts,
            "gains_availability": "partial" if partial else "recorded",
            "active_gains_total": None if partial else sum(counts.values()),
        },
        "first_current_verified_event": {
            "event_id": first["event_id"],
            "recorded_at": first["recorded_at"],
            "observation_refs": [
                gain["observation_ref"] for gain in first["active_gains"]
            ],
        }
        if first
        else None,
        "recorded_action_cost": _cost(projected, ledger_data),
    }
