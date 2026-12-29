"""Replenish an unproductive web search from its already authorized response."""

import json
from urllib.parse import urlsplit

from django.utils.crypto import constant_time_compare, salted_hmac

from need2code.core.inquiry_models import ResearchDerivedTask
from need2code.core.models import ResearchGapV3, ResearchTask
from need2code.sources.transport import PageSizeExceeded, SourceError, parse_public_url

from . import analysis, inquiries
from .collection import plan_row
from .identity import bound_hash, text_hash
from .plans import parse_plan, task_key
from .urls import canonical_url

RESTRICTED = {
    "blocked",
    "access_denied",
    "permission_denied",
    "needs_login",
    "rate_limited",
    "needs_configuration",
}


_PAGE_PROOF = "localPageSizeProof"


class _Restrictions(set):
    """Host iteration remains compatible with issuer selection."""

    def __init__(self):
        super().__init__()
        self.pages: set[str] = set()


def _page_key(url):
    return canonical_url(str(parse_public_url(url)))


def _signature(run_id, revision, task_id, spec, result):
    # Do not trust an error string or a result supplied by a remote source.
    # Bind both the request and the complete local failure to one attempt's task.
    data = bound_hash([run_id, revision, task_id, spec, result])
    return salted_hmac(
        "early-review-v4:local-size:v1", data, algorithm="sha256"
    ).hexdigest()


def attest_size(call, request, value, failure):
    """Only the direct transport exception can mint the local receipt."""
    value.pop(_PAGE_PROOF, None)
    spec = request["task"]
    if (
        type(failure) is PageSizeExceeded
        and value.get("status") == "blocked"
        and spec.get("sourceId") == "web"
        and spec.get("kind") == "extract"
        and not spec.get("urls")
        and failure.matches(spec["url"])
    ):
        value[_PAGE_PROOF] = _signature(
            call.run_id, call.revision, request["pageGuard"]["taskId"], spec, value
        )


def _page_only(row, spec, result):
    proof = result.pop(_PAGE_PROOF, None)
    return (
        isinstance(proof, str)
        and len(proof) == 64
        and proof.isascii()
        and result.get("status") == "blocked"
        and getattr(row, "status", None) == "failed"
        and getattr(row, "runId_id", None)
        and getattr(row, "revision", None)
        and getattr(row, "pk", None)
        and constant_time_compare(
            proof,
            _signature(row.runId_id, row.revision, row.pk, spec, result),
        )
    )


def blocked_hosts(tasks):
    blocked = _Restrictions()
    for row in tasks:
        spec = json.loads(row.spec)
        if spec.get("kind") != "extract" or spec.get("sourceId") != "web":
            continue
        result = json.loads(row.result or "{}")
        if result.get("status") not in RESTRICTED:
            continue
        if _page_only(row, spec, result):
            blocked.pages.add(_page_key(spec["url"]))
        else:
            blocked.add(urlsplit(spec["url"]).hostname)
    return blocked


def restricted(url, blocked):
    if isinstance(blocked, _Restrictions) and blocked.pages:
        try:
            if _page_key(url) in blocked.pages:
                return True
        except (SourceError, ValueError):
            return True
    host = (urlsplit(url).hostname or "").rstrip(".")
    return any(
        host == name.rstrip(".") or host.endswith("." + name.rstrip("."))
        for name in blocked
        if name
    )


def guard_collector(collector, call):
    """Apply exclusions at dispatch as well as candidate admission."""
    blocked = blocked_hosts(
        ResearchTask.objects.filter(
            runId=call.run_id, revision=call.revision, status="failed"
        ).only("runId", "revision", "status", "spec", "result")
    )
    if blocked.pages:
        collector.page_guard = lambda url: not restricted(url, blocked)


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


