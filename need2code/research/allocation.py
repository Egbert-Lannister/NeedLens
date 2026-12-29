"""V2: identify optional first pages for a reviewed comparison, never rank them.

Only the discovery's own preview and a *different*, already completed source
receipt may be compared. No preview is an observation or a public search term.
"""

import json

from need2code.core.inquiry_models import ResearchDerivedTask
from need2code.core.models import AgentStep, CollectionCheckpointV3, ResearchTask
from need2code.sources.language import annotate
from need2code.sources.search_priority import _normal

from . import (
    agent_actions,
    decision_value,
    inquiries,
    probe_authority,
    search_quality,
    search_terms,
)
from .identity import bound_hash, stringify, text_hash
from .plans import task_key
from .replacement_reads import blocked_hosts, restricted
from .urls import canonical_url


def _discovery(spec, scope):
    """The scope must have no outstanding directed test attached to this job."""
    pivot = spec.get("searchPivot") or {}
    return (
        spec["kind"] == "discover"
        and spec["sourceId"] == "web"
        and spec.get("intent") == "context"
        and spec.get("hypothesisIds") == [scope[0]]
        and spec["language"] == scope[1]
        and (spec.get("region") or "") == scope[2]
        and not any(spec.get(k) for k in ("gapId", "checkpointId", "url", "urls"))
        and not pivot.get("target")
        and pivot.get("gapKind") not in {"counterevidence", "challenge_test"}
    )


def _preview(spec, lead):
    """Omit whole unsafe or oversized leads. Never crop a qualifying detail."""
    fields = {
        "title": lead.get("title") or "",
        "snippet": lead.get("snippet") or "",
        "query": spec["query"],
        "expectedInformation": spec.get("expectedInformation") or spec["rationale"],
    }
    if not fields["title"].strip() or any(
        len(value) > 640 or search_terms._UNSAFE.search(_normal(value))
        for value in fields.values()
    ):
        return None
    return fields


def _basis(lead, item, sibling, original):
    """Distinguish a duplicate preview from a same-issuer second document.

    A hostname alone does not establish common authorship. Keep independent
    publishers, contributor channels and conflicting or one-sided author IDs.
    """
    title = lead.get("title") or ""
    snippet = lead.get("snippet") or ""
    same_title = bool(title and title == item.get("title"))
    for key in ("author", "authorId", "publisher"):
        authors = {
            stringify(row.get(key) or (row.get("metadata") or {}).get(key))
            for row in (item, original, lead)
        }
        if len(authors) > 1:
            return None
    if lead["url"] == item["url"]:
        if same_title and snippet in item["text"]:
            return "reviewed_url"
        return None
    host, reference = search_quality._location(lead)
    prior_host, prior_reference = search_quality._location(item)
    if not host or host != prior_host:
        return None
    if not all(
        search_quality.issuer_page(row, _normal(row.get("title") or ""))
        for row in (lead, item)
    ):
        return None
    if (
        snippet
        and title == original.get("title")
        and snippet == original.get("snippet")
    ):
        return "repeated_preview"
    if same_title and snippet and snippet in item["text"]:
        return "shared_origin"
    if sibling and reference and prior_reference:
        return "same_discovery"
    return None


def _used(run, state, task):
    policy = state["deliveryPolicy"]
    if (
        text_hash(task.taskKey) in policy.get("replacementKeys", [])
        or any(
            task.pk in (entry.get("root"), entry.get("taskId"), *entry["inputs"])
            for entry in policy.get("searchTrail", [])
        )
        or any(
            task.pk == b.get("selected")
            or task.pk == (b.get("dispatch") or {}).get("paused")
            or any(r.get("task") == task.pk for r in b.get("returns", []))
            for b in policy.get("reviewBatches", [])
        )
        or CollectionCheckpointV3.objects.filter(
            runId=run.pk, revision=state["revision"], taskKey=task.taskKey
        ).exists()
    ):
        return True
    # A coordinator's own pending comparison also contains the donor's ID.
    # Only source work (including a child of a parallel step) starts that task.
    for raw in AgentStep.objects.filter(runId=run, input__contains=task.pk).values_list(
        "input", flat=True
    ):
        work = json.loads(raw)
        children = (work.get("request") or {}).get("children", [])
        if any(
            row.get("context", {}).get("taskId") == task.pk
            for row in (work, *(child["work"] for child in children))
        ):
            return True
    return False


