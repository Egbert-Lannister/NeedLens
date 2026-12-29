"""Explicit integer quotas over durable actions and all physical attempts."""

import json

from django.db import connection
from django.utils import timezone

from need2code.compat import iso_milliseconds
from need2code.core.models import ResearchMemoryOperation

from . import investigation_calibration, recovery_contracts
from .identity import bound_hash
from .investigation_cycle import PROTOCOL as CYCLE_PROTOCOL
from .persistence import ResearchError

PROTOCOL = "research-agent-v1"
APPROVED_FIRST = "approved-first-v1"
INVESTIGATION_PROTOCOL = "research-investigation-v1"
DEFAULT_LIMITS = {"actions": 100, "model_calls": 100, "source_pages": 100}
MAX_LIMIT = 10000
RESEARCH_PROFILES = {
    "retrievalProfile": {"hybrid-v1", "lexical-v1"},
    "contextProfile": {"projection-v1", "full-v1"},
    "planningProfile": {"paths-v1", "rules-v1"},
    "collaborationProfile": {"missions-v1", "batches-v1"},
}


def validate_parallelism(value):
    if type(value) is not int or not 1 <= value <= 4:
        raise ResearchError("INVALID_AGENT_PARALLELISM", 400)
    return value


def validate_limits(value):
    if (
        not isinstance(value, dict)
        or set(value) != set(DEFAULT_LIMITS)
        or any(
            type(limit) is not int or not 1 <= limit <= MAX_LIMIT
            for limit in value.values()
        )
    ):
        raise ResearchError("INVALID_AGENT_BUDGET", 400)
    return dict(value)


