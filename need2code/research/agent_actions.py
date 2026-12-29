"""Server-owned, authorized choices for one existing research execution unit."""

import json
from types import SimpleNamespace

from django.utils import timezone

from need2code.compat import utf16_slice
from need2code.core.models import (
    ResearchGapV3,
    ResearchProcessedEvidenceV3,
    ResearchTask,
    ValidationRun,
)

from . import analysis, collection, evaluation, investigation_cycle, planning
from .capabilities import ACTION_LABELS as LABELS
from .capabilities import STAGE_KINDS
from .identity import bound_hash
from .persistence import ResearchError
from .plans import parse_plan
from .policies import assert_foreground
from .tools import handler_for

FIELDS = {"id", "kind", "ref", "label", "gap_ids", "budget", "precondition_hash"}


def _authorize_run(run, state):
    if not ValidationRun.objects.filter(
        pk=run.pk,
        projectId_id=run.projectId_id,
        projectId__userId_id=run.projectId.userId_id,
    ).exists():
        raise ResearchError("NOT_FOUND", 404)
    if run.engineVersion != 3:
        raise ResearchError("LEGACY_READ_ONLY")
    assert_foreground(state)
    if type(state.get("revision")) is not int or state["revision"] < 1:
        raise ResearchError("INVALID_CHECKPOINT")


def _candidate(run, state, kind, ref, condition, budget, gap_ids=(), *, detail=None):
    identity = {
        "owner": run.projectId.userId_id,
        "project": run.projectId_id,
        "run": run.pk,
        "revision": state["revision"],
        "planVersion": state.get("planVersion", 0),
        "stage": run.currentStage,
    }
    precondition = bound_hash([identity, condition])
    return {
        "id": bound_hash([identity, kind, ref, precondition]),
        "kind": kind,
        "ref": ref,
        "label": (
            "Investigate approved research question"
            if kind == "investigate"
            else LABELS[kind]
        )
        + (": " + utf16_slice(" ".join(detail.split()), 0, 180) if detail else ""),
        "gap_ids": sorted(gap_ids),
        "budget": budget,
        "precondition_hash": precondition,
    }


def _gaps(rows, hypotheses=(), *, language=None, region=None):
    return [
        row.gapKey
        for row in rows
        if (not hypotheses or row.hypothesisId in hypotheses)
        and (language is None or row.language == language)
        and (region is None or analysis.region(row.region) == analysis.region(region))
    ]


def _collection_tasks(run, state):
    plan = collection.plan_row(run, state)
    scope = ResearchTask.objects.filter(runId=run, revision=state["revision"])
    if scope.filter(status="running").exists():
        raise ResearchError("COLLECTION_CHECKPOINT_REQUIRES_REVIEW")
    pending = list(scope.filter(status="pending").order_by("createdAt", "id"))
    try:
        for task in pending:
            parse_plan({**json.loads(plan.data), "tasks": [json.loads(task.spec)]})
    except (ValueError, TypeError):
        raise ResearchError("INVALID_CHECKPOINT") from None
    return pending


def _ready_tasks(run, tasks):
    unavailable = {
        "unsupported",
        "needs_configuration",
        "needs_login",
        "access_denied",
        "permission_denied",
    }
    specs = {task.pk: json.loads(task.spec) for task in tasks}
    readiness = {
        item["sourceId"]: item
        for item in planning.readiness(
            {spec["sourceId"] for spec in specs.values()}, run.projectId.userId_id
        )
    }
    ready = []
    for task in tasks:
        spec = specs[task.pk]
        source = readiness.get(spec["sourceId"], {})
        capability = "discovery" if spec["kind"] == "discover" else "detail"
        status = source.get(capability, source.get("status", "unsupported"))
        # Registered feed/forum URLs supply missing discovery configuration,
        # exactly as in the existing planner contract. They never grant access.
        configured_url = (
            status == "needs_configuration"
            and spec["kind"] == "discover"
            and spec["sourceId"] in {"rss", "discourse"}
            and bool(spec.get("urls"))
        )
        if source.get("status") in {"access_denied", "permission_denied"}:
            continue
        if status not in unavailable or configured_url:
            ready.append(task)
    return ready


