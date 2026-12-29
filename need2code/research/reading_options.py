"""Offer the reviewed-probe coordinator a bounded set of untrusted previews.

A choice is a local reading preference, not approval, admission or evidence.
Only the original discovery's title and snippet may enter the model request.
"""

import json
from collections import defaultdict

from need2code.core.inquiry_models import ResearchDerivedTask
from need2code.core.models import ResearchTask
from need2code.sources.language import annotate

from . import (
    allocation,
    analysis,
    body_terms,
    delivery_policy,
    evidence,
    inquiries,
    search_terms,
)
from .access import authorize_evidence
from .identity import bound_hash, stringify, text_hash
from .plans import task_key
from .replacement_reads import blocked_hosts
from .urls import canonical_url

MAX_OPTIONS = 6


def _fresh(source, feedback):
    rounds = source["analysisAdmission"]["rounds"]
    if not rounds or not feedback.get("freshRefs"):
        return False
    latest = set(rounds[-1]["keys"])
    claims = {
        c["id"] for c in source["claims"] if c["data"]["analysisWorkKey"] in latest
    }
    refs = {
        f["ref"]
        for f in source["observations"]
        if f["claimId"] in claims
        and (f["hypothesisId"], f["language"], f.get("region") or "")
        == tuple(feedback["scope"])
    }
    return set(feedback["freshRefs"]) == refs


def _unused(source, scope):
    """Never offer another part or a copy of an already admitted original."""
    manifest = source["analysisAdmission"]
    read = {u["evidenceId"] for u in manifest["units"] if u["admitted"]}
    seen = {m["contentHash"] for m in source["evidence"] if m["id"] in read}
    eligible = {
        u["evidenceId"]
        for u in manifest["units"]
        if (u["hypothesisId"], u["market"]["language"], u["market"].get("region") or "")
        == tuple(scope)
    }
    for item in source["evidence"]:
        meta = item.get("metadata") or {}
        if (
            item["id"] in eligible
            and item["id"] not in read
            and item["contentHash"] not in seen
            and item["sourceId"] == "web"
            and item["kind"] == "article"
            and item.get("method", "").startswith("python_public_page:")
            and not item.get("externalId")
            and meta.get("requestedUrl") == item["url"]
            and not any(
                meta.get(k)
                for k in (
                    "private",
                    "memory",
                    "imported",
                    "excluded",
                    "superseded",
                    "deleted",
                    "directFeedbackVerified",
                    "researchAnalysisV1",
                )
            )
            and manifest["materialHashes"].get(item["id"]) == bound_hash(item)
        ):
            yield item


def _approved_preview(parent, task, plan, scope, blocked):
    spec = json.loads(parent.spec)
    child = json.loads(task.spec)
    pivot = spec.get("searchPivot") or {}
    if (
        spec not in plan["tasks"]
        or spec["sourceId"] != "web"
        or spec["kind"] != "discover"
        or spec.get("intent") != "context"
        or spec["language"] != scope[1]
        or (spec.get("region") or "") != scope[2]
        or scope[0] not in spec["hypothesisIds"]
        or any(spec.get(k) for k in ("gapId", "checkpointId", "url", "urls"))
        or pivot.get("target")
        or pivot.get("gapKind") in {"counterevidence", "challenge_test"}
        or parent.taskKey != task_key(spec)
        or parent.status != "completed"
        or not parent.completedAt
        or not parent.attempts
        or task.taskKey != task_key(child)
    ):
        return None
    result = json.loads(parent.result or "{}")
    if result.get("status") not in ("available", "partial"):
        return None
    matches = [
        (i, r)
        for i, r in enumerate(result.get("candidates", [])[:6])
        if r["url"] == child["url"]
    ]
    if len(matches) != 1:
        return None
    ((index, lead),) = matches
    if (
        lead.get("sourceId") != "web"
        or any(
            lead.get(k) or (lead.get("metadata") or {}).get(k)
            for k in ("private", "memory", "imported")
        )
        or lead.get("language", scope[1]) != scope[1]
        or (lead.get("region") or "") != scope[2]
        or child
        != {
            **spec,
            "id": f"{spec['id']}:original:{index}",
            "kind": "extract",
            "url": lead["url"],
        }
        or not next(search_terms._windows([lead], [], blocked), None)
    ):
        return None
    preview = allocation._preview(spec, lead)
    if not preview or not all(
        body_terms._safe(v) for v in (preview["title"], preview["snippet"]) if v
    ):
        return None
    return {"title": preview["title"], "snippet": preview["snippet"]}


