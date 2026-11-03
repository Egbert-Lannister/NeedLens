"""An explicit owner retry window retains every earlier source-page receipt."""

from django.db import transaction

from need2code.core.models import ResearchMemoryAudit, ResearchTask

from . import foreground, graph, ledger, legacy_planning
from .identity import stringify
from .persistence import ResearchError, next_timestamp


def command(owner, project, run_id, body):
    def perform():
        with transaction.atomic():
            run, state, operation, replayed = foreground._locked_run(
                owner,
                project,
                run_id,
                body,
                "resume",
                legacy_contract=legacy_planning.protocol_contract,
            )
            if replayed:
                return
            if state.get("snapshotId") or run.status not in (
                "paused",
                "failed",
                "running",
            ):
                raise ResearchError("INVALID_STATE")
            if (
                state.get("inflightWork")
                or any(
                    k.startswith("pythonLegacy") and k.endswith("Work") and v
                    for k, v in state.items()
                )
                or ledger.pending_unknown_ids(
                    owner, run_id, state["revision"], unresolved_only=True
                )
            ):
                raise ResearchError("RETRY_REQUIRES_RESOLVED_INFLIGHT_WORK")
            tasks = list(
                ResearchTask.objects.filter(
                    runId=run, revision=state["revision"], status="failed"
                ).order_by("id")
            )
            if not tasks:
                raise ResearchError("NO_FAILED_COLLECTION_TASKS")
            windows = dict(state.get("pythonSourceRetryWindows", {}))
            for task in tasks:
                # The monotonic attempt counter is part of the source receipt
                # identity. Resetting it would replay the old failed response.
                windows[task.pk] = task.attempts + 3
                task.status, task.error, task.nextAttemptAt, task.completedAt = (
                    "pending",
                    None,
                    None,
                    None,
                )
                task.save(
                    update_fields=["status", "error", "nextAttemptAt", "completedAt"]
                )
            state["pythonSourceRetryWindows"] = windows
            run.status, run.currentStage, run.error = "running", "executing", None
            run.researchState, run.updatedAt = (
                stringify(state),
                next_timestamp(run.updatedAt),
            )
            run.leaseToken = run.leaseUntil = None
            run.save(
                update_fields=[
                    "status",
                    "currentStage",
                    "error",
                    "researchState",
                    "updatedAt",
                    "leaseToken",
                    "leaseUntil",
                ]
            )
            ResearchMemoryAudit.objects.create(
                userId=owner,
                action="research_source_retry_requested",
                targetId=run_id,
                data=stringify(
                    {
                        "revision": state["revision"],
                        "taskIds": [t.pk for t in tasks],
                        "attemptLimits": windows,
                        "priorSourceResponsesPreserved": True,
                    }
                ),
            )
            operation.result = stringify({"runId": run_id, "status": "completed"})
            operation.save(update_fields=["result"])

    return graph.command(run_id, "resume", perform)
