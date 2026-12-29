"""Opt-in delivery scheduling; old runs and frozen work retain their protocol.

Exploration may be deferred, never relabelled as completed. Required analysis,
reviews and evaluation retain their domain validators and physical-call quotas.
"""

import json
from collections import Counter
from typing import NotRequired, TypedDict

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
ADAPTIVE = "adaptive-evidence-v1"
PRIOR_FOCUSED = "adaptive-evidence-v6"
FOCUSED = "adaptive-evidence-v23"
RECOVERY_VERSIONS = ("adaptive-evidence-v22", FOCUSED)
FLOW_VERSIONS = ("adaptive-evidence-v21", *RECOVERY_VERSIONS)
MANUAL_VERSIONS = ("adaptive-evidence-v20", *FLOW_VERSIONS)
SCENE_PRIORITY_VERSIONS = ("adaptive-evidence-v19", *MANUAL_VERSIONS)
DISCUSSION_VERSIONS = ("adaptive-evidence-v18", *SCENE_PRIORITY_VERSIONS)
RECORD_VERSIONS = ("adaptive-evidence-v17", *DISCUSSION_VERSIONS)
PROCESS_VERSIONS = ("adaptive-evidence-v16", *RECORD_VERSIONS)
GAP_VERSIONS = ("adaptive-evidence-v15", *PROCESS_VERSIONS)
BACKGROUND_VERSIONS = ("adaptive-evidence-v14", *GAP_VERSIONS)
SCENE_VERSIONS = ("adaptive-evidence-v13", *BACKGROUND_VERSIONS)
WORKFLOW_VERSIONS = ("adaptive-evidence-v12", *SCENE_VERSIONS)
PASSAGE_VERSIONS = ("adaptive-evidence-v11", *WORKFLOW_VERSIONS)
OPERATION_VERSIONS = ("adaptive-evidence-v10", *PASSAGE_VERSIONS)
CHAIN_VERSIONS = ("adaptive-evidence-v9", *OPERATION_VERSIONS)
TASK_VERSIONS = ("adaptive-evidence-v8", *CHAIN_VERSIONS)
COMPACT_VERSIONS = ("adaptive-evidence-v7", *TASK_VERSIONS)
CONTEXTUAL_VERSIONS = (PRIOR_FOCUSED, *COMPACT_VERSIONS)
FOCUSED_VERSIONS = (
    "adaptive-evidence-v2",
    "adaptive-evidence-v3",
    "adaptive-evidence-v4",
    "adaptive-evidence-v5",
    *CONTEXTUAL_VERSIONS,
)
READING_VERSIONS = (ADAPTIVE, *FOCUSED_VERSIONS)
LEGACY_GAP_SEARCH = "gap-search-v1"
GAP_SEARCH = "gap-search-v2"
REVIEW_LOOP = "reviewed-probes-v1"
BODY_LOOP = "reviewed-probes-v2"
TEST_LOOP = "reviewed-probes-v3"
EARLY_REVIEW = "early-review-v1"
SHARED_REVIEW = "early-review-v2"
GUIDED_REVIEW = "early-review-v3"
REVISIT_REVIEW = "early-review-v4"
GUIDED_SCHEDULES = (GUIDED_REVIEW, REVISIT_REVIEW)
SHARED_SCHEDULES = (SHARED_REVIEW, *GUIDED_SCHEDULES)
EARLY_SCHEDULES = (EARLY_REVIEW, *SHARED_SCHEDULES)
VALUE_VERSIONS = (BODY_LOOP, TEST_LOOP)
REVIEW_VERSIONS = (REVIEW_LOOP, *VALUE_VERSIONS)
SEARCH_VERSIONS = (LEGACY_GAP_SEARCH, GAP_SEARCH)


class DeliveryLimits(TypedDict):
    analysisProfile: str
    maxAnalysisUnits: int
    maxClaimsPerUnit: int
    maxSourceCalls: int
    maxPendingTasks: int
    maxExtractsPerDiscovery: int
    maxReplacementReads: NotRequired[int]
    gapSearch: NotRequired[str]
    reviewLoop: NotRequired[str]
    reviewSchedule: NotRequired[str]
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


