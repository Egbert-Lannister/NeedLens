"""A bounded source page per foreground step, with response replay before commit."""

import json
import time
from datetime import timedelta
from types import SimpleNamespace

from django.db import connection
from django.utils import timezone

from need2code.compat import iso_milliseconds
from need2code.core.models import (
    CollectionCheckpointV3,
    ResearchPlan,
    ResearchTask,
)
from need2code.sources import configuration, deep
from need2code.sources.language import annotate

from . import evidence, ledger, legacy_materials
from .approval import enqueue
from .identity import bound_hash, stringify, text_hash
from .persistence import ResearchError
from .plans import parse_plan

PROTOCOL = "python-collection-page-v1"


def target(owner):
    return SimpleNamespace(
        endpoint="source://native/python-v1",
        model="source/native",
        label="Python source page",
    )


def plan_row(run, state):
    row = ResearchPlan.objects.filter(
        runId=run,
        revision=state["revision"],
        version=state["planVersion"],
        approvedAt__isnull=False,
    ).first()
    if row is None:
        raise ResearchError("APPROVED_PLAN_REQUIRED")
    return row


def _dispatch_authority(state):
    """Bind direct collection to its saved policy, separate from task approval."""
    from . import agent_policy, delivery_policy

    authority = delivery_policy.authority(state)
    if agent_policy.approved_first(state):
        return {"dispatchPolicy": agent_policy.APPROVED_FIRST, "delivery": authority}
    return authority


def _page_guard(state, task_id, spec):
    from . import delivery_policy

    if (
        (state.get("deliveryPolicy") or {}).get("config", {}).get("reviewSchedule")
        != delivery_policy.REVISIT_REVIEW
        or spec.get("sourceId") != "web"
        or spec.get("kind") != "extract"
        or spec.get("urls")
    ):
        return None
    # This small host-owned field never enters the task sent to the source.
    return {
        "taskId": task_id,
        "priorBlock": any(
            s.get("sourceId") == "web" and s.get("status") == "blocked"
            for s in state.get("sourceStatuses", [])
        ),
    }


def prepare(run, state, target, *, selection=None):
    from . import delivery_policy

    if selection is not None and (
        not isinstance(selection, dict) or set(selection) != {"kind", "ref"}
    ):
        raise ResearchError("AGENT_ACTION_UNAVAILABLE")
    plan = plan_row(run, state)
    scope = ResearchTask.objects.filter(runId=run, revision=state["revision"])
    if scope.filter(status="running").exists():
        raise ResearchError("COLLECTION_CHECKPOINT_REQUIRES_REVIEW")
    pending = scope.filter(status="pending").order_by("createdAt", "id")
    if selection is None:
        task = next(
            (
                row
                for row in pending
                if not row.nextAttemptAt or row.nextAttemptAt <= timezone.now()
            ),
            None,
        )
    else:
        if selection.get("kind") == "collect_page" and isinstance(
            selection.get("ref"), str
        ):
            task = pending.filter(pk=selection["ref"]).first()
            if not task or task.nextAttemptAt and task.nextAttemptAt > timezone.now():
                raise ResearchError("AGENT_ACTION_UNAVAILABLE")
        elif selection == {"kind": "transition", "ref": None} and (
            not pending.exists() or delivery_policy.closure_requested(state)
        ):
            task = None
        else:
            raise ResearchError("AGENT_ACTION_UNAVAILABLE")
    if (
        task is None
        and pending.exists()
        and not delivery_policy.closure_requested(state)
    ):
        raise ResearchError("SOURCE_RETRY_NOT_BEFORE", 503)
    context = {
        "protocol": PROTOCOL,
        "planId": plan.pk,
        "planHash": text_hash(plan.data),
        "taskId": task.pk if task else None,
    }
    request = {"protocol": PROTOCOL, "owner": run.projectId.userId_id, "task": None}
    if task:
        from . import inquiries

        inquiries.authorize_task(run, state, task)
        spec = json.loads(task.spec)
        if selection is not None:
            parse_plan({**json.loads(plan.data), "tasks": [spec]})
            context["taskNotBefore"] = (
                iso_milliseconds(task.nextAttemptAt) if task.nextAttemptAt else None
            )
        cp = CollectionCheckpointV3.objects.filter(
            runId=run.pk, revision=state["revision"], taskKey=task.taskKey
        ).first()
        context.update(
            specHash=text_hash(task.spec),
            checkpointHash=bound_hash([cp.request, cp.state, cp.pagesRead])
            if cp
            else None,
        )
        request.update(
            task=spec,
            saved=json.loads(cp.state) if cp else None,
            sourceId=spec["sourceId"],
        )
        guard = _page_guard(state, task.pk, spec)
        if guard:
            request["pageGuard"] = guard
        if cp and (
            cp.sourceId != spec["sourceId"]
            or cp.request != stringify(spec)
            or cp.status != "available"
        ):
            raise ResearchError("COLLECTION_CHECKPOINT_CHANGED")
        authority = _dispatch_authority(state)
        if authority is not None:
            context.update(
                directSource=delivery_policy.DIRECT_SOURCE,
                schedulingProtocol=delivery_policy.SCHEDULING_PROTOCOL,
                deliveryPolicyHash=bound_hash(authority),
            )
    elif delivery_policy.closure_requested(state):
        context["deliveryClosureHash"] = bound_hash(state["deliveryPolicy"]["closure"])
    return {"purpose": "source_page", "context": context, "request": request}