def _dependencies(policy):
    used = set()
    for entry in policy.get("searchTrail", []):
        used.update([entry["root"], entry["taskId"], *entry["inputs"]])
    for batch in policy.get("reviewBatches", []):
        used.add(batch.get("selected"))
        used.add((batch.get("dispatch") or {}).get("paused"))
        used.update(r["task"] for r in batch.get("returns", []))
    return used


def _returned(task, item):
    """Bind the exact archived extraction, including title, method and metadata."""
    result = json.loads(task.result or "{}")
    if not task.attempts or result.get("status") not in ("available", "partial"):
        return False
    for raw in result.get("evidence", []):
        if raw.get("url") != item["url"] or raw.get("text") != item["text"]:
            continue
        original = annotate(raw)
        if {
            **original,
            **evidence.identity(original),
            "id": item["id"],
            "hypothesisIds": item["hypothesisIds"],
        } == item:
            return True
    return False


def options(run, state, source, feedback):
    """Called only on the current verified checkpoint, before the decision."""
    policy = state["deliveryPolicy"]
    if (
        policy["config"].get("reviewLoop") != delivery_policy.TEST_LOOP
        or not inquiries.enabled(state)
        or state.get("contentBlock")
        or state.get("purged")
        or not _fresh(source, feedback)
    ):
        return []
    scope = feedback["scope"]
    plan = source["plan"]
    hypothesis = next((h for h in plan["hypotheses"] if h["id"] == scope[0]), None)
    if (
        not hypothesis
        or not hypothesis.get("evidenceTest")
        or hypothesis.get("requiresDirectFeedback")
    ):
        return []
    originals = {m["url"]: m for m in _unused(source, scope)}
    if len(originals) < 2:
        return []
    explicit = stringify(
        [run.objective, run.config, run.githubRepoUrl, plan]
    ).casefold()
    approved = {task_key(t) for t in plan["tasks"]}
    dependencies = _dependencies(policy)
    tasks = {
        r.pk: r
        for r in ResearchTask.objects.filter(runId=run, revision=state["revision"])
    }
    blocked = blocked_hosts(tasks.values())
    owners = defaultdict(set)
    for row in tasks.values():
        if row.status == "completed" and json.loads(row.spec)["kind"] == "discover":
            for lead in json.loads(row.result or "{}").get("candidates", [])[:6]:
                if lead.get("sourceId") == "web":
                    owners[canonical_url(lead["url"])].add(row.pk)
    proofs = ResearchDerivedTask.objects.filter(
        task_id__in=tasks,
        task__status="completed",
        task__completedAt__isnull=False,
        kind="source_followup",
        inquiry__runId=run,
        inquiry__revision=state["revision"],
    ).order_by("task__completedAt", "task_id")
    choices = []
    offered_content = set()
    for proof in proofs:
        task = tasks[proof.task_id]
        spec = json.loads(task.spec)
        parent = tasks.get(json.loads(proof.data).get("parentTaskId"))
        item = originals.get(spec.get("url"))
        if (
            not item
            or not parent
            or item["contentHash"] in offered_content
            or task.taskKey in approved
            or spec["kind"] != "extract"
            or spec["sourceId"] != "web"
            or task.pk in dependencies
            or parent.pk in dependencies
            or text_hash(task.taskKey) in policy.get("replacementKeys", [])
            or canonical_url(item["url"]).casefold() in explicit
            or owners[canonical_url(item["url"])] != {parent.pk}
            or not analysis.eligible(item, plan, hypothesis, spec)
            or not _returned(task, item)
        ):
            continue
        preview = _approved_preview(parent, task, plan, scope, blocked)
        if not preview:
            continue
        inquiries.authorize_task(run, state, task)
        choices.append(
            {
                "id": item["id"],
                **preview,
                "independentKeyHash": text_hash(item["independentKey"]),
            }
        )
        offered_content.add(item["contentHash"])
        if len(choices) == MAX_OPTIONS:
            break
    if len(choices) < 2:
        return []
    offered = {v["id"] for v in choices}
    authorize_evidence(
        run.projectId.userId_id,
        run.projectId_id,
        [m for m in source["evidence"] if m["id"] in offered],
    )
    return choices