def _configuration(
    protocol,
    adaptive,
    replacements=False,
    gap_search=None,
    reading_version=ADAPTIVE,
    review_loop=None,
    review_schedule=None,
):
    # Registered protocol dictionaries also describe old, already sealed runs.
    config = dict(CONFIGS[protocol])
    if adaptive:
        config["analysisProfile"] = reading_version
        del config["maxAnalysisUnits"]
    if replacements and protocol == V6_PROTOCOL and adaptive:
        # A different original from the same frozen result, never another
        # attempt at a blocked page or a larger overall retrieval budget.
        config["maxReplacementReads"] = 2
        if gap_search in SEARCH_VERSIONS:
            config["gapSearch"] = gap_search
    if review_loop is not None:
        if (
            review_loop not in REVIEW_VERSIONS
            or config.get("gapSearch") != GAP_SEARCH
            or reading_version not in PROCESS_VERSIONS
        ):
            raise ResearchError("INVALID_DELIVERY_POLICY", 400)
        config["reviewLoop"] = review_loop
    if review_schedule is not None:
        if review_schedule not in EARLY_SCHEDULES or review_loop != TEST_LOOP:
            raise ResearchError("INVALID_DELIVERY_POLICY", 400)
        config["reviewSchedule"] = review_schedule
    return config


def initial(
    protocol=PROTOCOL,
    *,
    adaptive=False,
    replacements=False,
    gap_search=False,
    search_version=GAP_SEARCH,
    reading_version=ADAPTIVE,
    review_loop=None,
    review_schedule=None,
):
    if (
        not isinstance(protocol, str)
        or protocol not in CONFIGS
        or type(adaptive) is not bool
        or reading_version not in READING_VERSIONS
        or (
            reading_version in FOCUSED_VERSIONS
            and (not adaptive or protocol != V6_PROTOCOL)
        )
        or type(replacements) is not bool
        or type(gap_search) is not bool
        or search_version not in SEARCH_VERSIONS
        or (gap_search and not replacements)
        or replacements
        and (protocol != V6_PROTOCOL or not adaptive)
    ):
        raise ResearchError("INVALID_DELIVERY_POLICY", 400)
    config = _configuration(
        protocol,
        adaptive,
        replacements,
        search_version if gap_search else None,
        reading_version,
        review_loop,
        review_schedule,
    )
    return {
        "protocol": protocol,
        "config": config,
        "configHash": bound_hash(config),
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
        or not isinstance(policy.get("protocol"), str)
        or policy.get("protocol") not in CONFIGS
        or not isinstance(policy.get("config"), dict)
    ):
        raise ResearchError("DELIVERY_POLICY_CHANGED", 409)
    config = policy["config"]
    profile = config.get("analysisProfile")
    if profile in FOCUSED_VERSIONS and policy["protocol"] != V6_PROTOCOL:
        raise ResearchError("DELIVERY_POLICY_CHANGED", 409)
    expected = _configuration(
        policy["protocol"],
        profile in READING_VERSIONS,
        "maxReplacementReads" in config,
        config.get("gapSearch"),
        profile,
        config.get("reviewLoop"),
        config.get("reviewSchedule"),
    )
    if (
        config != expected
        or policy.get("configHash") != bound_hash(expected)
        or bound_hash(config) != policy["configHash"]
    ):
        raise ResearchError("DELIVERY_POLICY_CHANGED", 409)
    return True


def adaptive(state):
    return (
        enabled(state)
        and state["deliveryPolicy"]["config"]["analysisProfile"] in READING_VERSIONS
    )


def v2(state):
    return enabled(state) and supports(
        state["deliveryPolicy"]["protocol"], "replyTransport"
    )


def v4(state):
    return enabled(state) and supports(
        state["deliveryPolicy"]["protocol"], "evidenceReview"
    )


def source_first(state):
    from .agent_policy import approved_first

    return approved_first(state) or (
        enabled(state)
        and supports(state["deliveryPolicy"]["protocol"], "sourceDispatch")
    )


def _discussion_pages(run, state, choices):
    """Yield to other ready work only for discovered, resumable comment pages."""
    from need2code.core.inquiry_models import ResearchDerivedTask
    from need2code.core.models import CollectionCheckpointV3

    if (
        len(choices) < 2
        or state.get("deliveryPolicy", {}).get("config", {}).get("analysisProfile")
        not in DISCUSSION_VERSIONS
    ):
        return set()
    pending = ResearchDerivedTask.objects.filter(
        task_id__in=[item["ref"] for item in choices],
        kind="source_followup",
        task__runId=run,
        task__revision=state["revision"],
        task__attempts__gt=0,
        task__error__isnull=True,
        task__nextAttemptAt__isnull=True,
    )
    keys = dict(pending.values_list("task__taskKey", "task_id"))
    return {
        keys[key]
        for key, raw in CollectionCheckpointV3.objects.filter(
            runId=run.pk,
            revision=state["revision"],
            taskKey__in=keys,
            status="available",
        ).values_list("taskKey", "state")
        if json.loads(raw).get("phase") in ("threads", "replies")
    }