def _peer_windows(run, state, plan, tasks, children, originals, blocked):
    """Reopen a receipt only if a read failed for the same open research gap."""
    from . import gap_search, primary_leads
    from .publisher_discovery import _owner

    policy = state["deliveryPolicy"]
    # Keep the original discovery ordinal when reordering a response.
    windows: dict[str, list[tuple[int, str, int, dict]]] = {}
    gaps = list(
        ResearchGapV3.objects.filter(
            runId=run.pk, revision=state["revision"], status="open"
        )
    )
    questions = {
        gid: q.pk
        for q in inquiries.questions(run, state)
        for gid in json.loads(q.data)["gap_ids"]
    }
    denied = {_owner(h.rstrip(".")) for h in blocked if h}
    for root in tasks.values():
        seed = json.loads(root.spec)
        if (
            root.status != "completed"
            or seed["kind"] != "discover"
            or seed["sourceId"] != "web"
            or seed not in plan["tasks"]
            or not (facets := primary_leads.replacement_facets(seed))
        ):
            continue
        trail = [e for e in policy.get("searchTrail", []) if e["root"] == root.pk]
        searches = [root, *(tasks[e["taskId"]] for e in trail)]
        # Do not fall through to arbitrary search order on this branch if
        # no peer record was found or the original is already available.
        windows.update({row.pk: [] for row in searches})
        target = gap_search._gap(seed, questions, gaps, plan)
        if not target:
            continue
        failed = found = False
        visited = set(denied)
        choices = []
        for parent in searches:
            prior = children.get(parent.pk, [])
            if parent.status != "completed" or not prior:
                continue
            if (
                parent != root
                and json.loads(parent.spec).get("gapId") != target[0].gapKey
            ):
                continue
            # Every response must be sealed by its own extraction. Recheck
            # each child, including the failed one on a later site search.
            usable = set()
            for child in prior:
                inquiries.authorize_task(run, state, child)
                if child.status not in {"completed", "failed"}:
                    return {}
                spec = json.loads(child.spec)
                url = spec["url"]
                visited.add(_owner(urlsplit(url).hostname or ""))
                if child.status == "completed" and _usable(
                    plan, spec, originals, json.loads(child.result or "{}")
                ):
                    usable.add(url)
                else:
                    failed = True
            result = json.loads(parent.result or "{}")
            if result.get("status") not in {"available", "partial"}:
                continue
            for i, row in enumerate(result.get("candidates", [])[:6]):
                if row.get("sourceId") != "web":
                    continue
                rank = primary_leads.replacement_rank(row, facets)
                if not rank:
                    continue
                if row["url"] in usable:
                    found = True
                choices.append((rank, parent.pk, i, row))
        if not failed or found:
            continue
        for rank, pk, i, row in sorted(choices, key=lambda item: -item[0]):
            if _owner(urlsplit(row["url"]).hostname or "") not in visited:
                windows[pk].append((rank, root.pk, i, row))
    return windows


def replenish(run, state, originals, room, *, primary_only=False):
    """One fresh URL per unsuccessful query per turn; never change existing tasks."""
    from . import capability_eval, delivery_policy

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
    focused = (
        config.get("analysisProfile") in delivery_policy.GAP_VERSIONS
        and config.get("gapSearch") == delivery_policy.GAP_SEARCH
    )
    if primary_only and not focused:
        return False
    if focused and (
        state.get("analysisAdmission")
        or state.get("contentBlock")
        or state.get("purged")
        or capability_eval.fixed_corpus(run, state)
    ):
        return False
    plan = json.loads(plan_row(run, state).data)
    tasks = list(
        ResearchTask.objects.filter(runId=run, revision=state["revision"]).order_by(
            "createdAt", "id"
        )
    )
    used = {row.taskKey for row in tasks}
    from . import page_transfer

    tasks = [row for row in tasks if not page_transfer.retired(state, row)]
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
    windows = {}
    selected = set()
    if focused:
        windows = _peer_windows(run, state, plan, by_id, children, originals, blocked)
        tasks.sort(key=lambda t: -windows[t.pk][0][0] if windows.get(t.pk) else 0)
    for parent in tasks:
        spec = json.loads(parent.spec)
        if (
            spec["kind"] != "discover"
            or spec["sourceId"] != "web"
            or parent.status != "completed"
            or (primary_only or parent.pk in windows)
            and not windows.get(parent.pk)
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
        if found and parent.pk not in windows:
            continue
        result = json.loads(parent.result or "{}")
        root = parent.pk
        if parent.pk in windows:
            root = windows[parent.pk][0][1]
            if root in selected:
                continue
            entries = [(i, row) for _, _, i, row in windows[parent.pk]]
        else:
            entries = list(enumerate(result.get("candidates", [])[:6]))
        for index, entry in entries:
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
                selected.add(root)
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
