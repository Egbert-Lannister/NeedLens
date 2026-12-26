"""Replenish an unproductive web search from its already authorized response."""

import json
from urllib.parse import urlsplit

from need2code.core.inquiry_models import ResearchDerivedTask
from need2code.core.models import ResearchTask

from . import analysis, inquiries
from .collection import plan_row
from .identity import text_hash
from .plans import parse_plan, task_key

RESTRICTED = {
    "blocked",
    "access_denied",
    "permission_denied",
    "needs_login",
    "rate_limited",
    "needs_configuration",
}


def blocked_hosts(tasks):
    return {
        urlsplit(spec["url"]).hostname
        for row in tasks
        if (spec := json.loads(row.spec)).get("kind") == "extract"
        and spec.get("sourceId") == "web"
        and json.loads(row.result or "{}").get("status") in RESTRICTED
    }


def restricted(url, blocked):
    host = (urlsplit(url).hostname or "").rstrip(".")
    return any(
        host == name.rstrip(".") or host.endswith("." + name.rstrip("."))
        for name in blocked
        if name
    )


def _usable(plan, spec, originals, result):
    """A lead or an ineligible document cannot satisfy a search for originals."""
    # Only use the final URL from this task's validated response. Guessing
    # equivalent hosts here would conflate unrelated pages after a redirect.
    returned = {
        (row["url"], row["text"])
        for row in result.get("evidence", [])
        if row.get("sourceId") == spec["sourceId"] and row.get("kind") == "article"
    }
    for item in originals:
        if item["sourceId"] != spec["sourceId"] or (
            item.get("url") != spec["url"]
            and (item.get("url"), item["text"]) not in returned
        ):
            continue
        if any(
            analysis.eligible(item, plan, hypothesis, spec)
            for hypothesis in plan["hypotheses"]
            if hypothesis["id"] in spec["hypothesisIds"]
        ):
            return True
    return False


def replenish(run, state, originals, room):
    """One fresh URL per unsuccessful query per turn; never change existing tasks."""
    from . import delivery_policy

    if (
        room <= 0
        or not delivery_policy.enabled(state)
        or delivery_policy.closure_requested(state)
        or not inquiries.enabled(state)
    ):
        return False
    config = inquiries.approved_scope(run, state)["deliveryPolicy"]["config"]
    limit = config.get("maxReplacementReads", 0)
    if not limit:
        return False
    plan = json.loads(plan_row(run, state).data)
    tasks = list(
        ResearchTask.objects.filter(runId=run, revision=state["revision"]).order_by(
            "createdAt", "id"
        )
    )
    used = {row.taskKey for row in tasks}
    children: dict[str, list[ResearchTask]] = {}
    proofs = ResearchDerivedTask.objects.filter(
        task__in=tasks,
        kind="source_followup",
        inquiry__runId=run,
        inquiry__revision=state["revision"],
    )
    by_id = {row.pk: row for row in tasks}
    for proof in proofs:
        parent_id = json.loads(proof.data).get("parentTaskId")
        children.setdefault(parent_id, []).append(by_id[proof.task_id])
    added = 0
    policy = state["deliveryPolicy"]
    replacements = set(policy.get("replacementKeys", []))
    blocked = blocked_hosts(tasks)
    for parent in tasks:
        spec = json.loads(parent.spec)
        if (
            spec["kind"] != "discover"
            or spec["sourceId"] != "web"
            or parent.status != "completed"
        ):
            continue
        prior = children.get(parent.pk, [])
        if (
            not prior
            or len(prior) >= config["maxExtractsPerDiscovery"] + limit
            or sum(text_hash(child.taskKey) in replacements for child in prior) >= limit
            or any(child.status not in {"completed", "failed"} for child in prior)
        ):
            continue
        # Reauthorize both ends of the binding. A changed result, spec, or
        # parent is a hard failure even when it contains a plausible URL.
        found = False
        for child in prior:
            inquiries.authorize_task(run, state, child)
            child_spec = json.loads(child.spec)
            if child.status == "completed" and _usable(
                plan, child_spec, originals, json.loads(child.result or "{}")
            ):
                found = True
        if found:
            continue
        result = json.loads(parent.result or "{}")
        for index, entry in enumerate(result.get("candidates", [])[:6]):
            if entry["sourceId"] != spec["sourceId"] or restricted(
                entry["url"], blocked
            ):
                continue
            followup = {
                **spec,
                "id": f"{spec['id']}:original:{index}",
                "kind": "extract",
                "url": entry["url"],
            }
            checked = parse_plan({**plan, "tasks": [followup]})["tasks"][0]
            key = task_key(checked)
            if key in used:
                continue
            inquiries.enqueue_followups(run, state, parent, [checked], result)
            if ResearchTask.objects.filter(
                runId=run, revision=state["revision"], taskKey=key
            ).exists():
                used.add(key)
                policy.setdefault("replacementKeys", []).append(text_hash(key))
                policy["deferredProposals"] = [
                    item
                    for item in policy["deferredProposals"]
                    if task_key(item["spec"]) != key
                ]
                added += 1
            break
        if added >= room:
            break
    return bool(added)