def _analysis_candidates(run, state, registered_gaps):
    from . import analysis_budget, delivery_policy

    if (
        analysis_budget.enabled(state)
        and not delivery_policy.closure_requested(state)
        and not state["deliveryPolicy"].get("activeReview")
    ):
        return []
    plan = json.loads(collection.plan_row(run, state).data)
    materials = analysis.originals(run, state)
    completed = set(
        ResearchProcessedEvidenceV3.objects.filter(
            runId=run.pk, revision=state["revision"]
        ).values_list("evidenceId", flat=True)
    )
    claims = analysis.claim_rows(run, state)
    snapshot = bound_hash(
        [
            plan,
            materials,
            sorted(completed),
            [[row.pk, row.data] for row in claims],
            state.get("corrections", []),
        ]
    )
    pending = [
        work
        for work in analysis.works(run, state, plan, materials)
        if work["key"] not in completed
    ]
    choices = [
        _candidate(
            run,
            state,
            "analyze",
            work["key"],
            snapshot,
            "model",
            _gaps(
                registered_gaps,
                [work["hypothesis"]["id"]],
                language=work["market"]["language"],
                region=work["market"].get("region", ""),
            ),
            detail=f"{work['hypothesis']['question']} · {work['market']['language']}"
            + f" · passage offset {work['start']}",
        )
        for work in pending
    ]
    if pending and not investigation_cycle.active(run, state):
        return choices
    pending_originals = {work["evidenceId"] for work in pending}
    for row in claims:
        claim = json.loads(row.data)
        if claim.get("protocol") != analysis.PROTOCOL:
            raise ResearchError("CLAIM_PROTOCOL_NOT_VERIFIED")
        kind = (
            "semantic"
            if "semanticReview" not in claim
            else "fidelity"
            if "quoteFidelity" not in claim
            else None
        )
        if kind and not pending_originals.intersection(claim["evidenceIds"]):
            if not set(claim["evidenceIds"]) <= {item["id"] for item in materials}:
                raise ResearchError("CLAIM_ORIGINAL_UNAVAILABLE")
            choices.append(
                _candidate(
                    run,
                    state,
                    kind,
                    row.pk,
                    snapshot,
                    "model",
                    _gaps(
                        registered_gaps,
                        [claim["hypothesisId"]],
                        language=claim["language"],
                        region=claim.get("region", ""),
                    ),
                    detail=next(
                        h["question"]
                        for h in plan["hypotheses"]
                        if h["id"] == claim["hypothesisId"]
                    )
                    + f" · {claim['language']}",
                )
            )
    return choices or (
        []
        if run.currentStage == "executing"
        else [_candidate(run, state, "transition", None, snapshot, "local")]
    )


