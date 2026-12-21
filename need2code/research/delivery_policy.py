"""Opt-in delivery scheduling; old runs and frozen work retain their protocol.

Exploration may be deferred, never relabelled as completed. Required analysis,
reviews and evaluation retain their domain validators and physical-call quotas.
"""

import json
from collections import Counter
from typing import TypedDict

from django.db import connection

from need2code.core.models import ResearchTask

from .identity import bound_hash, text_hash
from .persistence import ResearchError

PROTOCOL = "research-delivery-v1"
V2_PROTOCOL = "research-delivery-v2"
V3_PROTOCOL = "research-delivery-v3"
V4_PROTOCOL = "research-delivery-v4"
V5_PROTOCOL = "research-delivery-v5"
V6_PROTOCOL = "research-delivery-v6"
EVALUATION_DRAFT_KEYS = "evaluation-draft-unique-evidence-keys-v1"
SCHEDULING_PROTOCOL = "research-delivery-scheduling-v1"
DIRECT_SOURCE = "research-direct-source-v1"


class DeliveryLimits(TypedDict):
    analysisProfile: str
    maxAnalysisUnits: int
    maxClaimsPerUnit: int
    maxSourceCalls: int
    maxPendingTasks: int
    maxExtractsPerDiscovery: int
    maxSourcesWithoutOriginal: int
    maxActionsWithoutOriginal: int
    completionMargin: int
    explorationTurnAllowance: int


CONFIG: DeliveryLimits = {
    "analysisProfile": "bounded-core-work-v1",
    "maxAnalysisUnits": 8,
    "maxClaimsPerUnit": 1,
    "maxSourceCalls": 24,
    "maxPendingTasks": 12,
    "maxExtractsPerDiscovery": 2,
    "maxSourcesWithoutOriginal": 8,
    "maxActionsWithoutOriginal": 12,
    "completionMargin": 8,
    "explorationTurnAllowance": 16,
}
V2_CONFIG = {
    **CONFIG,
    "replyTransport": "research-native-reply-v1",
    "replyTransportScope": "tool-runtime-only",
    "replyTransportThinking": "disabled",
    "optionalFailureIsolation": "research-optional-failure-v1",
    "pathMissionBindings": "research-path-mission-bindings-v1",
    "maxOptionalFailures": 4,
}
V3_CONFIG = {**V2_CONFIG, "sourceDispatch": "approved-source-first-v1"}
V4_CONFIG = {
    **V3_CONFIG,
    "evidenceReview": "registered-choices-v1",
    "reportFormat": "reviewed-research-report-v1",
}
V5_CONFIG = {
    **V4_CONFIG,
    "unsupportedDraftDecision": "preserve-open-v1",
    "semanticReviewFormat": "per-citation-qualification-note-v1",
}
V6_CONFIG = {
    **V5_CONFIG,
    "planningResponse": "planning-response-v4",
    "conservativeDecisionTitle": "verified-assessment-v1",
    "providerQuotaRecovery": "explicit-checkpoint-402-v1",
}
CONFIGS = {
    PROTOCOL: CONFIG,
    V2_PROTOCOL: V2_CONFIG,
    V3_PROTOCOL: V3_CONFIG,
    V4_PROTOCOL: V4_CONFIG,
    V5_PROTOCOL: V5_CONFIG,
    V6_PROTOCOL: V6_CONFIG,
}


def supports(protocol, feature):
    """Select behavior from the registered version of a frozen work item."""
    return isinstance(protocol, str) and feature in CONFIGS.get(protocol, {})


def initial(protocol=PROTOCOL):
    if protocol not in CONFIGS:
        raise ResearchError("INVALID_DELIVERY_POLICY", 400)
    return {
        "protocol": protocol,
        "config": dict(CONFIGS[protocol]),
        "configHash": bound_hash(CONFIGS[protocol]),
        "closure": None,
        "progress": None,
        "deferredTasks": [],
        "deferredProposals": [],
        "deferredActions": [],
        "deferredMissions": [],
        **(
            {"optionalFailures": [], "optionalFailureClosure": None}
            if supports(protocol, "optionalFailureIsolation")
            else {}
        ),
    }


