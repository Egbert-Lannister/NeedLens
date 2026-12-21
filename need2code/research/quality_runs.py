"""Read-only research run exports and explicitly annotated, DB-bound scoring.

Exported JSON is a review artifact, never a capability or proof of execution.
Scoring re-reads current authority and persisted receipts before using labels.
"""

import json
from pathlib import Path
from typing import Annotated, Literal
from urllib.parse import urlsplit, urlunsplit

from django.db import transaction
from django.db.models import BinaryField, Count, Sum
from django.db.models.functions import Cast, Coalesce, Length
from pydantic import Field, ValidationError

from need2code.compat import iso_milliseconds
from need2code.core import models as m

from . import access, analysis, evaluation, recovery_contracts
from . import quality_eval as q
from .identity import bound_hash, stringify, text_hash
from .persistence import ResearchError
from .reads import evidence_data, owned_run

PROTOCOL = "research-quality-run-v1"
ANNOTATIONS = "research-quality-run-annotations-v1"
MAX_ROWS = 10000
MAX_BYTES = 32 * 1024 * 1024
Sha = Annotated[str, Field(pattern=r"^[0-9a-f]{64}$")]


class Mapping(q.Contract):
    observation_ref: q.Identifier
    observation_sha256: Sha
    fact_id: q.Identifier
    rationale: q.Text


class Annotations(q.Contract):
    protocol: Literal["research-quality-run-annotations-v1"]
    bundle_sha256: Sha
    reviewer_id: q.Identifier
    label_split: Literal["development", "holdout"]
    annotation_note: q.Text
    case: q.ResearchCase
    mappings: list[Mapping] = Field(max_length=64)


def _require(value, code="QUALITY_RUN_INVALID"):
    if not value:
        raise ResearchError(code, 409)


def _json(raw):
    try:
        return json.loads(raw)
    except (ValueError, TypeError):
        raise ResearchError("QUALITY_RUN_INVALID", 409) from None


def _text_paths(model, related=None, prefix=""):
    paths = [
        prefix + field.name
        for field in model._meta.concrete_fields
        if field.get_internal_type() in {"TextField", "CharField"}
    ]
    for name, nested in (related or {}).items():
        paths.extend(
            _text_paths(
                model._meta.get_field(name).related_model, nested, prefix + name + "__"
            )
        )
    return paths


class _ReadBudget:
    def __init__(self):
        self.remaining = MAX_BYTES
        self.rows = MAX_ROWS

    def check(self, query):
        # Sum byte lengths in SQLite before hydrating/decoding large JSON rows.
        # Related authority records use the same budget; no dependency is omitted.
        paths = _text_paths(query.model, query.query.select_related or {})
        sizes = query.aggregate(
            row_count=Count("pk"),
            **{
                f"size_{index}": Coalesce(Sum(Length(Cast(path, BinaryField()))), 0)
                for index, path in enumerate(paths)
            },
        )
        count = sizes.pop("row_count")
        self.rows -= count
        self.remaining -= sum(sizes.values())
        _require(self.rows >= 0 and self.remaining >= 0, "QUALITY_EXPORT_LIMIT")


def _rows(query, budget):
    budget.check(query)
    rows = list(query[: MAX_ROWS + 1])
    _require(len(rows) <= MAX_ROWS, "QUALITY_EXPORT_LIMIT")
    return rows


def _walk(value):
    pending = [value]
    while pending:
        item = pending.pop()
        if isinstance(item, dict):
            yield item
            pending.extend(item.values())
        elif isinstance(item, list):
            pending.extend(item)


def _historical_authority(owner, project, values, originals, budget):
    """Conservatively gate all retained run history, including rejected memory."""
    versions = set()
    referenced = set()
    for value in values:
        for node in _walk(value):
            _require(not node.get("purged"), "SOURCE_PURGED")
            if isinstance(node.get("versionId"), str):
                versions.add(node["versionId"])
            if isinstance(node.get("evidenceId"), str):
                referenced.add(node["evidenceId"])
            if isinstance(node.get("evidenceIds"), list):
                referenced.update(node["evidenceIds"])
            for key in ("candidates", "candidateVersions"):
                for candidate in (
                    node.get(key, []) if isinstance(node.get(key), list) else []
                ):
                    # Legacy memory applicability uses id instead of versionId.
                    if (
                        isinstance(candidate, dict)
                        and isinstance(candidate.get("id"), str)
                        and (key == "candidateVersions" or "contentHash" in candidate)
                    ):
                        versions.add(candidate["id"])
    by_id = {item["id"]: item for item in originals}
    _require(referenced <= by_id.keys(), "QUALITY_HISTORICAL_EVIDENCE_UNAVAILABLE")
    for item in originals:
        metadata = item.get("metadata") or {}
        _require(not item.get("purged"), "SOURCE_PURGED")
        _require(
            not any(metadata.get(key) is True for key in ("deleted", "excluded")),
            "QUALITY_HISTORICAL_EVIDENCE_UNAVAILABLE",
        )
    access.authorize_evidence(owner, project, originals, read_guard=budget.check)
    versions.update(
        m.ResearchEvidenceLink.objects.filter(evidenceId__in=by_id).values_list(
            "versionId_id", flat=True
        )
    )
    return (
        access.authorized_versions(owner, project, versions, read_guard=budget.check)
        if versions
        else {}
    )


