"""Short human edits commit under one owner/version/lease-checked transaction."""

import json

from django.db import transaction
from django.db.models import F
from django.utils import timezone

from need2code.compat import iso_milliseconds, utf16_length
from need2code.core.models import ResearchMemoryOperation, ResearchPlan, ValidationRun

from .graph import command
from .identity import bound_hash, stringify
from .persistence import ResearchError, next_timestamp
from .plans import parse_plan
from .reads import owned_run
from .request import mutation_identity


def mutate(owner_id, project_id, run_id, action, body):
    node = {"clarify": "clarification", "plan": "plan_edit"}.get(action)
    if node is None:
        raise ResearchError("INVALID_ACTION", 400)
    return command(
        run_id, node, lambda: _mutate(owner_id, project_id, run_id, action, body)
    )


def _mutate(owner_id, project_id, run_id, action, body):
    revision, parsed, key = mutation_identity(body)
    scope = (
        f"research-run:{run_id}:/api/projects/{project_id}/agent/runs/{run_id}/{action}"
    )
    digest = bound_hash(body)
    with transaction.atomic():
        ValidationRun.objects.filter(
            pk=run_id, projectId_id=project_id, projectId__userId_id=owner_id
        ).update(status=F("status"))
        run = owned_run(owner_id, project_id, run_id)
        if run.engineVersion != 3:
            raise ResearchError("LEGACY_READ_ONLY")
        prior = ResearchMemoryOperation.objects.filter(
            userId=owner_id, scope=scope, key=key
        ).first()
        if prior:
            if prior.requestHash != digest:
                raise ResearchError("IDEMPOTENCY_CONFLICT")
            return
        state = json.loads(run.researchState)
        if state.get("revision") != revision or iso_milliseconds(
            run.updatedAt
        ) != iso_milliseconds(parsed):
            raise ResearchError("STALE_RESEARCH")
        if state.get("purged"):
            raise ResearchError("SOURCE_PURGED", 410)
        now = timezone.now()
        if run.leaseUntil and run.leaseUntil > now:
            raise ResearchError("RUN_BUSY")
        if state.get("inflightWork"):
            raise ResearchError("INFLIGHT_WORK_NOT_READY_OR_CHANGED")
        if action == "clarify":
            if run.status != "clarifying":
                raise ResearchError("INVALID_STATE")
            answers = body.get("answers") or {}
            message = body.get("message", "")
            message = message.strip() if isinstance(message, str) else ""
            if not isinstance(answers, dict) or any(
                not isinstance(value, str) or utf16_length(value) > 20000
                for value in answers.values()
            ):
                raise ResearchError("INVALID_INPUT", 400)
            if not answers and not message:
                raise ResearchError("INVALID_INPUT", 400)
            if not isinstance(state.get("answers"), dict) or not isinstance(
                state.get("messages"), list
            ):
                raise ResearchError("INVALID_CHECKPOINT")
            state["answers"] = {**state["answers"], **answers}
            state["messages"].append(
                {"role": "user", "content": message or stringify(answers)}
            )
            state["questions"] = []
            run.status, run.currentStage, run.error = "running", "planning", None
        else:
            if run.status != "awaiting_plan":
                raise ResearchError("INVALID_STATE")
            plan = parse_plan(body.get("plan"))
            from .approval import check_need_contract

            check_need_contract(plan, state)
            if state.get("projectMaterialsOnly") != plan.get("projectMaterialsOnly"):
                raise ResearchError("PLAN_SCOPE_CHANGED", 422)
            previous = (
                ResearchPlan.objects.filter(runId=run, revision=revision)
                .order_by("-version")
                .first()
            )
            version = state.get("planVersion")
            if (
                type(version) is not int
                or version < 0
                or (previous and (previous.version != version or previous.approvedAt))
            ):
                raise ResearchError("STALE_PLAN")
            state.update(
                planVersion=version + 1,
                markets=plan["markets"],
                sourceIds=plan["sourceIds"],
            )
            ResearchPlan.objects.create(
                runId=run, revision=revision, version=version + 1, data=stringify(plan)
            )
            run.objective = plan["objective"]
        run.researchState, run.updatedAt = (
            stringify(state),
            next_timestamp(run.updatedAt, now),
        )
        run.leaseToken = run.leaseUntil = None
        run.serverAdvance = False
        run.save(
            update_fields=[
                "status",
                "currentStage",
                "error",
                "objective",
                "researchState",
                "updatedAt",
                "leaseToken",
                "leaseUntil",
                "serverAdvance",
            ]
        )
        ResearchMemoryOperation.objects.create(
            userId=owner_id,
            scope=scope,
            key=key,
            requestHash=digest,
            result=stringify({"runId": run.pk, "status": "completed"}),
        )
