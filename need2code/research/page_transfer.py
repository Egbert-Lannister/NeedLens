"""Transfer one booked, unused source page. No changes to any physical quota.

V1 is restricted to the exact reviewed article. V2 can compare other optional
lookups to this batch's reviewed original. A rejected replacement restores
the booking and the original task in the same database transaction.
"""

import json

from django.db import connection, transaction
from django.utils import timezone

from need2code.core.inquiry_models import ResearchDerivedTask
from need2code.core.models import AgentStep, CollectionCheckpointV3, ResearchTask

from . import delivery_policy, inquiries
from .identity import stringify, text_hash
from .persistence import ResearchError

RETIRED = "retired"
PAGE = {"actions": 1, "source_pages": 1, "model_calls": 0}


def reserve(ready, room):
    """Book at most the actually available first pages before any review."""
    # Three review actions now, a decision and three reviews for the new lead.
    capacity = min(room["source_pages"], room["actions"] - 7)
    return {row.pk: text_hash(row.spec) for row in ready[: max(0, capacity)]}


def _unused(run, state):
    return ResearchTask.objects.filter(
        runId=run,
        revision=state["revision"],
        status="pending",
        attempts=0,
        startedAt=None,
        completedAt=None,
        nextAttemptAt=None,
        error=None,
        result=None,
    )


def eligible(run, state, source, feedback):
    """New comparison rules must not change a sealed V1 decision context."""
    policy = state["deliveryPolicy"]
    booked = policy["activeReview"]["reserved"]
    if policy["config"].get("reviewLoop") in delivery_policy.VALUE_VERSIONS:
        from . import allocation

        rows = _unused(run, state).filter(pk__in=booked).order_by("createdAt", "pk")
        return allocation.candidates(run, state, source, feedback, rows, PAGE)
    scope = feedback["scope"]
    if not booked or any(f["role"] == "oppose" for f in feedback["findings"]):
        return []
    docs = {
        m["id"]: m
        for m in source["evidence"]
        if m["sourceId"] == "web"
        and m["kind"] == "article"
        and m.get("method", "").startswith("python_public_page:")
        and not m.get("metadata", {}).get("memory")
        and not m.get("externalId")
    }
    triggers = {
        f["citation"]["evidenceId"]: f["ref"]
        for f in source["observations"]
        if f["ref"] in feedback["freshRefs"] and f["citation"]["evidenceId"] in docs
    }
    if not triggers:
        return []
    checked = {docs[key]["url"]: (docs[key], ref) for key, ref in triggers.items()}
    candidates = []
    for task in _unused(run, state).filter(pk__in=booked).order_by("pk"):
        spec = json.loads(task.spec)
        if (
            booked[task.pk] != text_hash(task.spec)
            or spec["kind"] != "extract"
            or spec["sourceId"] != "web"
            or spec.get("intent") != "context"
            or spec.get("gapId")
            or spec.get("searchPivot", {}).get("target")
            or any(task.pk in t["inputs"] for t in policy.get("searchTrail", []))
            or spec.get("searchPivot", {}).get("gapKind")
            in {"challenge_test", "counterevidence"}
            or spec.get("checkpointId")
            or spec in source["plan"]["tasks"]
            or spec.get("hypothesisIds") != [scope[0]]
            or spec["language"] != scope[1]
            or (spec.get("region") or "") != scope[2]
            or spec["url"] not in checked
        ):
            continue
        proof = ResearchDerivedTask.objects.filter(
            task=task, kind="source_followup"
        ).first()
        if (
            not proof
            or CollectionCheckpointV3.objects.filter(
                runId=run.pk, revision=state["revision"], taskKey=task.taskKey
            ).exists()
            or AgentStep.objects.filter(
                runId=run, input__contains='"taskId":' + stringify(task.pk)
            ).exists()
        ):
            continue
        inquiries.authorize_task(run, state, task)
        parent = ResearchTask.objects.get(
            pk=json.loads(proof.data)["parentTaskId"],
            runId=run,
            revision=state["revision"],
        )
        if (
            parent.status != "completed"
            or json.loads(parent.spec) not in source["plan"]["tasks"]
        ):
            continue
        item, trigger = checked[spec["url"]]
        leads = [
            l
            for l in json.loads(parent.result or "{}").get("candidates", [])
            if l["url"] == spec["url"]
        ]
        if (
            len(leads) != 1
            or leads[0].get("title") != item.get("title")
            or (leads[0].get("snippet") or "") not in item["text"]
        ):
            continue
        # Require a same-run return, not a URL or title match in project memory.
        if not any(
            any(
                d.get("url") == item["url"]
                and d.get("sourceId") == "web"
                and d.get("text") == item["text"]
                and d.get("method") == item["method"]
                for d in json.loads(raw or "{}").get("evidence", [])
            )
            for raw in ResearchTask.objects.filter(
                runId=run,
                revision=state["revision"],
                status="completed",
                result__isnull=False,
            ).values_list("result", flat=True)
        ):
            continue
        candidates.append(
            {
                "task": task.pk,
                "trigger": trigger,
                "specHash": booked[task.pk],
                "reserved": dict(PAGE),
            }
        )
    return candidates


def exchange(run, state, donor, enqueue):
    """Failure cannot retire the old task. Never add a released page to limits."""
    if not connection.in_atomic_block:
        raise ResearchError("INQUIRY_COMMIT_REQUIRES_TRANSACTION", 500)
    with transaction.atomic():
        rows = _unused(run, state).filter(pk=donor["task"])
        row = rows.select_for_update().first()
        if (
            not row
            or text_hash(row.spec) != donor["specHash"]
            or rows.update(status=RETIRED, updatedAt=timezone.now()) != 1
        ):
            raise ResearchError("RESEARCH_REVIEW_CHANGED", 409)
        if (
            state["deliveryPolicy"]["config"].get("reviewLoop")
            in delivery_policy.VALUE_VERSIONS
        ):
            from . import allocation

            selected, status = allocation.replace(run, state, row, enqueue)
        else:
            selected, status = enqueue()
        if not selected:
            transaction.set_rollback(True)
            return None, status, None
        return (
            selected,
            status,
            {**donor, "receiver": selected, "released": dict(PAGE), "spent": None},
        )


def retired(state, task):
    """Retired pages remain visible and must never be treated as failed reads."""
    if task.status != RETIRED:
        return False
    policy = state.get("deliveryPolicy") or {}
    version = policy.get("config", {}).get("reviewLoop")
    for batch in policy.get("reviewBatches", []):
        transfer = batch.get("transfer") or {}
        if (
            version in delivery_policy.REVIEW_VERSIONS
            and transfer.get("task") == task.pk
            and transfer.get("specHash") == text_hash(task.spec)
            and transfer.get("receiver") == batch["selected"]
            and transfer.get("trigger") == batch["choice"].get("trigger")
            and transfer.get("released") == transfer.get("reserved") == PAGE
            and batch["choice"].get("releaseTask") == task.pk
            and not task.attempts
            and task.result is None
            and task.startedAt is None
        ):
            if version in delivery_policy.VALUE_VERSIONS:
                from . import allocation

                if not allocation.intact(batch, task):
                    raise ResearchError("RESEARCH_REVIEW_CHANGED", 409)
            return True
    raise ResearchError("RESEARCH_REVIEW_CHANGED", 409)