def _safe_url(value):
    # Credentials can occur in userinfo and signed query parameters.
    try:
        parsed = urlsplit(value or "")
        if parsed.scheme not in ("https", "http"):
            return None
        return urlunsplit((parsed.scheme, parsed.hostname or "", parsed.path, "", ""))
    except ValueError:
        return None


def _material(item):
    return {
        "id": item["id"],
        "text": item.get("text", ""),
        "title": item.get("title"),
        "kind": item.get("kind"),
        "source_id": item.get("sourceId"),
        "source_url_without_credentials_or_query": _safe_url(item.get("url")),
        "source_url_sha256": q._hash(item.get("url")),
        "language": item.get("language"),
        "content_hash": item.get("contentHash"),
        "recorded_independent_key": item.get("independentKey"),
        "data_sha256": q._hash(item),
        "direct_feedback_recorded": item.get("kind") == "survey"
        or item.get("metadata", {}).get("directFeedbackVerified") is True,
    }


def _work_bindings(step_inputs):
    sessions = {
        key: value["work"]
        for key, value in step_inputs.items()
        if value.get("protocol") == "research-agent-session-v1"
        and isinstance(value.get("work"), dict)
    }
    works: dict[str, list[tuple[str, dict, dict]]] = {}
    for step_id, data in step_inputs.items():
        for node in _walk(data):
            if all(
                key in node
                for key in (
                    "logicalTaskKey",
                    "requestSha256",
                    "request",
                    "target",
                    "runId",
                    "revision",
                )
            ):
                domain = sessions.get(node.get("sessionId"), node)
                # A sealed tool turn carries the endpoint/model; its label is
                # frozen once in the owning runtime, not copied into each turn.
                if node.get("protocol") == "research-agent-turn-v1":
                    target = domain.get("agentRuntime", {}).get("modelTarget", {})
                    _require(
                        node.get("target")
                        == {key: target.get(key) for key in ("endpoint", "model")},
                        "QUALITY_SESSION_TARGET_CHANGED",
                    )
                    node = {**node, "targetLabel": target.get("label")}
                works.setdefault(node["logicalTaskKey"], []).append(
                    (step_id, node, domain)
                )
    return works


def _capability_trace(run, revision, steps, step_inputs):
    from .research_trace import collect

    return collect(run, revision, steps, step_inputs)