def _record_lookup(spec):
    """Recognize a specific record lookup, never a new source permission."""
    if spec.get("sourceId") != "web" or spec.get("kind") != "discover":
        return False
    from .planning_records import _manual

    pivot = spec.get("searchPivot") or {}
    return bool(
        pivot.get("publisher") or spec.get("intent") == "context" and _manual(spec)
    )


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

    pages = _discussion_pages(run, state, choices)
    prioritize_records = (
        state.get("deliveryPolicy", {}).get("config", {}).get("analysisProfile")
        in SCENE_PRIORITY_VERSIONS
    )

    def priority(item):
        spec = specs[item["ref"]]
        return (
            item["ref"] in pages,
            spec["kind"] != "extract",
            prioritize_records and not _record_lookup(spec),
            source_attempts[spec["sourceId"]],
            min((hypothesis_attempts[h] for h in spec["hypothesisIds"]), default=0),
        )

    # candidates() orders the queue by creation time and primary key on ties.
    default = min(choices, key=priority)
    if (state.get("deliveryPolicy") or {}).get("reviewBatches"):
        from . import research_loop

        return research_loop.choose(run, state, choices, default)
    return default


def optional_failure_report(run, state):
    from . import optional_failure

    return optional_failure.report(run, state)


def authority(state):
    if not enabled(state):
        return None
    from .prediction_assessment import SHARED_VERSIONS

    return {
        "protocol": state["deliveryPolicy"]["protocol"],
        "config": dict(state["deliveryPolicy"]["config"]),
        "configHash": state["deliveryPolicy"]["configHash"],
        **(
            {"propositionReview": state["propositionReview"]}
            if state.get("propositionReview") in SHARED_VERSIONS
            else {}
        ),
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
    completion = 2 * scopes + CONFIG["completionMargin"]
    if not adaptive(state):
        return completion + 3 * CONFIG["maxAnalysisUnits"]

    # Aim for one analysis and both reviews per scope, without reserving the
    # entire source window for reading before a single original is collected.
    # At each reading boundary actual usage (including retries) is checked.
    limits = state.get("agentControl", {}).get("limits")
    initial_units = scopes
    if limits:
        exploration = max(
            min(CONFIG["maxSourceCalls"], limits["source_pages"]),
            CONFIG["explorationTurnAllowance"],
        )
        available = min(limits["actions"], limits["model_calls"]) - exploration
        initial_units = min(scopes, max(0, available - completion) // 3)
    return completion + 3 * initial_units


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
        **(
            {
                "reviewBatches": [
                    {
                        "decision": b["choice"]["decision"],
                        "status": b["status"],
                        "releasedPages": (b.get("transfer") or {})
                        .get("released", {})
                        .get("source_pages", 0),
                        "spentPages": (
                            (b.get("transfer") or {}).get("spent") or {}
                        ).get("source_pages"),
                        "dispatched": bool(b.get("dispatch")),
                        "pages": len(b.get("returns", [])),
                        "originals": sum(
                            len(page["new"]) for page in b.get("returns", [])
                        ),
                    }
                    for b in policy["reviewBatches"]
                ]
            }
            if policy.get("reviewBatches")
            and not state.get("purged")
            and not state.get("contentBlock")
            else {}
        ),
        **(
            {
                "searchTrail": [
                    {
                        key: item[key]
                        for key in (
                            "query",
                            "previous",
                            "reason",
                            "approach",
                            "question",
                            "language",
                            "term",
                        )
                        if key != "term"
                        or (
                            policy["config"]["gapSearch"] == GAP_SEARCH
                            and item["approach"] == "term"
                            and "term" in item
                        )
                    }
                    for item in policy.get("searchTrail", [])
                ]
            }
            if policy["config"].get("gapSearch")
            and not state.get("purged")
            and not state.get("contentBlock")
            else {}
        ),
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


def admit_followups(
    run, state, specs, *, complementary=None, contrast=None, low_signal=None
):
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
    if (
        contrast
        and min(available, CONFIG["maxExtractsPerDiscovery"]) >= 2
        and not closure_requested(state)
    ):
        from .contrast_search import complement

        # parse_plan has deduplicated this response. Preserve all deferred
        # entries and the first unclaimed URL, including weak first picks.
        choices: list[dict] = []
        for spec in specs:
            if task_key(spec) in existing:
                continue
            if not choices or complementary is None or spec["url"] in complementary:
                choices.append(spec)
        picked = complement(contrast[0], choices, contrast[1])
        if picked is not choices:
            specs = list(specs)
            specs.insert(specs.index(choices[1]), specs.pop(specs.index(picked[1])))
    admitted: list[dict] = []
    for spec in specs:
        key = task_key(spec)
        if key in existing:
            continue
        reason = (
            "exploration_closed"
            if closure_requested(state)
            else "low_relevance_discussion"
            if low_signal and spec["url"] in low_signal
            else "per_discovery_limit"
            if len(admitted) >= CONFIG["maxExtractsPerDiscovery"]
            else "pending_task_limit"
            if len(admitted) >= available
            else "weak_additional_lead"
            if admitted
            and complementary is not None
            and spec["url"] not in complementary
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
    """Freeze originals once, then reconsider reading only at a work boundary."""
    if not enabled(state) or run.currentStage not in ("executing", "analyzing"):
        return
    closed = closure_requested(state)
    if closed:
        if (
            not adaptive(state)
            or state.get("foregroundWork")
            or state["agentControl"].get("pendingAction")
            or "pythonEvaluationScopes" in state
        ):
            return
    elif run.currentStage != "executing":
        return
    if not connection.in_atomic_block:
        raise ResearchError("DELIVERY_POLICY_REQUIRES_TRANSACTION", 500)
    from django.utils import timezone

    from . import agent_actions, analysis, analysis_budget

    if closed:
        analysis_budget.advance(run, state)
        return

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
    if policy["config"].get("reviewLoop"):
        from . import research_loop

        if research_loop.advance(run, state, ready, used):
            return
        from . import agent_policy

        lifetime = agent_policy.usage(run, state)
        remaining = min(remaining, limits["model_calls"] - lifetime["model_calls"])
    else:
        lifetime = used
    reason = (
        "optional_technical_failure"
        if policy.get("optionalFailureClosure") is not None
        else "completion_model_reserve"
        if remaining <= required + CONFIG["explorationTurnAllowance"]
        else "completion_action_reserve"
        if limits["actions"] - lifetime["actions"] <= required
        else "source_call_limit"
        if lifetime["source_pages"]
        >= min(CONFIG["maxSourceCalls"], limits["source_pages"])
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
    # Detail access can be unavailable even when discovery was public.
    # Those untouched tasks remain pending. They must not close a different,
    # authorized source, or be confused with a delayed retry.
    inactive = {
        row.pk
        for row in pending
        if policy["config"].get("gapSearch") == GAP_SEARCH
        and not row.attempts
        and not row.nextAttemptAt
        and json.loads(row.spec)["sourceId"] != "web"
    }
    if (
        reason == "no_ready_source_work"
        and not any(
            b["choice"]["decision"] == "stop" for b in policy.get("reviewBatches", [])
        )
        and len(inactive) == len(pending)
        and policy["config"].get("maxReplacementReads")
        and not state.get("foregroundWork")
        and not state["agentControl"].get("pendingAction")
    ):
        from .replacement_reads import replenish

        remaining_pages = (
            min(CONFIG["maxSourceCalls"], limits["source_pages"])
            - lifetime["source_pages"]
        )
        room = min(remaining_pages, limits["actions"] - lifetime["actions"] - required)
        if policy["config"].get("gapSearch") in SEARCH_VERSIONS:
            from .gap_search import pursue

            available = min(
                room,
                CONFIG["maxSourcesWithoutOriginal"]
                - (used["source_pages"] - progress["sourceCallsAtGain"]),
                CONFIG["maxActionsWithoutOriginal"]
                - (used["actions"] - progress["actionsAtGain"]),
            )
            if policy["config"].get("analysisProfile") in GAP_VERSIONS and replenish(
                run, state, originals, available, primary_only=True
            ):
                return
            if pursue(run, state, originals, available, inactive=inactive):
                return
        if replenish(run, state, originals, room):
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
    if policy.get("reviewBatches"):
        from . import research_loop

        research_loop.resume(run, state)
    analysis_budget.freeze(run, state)