def initial_state(body):
    mode = body.get("orchestration_mode", "workflow")
    if mode not in ("workflow", "agent"):
        raise ResearchError("INVALID_ORCHESTRATION_MODE", 400)
    dispatch = body.get("agent_dispatch")
    if dispatch is not None and (dispatch != APPROVED_FIRST or mode != "agent"):
        raise ResearchError("INVALID_AGENT_DISPATCH", 400)
    parallelism = validate_parallelism(body.get("agent_parallelism", 1))
    runtime = body.get("agent_runtime", "bounded")
    if runtime not in ("bounded", "tools"):
        raise ResearchError("INVALID_AGENT_RUNTIME", 400)
    research = body.get("agent_research", False)
    if (
        type(research) is not bool
        or research
        and (mode != "agent" or runtime != "tools")
    ):
        raise ResearchError("INVALID_AGENT_RESEARCH", 400)
    from . import delivery_policy

    delivery = body.get("agent_delivery_policy")
    if delivery is not None and (
        not isinstance(delivery, str)
        or delivery not in delivery_policy.CONFIGS
        or not research
    ):
        raise ResearchError("INVALID_DELIVERY_POLICY", 400)
    reading = body.get("agent_reading")
    if "agent_review_schedule" in body and (
        body["agent_review_schedule"] not in delivery_policy.EARLY_SCHEDULES
        or body.get("agent_review_loop") != delivery_policy.TEST_LOOP
    ):
        raise ResearchError("INVALID_DELIVERY_POLICY", 400)
    if "agent_review_loop" in body and (
        body["agent_review_loop"] not in delivery_policy.REVIEW_VERSIONS
        or "agent_evidence_planning" not in body
    ):
        raise ResearchError("INVALID_DELIVERY_POLICY", 400)
    if "agent_proposition_review" in body:
        from . import prediction_assessment

        if (
            body["agent_proposition_review"] not in prediction_assessment.VERSIONS
            or (
                body["agent_proposition_review"] == prediction_assessment.RELATIVE
                and reading not in delivery_policy.SCENE_PRIORITY_VERSIONS
            )
            or "agent_evidence_planning" not in body
        ):
            raise ResearchError("INVALID_DELIVERY_POLICY", 400)
    if "agent_evidence_planning" in body:
        from .query_planning import VERSION

        if (
            body["agent_evidence_planning"] != VERSION
            or delivery != delivery_policy.V6_PROTOCOL
            or dispatch != APPROVED_FIRST
            or reading not in delivery_policy.PROCESS_VERSIONS
        ):
            raise ResearchError("INVALID_DELIVERY_POLICY", 400)
    if reading is not None:
        if reading not in delivery_policy.READING_VERSIONS or delivery is None:
            raise ResearchError("INVALID_DELIVERY_POLICY", 400)
        dispatch = APPROVED_FIRST
    context_bytes = body.get("agent_context_bytes", 196608)
    if type(context_bytes) is not int or not 65536 <= context_bytes <= 1048576:
        raise ResearchError("INVALID_AGENT_CONTEXT_BUDGET", 400)
    profiles = body.get("agent_profiles", {})
    if (
        not isinstance(profiles, dict)
        or set(profiles) - RESEARCH_PROFILES.keys()
        or (profiles and not research)
        or any(value not in RESEARCH_PROFILES[key] for key, value in profiles.items())
    ):
        raise ResearchError("INVALID_AGENT_RESEARCH_PROFILE", 400)
    if mode == "workflow":
        if "agent_policy_profile" in body:
            raise ResearchError("INVALID_AGENT_POLICY_PROFILE", 400)
        if runtime != "bounded":
            raise ResearchError("INVALID_AGENT_RUNTIME", 400)
        if parallelism != 1:
            raise ResearchError("INVALID_AGENT_PARALLELISM", 400)
        if "agent_budgets" in body and body["agent_budgets"] not in (None, {}):
            raise ResearchError("INVALID_AGENT_BUDGET", 400)
        return {}
    limits = validate_limits(body.get("agent_budgets", DEFAULT_LIMITS))
    profile = None
    if "agent_policy_profile" in body:
        try:
            profile = investigation_calibration.normalize_profile(
                body["agent_policy_profile"]
            )
        except (ValueError, TypeError):
            raise ResearchError("INVALID_AGENT_POLICY_PROFILE", 400) from None
    return {
        "orchestrationProtocol": PROTOCOL,
        **(
            {"evidencePlanning": body["agent_evidence_planning"]}
            if "agent_evidence_planning" in body
            else {}
        ),
        **(
            {"propositionReview": body["agent_proposition_review"]}
            if "agent_proposition_review" in body
            else {}
        ),
        **(
            {
                "deliveryPolicy": delivery_policy.initial(
                    delivery,
                    adaptive=reading is not None,
                    reading_version=reading or delivery_policy.ADAPTIVE,
                    review_loop=body.get("agent_review_loop"),
                    review_schedule=body.get("agent_review_schedule"),
                    # Only the Web profile opts into both scheduling features.
                    # A reading-only opt-in keeps its original policy hash.
                    replacements=body.get("agent_dispatch") == APPROVED_FIRST
                    and reading is not None
                    and delivery == delivery_policy.V6_PROTOCOL,
                    gap_search=body.get("agent_dispatch") == APPROVED_FIRST
                    and reading is not None
                    and delivery == delivery_policy.V6_PROTOCOL
                    and not body.get("project_materials_only")
                    and "web" in (body.get("source_ids") or ["web"]),
                )
            }
            if delivery
            else {}
        ),
        **({"inquiryProtocol": "research-inquiries-v1"} if research else {}),
        "agentControl": {
            "strategy": INVESTIGATION_PROTOCOL,
            **({"dispatchPolicy": dispatch} if dispatch else {}),
            "cycle": CYCLE_PROTOCOL,
            **(
                {
                    "retrievalProfile": "hybrid-v1",
                    "contextProfile": "projection-v1",
                    "planningProfile": "paths-v1",
                    "collaborationProfile": "missions-v1",
                    "contextBudgetBytes": context_bytes,
                    **profiles,
                }
                if research
                else {}
            ),
            **({"policyProfile": profile} if profile else {}),
            "runtime": runtime,
            "parallelism": parallelism,
            "limits": limits,
            "actionsUsed": 0,
            "decisionSequence": 0,
            "pendingAction": None,
            "lastReceipt": None,
            "wait": None,
        },
    }


def approved_first(state):
    return (
        state.get("orchestrationProtocol") == PROTOCOL
        and (state.get("agentControl") or {}).get("dispatchPolicy") == APPROVED_FIRST
    )