def _reviewed(run, state, source, feedback, tasks, proofs):
    """Recover the exact completed source page behind a passing, fresh citation."""
    refs = set(feedback["freshRefs"])
    current = [row for row in source["observations"] if row["ref"] in refs]
    fresh = probe_authority._fresh(run, state, current, *feedback["scope"])
    docs = {row["id"]: row for row in source["evidence"]}
    for finding in sorted(fresh, key=lambda f: f["ref"]):
        item = docs[finding["citation"]["evidenceId"]]
        meta = item.get("metadata") or {}
        if (
            item["sourceId"] != "web"
            or item["kind"] != "article"
            or not item.get("method", "").startswith("python_public_page:")
            or item.get("externalId")
            or any(meta.get(k) for k in ("private", "imported", "memory"))
            or item["independentKey"] not in finding["independentKeys"]
        ):
            continue
        for pk, proof in proofs.items():
            row = tasks[pk]
            if row.status != "completed":
                continue
            spec = json.loads(row.spec)
            if (
                spec["sourceId"] != "web"
                or spec["kind"] != "extract"
                or spec["url"] != meta.get("requestedUrl")
                or finding["hypothesisId"] not in spec["hypothesisIds"]
                or finding["language"] != spec["language"]
                or (finding.get("region") or "") != (spec.get("region") or "")
            ):
                continue
            result = json.loads(row.result or "{}")
            if result.get("status") not in ("available", "partial") or not any(
                r.get("text") == item["text"]
                and all(item.get(k) == v for k, v in annotate(r).items())
                for r in result.get("evidence", [])
            ):
                continue
            inquiries.authorize_task(run, state, row)
            parent = tasks[json.loads(proof.data)["parentTaskId"]]
            original = next(
                lead
                for lead in json.loads(parent.result)["candidates"]
                if lead["url"] == spec["url"]
            )
            yield finding, item, row, parent, original