def authorize(run, state, work):
    from . import delivery_policy

    context = work["context"]
    authority = _dispatch_authority(state)
    if (
        "directSource" in context
        or (authority is not None and work["request"].get("task"))
    ) and (
        authority is None
        or context.get("directSource") != delivery_policy.DIRECT_SOURCE
        or context.get("schedulingProtocol") != delivery_policy.SCHEDULING_PROTOCOL
        or context.get("deliveryPolicyHash") != bound_hash(authority)
        or work["purpose"] != "source_page"
        or not work["request"].get("task")
    ):
        raise ResearchError("DELIVERY_POLICY_CHANGED", 409)
    if "deliveryClosureHash" in context and (
        not delivery_policy.closure_requested(state)
        or context["deliveryClosureHash"]
        != bound_hash(state["deliveryPolicy"]["closure"])
    ):
        raise ResearchError("DELIVERY_POLICY_CHANGED", 409)
    row = plan_row(run, state)
    if (
        context["protocol"] != PROTOCOL
        or row.pk != context["planId"]
        or text_hash(row.data) != context["planHash"]
    ):
        raise ResearchError("APPROVED_PLAN_CHANGED")
    if context["taskId"]:
        task = ResearchTask.objects.filter(
            pk=context["taskId"],
            runId=run,
            revision=state["revision"],
            status="pending",
        ).first()
        if not task or text_hash(task.spec) != context["specHash"]:
            raise ResearchError("COLLECTION_TASK_CHANGED")
        # Historical requests have no policy marker and retain the original
        # conservative response handling, including when replayed mid-flight.
        request = work["request"]
        if "pageGuard" in request:
            spec = json.loads(task.spec)
            expected = _page_guard(state, task.pk, spec)
            if (
                not expected
                or request["pageGuard"] != expected
                or request.get("task") != spec
                or request.get("sourceId") != "web"
            ):
                raise ResearchError("COLLECTION_TASK_CHANGED")
        from . import inquiries

        inquiries.authorize_task(run, state, task)
        if "taskNotBefore" in context and (
            context["taskNotBefore"]
            != (iso_milliseconds(task.nextAttemptAt) if task.nextAttemptAt else None)
            or task.nextAttemptAt
            and task.nextAttemptAt > timezone.now()
        ):
            raise ResearchError("COLLECTION_TASK_CHANGED")
        cp = CollectionCheckpointV3.objects.filter(
            runId=run.pk, revision=state["revision"], taskKey=task.taskKey
        ).first()
        digest = bound_hash([cp.request, cp.state, cp.pagesRead]) if cp else None
        if digest != context["checkpointHash"]:
            raise ResearchError("COLLECTION_CHECKPOINT_CHANGED")


