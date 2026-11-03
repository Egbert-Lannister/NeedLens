"""One original v3 collection task, with a durable Python source-page receipt."""

import json
import sys
from datetime import timedelta
from types import SimpleNamespace
from typing import Any

from django.utils import timezone

from need2code.compat import iso_milliseconds
from need2code.core.models import AgentStep, CollectionCheckpointV3, ResearchTask
from need2code.sources import deep

from . import collection, evidence, legacy_execution, legacy_materials, legacy_planning
from .identity import bound_hash, stringify, text_hash
from .persistence import ResearchError
from .plans import parse_plan

PROTOCOL = "python-executor-legacy-collection-v1"
MARKER = "pythonLegacyCollectionWork"
NODE = "executing"
MAX_ORDINALS = 1
TARGET = {"endpoint": "source://native/python-v1", "model": "source/native"}


def contract(run, state):
    legacy_planning.protocol_contract(run, state)
    if run.currentStage != "executing" or state.get("snapshotId"):
        raise ResearchError("LEGACY_COLLECTION_CHECKPOINT_CHANGED")


def checkpoint(run, state, spec):
    if not spec.get("checkpointId"):
        return None
    row = CollectionCheckpointV3.objects.filter(
        pk=spec["checkpointId"],
        runId=run.pk,
        revision=state["revision"],
        status="available",
    ).first()
    if row is None:
        raise ResearchError("COLLECTION_CHECKPOINT_CHANGED")
    original = json.loads(row.request)
    if any(
        original.get(key, "") != spec.get(key, "")
        for key in ("sourceId", "language", "region")
    ):
        raise ResearchError("COLLECTION_CHECKPOINT_SCOPE_CHANGED")
    cursor = json.loads(row.state)
    deep.checkpoint(spec["sourceId"], run.projectId.userId_id, original, cursor)
    # Native checkpoints use the same binding and cursor fields. Old browser
    # sidecar cursors carry an opaque JSON string, which this service cannot
    # attest as a Python browser scroll position.
    if spec["sourceId"] in ("zhihu", "xiaohongshu") and cursor.get("next"):
        raise ResearchError("LEGACY_BROWSER_CURSOR_NOT_VERIFIED")
    return row


def prepare(run, state):
    contract(run, state)
    plan = collection.plan_row(run, state)
    tasks = ResearchTask.objects.filter(runId=run, revision=state["revision"])
    if tasks.filter(status="running").exists():
        raise ResearchError("LEGACY_COLLECTION_RESPONSE_NOT_SAVED")
    if AgentStep.objects.filter(
        runId=run, stage="executing", status__in=("running", "interrupted")
    ).exists():
        raise ResearchError("LEGACY_COLLECTION_RESPONSE_NOT_SAVED")
    task = tasks.filter(status="pending").order_by("round", "createdAt", "id").first()
    if task and task.nextAttemptAt and task.nextAttemptAt > timezone.now():
        raise ResearchError("SOURCE_RETRY_NOT_BEFORE", 503)
    spec = json.loads(task.spec) if task else None
    if spec:
        parse_plan({**json.loads(plan.data), "tasks": [spec]})
    cp = checkpoint(run, state, spec) if spec else None
    request_spec = json.loads(cp.request) if cp else spec
    inputs = (
        {
            key: request_spec[key]
            for key in ("kind", "query", "url", "urls", "language", "region")
            if key in request_spec
        }
        if request_spec
        else None
    )
    request = {
        "protocol": PROTOCOL,
        "owner": run.projectId.userId_id,
        "sourceId": spec["sourceId"] if spec else None,
        "task": inputs,
        "saved": json.loads(cp.state) if cp else None,
    }
    work = {
        "protocol": PROTOCOL,
        "ownerId": run.projectId.userId_id,
        "runId": run.pk,
        "revision": state["revision"],
        "planId": plan.pk,
        "planHash": text_hash(plan.data),
        "taskId": task.pk if task else None,
        "taskSpec": task.spec if task else None,
        "attempts": task.attempts if task else 0,
        "checkpointId": cp.pk if cp else None,
        "checkpointHash": bound_hash([cp.request, cp.state, cp.pagesRead])
        if cp
        else None,
        "checkpointRequest": cp.request if cp else None,
        "pagesRead": cp.pagesRead if cp else 0,
        "request": request,
        "target": TARGET,
        "policy": None,
    }
    if task and task.pk in state.get("pythonSourceRetryWindows", {}):
        work["attemptLimit"] = state["pythonSourceRetryWindows"][task.pk]
    # A new source journal never masquerades as an old model request. A genuine
    # old unresolved model attempt is rejected by the shared unknown-call fence.
    work["logicalTaskKey"] = bound_hash(
        [PROTOCOL, run.pk, state["revision"], work["taskId"], work["attempts"], request]
    )
    return work, SimpleNamespace(**TARGET, label="Python source page")


