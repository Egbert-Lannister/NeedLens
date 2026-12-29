"""Prioritize a booked sibling extraction before its body is known.

No reservation moves and neither task is dropped. Only an existing optional
discovery's own siblings compete. The usual head of queue has veto power.
"""

import json
from collections import defaultdict

from need2code.core.inquiry_models import ResearchDerivedTask
from need2code.core.models import ResearchTask

from . import agent_actions, allocation, inquiries, page_transfer, reading_options
from .identity import bound_hash, stringify, text_hash
from .plans import task_key
from .replacement_reads import blocked_hosts
from .urls import canonical_url


def options(run, state, source, feedback):
    policy = state["deliveryPolicy"]
    booked = policy["activeReview"]["reserved"]
    if len(booked) < 2:
        return []
    plan = source["plan"]
    scope = feedback["scope"]
    question = next(h for h in plan["hypotheses"] if h["id"] == scope[0])
    if question["requiresDirectFeedback"]:
        return []
    unused = (
        page_transfer._unused(run, state)
        .filter(pk__in=booked)
        .order_by("createdAt", "pk")
    )
    rows = []
    for row in unused:
        spec = json.loads(row.spec)
        if (
            spec["kind"] == "extract"
            and spec["sourceId"] == "web"
            and booked[row.pk] == text_hash(row.spec)
        ):
            rows.append(row)
    if len(rows) < 2:
        return []
    candidates = agent_actions._ready_tasks(run, rows)
    tasks = {
        r.pk: r
        for r in ResearchTask.objects.filter(runId=run, revision=state["revision"])
    }
    proofs = {
        p.task_id: p
        for p in ResearchDerivedTask.objects.filter(
            task_id__in=[r.pk for r in candidates],
            kind="source_followup",
            inquiry__runId=run,
            inquiry__revision=state["revision"],
        )
    }
    owners = defaultdict(set)
    for row in tasks.values():
        if row.status == "completed" and json.loads(row.spec)["kind"] == "discover":
            for lead in json.loads(row.result or "{}").get("candidates", [])[:6]:
                if lead.get("sourceId") == "web":
                    owners[canonical_url(lead["url"])].add(row.pk)
    blocked = blocked_hosts(tasks.values())
    explicit = stringify(
        [run.objective, run.config, run.githubRepoUrl, plan]
    ).casefold()
    approved = {task_key(t) for t in plan["tasks"]}
    used = reading_options._dependencies(policy)
    groups = defaultdict(list)
    for task in candidates:
        proof = proofs.get(task.pk)
        if (
            not proof
            or booked[task.pk] != text_hash(task.spec)
            or task.taskKey in approved
        ):
            continue
        root = tasks.get(json.loads(proof.data).get("parentTaskId"))
        spec = json.loads(task.spec)
        url = canonical_url(spec["url"])
        if (
            not root
            or root.pk in used
            or url.casefold() in explicit
            or owners[url] != {root.pk}
            or not allocation._discovery(json.loads(root.spec), scope)
            or allocation._used(run, state, task)
        ):
            continue
        inquiries.authorize_task(run, state, task)
        preview = reading_options._approved_preview(root, task, plan, scope, blocked)
        if preview:
            groups[root.pk].append(
                {
                    "id": task.pk,
                    "source": "web",
                    "intent": "context",
                    "kind": "extract",
                    "query": spec["query"],
                    "receipt": bound_hash([proof.data, root.result]),
                    **preview,
                }
            )
    return next((g for g in groups.values() if len(g) == 2), [])


def bind(choice, data):
    if choice["decision"] != "prefer":
        return
    pair = {r["id"]: r for r in data["pending"] if r.get("kind") == "extract"}
    target = choice["task"]
    values = choice.get("pageValues") or []
    if target not in pair:
        if values:
            raise ValueError
        return
    prices = {v["task"]: v for v in values}
    if len(prices) != 2 or prices.keys() != pair.keys():
        raise ValueError
    other = next(k for k in pair if k != target)
    if prices[target]["low"] <= prices[other]["high"]:
        raise ValueError
    return {"other": other, "offersHash": bound_hash(pair)}
