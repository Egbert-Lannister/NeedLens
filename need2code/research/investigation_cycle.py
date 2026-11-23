"""Versioned, approved-scope interleaving; frozen domain inputs stay unchanged."""

from .persistence import ResearchError

PROTOCOL = "research-investigation-cycle-v1"


def enabled(state):
    return (
        state.get("orchestrationProtocol") == "research-agent-v1"
        and state.get("agentControl", {}).get("strategy") == "research-investigation-v1"
        and state.get("agentControl", {}).get("cycle") == PROTOCOL
    )


def active(run, state):
    return enabled(state) and run.currentStage in {"executing", "analyzing"}


def marker(work):
    if "agentCycle" not in work:
        return False
    if work["agentCycle"] != PROTOCOL:
        raise ResearchError("AGENT_CYCLE_CHANGED")
    return True


def authorize(run, state, work):
    if marker(work) and not active(run, state):
        raise ResearchError("AGENT_CYCLE_CHANGED")


def retire_changed_analysis(run, state, plan, previous):
    """Discard only derivations whose original identity changed in this page.

    A duplicate original can acquire another approved hypothesis during later
    collection. Its full identity, and thus analysis/review seals, then change
    even though its text does not. Frozen steps and physical receipts remain
    intact for audit; unrelated originals retain their completed work.
    """
    import json

    from need2code.core.models import (
        ResearchClaimV3,
        ResearchGapV3,
        ResearchProcessedEvidenceV3,
    )

    from . import analysis
    from .identity import bound_hash, stringify

    if not active(run, state):
        return
    current = {item["id"]: item for item in analysis.originals(run, state)}
    changed = [
        item
        for item in previous
        if bound_hash(item) != bound_hash(current.get(item["id"]))
    ]
    if not changed:
        return
    ids = {item["id"] for item in changed}
    hypotheses = {key for item in changed for key in item["hypothesisIds"]} | {
        key
        for identifier in ids
        for key in current.get(identifier, {}).get("hypothesisIds", [])
    }
    for row in ResearchClaimV3.objects.filter(runId=run.pk, revision=state["revision"]):
        if ids.intersection(json.loads(row.data)["evidenceIds"]):
            row.delete()
    keys = [item["key"] for item in analysis.works(run, state, plan, changed)]
    ResearchProcessedEvidenceV3.objects.filter(
        runId=run.pk, revision=state["revision"], evidenceId__in=keys
    ).delete()
    for gap in ResearchGapV3.objects.filter(
        runId=run.pk, revision=state["revision"], hypothesisId__in=hypotheses
    ):
        data = json.loads(gap.data)
        data["status"] = "open"
        data.pop("limitation", None)
        gap.status, gap.data = "open", stringify(data)
        gap.save(update_fields=["status", "data"])