def authorize(run, state, work):
    contract(run, state)
    plan = collection.plan_row(run, state)
    if (
        plan.pk != work["planId"]
        or text_hash(plan.data) != work["planHash"]
        or work["target"] != TARGET
    ):
        raise ResearchError("APPROVED_PLAN_CHANGED")
    if work["taskId"]:
        if work.get("attemptLimit") != state.get("pythonSourceRetryWindows", {}).get(
            work["taskId"]
        ):
            raise ResearchError("SOURCE_RETRY_WINDOW_CHANGED")
        task = ResearchTask.objects.filter(
            pk=work["taskId"], runId=run, revision=state["revision"]
        ).first()
        if (
            task is None
            or task.spec != work["taskSpec"]
            or task.status not in ("pending", "running")
            or task.attempts not in (work["attempts"], work["attempts"] + 1)
        ):
            raise ResearchError("COLLECTION_TASK_CHANGED")
        cp = checkpoint(run, state, json.loads(task.spec))
        if (cp.pk if cp else None) != work["checkpointId"] or (
            bound_hash([cp.request, cp.state, cp.pagesRead]) if cp else None
        ) != work["checkpointHash"]:
            raise ResearchError("COLLECTION_CHECKPOINT_CHANGED")
        request_spec = json.loads(cp.request) if cp else json.loads(task.spec)
        inputs = {
            key: request_spec[key]
            for key in ("kind", "query", "url", "urls", "language", "region")
            if key in request_spec
        }
        expected_request = {
            "protocol": PROTOCOL,
            "owner": run.projectId.userId_id,
            "sourceId": json.loads(task.spec)["sourceId"],
            "task": inputs,
            "saved": json.loads(cp.state) if cp else None,
        }
        if work["request"] != expected_request or work["logicalTaskKey"] != bound_hash(
            [
                PROTOCOL,
                run.pk,
                state["revision"],
                task.pk,
                work["attempts"],
                expected_request,
            ]
        ):
            raise ResearchError("FROZEN_WORK_CHANGED")
    legacy_planning.analysis.originals(run, state)
    return SimpleNamespace(**TARGET, label="Python source page")


def started(run, state, work):
    if work["taskId"]:
        task = ResearchTask.objects.get(pk=work["taskId"])
        if task.attempts == work["attempts"]:
            task.attempts += 1
            task.startedAt = timezone.now()
        task.status, task.error = "running", None
        task.save(update_fields=["status", "error", "attempts", "startedAt"])


def sequence(work):
    if not work["taskId"]:
        return {"transition": True}
    return (yield {"purpose": "source_page", "request": work["request"]})


def execute(call, request, *, target, authorize, cancelled, response_validate):
    return collection.execute(
        call,
        request,
        target=target,
        authorize=authorize,
        cancelled=cancelled,
        validate=lambda raw: response_validate(
            {"content": raw, "finishReason": "stop", "usage": None}
        ),
    )


def validate(response, work, descriptor):
    value = collection.validate(response["content"], {})
    for item in value.get("evidence", []):
        if item.get("sourceId") != work["request"]["sourceId"]:
            raise ResearchError("SOURCE_EVIDENCE_SCOPE_CHANGED")
    if value.get("continuation") is not None:
        deep.checkpoint(
            work["request"]["sourceId"],
            work["ownerId"],
            work["request"]["task"],
            value["continuation"],
        )
    return value