def enabled(state):
    policy = state.get("deliveryPolicy")
    if policy is None:
        return False
    if (
        not isinstance(policy, dict)
        or policy.get("protocol") not in CONFIGS
        or policy.get("config") != CONFIGS[policy["protocol"]]
        or policy.get("configHash") != bound_hash(CONFIGS[policy["protocol"]])
    ):
        raise ResearchError("DELIVERY_POLICY_CHANGED", 409)
    return True


def v2(state):
    return enabled(state) and supports(
        state["deliveryPolicy"]["protocol"], "replyTransport"
    )


def v4(state):
    return enabled(state) and supports(
        state["deliveryPolicy"]["protocol"], "evidenceReview"
    )


def source_first(state):
    return supports(state["deliveryPolicy"]["protocol"], "sourceDispatch")


def preferred_source(run, state, eligible):
    """Rank only ready, authorized candidates from this execution boundary."""
    if not source_first(state) or run.currentStage != "executing":
        return None
    choices = [item for item in eligible if item["kind"] == "collect_page"]
    if not choices:
        return None
    source_attempts: Counter[str] = Counter()
    hypothesis_attempts: Counter[str] = Counter()
    specs = {}
    for task_id, raw, attempts in ResearchTask.objects.filter(
        runId=run, revision=state["revision"]
    ).values_list("pk", "spec", "attempts"):
        spec = json.loads(raw)
        specs[task_id] = spec
        source_attempts[spec["sourceId"]] += attempts
        for hypothesis in spec["hypothesisIds"]:
            hypothesis_attempts[hypothesis] += attempts

    def priority(item):
        spec = specs[item["ref"]]
        return (
            spec["kind"] != "extract",
            source_attempts[spec["sourceId"]],
            min((hypothesis_attempts[h] for h in spec["hypothesisIds"]), default=0),
        )

    # candidates() orders the queue by creation time and primary key on ties.
    return min(choices, key=priority)


def optional_failure_report(run, state):
    from . import optional_failure

    return optional_failure.report(run, state)


def authority(state):
    if not enabled(state):
        return None
    return {
        "protocol": state["deliveryPolicy"]["protocol"],
        "config": dict(state["deliveryPolicy"]["config"]),
        "configHash": state["deliveryPolicy"]["configHash"],
    }


def closure_requested(state):
    return enabled(state) and state["deliveryPolicy"]["closure"] is not None


def can_explore(state):
    return not closure_requested(state)


def exploration_usage(run, state):
    """Measure work since the latest explicit replan for delivery scheduling."""
    from . import agent_policy

    used = agent_policy.usage(run, state)
    if "deliveryUsageAtRevision" not in state:
        return used
    start = state["deliveryUsageAtRevision"]
    if (
        not isinstance(start, dict)
        or start.keys() != used.keys()
        or any(
            type(start[key]) is not int or not 0 <= start[key] <= count
            for key, count in used.items()
        )
    ):
        raise ResearchError("DELIVERY_POLICY_CHANGED", 409)
    return {key: count - start[key] for key, count in used.items()}


def reserve(state):
    approved = state.get("inquiryAuthority", {})
    scopes = len(approved.get("hypotheses", [])) * len(approved.get("markets", []))
    return 3 * CONFIG["maxAnalysisUnits"] + 2 * scopes + CONFIG["completionMargin"]


def public(state):
    if not enabled(state):
        return None
    policy = state["deliveryPolicy"]
    return {
        **authority(state),
        "reservedModelCalls": reserve(state),
        "closure": policy["closure"],
        "deferredTasks": policy["deferredTasks"],
        "deferredProposalCount": len(policy["deferredProposals"]),
        "deferredMissionCount": len(policy.get("deferredMissions", [])),
    }


def _pending(run, state):
    return ResearchTask.objects.filter(
        runId=run, revision=state["revision"], status="pending"
    )


def _defer_proposal(state, spec, reason):
    item = {"spec": spec, "specHash": bound_hash(spec), "reason": reason}
    values = state["deliveryPolicy"]["deferredProposals"]
    if item not in values:
        values.append(item)