def execute(call, request, *, target, authorize, validate, cancelled):
    if connection.in_atomic_block:
        raise ResearchError("SOURCE_NETWORK_INSIDE_TRANSACTION", 500)
    authorize()
    if not request["task"]:
        return {"value": {"transition": True}, "attemptId": None, "replayed": False}
    ticket = ledger.begin(
        call,
        text_hash(stringify(request)),
        {"endpoint": target.endpoint, "model": target.model},
        authorize,
    )
    result = ticket.get("replay")
    if result is None:
        started = time.monotonic()
        collector = configuration.collector(
            call.owner_id,
            cancelled=cancelled,
            source_id=request["sourceId"],
            kind=request["task"]["kind"],
        )
        if "pageGuard" in request:
            from . import replacement_reads

            if request["pageGuard"]["priorBlock"]:
                replacement_reads.guard_collector(collector, call)
        value = deep.collect_page(
            request["sourceId"],
            call.owner_id,
            request["task"],
            request["saved"],
            collector=collector,
        )
        if "pageGuard" in request:
            replacement_reads.attest_size(
                call, request, value, getattr(collector, "size_failure", None)
            )
        result = {"content": stringify(value), "finishReason": "stop", "usage": None}
        ledger.finish(
            ticket,
            {"response": result},
            {
                "purpose": call.purpose,
                "model": "source/" + request["sourceId"],
                "inputTokens": None,
                "outputTokens": None,
                "totalTokens": None,
                "durationMs": int((time.monotonic() - started) * 1000),
                "estimatedCostUsd": None,
                "status": value["status"],
            },
            authorize,
        )
    return {
        "value": validate(result["content"]),
        "attemptId": ticket["row"].pk,
        "replayed": "replay" in ticket,
    }


def validate(raw, context):
    value = json.loads(raw)
    if (
        not isinstance(value, dict)
        or not isinstance(value.get("status"), str)
        or not isinstance(value.get("coverage"), dict)
    ):
        raise ResearchError("INVALID_SOURCE_RESULT")
    return value