def _ledger(run, revision, works, budget):
    from . import (
        domain_response_repair,
        embedding_index,
        planning_repair,
        tool_turn_repair,
    )

    tool_parents = {}
    for entries in works.values():
        for _, _, domain in entries:
            if tool_turn_repair.enabled(domain):
                tool_parents[bound_hash(domain)] = domain
    for domain in tool_parents.values():
        budget.check(
            m.ResearchMemoryOperation.objects.filter(
                userId=run.projectId.userId_id, scope=tool_turn_repair.scope(domain)
            )
        )
        for correction in tool_turn_repair.frozen_calls(run, None, domain):
            works.setdefault(correction["logicalTaskKey"], []).append(
                (correction["stepId"], correction, domain)
            )

    # Correction requests are sealed separately from their original paid work.
    # Bind both physical-call streams to that same authorized domain step.
    for entries in list(works.values()):
        for step_id, work, domain in list(entries):
            if not planning_repair.enabled(work):
                continue
            budget.check(
                m.ResearchMemoryOperation.objects.filter(
                    userId=run.projectId.userId_id,
                    scope=planning_repair._scope(work),
                )
            )
            for correction in planning_repair.frozen_calls(run, None, work):
                works.setdefault(correction["logicalTaskKey"], []).append(
                    (step_id, correction, domain)
                )

    for entries in list(works.values()):
        for step_id, work, domain in list(entries):
            if not domain_response_repair.enabled(work):
                continue
            budget.check(
                m.ResearchMemoryOperation.objects.filter(
                    userId=run.projectId.userId_id,
                    scope=domain_response_repair.scope(work),
                )
            )
            for correction in domain_response_repair.frozen_calls(run, None, work):
                works.setdefault(correction["logicalTaskKey"], []).append(
                    (step_id, correction, domain)
                )

    budget.check(m.ResearchEmbeddingBatch.objects.filter(run=run, revision=revision))
    parent_hashes = {
        bound_hash(domain)
        for entries in works.values()
        for _, _, domain in entries
        if domain.get("protocol") == "python-foreground-v1"
    }
    for work in embedding_index.quality_bindings(run, revision):
        _require(work["workHash"] in parent_hashes, "QUALITY_EMBEDDING_PARENT_UNBOUND")
        works.setdefault(work["logicalTaskKey"], []).append(
            (work["stepId"], work, work)
        )
    usage = _rows(
        m.ResearchUsage.objects.filter(runId=run, revision=revision).order_by("id"),
        budget,
    )
    by_usage = {row.pk: row for row in usage}
    attached = set()
    attempts, proofs = [], []
    prefix = f"research-model:v1:{run.pk}:{revision}:"
    for row in _rows(
        m.ResearchMemoryOperation.objects.filter(
            userId=run.projectId.userId_id, scope__startswith=prefix
        ).order_by("scope", "key"),
        budget,
    ):
        value = recovery_contracts.attempt(row.result)
        _require(
            value.get("runId") == run.pk
            and value.get("revision") == revision
            and row.scope
            == f"{prefix}{value.get('logicalTaskKey')}:{value.get('ordinal')}"
            and row.key == str(value["physicalAttempt"])
            and row.requestHash
            == bound_hash(
                {
                    "requestSha256": value["requestSha256"],
                    "targetSha256": value["targetSha256"],
                    "purpose": value.get("purpose"),
                }
            ),
            "QUALITY_LEDGER_BINDING_INVALID",
        )
        used = by_usage.get(value.get("usageId"))
        source = value.get("purpose") == "source_page"
        embedding = value.get("purpose") in {"embedding_document", "embedding_query"}
        if value.get("usageId"):
            _require(
                used is not None
                and used.pk not in attached
                and used.purpose == value.get("purpose")
                and used.model.startswith("source/") == source,
                "QUALITY_USAGE_BINDING_INVALID",
            )
            attached.add(value["usageId"])
        matching = []
        for step_id, work, domain in works.get(value.get("logicalTaskKey"), []):
            if (
                work.get("runId") == run.pk
                and work.get("revision") == revision
                and work.get("ownerId") == run.projectId.userId_id
                and work.get("purpose") == value.get("purpose")
                and work["requestSha256"]
                == value["requestSha256"]
                == text_hash(stringify(work["request"]))
                and bound_hash(work["target"]) == value["targetSha256"]
            ):
                if used is not None and not source:
                    _require(
                        work.get("targetLabel") == used.model,
                        "QUALITY_USAGE_BINDING_INVALID",
                    )
                matching.append((step_id, domain))
        response = value.get("response")
        if response and not source and used is not None:
            observed = response.get("usage") or {}
            _require(
                isinstance(observed, dict)
                and all(
                    observed.get(key) == getattr(used, field)
                    for key, field in (
                        ("prompt_tokens", "inputTokens"),
                        ("completion_tokens", "outputTokens"),
                        ("total_tokens", "totalTokens"),
                    )
                ),
                "QUALITY_USAGE_BINDING_INVALID",
            )
        if (
            response
            and not source
            and not embedding
            and matching
            and used is not None
            and used.status == "success"
        ):
            for step_id, domain in matching:
                context = domain.get("context", {})
                try:
                    # The domain stores its validated value. Reuse the same
                    # normalizer (e.g. approved-task whitespace normalization),
                    # while retaining the exact raw response in the export.
                    raw = (
                        evaluation.validate(response["content"], context)
                        if context.get("protocol") == evaluation.PROTOCOL
                        else analysis.validate(response["content"], context)
                        if context.get("protocol") == analysis.PROTOCOL
                        else _json(response["content"])
                    )
                except (ResearchError, KeyError, TypeError, ValueError):
                    raw = None
                proofs.append(
                    {
                        "attempt_id": row.pk,
                        "step_id": step_id,
                        "context": context,
                        "work_bound": _domain_identity_valid(domain, run, revision),
                        "value": raw,
                        "finished_at": value.get("finishedAt"),
                    }
                )
        attempts.append(
            {
                "id": row.pk,
                "kind": "source" if source else "model",
                "logical_task_key": value.get("logicalTaskKey"),
                "ordinal": value.get("ordinal"),
                "physical_attempt": value["physicalAttempt"],
                "purpose": value.get("purpose"),
                "category": "embedding"
                if embedding
                else "source"
                if source
                else "chat",
                "status": value["status"],
                "unknown_outcome_possible": value.get("unknownOutcomePossible", False),
                "request_sha256": value["requestSha256"],
                "response_sha256": value.get("responseSha256"),
                "usage_id": value.get("usageId"),
                "bound_step_ids": sorted({item[0] for item in matching}),
                "started_at": value.get("startedAt"),
                "finished_at": value.get("finishedAt"),
                # Source responses may contain opaque connector metadata; only source
                # originals are exported. Model content is persisted research output.
                "raw_model_content": response.get("content")
                if response and not source and not embedding and matching
                else None,
                "raw_content_withheld": bool(
                    response and not source and (embedding or not matching)
                ),
                **(
                    {"native_reply_packet": response["nativeReply"]}
                    if response
                    and not source
                    and not embedding
                    and matching
                    and "nativeReply" in response
                    else {}
                ),
            }
        )
    rows = [
        {
            "id": row.pk,
            "kind": "source" if row.model.startswith("source/") else "model",
            "model": row.model,
            "purpose": row.purpose,
            "category": "embedding"
            if row.purpose in {"embedding_document", "embedding_query"}
            else "source"
            if row.model.startswith("source/")
            else "chat",
            "status": row.status,
            "input_tokens": row.inputTokens,
            "output_tokens": row.outputTokens,
            "duration_ms": row.durationMs,
            "estimated_cost_usd": row.estimatedCostUsd,
            "created_at": iso_milliseconds(row.createdAt),
            "bound_to_attempt": row.pk in attached,
        }
        for row in usage
    ]
    summaries = {}
    kinds = ["model", "source"]
    if any(item["category"] == "embedding" for item in attempts + rows):
        kinds.append("embedding")
    for kind in kinds:

        def matches(item, selected=kind):
            return (
                item["category"] == "embedding"
                if selected == "embedding"
                else item["kind"] == selected
            )

        records = [item for item in rows if matches(item)]
        pending = [item for item in attempts if matches(item) and not item["usage_id"]]
        totals = {}
        for field in (
            "input_tokens",
            "output_tokens",
            "duration_ms",
            "estimated_cost_usd",
        ):
            known = [item[field] for item in records if item[field] is not None]
            complete = not pending and len(known) == len(records)
            totals[field] = {
                "total": sum(known) if complete else None,
                "observed_subtotal": sum(known),
                "availability": "recorded" if complete else "unknown",
            }
        summaries[kind] = {
            "physical_attempts": sum(matches(item) for item in attempts),
            "recorded_calls": len(records),
            "unsettled_attempts": len(pending),
            "calls_lower_bound": len(records),
            "total_calls": len(records) if not pending else None,
            **totals,
        }
    return {"attempts": attempts, "usage_records": rows, "summary": summaries}, proofs