def control(state):
    if state.get("orchestrationProtocol") is None:
        return None
    if state.get("orchestrationProtocol") != PROTOCOL:
        raise ResearchError("AGENT_PROTOCOL_CHANGED")
    result = state.get("agentControl")
    if not isinstance(result, dict):
        raise ResearchError("INVALID_AGENT_STATE")
    if result.get("dispatchPolicy") not in (None, APPROVED_FIRST):
        raise ResearchError("INVALID_AGENT_STATE")
    if result.get("runtime", "bounded") not in ("bounded", "tools"):
        raise ResearchError("INVALID_AGENT_STATE")
    if result.get("strategy") not in (None, INVESTIGATION_PROTOCOL):
        raise ResearchError("AGENT_STRATEGY_CHANGED")
    if "cycle" in result and (
        result["cycle"] != CYCLE_PROTOCOL
        or result.get("strategy") != INVESTIGATION_PROTOCOL
    ):
        raise ResearchError("AGENT_CYCLE_CHANGED")
    investigation_calibration.selected_profile(state)
    from . import delivery_policy

    delivery_policy.enabled(state)
    if state.get("inquiryProtocol") is not None and (
        state["inquiryProtocol"] != "research-inquiries-v1"
        or any(
            result.get(key) not in allowed for key, allowed in RESEARCH_PROFILES.items()
        )
        or type(result.get("contextBudgetBytes")) is not int
        or not 65536 <= result["contextBudgetBytes"] <= 1048576
    ):
        raise ResearchError("AGENT_RESEARCH_PROTOCOL_CHANGED")
    try:
        validate_limits(result.get("limits"))
        validate_parallelism(result.get("parallelism", 1))
    except ResearchError:
        raise ResearchError("INVALID_AGENT_STATE") from None
    if any(
        type(result.get(key)) is not int or result[key] < 0
        for key in ("actionsUsed", "decisionSequence")
    ) or any(
        result.get(key) is not None and not isinstance(result[key], dict)
        for key in ("pendingAction", "lastReceipt", "wait")
    ):
        raise ResearchError("INVALID_AGENT_STATE")
    return result


def usage(run, state):
    current = control(state)
    if current is None:
        return None
    counts = {"actions": current["actionsUsed"], "model_calls": 0, "source_pages": 0}
    if state.get("inquiryProtocol"):
        counts["embedding_calls"] = 0
    owner = run.projectId.userId_id
    for row in ResearchMemoryOperation.objects.filter(
        userId=owner, scope__startswith=f"research-model:v1:{run.pk}:"
    ).only("scope", "key", "requestHash", "result"):
        attempt = recovery_contracts.attempt(row.result)
        if (
            attempt["runId"] != run.pk
            or row.scope
            != f"research-model:v1:{run.pk}:{attempt['revision']}:{attempt['logicalTaskKey']}:{attempt['ordinal']}"
            or row.key != str(attempt["physicalAttempt"])
            or row.requestHash
            != bound_hash(
                {
                    "requestSha256": attempt["requestSha256"],
                    "targetSha256": attempt["targetSha256"],
                    "purpose": attempt["purpose"],
                }
            )
        ):
            raise ResearchError("MODEL_RECOVERY_CORRUPT_ATTEMPT")
        counts[
            "source_pages" if attempt["purpose"] == "source_page" else "model_calls"
        ] += 1
        if "embedding_calls" in counts and attempt["purpose"] in {
            "embedding_document",
            "embedding_query",
        }:
            counts["embedding_calls"] += 1
    return counts