def admit_followups(run, state, specs):
    """Bound pending work, preserving every rejected proposal and its reason."""
    if not enabled(state):
        return specs
    from .plans import task_key

    existing = set(
        ResearchTask.objects.filter(runId=run, revision=state["revision"]).values_list(
            "taskKey", flat=True
        )
    )
    available = max(0, CONFIG["maxPendingTasks"] - _pending(run, state).count())
    admitted: list[dict] = []
    for spec in specs:
        key = task_key(spec)
        if key in existing:
            continue
        reason = (
            "exploration_closed"
            if closure_requested(state)
            else "per_discovery_limit"
            if len(admitted) >= CONFIG["maxExtractsPerDiscovery"]
            else "pending_task_limit"
            if len(admitted) >= available
            else None
        )
        if reason:
            _defer_proposal(state, spec, reason)
        else:
            admitted.append(spec)
            existing.add(key)
    return admitted


def admit_query(run, state, spec):
    if not enabled(state):
        return True
    reason = (
        "exploration_closed"
        if closure_requested(state)
        else "pending_task_limit"
        if _pending(run, state).count() >= CONFIG["maxPendingTasks"]
        else None
    )
    if reason:
        _defer_proposal(state, spec, reason)
    return reason is None


def advance(run, state):
    """At a work boundary, freeze admission once and retain unfinished tasks."""
    if (
        not enabled(state)
        or closure_requested(state)
        or run.currentStage != "executing"
    ):
        return
    if not connection.in_atomic_block:
        raise ResearchError("DELIVERY_POLICY_REQUIRES_TRANSACTION", 500)
    from django.utils import timezone

    from . import agent_actions, analysis, analysis_budget

    used = exploration_usage(run, state)
    limits = state["agentControl"]["limits"]
    originals = [
        item
        for item in analysis.originals(run, state)
        if item.get("kind") != "search_snippet"
    ]
    signature = bound_hash(
        sorted([item["id"], item["contentHash"]] for item in originals)
    )
    policy = state["deliveryPolicy"]
    progress = policy["progress"]
    if progress is None or progress["originalsHash"] != signature:
        progress = {
            "originalsHash": signature,
            "sourceCallsAtGain": used["source_pages"],
            "actionsAtGain": used["actions"],
            "originalCount": len(originals),
        }
        policy["progress"] = progress
    remaining = limits["model_calls"] - used["model_calls"]
    required = reserve(state)
    pending = list(_pending(run, state).order_by("createdAt", "id"))
    ready = [
        row
        for row in agent_actions._ready_tasks(run, pending)
        if not row.nextAttemptAt or row.nextAttemptAt <= timezone.now()
    ]
    reason = (
        "optional_technical_failure"
        if policy.get("optionalFailureClosure") is not None
        else "completion_model_reserve"
        if remaining <= required + CONFIG["explorationTurnAllowance"]
        else "completion_action_reserve"
        if limits["actions"] - used["actions"] <= required
        else "source_call_limit"
        if used["source_pages"] >= min(CONFIG["maxSourceCalls"], limits["source_pages"])
        else "source_no_original_progress"
        if used["source_pages"] - progress["sourceCallsAtGain"]
        >= CONFIG["maxSourcesWithoutOriginal"]
        else "action_no_original_progress"
        if used["actions"] - progress["actionsAtGain"]
        >= CONFIG["maxActionsWithoutOriginal"]
        else "no_ready_source_work"
        if not ready
        else None
    )
    if not reason:
        return
    policy["closure"] = {
        "reason": reason,
        "used": used,
        "reservedModelCalls": required,
        "originalsHash": signature,
        "originalCount": len(originals),
    }
    policy["deferredTasks"] = [
        {
            "taskId": row.pk,
            "specHash": text_hash(row.spec),
            "kind": json.loads(row.spec)["kind"],
            "reason": reason,
        }
        for row in pending
    ]
    from need2code.core.inquiry_models import ResearchMission

    policy["deferredMissions"] = [
        {
            "missionId": row.pk,
            "version": row.version,
            "segment": row.segment,
            "reason": reason,
        }
        for row in ResearchMission.objects.filter(
            inquiry__runId=run, inquiry__revision=state["revision"], status="pending"
        ).order_by("createdAt", "id")
    ]
    selected = state["agentControl"].get("pendingAction")
    if selected and selected["candidate"]["kind"] in {"collect_page", "investigate"}:
        policy["deferredActions"].append(
            {"candidateId": selected["candidate"]["id"], "reason": reason}
        )
        state["agentControl"]["pendingAction"] = None
    analysis_budget.freeze(run, state)