def _domain_identity_valid(work, run, revision):
    identity = work.get("identity", {})
    return (
        work.get("protocol") == "python-foreground-v1"
        and identity
        == {
            "protocol": work.get("protocol"),
            "runId": run.pk,
            "revision": revision,
            "stage": work.get("stage"),
            "round": identity.get("round"),
            "planVersion": identity.get("planVersion"),
            "input": work.get("context"),
        }
        and work.get("logicalTaskKey") == bound_hash(identity)
    )


def _proofs(value, proofs):
    """Match actual sealed evaluation/review payloads to bound persisted calls."""
    required = []
    for entry in value["reviews"]["scopes"]:
        for phase in ("draft", "review"):
            required.append(
                (
                    "evaluation",
                    entry["key"],
                    phase,
                    entry[phase],
                    {
                        "protocol": evaluation.PROTOCOL,
                        "inputs": value["inputSnapshot"],
                        "inputHash": value["inputHash"],
                        "scope": entry["scope"],
                        "draft": entry["draft"] if phase == "review" else None,
                    },
                )
            )
    for claim in value["inputSnapshot"]["claims"]:
        for phase, key in (
            ("semantic", "semanticReview"),
            ("fidelity", "quoteFidelity"),
        ):
            review = claim["data"].get(key, {})
            if review.get("status") in (
                "technical_failed",
                "blocked_by_semantic_failure",
            ):
                continue
            raw = {
                key: item
                for key, item in review.items()
                if key not in ("protocol", "inputHash", "reviewedAt")
            }
            required.append(("claim", claim["id"], phase, raw, review["inputHash"]))
    receipts, missing = [], []
    for kind, key, phase, raw, expected in required:
        matches = [
            p
            for p in proofs
            if p["work_bound"]
            and p["context"].get("phase") == phase
            and p["context"].get("key" if kind == "evaluation" else "claimId") == key
            and p["value"] == raw
            and (
                all(p["context"].get(field) == item for field, item in expected.items())
                if isinstance(expected, dict)
                else bound_hash(p["context"]) == expected
            )
        ]
        identity = {"kind": kind, "key": key, "phase": phase}
        if matches:
            receipts.append(
                {**identity, "attempt_ids": sorted({p["attempt_id"] for p in matches})}
            )
        else:
            missing.append(identity)
    return {
        "status": "database_receipts_verified"
        if required and not missing
        else "incomplete",
        "required": len(required),
        "matched": len(receipts),
        "missing": missing,
        "receipts": receipts,
        "limitation": "Database receipt integrity is verified; provider execution is not independently attested. Synthetic providers written through this database remain synthetic.",
    }