def commit(run, state, result, *, work=None):
    if result.get("transition"):
        run.currentStage = "analyzing"
        return
    # This context is the persisted and validated input, not reconstructed from a
    # possibly changed task or a fresh source response.
    from need2code.core.models import AgentStep

    if work is None:
        work = json.loads(
            AgentStep.objects.get(pk=state["foregroundWork"]["stepId"]).input
        )
    task = ResearchTask.objects.get(pk=work["context"]["taskId"])
    spec = json.loads(task.spec)
    plan = json.loads(plan_row(run, state).data)
    now = timezone.now()
    materials = [annotate(item) for item in result.get("evidence", [])]
    for candidate in result.get("candidates", []):
        if candidate.get("snippet"):
            materials.append(
                {
                    "sourceId": candidate["sourceId"],
                    "url": candidate["url"],
                    "title": candidate.get("title", ""),
                    "text": candidate["snippet"],
                    "kind": "search_snippet",
                    "retrievedAt": iso_milliseconds(now),
                    "language": candidate["language"],
                    **(
                        {"market": candidate["region"]}
                        if candidate.get("region")
                        else {}
                    ),
                    "method": candidate["discoveryMethod"],
                    "completeness": "snippet",
                    "metadata": {"languageVerified": False, "marketVerified": False},
                }
            )
    from . import analysis, investigation_cycle

    previous = (
        analysis.originals(run, state) if investigation_cycle.active(run, state) else []
    )
    preserve = ()
    batches = (state.get("deliveryPolicy") or {}).get("reviewBatches")
    if batches and (
        result.get("changes") or any(m.get("externalId") for m in materials)
    ):
        from . import research_loop

        preserve = research_loop.processed_prefix(run, state)
    legacy_materials.retire_changed(
        run,
        state["revision"],
        spec["sourceId"],
        materials,
        result.get("changes", []),
        preserve_processed_keys=preserve,
    )
    saved = evidence.store(run, state["revision"], materials, spec["hypothesisIds"])
    investigation_cycle.retire_changed_analysis(run, state, plan, previous)
    followups = []
    for index, candidate in enumerate(result.get("candidates", [])[:6]):
        if candidate.get("sourceId") != spec["sourceId"]:
            raise ResearchError("SOURCE_CANDIDATE_SCOPE_CHANGED")
        followups.append(
            {
                **spec,
                "id": f"{spec['id']}:original:{index}",
                "kind": "extract",
                "url": candidate["url"],
            }
        )
    if followups:
        # Source results are untrusted too: URL/domain/market validation applies
        # equally to discovered tasks, without trusting a remote task payload.
        followups = parse_plan({**plan, "tasks": followups})["tasks"]
        from . import inquiries

        if inquiries.enabled(state):
            inquiries.enqueue_followups(run, state, task, followups, result)
        else:
            enqueue(run, state, followups)
    cp = CollectionCheckpointV3.objects.filter(
        runId=run.pk, revision=state["revision"], taskKey=task.taskKey
    ).first()
    pages = (cp.pagesRead if cp else 0) + 1
    continuation = result.get("continuation")
    if continuation is not None:
        deep.checkpoint(spec["sourceId"], run.projectId.userId_id, spec, continuation)
        CollectionCheckpointV3.objects.update_or_create(
            runId=run.pk,
            revision=state["revision"],
            taskKey=task.taskKey,
            defaults={
                "sourceId": spec["sourceId"],
                "request": stringify(spec),
                "state": stringify(continuation),
                "status": "available",
                "pagesRead": pages,
                "updatedAt": now,
            },
        )
    elif cp and result["status"] in ("available", "partial", "empty"):
        cp.status, cp.pagesRead, cp.updatedAt = "exhausted", pages, now
        cp.save(update_fields=["status", "pagesRead", "updatedAt"])
    # A bounded window is explicitly partial. The cursor remains available for
    # a deliberate later research round, never silently discarded or looped.
    continue_now = (
        continuation is not None and pages < 20 and spec["kind"] != "discover"
    )
    warnings = result.get("warnings", [])
    if continue_now:
        from . import discussion_budget

        reason = discussion_budget.pause_reason(
            state, plan, spec, result, previous, reply=cp is not None
        )
        if reason:
            continue_now = False
            warnings = [*warnings, reason]
    task.status = (
        "pending"
        if continue_now
        else "completed"
        if result["status"] in ("available", "partial", "empty")
        else "failed"
    )
    task.result, task.error = stringify(result), result.get("error")
    task.attempts += 1
    task.startedAt = task.startedAt or now
    task.completedAt = None if continue_now else now
    task.updatedAt = now
    delay_ms = result.get("retryAfterMs", 0)
    delay = delay_ms / 1000 if isinstance(delay_ms, (int, float)) else 0
    task.nextAttemptAt = (
        now + timedelta(seconds=min(max(delay, 0), 86400))
        if isinstance(delay, (int, float)) and delay
        else None
    )
    task.save(
        update_fields=[
            "status",
            "result",
            "error",
            "attempts",
            "startedAt",
            "completedAt",
            "updatedAt",
            "nextAttemptAt",
        ]
    )
    statuses = [
        s
        for s in state.get("sourceStatuses", [])
        if not (
            s.get("sourceId") == spec["sourceId"] and s.get("taskKey") == task.taskKey
        )
    ]
    statuses.append(
        {
            "sourceId": spec["sourceId"],
            "taskKey": task.taskKey,
            "status": "partial" if continuation else result["status"],
            "coverage": result["coverage"],
            "warnings": warnings,
            "pagesRead": pages,
            "continuationAvailable": bool(continuation),
            "error": result.get("error"),
        }
    )
    state["sourceStatuses"] = statuses
    if batches:
        from . import probe_trace

        probe_trace.record_page(run, state, task, previous, saved)