def commit(run, state, work, result):
    if result.get("transition"):
        run.currentStage = "analyzing"
        return
    task = ResearchTask.objects.get(pk=work["taskId"])
    spec, now = json.loads(task.spec), timezone.now()
    plan = json.loads(collection.plan_row(run, state).data)
    success = result["status"] in ("available", "partial", "empty")
    retry = (
        result["status"] in ("failed", "rate_limited")
        and work["attempts"] < work.get("attemptLimit", 3) - 1
    )
    materials = legacy_materials.result_materials(result, iso_milliseconds(now))
    legacy_materials.retire_changed(
        run, state["revision"], spec["sourceId"], materials, result.get("changes", [])
    )
    evidence.store(run, state["revision"], materials, spec["hypothesisIds"])
    previous: dict[str, Any] = next(
        (
            item
            for item in state.get("sourceStatuses", [])
            if item["sourceId"] == spec["sourceId"]
        ),
        {},
    )
    statuses = [
        item
        for item in state.get("sourceStatuses", [])
        if item["sourceId"] != spec["sourceId"]
    ]
    statuses.append(
        {
            **previous,
            "sourceId": spec["sourceId"],
            "status": result["status"],
            "discovery" if spec["kind"] == "discover" else "detail": result["status"],
            **(
                {
                    "replies": {
                        "none_confirmed": "empty",
                        "unavailable": "access_denied",
                        "partial": "partial",
                        "complete_for_requested_scope": "available",
                        "unknown": "unverified",
                    }[result["coverage"]["replies"]]
                }
                if spec["kind"] == "extract"
                else {}
            ),
            "message": result.get("error")
            or "; ".join(result.get("warnings", []))
            or result["status"],
            "checkedAt": iso_milliseconds(now),
            "verified": success,
        }
    )
    state["sourceStatuses"] = statuses
    task.status = "pending" if retry else "completed" if success else "failed"
    task.result = stringify(
        {
            key: value
            for key, value in result.items()
            if key not in ("continuation", "nextCursor")
        }
    )
    task.error, task.completedAt = result.get("error"), None if retry else now
    delay = max(result.get("retryAfterMs") or 0, 1000 * 2 ** work["attempts"])
    task.nextAttemptAt = now + timedelta(milliseconds=delay) if retry else None
    task.save(
        update_fields=["status", "result", "error", "completedAt", "nextAttemptAt"]
    )
    if success and work["checkpointId"]:
        CollectionCheckpointV3.objects.filter(pk=work["checkpointId"]).update(
            status="consumed"
        )
    if success and result.get("continuation"):
        original = (
            json.loads(work["checkpointRequest"]) if work["checkpointRequest"] else spec
        )
        request = {
            **original,
            **(
                {"notBefore": int(now.timestamp() * 1000) + result["retryAfterMs"]}
                if result.get("retryAfterMs")
                else {}
            ),
        }
        CollectionCheckpointV3.objects.get_or_create(
            runId=run.pk,
            revision=state["revision"],
            taskKey=task.taskKey,
            defaults={
                "sourceId": spec["sourceId"],
                "request": stringify(request),
                "state": stringify(result["continuation"]),
                "pagesRead": work["pagesRead"] + 1,
            },
        )
    followups = [
        {
            "id": f"{task.pk}-extract-{index}",
            "kind": "extract",
            "sourceId": candidate["sourceId"]
            if candidate["sourceId"] in plan["sourceIds"]
            else spec["sourceId"],
            "url": candidate["url"],
            "language": spec["language"],
            **({"region": spec["region"]} if "region" in spec else {}),
            "hypothesisIds": spec["hypothesisIds"],
            "rationale": f"Read original source for: {spec['rationale']}",
            **{
                key: spec[key]
                for key in ("gapId", "expectedInformation", "intent")
                if key in spec
            },
        }
        for index, candidate in enumerate(result.get("candidates", []))
        if candidate.get("url", "").startswith(("http:", "https:"))
    ]
    # The original controller validates the discovered tasks with the same
    # approved market/source contract before admitting any of them.
    legacy_materials.enqueue(run, state, plan, followups)


def command(owner, project, run_id, body, action):
    if action not in ("advance", "resume"):
        raise ResearchError("INVALID_ACTION", 400)
    return getattr(legacy_execution, action)(
        owner, project, run_id, body, sys.modules[__name__]
    )
