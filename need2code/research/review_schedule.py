"""Time the first review while a bounded follow-up is still affordable.

The normal dispatcher owns authorization, dependencies, retry fences and all
debits. Here we may only narrow an already-eligible batch. No booking released
by a forecast or a completed review ever offsets a physical attempt.
"""

import json

from django.utils import timezone

from need2code.compat import iso_milliseconds
from need2code.core.models import ResearchTask

from . import delivery_policy as delivery
from .collection import plan_row


def enabled(state):
    return (state.get("deliveryPolicy") or {}).get("config", {}).get(
        "reviewSchedule"
    ) in delivery.EARLY_SCHEDULES


def headroom(state, total, room, *, pending, before_read):
    """Separate lifetime capacity from no-new-original progress guards."""
    limits = state["agentControl"]["limits"]
    reserve = delivery.reserve(state)
    remaining = {k: limit - total[k] for k, limit in limits.items()}
    remaining["source_pages"] = min(
        remaining["source_pages"],
        delivery.CONFIG["maxSourceCalls"] - total["source_pages"],
    )
    usable = {
        "source_pages": remaining["source_pages"],
        "actions": remaining["actions"] - reserve,
        "model_calls": remaining["model_calls"]
        - reserve
        - delivery.CONFIG["explorationTurnAllowance"],
    }
    # Include the currently proposed read and both checks until actual receipts
    # replace that reservation. A probe can return two independently read pages.
    initial = 3 * int(before_read)
    pages = delivery.CONFIG["maxExtractsPerDiscovery"]
    need = {
        "source_pages": 1 + pages,
        "actions": initial + 2 + 4 * pages,
        "model_calls": initial + 1 + 3 * pages,
    }
    free = {
        k: v - (pending if k in ("actions", "source_pages") else 0)
        for k, v in usable.items()
    }
    # Before the next successful fetch, the existing no-progress guards
    # still apply. A newly received original resets those guards, not quotas.
    can_follow = (
        room["actions"] >= initial + 1 + need["source_pages"]
        and room["source_pages"] >= need["source_pages"]
        and all(free[k] >= need[k] for k in need)
    )
    return {
        "spent": total,
        "deliveryReserve": reserve,
        "explorationReserve": delivery.CONFIG["explorationTurnAllowance"],
        "pendingPages": pending,
        "uncommitted": free,
        "progressRoom": room,
        "followupCost": need,
        "fitsWithoutTransfer": can_follow,
    }


def boundary(run, state, total, room, ready, *, before_read):
    # Dependencies and delayed retries still own their first remaining page.
    # Being absent from the dispatch menu does not release their reservation.
    pending = delivery._pending(run, state).count()
    info = headroom(state, total, room, pending=pending, before_read=before_read)
    return {
        **info,
        "at": iso_milliseconds(timezone.now()),
        "ready": [t.pk for t in ready],
    }


def _independent(seed, candidate):
    # Multiple results of the same question are options for the upcoming review.
    # Only required discovery in a different question or a protected challenge
    # can share this dispatch. Extraction is a review opportunity in its own right.
    if candidate["kind"] != "discover" or candidate.get("intent") not in (
        "support",
        "challenge",
    ):
        return False
    return set(candidate["hypothesisIds"]).isdisjoint(seed["hypothesisIds"]) or (
        candidate.get("intent") == "challenge" and seed.get("intent") != "challenge"
    )


def batch(run, state, siblings, width):
    from . import research_loop

    seed = siblings[0]
    if width < 2 or not enabled(state):
        return [seed]
    # The width is recalculated only at a fresh, transactional dispatch boundary.
    total, room = research_loop._room(
        run, state, delivery.exploration_usage(run, state)
    )
    specs = {
        pk: json.loads(spec)
        for pk, spec in ResearchTask.objects.filter(
            runId=run,
            revision=state["revision"],
            pk__in=[s["ref"] for s in siblings],
            status="pending",
            startedAt=None,
            attempts=0,
            nextAttemptAt=None,
        ).values_list("pk", "spec")
    }
    initial = specs.get(seed["ref"])
    if not initial or state["deliveryPolicy"].get("activeReview"):
        return [seed]
    # Keep an extraction before the feedback boundary if we have only a discovery.
    first = int(initial["kind"] == "discover")
    # The seed and each sibling already own a pending page. Price that
    # commitment once, including delayed dependencies outside the ready list.
    committed = delivery._pending(run, state).count()
    head = headroom(state, total, room, pending=committed, before_read=True)
    free, cost = head["uncommitted"], head["followupCost"]
    if (
        free["model_calls"] < cost["model_calls"]
        or free["source_pages"] < cost["source_pages"] + first
        or free["actions"] < cost["actions"] + first
    ):
        return [seed]
    # A successful extraction may reset the progress guard, but never rely on it.
    width = min(
        width,
        committed,
        room["source_pages"] - cost["source_pages"] - first,
        room["actions"] - 4 - cost["source_pages"] - first,
    )
    if width < 2:
        return [seed]
    planned = json.loads(plan_row(run, state).data)["tasks"]
    chosen = [seed]
    for sibling in siblings[1:]:
        spec = specs.get(sibling["ref"])
        if (
            spec
            and spec in planned
            and all(_independent(specs[c["ref"]], spec) for c in chosen)
        ):
            chosen.append(sibling)
            if len(chosen) == width:
                break
    return chosen