def public_state(run, state):
    current = control(state)
    if current is None or state.get("purged"):
        return None
    action = current.get("pendingAction")
    wait = current.get("wait")
    if run.status == "running" and not state.get("foregroundWork") and not action:
        from . import agent_actions

        due = agent_actions.wait_until(run, state)
        if due is not None and due > timezone.now():
            wait = {
                "reason": "source_delay",
                "wake_at": iso_milliseconds(due),
                "message": "Waiting until an approved source page is due.",
                "gap_ids": [],
            }
    receipt = current.get("lastReceipt")
    from .parallel import public_children
    from .tool_loop import public_sessions

    profile = investigation_calibration.selected_profile(state)
    from . import delivery_policy

    return {
        "protocol": PROTOCOL,
        "mode": "agent",
        "research_protocol": state.get("inquiryProtocol"),
        "profiles": {
            key: current.get(key)
            for key in (
                "retrievalProfile",
                "contextProfile",
                "planningProfile",
                "collaborationProfile",
            )
        },
        "runtime": current.get("runtime", "bounded"),
        "strategy": current.get("strategy"),
        "cycle": current.get("cycle"),
        **(
            {"delivery_policy": delivery_policy.public(state)}
            if delivery_policy.enabled(state)
            else {}
        ),
        **(
            {
                "policy_profile": {
                    "profile_id": profile["profile_id"],
                    "profile_hash": profile["profile_hash"],
                    "stopping": profile["stopping"],
                }
            }
            if profile
            else {}
        ),
        "sessions": public_sessions(run, state),
        "parallelism": current.get("parallelism", 1),
        "subagents": public_children(run, state),
        "limits": dict(current["limits"]),
        "used": usage(run, state),
        "current_action": {
            "label": action.get("candidate", {}).get("label", ""),
            "summary": action.get("summary", ""),
            "gap_ids": action.get("gap_ids", []),
            "investigation": action.get("investigation", {}).get("assessment"),
        }
        if action
        else None,
        "last_receipt": {
            **{
                key: receipt.get(key)
                for key in ("label", "summary", "gap_ids", "status")
            },
            "investigation": receipt.get("investigation", {}).get("assessment"),
        }
        if receipt
        else None,
        "wait": dict(wait) if wait else None,
        "verified_progress": _public_progress(run, state),
    }


def _public_progress(run, state):
    saved = state.get("investigationProgress")
    if saved is None:
        return None
    from . import collection, investigation_progress

    investigation_progress.checked(
        saved,
        owner_id=run.projectId.userId_id,
        run_id=run.pk,
        revision=state["revision"],
        plan=json.loads(collection.plan_row(run, state).data),
    )
    return {
        "round": saved["round"],
        "new_core_milestones": len(saved["newCoreMilestoneKeys"]),
        "no_progress_rounds": saved["noProgressRounds"],
    }


def reserve_action(run, state, *, count=1):
    if not connection.in_atomic_block:
        raise ResearchError("AGENT_BUDGET_REQUIRES_TRANSACTION", 500)
    current = control(state)
    if type(count) is not int or not 1 <= count <= 4:
        raise ResearchError("INVALID_AGENT_PARALLELISM", 400)
    if current is None or state.get("foregroundWork"):
        return
    if (state.get("deliveryPolicy") or {}).get("config", {}).get(
        "reviewLoop"
    ) and current["actionsUsed"] + count > current["limits"]["actions"]:
        raise ResearchError("AGENT_BUDGET_EXHAUSTED")
    current["actionsUsed"] += count


def check_call_budget(run, state, purpose):
    if not connection.in_atomic_block:
        raise ResearchError("AGENT_BUDGET_REQUIRES_TRANSACTION", 500)
    current = control(state)
    if current is None:
        return
    if (state.get("deliveryPolicy") or {}).get("config", {}).get("reviewLoop"):
        key = "source_pages" if purpose == "source_page" else "model_calls"
        counts = usage(run, state)
        limit = current["limits"][key]
        if key == "source_pages":
            limit = min(limit, state["deliveryPolicy"]["config"]["maxSourceCalls"])
        if counts[key] >= limit:
            raise ResearchError("AGENT_BUDGET_EXHAUSTED")
    if purpose in {"embedding_document", "embedding_query"}:
        counts = usage(run, state)
        if not state.get("inquiryProtocol"):
            raise ResearchError("EMBEDDING_NOT_APPROVED")
        from . import inquiries

        approved = inquiries.approved_scope(run, state)
        limit = approved.get("limits", {}).get("maxEmbeddingCalls", 0)
        if counts.get("embedding_calls", 0) >= limit:
            raise ResearchError("EMBEDDING_BUDGET_EXHAUSTED")