def candidates(run, state):
    """Enumerate choices without networking, changing state or reading credentials."""
    _authorize_run(run, state)
    if run.status != "running":
        return []
    target = SimpleNamespace(model="agent-candidate-snapshot")
    registered_gaps = list(
        ResearchGapV3.objects.filter(runId=run.pk, revision=state["revision"])
    )
    if run.currentStage == "executing":
        from . import delivery_policy

        exploring = delivery_policy.can_explore(state)
        if exploring and (state.get("deliveryPolicy") or {}).get("activeReview"):
            return _analysis_candidates(run, state, registered_gaps)
        pending = _collection_tasks(run, state)
        now = timezone.now()
        choices = []
        for task in _ready_tasks(run, pending) if exploring else []:
            if task.nextAttemptAt and task.nextAttemptAt > now:
                continue
            prepared = collection.prepare(
                run, state, target, selection={"kind": "collect_page", "ref": task.pk}
            )
            spec = json.loads(task.spec)
            choices.append(
                _candidate(
                    run,
                    state,
                    "collect_page",
                    task.pk,
                    prepared["context"],
                    "source",
                    _gaps(
                        registered_gaps,
                        spec["hypothesisIds"],
                        language=spec["language"],
                        region=spec.get("region", ""),
                    ),
                    detail=f"{spec['sourceId']} · {spec.get('query', 'registered original')}"
                    + " · "
                    + ", ".join(spec["hypothesisIds"]),
                )
            )
        if investigation_cycle.active(run, state):
            from .agent_policy import approved_first

            # Finish ready approved pages before starting new analysis. Reviews
            # of existing claims still take priority over further collection.
            defer_analysis = bool(choices) and approved_first(state)
            choices.extend(
                item
                for item in _analysis_candidates(run, state, registered_gaps)
                if not defer_analysis or item["kind"] != "analyze"
            )
        from . import missions

        if exploring:
            choices.extend(missions.candidates(run, state))
        if (pending and exploring) or choices:
            return choices
        prepared = collection.prepare(
            run, state, target, selection={"kind": "transition", "ref": None}
        )
        return [
            _candidate(run, state, "transition", None, prepared["context"], "local")
        ]
    if run.currentStage == "analyzing":
        from . import missions

        choices = _analysis_candidates(run, state, registered_gaps)
        mission_choices = missions.candidates(run, state)
        return [
            item
            for item in choices
            if not mission_choices or item["kind"] != "transition"
        ] + mission_choices
    if run.currentStage == "evaluating":
        source = evaluation.inputs(run, state)
        saved = state.get("pythonEvaluationScopes", {})
        if saved and saved.get("inputHash") != bound_hash(source):
            raise ResearchError("EVALUATION_INPUT_CHANGED")
        snapshot = bound_hash([source, saved])
        choices = []
        for hypothesis in source["plan"]["hypotheses"]:
            for market in source["plan"]["markets"]:
                key = bound_hash({"hypothesis": hypothesis, "market": market})
                previous = next(
                    (item for item in saved.get("scopes", []) if item["key"] == key),
                    None,
                )
                if previous and "review" in previous:
                    continue
                choices.append(
                    _candidate(
                        run,
                        state,
                        "evaluate_review" if previous else "evaluate_draft",
                        key,
                        snapshot,
                        "model",
                        _gaps(
                            registered_gaps,
                            [hypothesis["id"]],
                            language=market["language"],
                            region=market.get("region", ""),
                        ),
                        detail=f"{hypothesis['question']} · {market['language']}"
                        + (" · " + market["region"] if market.get("region") else ""),
                    )
                )
        return choices or [
            _candidate(run, state, "transition", None, snapshot, "local")
        ]
    module = handler({"kind": "stage_step"}, run.currentStage)
    # Rebuild domain preconditions without loading today's skill/prompt. This
    # path is also used to authorize already-frozen actions during recovery.
    prepared = module.prepare(run, state, target, context_only=True)
    module.authorize(run, state, {"context": prepared["context"]})
    return [
        _candidate(
            run,
            state,
            "stage_step",
            None,
            prepared["context"],
            "local" if prepared["request"].get("internal") else "model",
        )
    ]


def wait_until(run, state):
    _authorize_run(run, state)
    if run.status != "running" or run.currentStage != "executing":
        return None
    if investigation_cycle.active(run, state) and _analysis_candidates(run, state, []):
        return None
    pending = _ready_tasks(run, _collection_tasks(run, state))
    now = timezone.now()
    if not pending or any(
        not task.nextAttemptAt or task.nextAttemptAt <= now for task in pending
    ):
        return None
    return min(task.nextAttemptAt for task in pending)


def handler(candidate, stage, *, cycle=False):
    if candidate.get("kind") == "investigate" and stage in {"executing", "analyzing"}:
        from . import missions

        return missions
    if (
        cycle
        and stage == "executing"
        and candidate.get("kind") in {"analyze", "semantic", "fidelity"}
    ):
        return analysis
    if candidate.get("kind") not in STAGE_KINDS.get(stage, set()):
        raise ResearchError("AGENT_ACTION_UNAVAILABLE")
    return handler_for(stage)


def prepare(run, state, target, candidate):
    if not isinstance(candidate, dict) or set(candidate) != FIELDS:
        raise ResearchError("AGENT_ACTION_UNAVAILABLE")
    if candidate not in candidates(run, state):
        raise ResearchError("AGENT_ACTION_STALE")
    module = handler(
        candidate, run.currentStage, cycle=investigation_cycle.active(run, state)
    )
    if candidate["kind"] == "stage_step":
        prepared = module.prepare(run, state, target)
    else:
        prepared = module.prepare(
            run,
            state,
            target,
            selection={"kind": candidate["kind"], "ref": candidate["ref"]},
        )
    if investigation_cycle.active(run, state):
        prepared["agentCycle"] = investigation_cycle.PROTOCOL
    module.authorize(run, state, prepared)
    return prepared