def read_run(owner_id, project_id, run_id, revision):
    """Read a bounded review snapshot under current, whole-history authority."""
    _require(type(revision) is int and revision > 0, "QUALITY_REVISION_INVALID")
    with transaction.atomic():
        budget = _ReadBudget()
        budget.check(
            m.ValidationRun.objects.filter(
                pk=run_id,
                projectId_id=project_id,
                projectId__userId_id=owner_id,
            )
        )
        run = owned_run(owner_id, project_id, run_id)
        run.projectId = m.Project.objects.only("id", "userId").get(pk=project_id)
        state = _json(run.researchState)
        _require(run.engineVersion == 3, "QUALITY_ENGINE_UNSUPPORTED")
        _require(not state.get("purged"), "SOURCE_PURGED")
        _require(
            type(state.get("revision")) is int and revision <= state["revision"],
            "QUALITY_REVISION_INVALID",
        )
        originals = [
            evidence_data(row)
            for row in _rows(
                m.ResearchEvidence.objects.filter(runId=run).order_by("id"), budget
            )
        ]
        steps = _rows(
            m.AgentStep.objects.filter(runId=run).order_by("sequence"), budget
        )
        step_inputs = {row.pk: _json(row.input) for row in steps}
        snapshots = _rows(
            m.ResearchSnapshot.objects.filter(runId=run).order_by("revision"), budget
        )
        evaluations = _rows(
            m.ResearchEvaluation.objects.filter(runId=run).order_by(
                "revision", "round"
            ),
            budget,
        )
        historical = [
            state,
            *step_inputs.values(),
            *[_json(row.evidence) for row in snapshots],
            *[_json(row.data) for row in evaluations],
        ]
        versions = _historical_authority(
            owner_id, project_id, historical, originals, budget
        )
        selected_materials = [
            evidence_data(row)
            for row in _rows(
                m.ResearchEvidence.objects.filter(
                    runId=run, revision=revision
                ).order_by("id"),
                budget,
            )
        ]
        plans = _rows(
            m.ResearchPlan.objects.filter(runId=run, revision=revision).order_by(
                "version"
            ),
            budget,
        )
        _require(
            plans or selected_materials or revision == state["revision"],
            "QUALITY_REVISION_INVALID",
        )
        selected_evaluations = [row for row in evaluations if row.revision == revision]
        current = selected_evaluations[-1] if selected_evaluations else None
        value = _json(current.data) if current else None
        if value:
            source = value.get("inputSnapshot", {})
            _require(
                source.get("runId") == run_id and source.get("revision") == revision,
                "QUALITY_EVALUATION_BINDING_INVALID",
            )
            _require(
                any(
                    row.approvedAt is not None and _json(row.data) == source.get("plan")
                    for row in plans
                ),
                "QUALITY_EVALUATION_BINDING_INVALID",
            )
            by_id = {item["id"]: item for item in selected_materials}
            _require(
                all(
                    item.get("id") in by_id and item == by_id[item["id"]]
                    for item in source.get("evidence", [])
                ),
                "QUALITY_EVALUATION_BINDING_INVALID",
            )
            evaluation.verify(
                value,
                source["plan"],
                source["evidence"],
                expected_admission=state.get("analysisAdmission")
                if revision == state["revision"]
                else None,
            )
        calls, proofs = _ledger(run, revision, _work_bindings(step_inputs), budget)
        observed: dict[str, dict] = {}
        if value:
            for scope in value["scopes"]:
                for item in scope["observations"]:
                    _require(
                        item["ref"] not in observed or observed[item["ref"]] == item
                    )
                    observed[item["ref"]] = item
        from .investigation_calibration import selected_profile
        from .investigation_outcomes import read_run_outcomes

        control = state.get("agentControl", {})
        payload = {
            "protocol": PROTOCOL,
            "run": {
                "id": run_id,
                "project_id": project_id,
                "owner_id": owner_id,
                "revision": revision,
                "current_revision": state["revision"],
                "status": run.status,
                "objective": run.objective,
                "approval_status": run.approvalStatus,
                "runtime": control.get("runtime", "bounded"),
                "strategy": control.get("strategy"),
                "cycle": control.get("cycle"),
                "policy_profile": selected_profile(state),
                "research_protocol": state.get("inquiryProtocol"),
                "capability_profiles": {
                    key: control.get(key)
                    for key in (
                        "retrievalProfile",
                        "planningProfile",
                        "collaborationProfile",
                        "contextProfile",
                    )
                }
                if state.get("inquiryProtocol")
                else None,
                "parallelism": control.get("parallelism", 1),
                "limits": control.get("limits"),
                "configuration_scope": "current_run_configuration; historical steps retain their own identities",
                "started_at": iso_milliseconds(run.startedAt)
                if run.startedAt
                else None,
            },
            "materials": [_material(item) for item in selected_materials],
            "authorized_versions": [
                {
                    "id": key,
                    "document_id": row.documentId_id,
                    "content_hash": row.contentHash,
                    "data_sha256": text_hash(row.data),
                }
                for key, row in sorted(versions.items())
            ],
            "plans": [
                {
                    "id": row.pk,
                    "version": row.version,
                    "data_sha256": text_hash(row.data),
                    "approved_at": iso_milliseconds(row.approvedAt)
                    if row.approvedAt
                    else None,
                }
                for row in plans
            ],
            "evaluation": {
                "id": current.pk,
                "round": current.round,
                "data": {
                    key: value[key]
                    for key in (
                        "protocol",
                        "sufficiency",
                        "opportunity",
                        "scopes",
                        "gaps",
                        "needsPublicEvidence",
                        "needsUserEvidence",
                        "technicalReviewFailures",
                    )
                },
                "data_sha256": text_hash(current.data),
            }
            if current and value
            else None,
            "raw_claims": value["inputSnapshot"]["claims"] if value else [],
            "snapshots": [
                {
                    "id": row.pk,
                    "revision": row.revision,
                    "report": row.report,
                    "report_sha256": text_hash(row.report),
                    "approved_at": iso_milliseconds(row.approvedAt)
                    if row.approvedAt
                    else None,
                }
                for row in snapshots
                if row.revision == revision
            ],
            "observations": [
                {"ref": key, "sha256": q._hash(item), "data": item}
                for key, item in sorted(observed.items())
            ],
            "steps": [
                {
                    "id": row.pk,
                    "sequence": row.sequence,
                    "stage": row.stage,
                    "tool": row.tool,
                    "status": row.status,
                    "revision": step_inputs[row.pk].get("revision"),
                    "cycle": step_inputs[row.pk].get("agentCycle"),
                    "policy_profile_hash": step_inputs[row.pk].get(
                        "agentPolicyProfileHash"
                    ),
                    "runtime": "tools"
                    if step_inputs[row.pk].get("agentRuntime")
                    else "bounded",
                    "input_sha256": text_hash(row.input),
                    "output_sha256": text_hash(row.output) if row.output else None,
                    "created_at": iso_milliseconds(row.createdAt),
                    "completed_at": iso_milliseconds(row.completedAt)
                    if row.completedAt
                    else None,
                }
                for row in steps
            ],
            "decisions": [
                {
                    "id": row.pk,
                    "decision": row.decision,
                    "rationale": row.rationale,
                    "requires_approval": row.requiresApproval,
                    "created_at": iso_milliseconds(row.createdAt),
                }
                for row in _rows(
                    m.AgentDecision.objects.filter(runId=run).order_by(
                        "createdAt", "id"
                    ),
                    budget,
                )
            ],
            "calls": calls,
            "capability_trace": _capability_trace(run, revision, steps, step_inputs),
            "investigation_outcomes": read_run_outcomes(
                run,
                {**state, "revision": revision},
                ledger_data=calls,
                read_guard=budget.check,
            ),
            "provenance": _proofs(value, proofs)
            if value
            else {"status": "not_measured", "reason": "No compiled evaluation"},
            "coverage": {
                "evaluation_available": value is not None,
                "selected_observations": len(observed),
                "materials": len(selected_materials),
                "history_scope": "all run history authorized; step and decision metadata include all revisions",
            },
        }
        # Bound the artifact without silently dropping old dependencies or outputs.
        _require(
            len(q._canonical(payload).encode("ascii")) <= MAX_BYTES,
            "QUALITY_EXPORT_LIMIT",
        )
        return {**payload, "bundle_sha256": q._hash(payload)}


