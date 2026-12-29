"""Reconsider an unopened lead from the fresh observation's own discovery.

Only second-page relevance deferrals can be reconsidered. No URL or new
search word comes from the model. A lead spends an uncommitted page, never
a retired task's page. The regular signed source follow-up owns admission.
"""

import json

from django.db import connection

from need2code.core.inquiry_models import ResearchDerivedTask
from need2code.core.models import ResearchTask

from . import body_terms, inquiries, review_schedule
from . import delivery_policy as policy
from .access import authorize_evidence
from .identity import bound_hash, text_hash
from .persistence import ResearchError
from .plans import parse_plan, task_key
from .replacement_reads import blocked_hosts, restricted


def headroom(state, total, room, pending, *, decision_pending):
    """Protect each pending discovery and its maximum possible extractions."""
    if len(pending) >= policy.CONFIG["maxPendingTasks"]:
        return False
    head = review_schedule.headroom(state, total, room, pending=0, before_read=False)
    available = head["uncommitted"]
    discoveries = sum(s["kind"] == "discover" for s in pending)
    pages = (
        len(pending)
        - discoveries
        + discoveries * policy.CONFIG["maxExtractsPerDiscovery"]
        + 1
    )
    reviews = 3 * pages + int(decision_pending)
    return (
        available["source_pages"] >= discoveries + pages
        and available["actions"] >= discoveries + pages + reviews
        and available["model_calls"] >= reviews
        and room["source_pages"] >= 1
        and room["actions"] >= 4 + int(decision_pending)
        and room["model_calls"] >= 3 + int(decision_pending)
    )


def preview(lead):
    """Show a complete safe heading and at most one complete safe first line.

    The preview is for navigation only. Never put it in outbound vocabularies,
    compare it to reviewed facts as evidence, or use it to cancel another page.
    """
    title = lead.get("title") or ""
    if not title.strip() or len(title) > 200 or not body_terms._safe(title):
        return None
    snippet = lead.get("snippet") or ""
    first = snippet.partition("\n")[0].strip()
    if len(first) > 240 or not body_terms._safe(first):
        first = ""
    return {"title": title, "preview": first, "abridged": first != snippet.strip()}


def matches(plan, spec, lead, index, entry, scope):
    """An exact parent candidate plus its own deferred, validated extract."""
    if (
        entry["reason"] != "weak_additional_lead"
        or entry["specHash"] != bound_hash(entry["spec"])
        or spec not in plan["tasks"]
        or spec.get("kind") != "discover"
        or spec.get("sourceId") != "web"
        or spec.get("intent") != "context"
        or any(spec.get(k) for k in ("gapId", "checkpointId", "url", "urls"))
        or (spec.get("searchPivot") or {}).get("target")
        or (spec.get("searchPivot") or {}).get("gapKind")
        in ("challenge_test", "counterevidence")
        or scope[0] not in spec["hypothesisIds"]
        or [spec["language"], spec.get("region") or ""] != list(scope[1:])
        or lead.get("sourceId") != "web"
        or lead.get("language", scope[1]) != scope[1]
        or (lead.get("region") or "") != scope[2]
        or any(
            lead.get(k) or (lead.get("metadata") or {}).get(k)
            for k in (
                "private",
                "imported",
                "memory",
                "superseded",
                "deleted",
                "excluded",
            )
        )
    ):
        return False
    child = {
        **spec,
        "id": f"{spec['id']}:original:{index}",
        "kind": "extract",
        "url": lead["url"],
    }
    return child == entry["spec"] and parse_plan({**plan, "tasks": [child]})[
        "tasks"
    ] == [child]