def candidates(run, state, source, feedback, unused, page):
    policy = state["deliveryPolicy"]
    scope = feedback["scope"]
    booked = policy["activeReview"]["reserved"]
    plan = source["plan"]
    if (
        not booked
        or not feedback["freshRefs"]
        or any(f["role"] == "oppose" for f in feedback["findings"])
        or state.get("agentControl", {}).get("pendingAction")
        or not inquiries.enabled(state)
    ):
        return []
    direct = next(
        h["requiresDirectFeedback"] for h in plan["hypotheses"] if h["id"] == scope[0]
    )
    ready = agent_actions._ready_tasks(run, list(unused))
    if not ready:
        return []
    tasks = {
        t.pk: t
        for t in ResearchTask.objects.filter(runId=run, revision=state["revision"])
    }
    proofs = {
        d.task_id: d
        for d in ResearchDerivedTask.objects.filter(
            task_id__in=tasks,
            kind="source_followup",
            inquiry__runId=run,
            inquiry__revision=state["revision"],
        ).order_by("task_id")
    }
    reviewed = list(_reviewed(run, state, source, feedback, tasks, proofs))
    if not reviewed:
        return []
    blocked = blocked_hosts(tasks.values())
    approved = {task_key(t) for t in plan["tasks"]}
    explicit = stringify(
        [run.objective, run.config, run.githubRepoUrl, plan]
    ).casefold()
    owners: dict[str, set[str]] = {}
    for row in tasks.values():
        if row.status == "completed" and json.loads(row.spec)["kind"] == "discover":
            for lead in json.loads(row.result or "{}").get("candidates", [])[:6]:
                if lead.get("sourceId") == "web":
                    owners.setdefault(canonical_url(lead["url"]), set()).add(row.pk)
    known: dict[str, set[str]] = {}
    for item in source["evidence"]:
        if item["kind"] != "search_snippet" and item["sourceId"] == "web":
            known.setdefault(canonical_url(item["url"]), set()).add(item["id"])
    result = []
    for task in ready:
        proof = proofs.get(task.pk)
        spec = json.loads(task.spec)
        if (
            not proof
            or task.taskKey in approved
            or task.taskKey != task_key(spec)
            or booked[task.pk] != text_hash(task.spec)
            or spec["kind"] != "extract"
            or spec["sourceId"] != "web"
            or restricted(spec["url"], blocked)
            or canonical_url(spec["url"]).casefold() in explicit
            or _used(run, state, task)
        ):
            continue
        inquiries.authorize_task(run, state, task)
        parent = tasks[json.loads(proof.data)["parentTaskId"]]
        request = json.loads(parent.spec)
        if (
            parent.status != "completed"
            or not parent.result
            or request not in plan["tasks"]
            or not _discovery(request, scope)
            or owners.get(canonical_url(spec["url"])) != {parent.pk}
        ):
            continue
        leads = json.loads(parent.result)["candidates"][:6]
        matches = [(i, v) for i, v in enumerate(leads) if v["url"] == spec["url"]]
        if len(matches) != 1:
            continue
        [(index, lead)] = matches
        if spec != {
            **request,
            "kind": "extract",
            "url": lead["url"],
            "id": f"{request['id']}:original:{index}",
        }:
            continue
        preview = _preview(request, lead)
        if preview is None:
            continue
        offered = set()
        for finding, item, prior, root, original in reviewed:
            if finding["ref"] in offered or known.get(
                canonical_url(spec["url"]), set()
            ) - {item["id"]}:
                continue
            basis = _basis(lead, item, root.pk == parent.pk, original)
            if not basis or direct and basis != "reviewed_url":
                continue
            offered.add(finding["ref"])
            result.append(
                {
                    "task": task.pk,
                    "trigger": finding["ref"],
                    "specHash": proof.specHash,
                    "reserved": dict(page),
                    "basis": basis,
                    "lead": {
                        "sourceId": "web",
                        "intent": "context",
                        "title": preview["title"],
                        "snippet": preview["snippet"],
                        "sameHost": True,
                        "reviewedIndependentKeyHash": text_hash(item["independentKey"]),
                    },
                    "parent": {k: preview[k] for k in ("query", "expectedInformation")},
                    "reviewHash": finding["reviewHash"],
                    "bindingHash": source["analysisAdmission"]["rounds"][-1][
                        "bindingHash"
                    ],
                    "provenanceHash": bound_hash(
                        [
                            proof.data,
                            prior.pk,
                            text_hash(prior.result),
                            proofs[prior.pk].data,
                            finding["citation"],
                        ]
                    ),
                    "marginalCost": dict(decision_value.RETAINED),
                }
            )
    return result


def intact(batch, task):
    """Dispatch and later spend may change. The proposed exchange may not."""
    donor = {
        k: v
        for k, v in batch["transfer"].items()
        if k not in ("receiver", "released", "spent")
    }
    return (
        task.completedAt is None
        and task.error is None
        and task.nextAttemptAt is None
        and batch["choice"].get("releaseHash") == bound_hash(donor)
        and donor.get("bindingHash") == batch["bindingHash"]
        and batch["choice"]["decision"] == "search"
        and batch["status"] == "queued"
        and bool(batch["selected"])
        and batch["selected"] != task.pk
    )


def replace(run, state, task, enqueue):
    """Validate the new queue row while the caller still holds its savepoint.

    Admission appends only to these two lists. A DB rollback cannot undo such
    Python-side changes, including a deferred proposal on a rejected exchange.
    """
    policy = state["deliveryPolicy"]
    if (
        policy["activeReview"]["reserved"].get(task.pk) != text_hash(task.spec)
        or _used(run, state, task)
        or not agent_actions._ready_tasks(run, [task])
    ):
        return None, "booking_changed"
    keys = ("searchTrail", "deferredProposals")
    saved = {k: list(policy[k]) for k in keys if k in policy}
    accepted = False
    try:
        selected, status = enqueue()
        if not selected:
            return None, status
        trail = policy.get("searchTrail", [])
        if (
            status != "queued"
            or len(trail) != len(saved.get("searchTrail", [])) + 1
            or trail[-1].get("taskId") != selected
            or not ResearchDerivedTask.objects.filter(
                task_id=selected,
                kind="query",
                task__runId=run,
                task__revision=state["revision"],
                task__status="pending",
                task__attempts=0,
            ).exists()
        ):
            return None, "query_not_admitted"
        accepted = True
        return selected, status
    finally:
        if not accepted:
            for key in keys:
                if key in saved:
                    policy[key] = saved[key]
                else:
                    policy.pop(key, None)