def _write(output_dir, artifacts):
    output = Path(output_dir)
    if output.exists():
        raise FileExistsError("Quality output directory already exists")
    encoded = {
        name: json.dumps(value, ensure_ascii=True, indent=2, allow_nan=False) + "\n"
        for name, value in artifacts.items()
    }
    output.mkdir(parents=True)
    for name, value in encoded.items():
        (output / name).write_text(value, encoding="utf-8")


def export_run(owner_id, project_id, run_id, revision, output_dir):
    bundle = read_run(owner_id, project_id, run_id, revision)
    template = {
        "protocol": ANNOTATIONS,
        "bundle_sha256": bundle["bundle_sha256"],
        "reviewer_id": "",
        "label_split": "development",
        "annotation_note": "",
        "case": None,
        "mappings": [],
    }
    _write(
        output_dir,
        {
            "review-bundle.json": bundle,
            "annotation-template.json": template,
            "annotation-schema.json": Annotations.model_json_schema(),
        },
    )
    return {
        "protocol": PROTOCOL,
        "bundle_sha256": bundle["bundle_sha256"],
        "output_dir": str(Path(output_dir).resolve()),
        "quality_status": "not_measured",
        "coverage": bundle["coverage"],
        "provenance": bundle["provenance"],
    }


def export_outcomes(owner_id, project_id, run_id, revision, output_dir):
    """Export opaque action receipts even when their evidence is now revoked.

    Material/review content is never included. Active credit is independently
    rechecked; physical cost uses the existing exact-request ledger verifier.
    """
    from .investigation_outcomes import read_run_outcomes

    _require(type(revision) is int and revision > 0, "QUALITY_REVISION_INVALID")
    with transaction.atomic():
        budget = _ReadBudget()
        budget.check(
            m.ValidationRun.objects.filter(
                pk=run_id,
                projectId_id=project_id,
                projectId__userId_id=owner_id,
            )
        )
        run = owned_run(owner_id, project_id, run_id)
        run.projectId = m.Project.objects.only("id", "userId").get(pk=project_id)
        state = _json(run.researchState)
        _require(run.engineVersion == 3, "QUALITY_ENGINE_UNSUPPORTED")
        _require(
            type(state.get("revision")) is int and revision <= state["revision"],
            "QUALITY_REVISION_INVALID",
        )
        steps = _rows(m.AgentStep.objects.filter(runId=run), budget)
        calls, _ = _ledger(
            run,
            revision,
            _work_bindings({row.pk: _json(row.input) for row in steps}),
            budget,
        )
        payload = {
            "run_id": run_id,
            "project_id": project_id,
            "revision": revision,
            **read_run_outcomes(
                run,
                {**state, "revision": revision},
                ledger_data=calls,
                read_guard=budget.check,
            ),
            "revision_usage": calls["summary"],
        }
        _require(
            len(q._canonical(payload).encode("ascii")) <= MAX_BYTES,
            "QUALITY_EXPORT_LIMIT",
        )
    _write(output_dir, {"investigation-outcomes.json": payload})
    return payload