def _origin(run, state, source, data, tasks):
    from .probe_authority import _fresh

    fresh = _fresh(
        run,
        state,
        [f for f in source["observations"] if f["ref"] in data["freshRefs"]],
        *data["scope"],
    )
    cited = {f["citation"]["evidenceId"] for f in fresh}
    if len(cited) != 1 or {f["ref"] for f in fresh} != set(data["freshRefs"]):
        return
    doc = next((item for item in source["evidence"] if item["id"] in cited), None)
    if (
        not doc
        or doc.get("sourceId") != "web"
        or doc.get("kind") != "article"
        or doc.get("externalId")
        or not doc.get("method", "").startswith("python_public_page:")
    ):
        return
    meta = doc.get("metadata") or {}
    if not meta.get("requestedUrl") or any(
        meta.get(k)
        for k in ("private", "imported", "memory", "deleted", "superseded", "excluded")
    ):
        return
    children = list(
        ResearchDerivedTask.objects.filter(
            task_id__in=tasks,
            kind="source_followup",
            inquiry__runId=run,
            inquiry__revision=state["revision"],
        )
    )
    parents = {c.task_id: json.loads(c.data)["parentTaskId"] for c in children}
    origins = [
        t
        for t in tasks.values()
        if t.pk in parents
        and t.status == "completed"
        and json.loads(t.spec).get("url") == meta["requestedUrl"]
        and any(
            r.get("text") == doc["text"] and r.get("url") == doc["url"]
            for r in json.loads(t.result or "{}").get("evidence", [])
        )
    ]
    if len(origins) != 1:
        return
    child = origins[0]
    root = tasks.get(parents[child.pk])
    if (
        not root
        or root.status != "completed"
        or not root.attempts
        or not root.completedAt
        or list(parents.values()).count(root.pk)
        >= policy.CONFIG["maxExtractsPerDiscovery"]
    ):
        return
    inquiries.authorize_task(run, state, child)
    authorize_evidence(run.projectId.userId_id, run.projectId_id, [doc])
    return root


def options(run, state, source, data):
    """Called only on the contemporary, verified frontier, including at commit."""
    if not data.get("publicTerms") or policy.closure_requested(state):
        return []
    tasks = {
        r.pk: r
        for r in ResearchTask.objects.filter(runId=run, revision=state["revision"])
    }
    pending = [json.loads(t.spec) for t in tasks.values() if t.status == "pending"]
    current = state["deliveryPolicy"]["activeReview"]
    if not headroom(
        state, current["reviewed"], current["room"], pending, decision_pending=True
    ):
        return []
    parent = _origin(run, state, source, data, tasks)
    if not parent:
        return []
    spec = json.loads(parent.spec)
    response = json.loads(parent.result or "{}")
    if (
        response.get("status") not in ("partial", "available")
        or task_key(spec) != parent.taskKey
    ):
        return []
    existing = {t.taskKey for t in tasks.values()}
    denied = blocked_hosts(tasks.values())
    deferred = {
        d["spec"]["id"]: d
        for d in state["deliveryPolicy"]["deferredProposals"]
        if d["reason"] == "weak_additional_lead"
    }
    result = []
    for i, lead in enumerate(response.get("candidates", [])[:6]):
        entry = deferred.get(f"{spec['id']}:original:{i}")
        if not entry or not matches(
            source["plan"], spec, lead, i, entry, data["scope"]
        ):
            continue
        if task_key(entry["spec"]) in existing or restricted(lead["url"], denied):
            continue
        info = preview(lead)
        if not info:
            continue
        result.append(
            {
                "id": f"lead-{i + 1}",
                "kind": "deferred",
                "source": "web",
                "intent": "context",
                "parent": parent.pk,
                "specHash": entry["specHash"],
                "receipt": text_hash(parent.result),
                **info,
            }
        )
    return result


def enqueue(run, state, offer, total, room):
    """The coordinator regenerated the complete menu under the current transaction."""
    if not connection.in_atomic_block:
        raise ResearchError("INQUIRY_COMMIT_REQUIRES_TRANSACTION", 500)
    pending = [json.loads(t.spec) for t in policy._pending(run, state)]
    if not headroom(state, total, room, pending, decision_pending=False):
        return None, "reserve"
    tasks = ResearchTask.objects.filter(runId=run, revision=state["revision"])
    parent = tasks.select_for_update().get(pk=offer["parent"])
    entry = next(
        (
            d
            for d in state["deliveryPolicy"]["deferredProposals"]
            if d["reason"] == "weak_additional_lead"
            and d["specHash"] == offer["specHash"]
        ),
        None,
    )
    if (
        not entry
        or not parent.result
        or bound_hash(entry["spec"]) != offer["specHash"]
        or text_hash(parent.result) != offer["receipt"]
    ):
        raise ResearchError("DERIVED_QUERY_PROOF_CHANGED", 409)
    spec = entry["spec"]
    key = task_key(spec)
    if tasks.filter(taskKey=key).exists():
        return None, "lead_unavailable"
    inquiries.enqueue_followups(run, state, parent, [spec], json.loads(parent.result))
    task = tasks.filter(
        taskKey=key, status="pending", attempts=0, startedAt=None
    ).first()
    if not task:
        return None, "lead_unavailable"
    if json.loads(task.spec) != spec:
        raise ResearchError("DERIVED_QUERY_PROOF_CHANGED", 409)
    inquiries.authorize_task(run, state, task)
    return task.pk, "prefer"
