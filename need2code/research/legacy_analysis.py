"""Foreground execution of original v3 claim extraction and provenance commits."""

import json
import sys
from types import ModuleType

from django.utils import timezone

from need2code.core.models import (
    AgentStep,
    ResearchClaimV3,
    ResearchEvidence,
    ResearchProcessedEvidenceV3,
)

from . import (
    collection,
    legacy_execution,
    legacy_inflight,
    legacy_materials,
    legacy_planning,
    model_client,
)
from .access import authorize_evidence
from .identity import bound_hash, stringify, text_hash
from .legacy_bound import (
    analysis_scope,
    claims_model,
    experiment_model,
    fidelity_model,
    review_sequence,
    semantic_model,
)
from .persistence import ResearchError

PROTOCOL = "python-executor-legacy-analysis-v1"
MARKER = "pythonLegacyAnalysisWork"
NODE = "analyzing"
MAX_ORDINALS = 2


def sequence(work):
    if work.get("kind") in ("semantic_review", "quote_fidelity"):
        model = semantic_model if work["kind"] == "semantic_review" else fidelity_model
        return (
            yield from review_sequence.sequence(
                work, model, "research_v3_" + work["kind"]
            )
        )
    return (yield from claims_model.sequence(work))


def contract(run, state):
    legacy_planning.protocol_contract(run, state)
    if run.currentStage != "analyzing" or state.get("snapshotId"):
        raise ResearchError("LEGACY_ANALYSIS_CHECKPOINT_CHANGED")


def inputs(run, state):
    plan_row = collection.plan_row(run, state)
    plan = json.loads(plan_row.data)
    rows = sorted(
        ResearchEvidence.objects.filter(runId=run, revision=state["revision"]),
        key=lambda row: (
            int(row.createdAt.timestamp() * 1000),
            row.pk.encode("utf-16-be", "surrogatepass"),
        ),
    )
    materials = [
        item
        for item in legacy_materials.read_rows(rows)
        if not analysis_scope.excluded(item)
    ]
    authorize_evidence(run.projectId.userId_id, run.projectId_id, materials)
    claim_rows = sorted(
        ResearchClaimV3.objects.filter(runId=run.pk, revision=state["revision"]),
        key=lambda row: (
            int(row.createdAt.timestamp() * 1000),
            row.pk.encode("utf-16-be", "surrogatepass"),
        ),
    )
    claims = [
        {**json.loads(row.data), "id": row.pk}
        for row in claim_rows
        if claims_model.current_identity(json.loads(row.data))
    ]
    processed = sorted(
        ResearchProcessedEvidenceV3.objects.filter(
            runId=run.pk, revision=state["revision"]
        ).values_list("evidenceId", flat=True)
    )
    context = {
        "userId": run.projectId.userId_id,
        "runId": run.pk,
        "revision": state["revision"],
        "plan": plan,
        "evidence": materials,
        "processedKeys": processed,
        **(
            {"inflightWork": state["inflightWork"]} if state.get("inflightWork") else {}
        ),
        **({"corrections": state["corrections"]} if "corrections" in state else {}),
        **(
            {"hypothesisIds": state["dirtyHypothesisIds"]}
            if "dirtyHypothesisIds" in state
            else {}
        ),
        **(
            {"scopeBatchPolicy": state["scopeBatchPolicy"]}
            if "scopeBatchPolicy" in state
            else {}
        ),
    }
    boundary = bound_hash(
        {
            "planId": plan_row.pk,
            "planText": plan_row.data,
            "evidence": [
                [
                    row.pk,
                    row.data,
                    row.hypothesisIds,
                    row.contentHash,
                    row.independentKey,
                ]
                for row in rows
            ],
            "claims": [[row.pk, row.data] for row in claim_rows],
            "processedKeys": processed,
            "corrections": state.get("corrections"),
            **(
                {"inflightWork": state["inflightWork"]}
                if state.get("inflightWork")
                else {}
            ),
            "dirtyHypothesisIds": state.get("dirtyHypothesisIds"),
        }
    )
    return context, claims, rows, boundary