def _score_annotations(owner_id, project_id, run_id, revision, annotations_value):
    try:
        annotations = Annotations.model_validate(annotations_value)
    except ValidationError as error:
        raise q.QualityError("Invalid explicit run annotations") from error
    bundle = read_run(owner_id, project_id, run_id, revision)
    _require(
        annotations.bundle_sha256 == bundle["bundle_sha256"], "QUALITY_RUN_CHANGED"
    )
    _require(bundle["evaluation"] is not None, "QUALITY_EVALUATION_REQUIRED")
    _require(
        bundle["provenance"]["status"] == "database_receipts_verified",
        "QUALITY_MODEL_RECEIPTS_REQUIRED",
    )
    materials = {item["id"]: item for item in bundle["materials"]}
    # Labels may judge independence and truth, but cannot replace the originals.
    _require(
        {item.id for item in annotations.case.evidence} == materials.keys(),
        "QUALITY_ANNOTATION_COVERAGE",
    )
    _require(
        all(
            item.text == materials[item.id]["text"] and item.authorized
            for item in annotations.case.evidence
        ),
        "QUALITY_ANNOTATION_ORIGINAL_CHANGED",
    )
    facts = {item.id: item for item in annotations.case.facts}
    observations = {item["ref"]: item for item in bundle["observations"]}
    mappings = {item.observation_ref: item for item in annotations.mappings}
    _require(
        len(mappings) == len(annotations.mappings)
        and mappings.keys() <= observations.keys(),
        "QUALITY_MAPPING_INVALID",
    )
    findings, audit = [], []
    independent = set()
    for ref, item in observations.items():
        raw = item["data"]
        mapping = mappings.get(ref)
        if mapping:
            _require(
                mapping.observation_sha256 == item["sha256"]
                and mapping.fact_id in facts,
                "QUALITY_MAPPING_INVALID",
            )
        fact_id = mapping.fact_id if mapping else "unmapped:" + q._hash(ref)
        statement = facts[fact_id].statement if mapping else raw["statement"]
        citation = raw["citation"]
        findings.append(
            {
                "fact_id": fact_id,
                "statement": statement,
                "citations": [
                    {
                        "evidence_id": citation["evidenceId"],
                        "quote": citation["quote"],
                        "start": citation["start"],
                        "end": citation["end"],
                    }
                ],
            }
        )
        independent.update(raw.get("independentKeys", []))
        audit.append(
            {
                "observation_ref": ref,
                "original_sha256": item["sha256"],
                "original_statement": raw["statement"],
                "normalized_statement": statement,
                "fact_id": fact_id,
                "rationale": mapping.rationale if mapping else None,
            }
        )
    value = bundle["evaluation"]["data"]
    required_direct = [
        scope
        for scope in value["scopes"]
        if scope["hypothesis"]["requiresDirectFeedback"]
    ]
    # Reproduce only the explicit registered direct-feedback gate, not sample
    # sufficiency. If the run never made that judgment it remains unmeasured.
    direct = (
        all(
            any(
                materials[item["citation"]["evidenceId"]]["direct_feedback_recorded"]
                for item in scope["observations"]
            )
            for scope in required_direct
        )
        if required_direct
        else None
    )
    output = q.Output.model_validate(
        {
            "findings": findings,
            "verdict": value["opportunity"]
            if value["opportunity"] != "unknown"
            else "insufficient",
            "independent_source_count": len(independent),
            "direct_feedback_sufficient": direct,
        }
    )
    score = q.score_output(annotations.case, output)
    report = {
        "protocol": "research-quality-run-score-v1",
        "bundle_sha256": bundle["bundle_sha256"],
        "annotations_sha256": q._hash(annotations.model_dump()),
        "case_sha256": q._hash(annotations.case.model_dump()),
        "run": bundle["run"],
        "quality_status": "measured_on_annotated_case",
        "passed": score["meets_case_criteria"],
        "score": score,
        "normalized_output": output.model_dump(),
        "normalization_audit": audit,
        "reviewer_id": annotations.reviewer_id,
        "label_split": annotations.label_split,
        "annotation_note": annotations.annotation_note,
        "provenance": bundle["provenance"],
        "usage": bundle["calls"]["summary"],
        "investigation_outcomes": bundle["investigation_outcomes"],
        "coverage": bundle["coverage"],
        "direct_feedback_measurement": {
            "status": "registered_gate_measured" if required_direct else "not_measured",
            "required_scopes": len(required_direct),
            "basis": "Each explicitly registered direct-feedback scope must select a survey or a directFeedbackVerified original. This is the pipeline gate, not statistical sample sufficiency.",
        },
        "time_to_first_key_verification": {
            "status": "not_measured",
            "reason": "Critical fact labels were not registered before execution. Recorded first verified outcomes remain available separately; they do not establish the first key research finding.",
        },
        "limitations": [
            "Human fact mappings and labels are asserted by the named reviewer; this is not independent adjudication.",
            "Scoring covers the compiled report's selected observations, not arbitrary prose in raw responses or artifacts.",
            "An insufficient evidence sufficiency rating and an opportunity rating are different: opportunity is preserved even when sufficiency is insufficient.",
        ],
    }
    return report, bundle, annotations


def score_annotations(owner_id, project_id, run_id, revision, annotations_value):
    """Score explicit labels against fresh authorized DB receipts without files.

    Comparison callers must use this entry point rather than trusting saved
    score JSON. It has the same authority, exact-input and ledger requirements
    as the CLI, and performs no model or source calls.
    """
    report, _, _ = _score_annotations(
        owner_id, project_id, run_id, revision, annotations_value
    )
    return report


def score_run(owner_id, project_id, run_id, revision, annotations_path, output_dir):
    report, bundle, annotations = _score_annotations(
        owner_id, project_id, run_id, revision, q._read(annotations_path)
    )
    _write(
        output_dir,
        {
            "run-report.json": report,
            "review-bundle.json": bundle,
            "annotations.json": annotations.model_dump(),
        },
    )
    return report