def build(run, state):
    context, claims, _, boundary = inputs(run, state)
    legacy_inflight.context(run, state, context, claims)
    works = analysis_scope.select(context)
    model_context = None
    model: ModuleType = claims_model
    kind, review_input = "analysis", None
    if works:
        chunks = analysis_scope.prepare_chunks(works, state.get("scopeBatchPolicy"))
        keys = {work["hypothesisId"] for work in works}
        plan = context["plan"]
        scoped = {
            **plan,
            "hypotheses": [h for h in plan["hypotheses"] if h["id"] in keys],
            "markets": [
                m
                for m in plan["markets"]
                if m["language"] == works[0]["language"]
                and m.get("region", "") == works[0].get("region", "")
            ],
        }
        previous = [
            claim
            for claim in claims_model.eligible_prior(plan, context["evidence"], claims)
            if claim["hypothesisId"] in keys
            and claim["language"] == works[0]["language"]
            and claim.get("region", "") == works[0].get("region", "")
        ]
        corrections = [
            c
            for c in state.get("corrections", [])
            if c.get("hypothesisId") in keys
            and (
                not c.get("evidenceId")
                or any(w["chunk"]["evidenceId"] == c["evidenceId"] for w in works)
            )
        ]
        model_context = claims_model.context(
            scoped,
            chunks,
            previous,
            corrections,
            state.get("textPolicy"),
            state.get("scopeBatchPolicy"),
        )
    elif claims:
        review_input = {
            "plan": context["plan"],
            "evidence": context["evidence"],
            "claims": claims,
            "corrections": state.get("corrections", []),
            "reviewScope": {"runId": run.pk, "revision": state["revision"]},
            **(
                {"inflightWork": state["inflightWork"]}
                if state.get("inflightWork")
                else {}
            ),
            **experiment_model.project(
                state, "audiencePolicy textPolicy reviewFailurePolicy scopeBatchPolicy"
            ),
        }
        model, kind = semantic_model, "semantic_review"
        model_context = model.context(review_input)
        if model_context is None:
            model, kind = fidelity_model, "quote_fidelity"
            model_context = model.context(review_input)
        if model_context is None:
            model, kind, review_input = claims_model, "analysis", None
    target = (
        model_client.configured_target(run.projectId.userId_id)
        if model_context
        else None
    )
    work = {
        "protocol": PROTOCOL,
        "kind": kind,
        "ownerId": run.projectId.userId_id,
        "runId": run.pk,
        "revision": state["revision"],
        "inputHash": boundary,
        "workKeys": [w["key"] for w in works],
        "context": model_context,
        **({"reviewInput": review_input} if review_input else {}),
        "policy": state.get("textPolicy"),
        "logicalTaskKey": experiment_model.artifact_task_key(
            state,
            kind,
            [w["key"] for w in works]
            if kind == "analysis"
            else [
                [
                    u["claim"]["id"],
                    u["citationIndex"],
                    fidelity_model.binding(u)["fingerprint"]
                    if kind == "quote_fidelity"
                    else u["fingerprint"],
                ]
                for u in (model_context or {})["batch"]
            ],
        ),
        "request": model.request(target.model, model_context) if target else None,
        "target": {"endpoint": target.endpoint, "model": target.model}
        if target
        else None,
        "targetLabel": target.label if target else None,
    }
    legacy_inflight.mapping(run, state, work)
    return work, target


def prepare(run, state):
    contract(run, state)
    work, target = build(run, state)
    sources = []
    for step in AgentStep.objects.filter(
        runId=run, stage="analyzing", status__in=("running", "failed", "interrupted")
    ):
        original = json.loads(step.input or "{}")
        if (
            original.get("revision") == state["revision"]
            and original.get("round") == state["round"]
        ):
            sources.append(step)
    if len(sources) > 1:
        raise ResearchError("LEGACY_ANALYSIS_STEP_AMBIGUOUS")
    work["sourceStepId"] = sources[0].pk if sources else None
    work["sourceStepInputHash"] = text_hash(sources[0].input) if sources else None
    return work, target


def authorize(run, state, work):
    contract(run, state)
    rebuilt, target = build(run, state)
    if any(
        bound_hash(work.get(key)) != bound_hash(value) for key, value in rebuilt.items()
    ):
        raise ResearchError("FROZEN_ANALYSIS_CONTEXT_CHANGED")
    if work.get("sourceStepId"):
        step = AgentStep.objects.filter(
            pk=work["sourceStepId"], runId=run, stage="analyzing"
        ).first()
        if step is None or text_hash(step.input) != work["sourceStepInputHash"]:
            raise ResearchError("LEGACY_ANALYSIS_STEP_CHANGED")
    return target


def commit(run, state, work, claims):
    if work.get("kind") in ("semantic_review", "quote_fidelity"):
        from need2code.compat import iso_milliseconds

        model = semantic_model if work["kind"] == "semantic_review" else fidelity_model
        if "terminalFailure" in claims:
            updated = review_sequence.bind_failure(
                work["reviewInput"],
                work["context"],
                claims["terminalFailure"],
                iso_milliseconds(timezone.now()),
                work["kind"] == "quote_fidelity",
            )
        else:
            updated = model.bind(
                work["reviewInput"],
                work["context"],
                claims,
                work["target"]["model"],
                iso_milliseconds(timezone.now()),
            )
        for before, after in zip(work["reviewInput"]["claims"], updated, strict=True):
            if stringify(before) != stringify(after):
                changed = ResearchClaimV3.objects.filter(
                    pk=before["id"], runId=run.pk, revision=state["revision"]
                ).update(data=stringify(after))
                if changed != 1:
                    raise ResearchError("FROZEN_ANALYSIS_CONTEXT_CHANGED")
    elif not work["workKeys"]:
        run.currentStage = "evaluating"
    else:
        context, previous, rows, _ = inputs(run, state)
        works = analysis_scope.select(context)
        if [w["key"] for w in works] != work["workKeys"]:
            raise ResearchError("FROZEN_ANALYSIS_CONTEXT_CHANGED")
        originals = {item["id"]: item for item in context["evidence"]}
        used = {w["chunk"]["evidenceId"] for w in works}
        for row in rows:
            if row.pk in used:
                registered = analysis_scope.register(originals[row.pk], works, claims)
                row.data = stringify(
                    {**json.loads(row.data), "metadata": registered["metadata"]}
                )
                row.hypothesisIds = stringify(registered["hypothesisIds"])
                row.save(update_fields=["data", "hypothesisIds"])
        eligible = {
            claim["storageKey"]: claim
            for claim in claims_model.eligible_prior(
                context["plan"], context["evidence"], previous
            )
        }
        for incoming in claims:
            key = claims_model.storage_key(incoming)
            merged = claims_model.merge(eligible.get(key), incoming)
            eligible[key] = merged
            ResearchClaimV3.objects.update_or_create(
                runId=run.pk,
                revision=state["revision"],
                hypothesisId=merged["hypothesisId"],
                language=merged["language"],
                semanticKey=key,
                defaults={
                    "region": merged.get("region"),
                    "statement": merged["statement"],
                    "data": stringify(merged),
                },
            )
        for selected in works:
            ResearchProcessedEvidenceV3.objects.create(
                runId=run.pk, revision=state["revision"], evidenceId=selected["key"]
            )
    if work.get("sourceStepId"):
        AgentStep.objects.filter(pk=work["sourceStepId"], runId=run).update(
            status="recovered", completedAt=timezone.now()
        )
    legacy_inflight.complete(run, state, work)


def command(owner, project, run_id, body, action):
    if action not in ("advance", "resume"):
        raise ResearchError("INVALID_ACTION", 400)
    return getattr(legacy_execution, action)(
        owner, project, run_id, body, sys.modules[__name__]
    )
