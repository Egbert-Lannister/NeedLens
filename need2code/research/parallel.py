"""Frozen research subagents, concurrent execution and one atomic parent commit.

Only independent collection pages and original-analysis units may be delegated.
Every child retains the normal request, authorization and physical-call ledger.
No child may change the research stage, approve a plan, or publish a conclusion.
"""

import json
import uuid
from dataclasses import replace
from functools import partial

from django.db import close_old_connections, connections, transaction
from django.utils import timezone

from need2code.core.models import AgentStep, ValidationRun
from need2code.harness.delegation import SubagentTask, run_subagents

from . import (
    acceptance,
    agent_actions,
    agent_policy,
    controller,
    investigation_calibration,
    investigation_cycle,
    investigation_outcomes,
    model_client,
)
from .identity import bound_hash, stringify, text_hash
from .persistence import ResearchError, fence
from .policies import FOREGROUND_PROTOCOL

PROTOCOL = "research-parallel-v1"
CHILD_PROTOCOL = "research-subagent-v1"
MISSION_PROTOCOL = "research-question-parallel-v1"
KINDS = {"executing": "collect_page", "analyzing": "analyze"}


def _allowed_kinds(stage, cycle, *, missions=False):
    if missions and stage in {"executing", "analyzing"}:
        return {"investigate"}
    if cycle and stage == "executing":
        return {"collect_page", "analyze"}
    return {KINDS[stage]} if stage in KINDS else set()


def is_work(work):
    return isinstance(work, dict) and work.get("context", {}).get("protocol") in {
        PROTOCOL,
        MISSION_PROTOCOL,
    }


def maybe_prepare(run, state, target, action):
    """Expand the saved choice only into independent, currently allowed siblings."""
    from . import inquiries, missions, tool_loop

    control = agent_policy.control(state)
    width = control.get("parallelism", 1) if control else 1
    cycle = investigation_cycle.active(run, state)
    question_batch = bool(
        action
        and action["candidate"]["kind"] == "investigate"
        and missions.enabled(state)
    )
    from . import delivery_policy

    if question_batch and delivery_policy.enabled(state):
        # A mission can consume a full tool session. Only one exploratory
        # session may spend the reserved allowance before the next boundary.
        return None
    protocol = MISSION_PROTOCOL if question_batch else PROTOCOL
    if (
        not action
        or width < 2
        or action["candidate"]["kind"]
        not in _allowed_kinds(run.currentStage, cycle, missions=question_batch)
    ):
        return None
    seed = action["candidate"]
    review_pages = seed["kind"] == "collect_page" and (
        state.get("deliveryPolicy") or {}
    ).get("config", {}).get("reviewLoop")
    if review_pages:
        from . import review_schedule

        if not review_schedule.enabled(state):
            return None
    choices = controller.candidates(run, state)
    if seed not in choices:
        raise ResearchError("AGENT_ACTION_STALE")
    if delivery_policy.enabled(state) and delivery_policy.can_explore(state):
        used = delivery_policy.exploration_usage(run, state)
        width = min(
            width,
            max(
                0,
                control["limits"]["actions"]
                - used["actions"]
                - delivery_policy.reserve(state),
            ),
        )
        if seed["budget"] == "source":
            width = min(
                width,
                max(0, delivery_policy.CONFIG["maxSourceCalls"] - used["source_pages"]),
            )
    if question_batch:
        width = min(
            width,
            inquiries.approved_scope(run, state)["limits"]["maxMissionSegments"]
            - inquiries.segment_count(run),
        )
    if (
        width < 2
        or len({item["ref"] for item in choices if item["kind"] == seed["kind"]}) < 2
    ):
        return None
    investigation = controller.investigation_for(run, state, choices)
    if investigation:
        from .investigation_priority import select_batch

        indexed = {item["id"]: item for item in choices}
        chosen_ids = select_batch(
            investigation,
            [item["id"] for item in choices if item["kind"] == seed["kind"]],
            seed_id=seed["id"],
            limit=max(1, width),
        )
        choices = [indexed[key] for key in chosen_ids]
    siblings = [seed] + [
        item
        for item in choices
        if item["kind"] == seed["kind"] and item["id"] != seed["id"]
    ]
    if review_pages:
        from . import path_planning

        eligible = set(path_planning.hard_eligible(choices))
        siblings = review_schedule.batch(
            run, state, [seed, *(s for s in siblings[1:] if s["id"] in eligible)], width
        )
    selected, refs = [], set()
    for item in siblings:
        if item["ref"] not in refs:
            refs.add(item["ref"])
            selected.append(item)
        if len(selected) >= width:
            break
    if width < 2 or len(selected) < 2:
        return None
    parent_id, batch_id = uuid.uuid4().hex, uuid.uuid4().hex
    children = []
    for index, candidate in enumerate(selected):
        prepared = agent_actions.prepare(run, state, target, candidate)
        prepared = tool_loop.prepare(run, state, prepared, target)
        from . import native_reply

        prepared = native_reply.prepare(run, state, prepared, target)
        if investigation_cycle.marker(prepared) != cycle:
            raise ResearchError("AGENT_CYCLE_CHANGED")
        routed = model_client.for_purpose(target, prepared["purpose"])
        identity = {
            "protocol": FOREGROUND_PROTOCOL,
            "runId": run.pk,
            "revision": state["revision"],
            "stage": run.currentStage,
            "round": state.get("round"),
            "planVersion": state["planVersion"],
            "input": prepared["context"],
        }
        child_action = (
            action
            if index == 0
            else {
                "candidate": candidate,
                "summary": "Independent approved task delegated by the research coordinator.",
                "gap_ids": candidate["gap_ids"],
                "decision_sequence": action["decision_sequence"],
                **controller.investigation_receipt(investigation, candidate["id"]),
            }
        )
        child = {
            "protocol": FOREGROUND_PROTOCOL,
            **investigation_calibration.work_marker(state),
            "ownerId": run.projectId.userId_id,
            "runId": run.pk,
            "revision": state["revision"],
            "stage": run.currentStage,
            "purpose": prepared["purpose"],
            "context": prepared["context"],
            "request": prepared["request"],
            "requestSha256": text_hash(stringify(prepared["request"])),
            "target": {"endpoint": routed.endpoint, "model": routed.model},
            "targetLabel": routed.label,
            "identity": identity,
            "logicalTaskKey": bound_hash(identity),
            "agentAction": child_action,
            "delegation": {
                "protocol": CHILD_PROTOCOL,
                "parentStepId": parent_id,
                "batchId": batch_id,
                "index": index,
            },
        }
        if "agent" in prepared:
            child["agent"] = prepared["agent"]
        if "agentRuntime" in prepared:
            child["agentRuntime"] = prepared["agentRuntime"]
        if cycle:
            child["agentCycle"] = investigation_cycle.PROTOCOL
        children.append({"stepId": uuid.uuid4().hex, "work": child})
    return {
        "stepId": parent_id,
        "purpose": "parallel_research",
        **investigation_calibration.work_marker(state),
        **({"agentCycle": investigation_cycle.PROTOCOL} if cycle else {}),
        "context": {
            "protocol": protocol,
            "parentStepId": parent_id,
            "batchId": batch_id,
            "childHashes": [
                {"stepId": item["stepId"], "workHash": bound_hash(item["work"])}
                for item in children
            ],
        },
        "request": {"protocol": protocol, "children": children},
    }


def children(work):
    """Validate the closed frozen batch before inspecting its calls or effects."""
    try:
        cycle = investigation_cycle.marker(work)
        context, request = work["context"], work["request"]
        question_batch = context.get("protocol") == MISSION_PROTOCOL
        rows = request["children"]
        if (
            not is_work(work)
            or request["protocol"] != context["protocol"]
            or not isinstance(rows, list)
            or not 2 <= len(rows) <= 4
            or not isinstance(context["parentStepId"], str)
            or not isinstance(context["batchId"], str)
            or not context["parentStepId"]
            or not context["batchId"]
            or context["childHashes"]
            != [
                {"stepId": item["stepId"], "workHash": bound_hash(item["work"])}
                for item in rows
            ]
        ):
            raise ValueError()
        ids, keys, refs, kinds = set(), set(), set(), set()
        for index, item in enumerate(rows):
            child = item["work"]
            candidate = child["agentAction"]["candidate"]
            identity = {
                "protocol": FOREGROUND_PROTOCOL,
                "runId": work["runId"],
                "revision": work["revision"],
                "stage": work["stage"],
                "round": work["identity"]["round"],
                "planVersion": work["identity"]["planVersion"],
                "input": child["context"],
            }
            if (
                set(item) != {"stepId", "work"}
                or not isinstance(item["stepId"], str)
                or not item["stepId"]
                or item["stepId"] in ids
                or item["stepId"] == context["parentStepId"]
                or child["protocol"] != FOREGROUND_PROTOCOL
                or any(
                    child[key] != work[key]
                    for key in (
                        "runId",
                        "ownerId",
                        "revision",
                        "stage",
                        "target",
                        "targetLabel",
                    )
                )
                or investigation_cycle.marker(child) != cycle
                or child.get("agentPolicyProfileHash")
                != work.get("agentPolicyProfileHash")
                or candidate["kind"]
                not in _allowed_kinds(work["stage"], cycle, missions=question_batch)
                or not isinstance(candidate["ref"], str)
                or candidate["ref"] in refs
                or child["identity"] != identity
                or child["logicalTaskKey"] != bound_hash(identity)
                or child["logicalTaskKey"] in keys
                or child["requestSha256"] != text_hash(stringify(child["request"]))
                or child["request"].get("internal")
                or child["delegation"]
                != {
                    "protocol": CHILD_PROTOCOL,
                    "parentStepId": context["parentStepId"],
                    "batchId": context["batchId"],
                    "index": index,
                }
            ):
                raise ValueError()
            ids.add(item["stepId"])
            keys.add(child["logicalTaskKey"])
            refs.add(candidate["ref"])
            kinds.add(candidate["kind"])
        if len(kinds) != 1:
            raise ValueError()
        if rows[0]["work"]["agentAction"] != work["agentAction"]:
            raise ValueError()
        return rows
    except (KeyError, TypeError, ValueError, AttributeError):
        raise ResearchError("PARALLEL_WORK_CHANGED") from None


def attach_steps(parent, work):
    if not is_work(work):
        return
    if parent.pk != work["context"]["parentStepId"]:
        raise ResearchError("PARALLEL_WORK_CHANGED")
    for index, item in enumerate(children(work), 1):
        AgentStep.objects.create(
            id=item["stepId"],
            runId=parent.runId,
            sequence=parent.sequence + index,
            stage=parent.stage,
            tool="research_" + item["work"]["agentAction"]["candidate"]["kind"],
            input=stringify(item["work"]),
        )


def authorize(run, state, work):
    from . import inquiries, missions, tool_loop

    batch = children(work)
    investigation_cycle.authorize(run, state, work)
    investigation_calibration.authorize_work(state, work)
    control = agent_policy.control(state)
    if not control or len(batch) > control.get("parallelism", 1):
        raise ResearchError("PARALLEL_WORK_CHANGED")
    if work["context"]["protocol"] == MISSION_PROTOCOL and (
        not missions.enabled(state)
        or len(batch) + inquiries.segment_count(run)
        > inquiries.approved_scope(run, state)["limits"]["maxMissionSegments"]
    ):
        raise ResearchError("MISSION_BUDGET_EXHAUSTED", 409)
    legal = controller.recovery_candidates(run, state)
    saved = {
        row.pk: row
        for row in AgentStep.objects.filter(
            runId=run, pk__in=[item["stepId"] for item in batch]
        ).only("id", "input")
    }
    for item in batch:
        child = item["work"]
        investigation_calibration.authorize_work(state, child)
        if item["stepId"] not in saved or saved[item["stepId"]].input != stringify(
            child
        ):
            raise ResearchError("PARALLEL_WORK_CHANGED")
        if child["agentAction"]["candidate"] not in legal:
            raise ResearchError("AGENT_ACTION_STALE")
        controller.handler_for_work(child).authorize(run, state, child)
        tool_loop.authorize_work(run, state, child)
        from . import native_reply

        native_reply.authorize_work(run, state, child)


def _parent_work(call):
    run = ValidationRun.objects.get(pk=call.run_id)
    reference = json.loads(run.researchState).get("foregroundWork", {})
    row = AgentStep.objects.filter(pk=reference.get("stepId"), runId=run).first()
    if row is None:
        raise ResearchError("FROZEN_WORK_MISSING")
    work = json.loads(row.input)
    if work.get("logicalTaskKey") != call.logical_task_key or reference.get(
        "workHash"
    ) != bound_hash(work):
        raise ResearchError("PARALLEL_WORK_CHANGED")
    return work


def execute(call, request, *, target, authorize, validate, cancelled):
    from . import agent

    if connections["default"].in_atomic_block:
        raise ResearchError("MODEL_NETWORK_INSIDE_TRANSACTION", 500)
    authorize()
    work = _parent_work(call)
    if work["request"] != request:
        raise ResearchError("PARALLEL_WORK_CHANGED")
    batch = children(work)

    def perform(item):
        close_old_connections()
        child = item["work"]
        child_call = replace(
            call,
            logical_task_key=child["logicalTaskKey"],
            purpose=child["purpose"],
            ordinal=0,
        )
        receipt = None

        def save(result):
            nonlocal receipt
            with transaction.atomic():
                fence(call.run_id, call.owner_id, call.lease_token, call.revision)
                authorize()
                AgentStep.objects.filter(
                    pk=item["stepId"], runId_id=call.run_id
                ).update(
                    output=stringify(
                        {
                            "responseSaved": True,
                            "attemptId": result["attemptId"],
                            "replayed": result["replayed"],
                        }
                    ),
                    updatedAt=timezone.now(),
                )
            receipt = result

        try:
            with transaction.atomic():
                fence(call.run_id, call.owner_id, call.lease_token, call.revision)
                authorize()
                AgentStep.objects.filter(
                    pk=item["stepId"], runId_id=call.run_id
                ).update(
                    status="running",
                    startedAt=timezone.now(),
                    completedAt=None,
                    error=None,
                )
            agent.execute_work(
                call=child_call,
                work=child,
                target=model_client.for_purpose(target, child["purpose"]),
                handler=controller.handler_for_work(child),
                authorize=authorize,
                cancelled=cancelled,
                commit=save,
                runtime_cancelled=cancelled,
                agent_name="research-investigator"
                if child["agentAction"]["candidate"]["kind"] == "investigate"
                else "research-collector"
                if child["agentAction"]["candidate"]["kind"] == "collect_page"
                else "research-analyst",
            )
            if receipt is None:
                raise ResearchError("RESEARCH_COMMIT_RECEIPT_MISSING", 500)
            return {"id": item["stepId"], "result": receipt}
        finally:
            # Every thread owns its connection. The parent's connection/lease
            # stays alive until the executor has joined the entire batch.
            connections.close_all()

    outcomes = run_subagents(
        [SubagentTask(item["stepId"], partial(perform, item)) for item in batch],
        max_workers=len(batch),
        # Cancellation is checked inside each child with its own DB connection.
        # The outer check is already performed by authorize() above.
    )
    errors = [outcome.error for outcome in outcomes if outcome.error is not None]
    # Joining the entire batch above is mandatory even for a soft yield. A real
    # child failure must not be hidden by an earlier sibling's normal yield.
    for error in errors:
        if not isinstance(error, ResearchError) or error.code != "AGENT_SESSION_YIELD":
            raise error
    if errors:
        raise errors[0]
    authorize()
    results = [outcome.value for outcome in outcomes]
    return {
        "value": {"children": results},
        "attemptId": None,
        "replayed": all(item["result"]["replayed"] for item in results),
    }


def validate(raw, context):
    # The coordinator's result is assembled from individually validated child
    # receipts. A provider can never supply a new delegation or child payload.
    raise ResearchError("PARALLEL_RESPONSE_NOT_MODEL", 500)


def commit(run, state, value):
    work = json.loads(
        AgentStep.objects.get(pk=state["foregroundWork"]["stepId"], runId=run).input
    )
    batch = children(work)
    if (
        not isinstance(value, dict)
        or set(value) != {"children"}
        or not isinstance(value["children"], list)
        or [item.get("id") for item in value["children"]]
        != [item["stepId"] for item in batch]
    ):
        raise ResearchError("PARALLEL_RECEIPT_CHANGED")
    if not connections["default"].in_atomic_block:
        raise ResearchError("PARALLEL_COMMIT_REQUIRES_TRANSACTION", 500)
    # Validate every sibling against the same unchanged snapshot before any
    # writes. Sequential re-authorization would invalidate sibling snapshots.
    authorize(run, state, work)
    initial_state = (run.status, run.currentStage, run.approvalStatus)
    summaries = []
    outcome_before = {
        item["stepId"]: investigation_outcomes.before_commit(run, state, item["work"])
        for item in batch
    }
    for item, observed in zip(batch, value["children"], strict=True):
        child = item["work"]
        result = acceptance.execution_result(observed["result"])
        handler = controller.handler_for_work(child)
        handler.commit(run, state, result["value"], work=child)
        if (run.status, run.currentStage, run.approvalStatus) != initial_state:
            raise ResearchError("PARALLEL_STAGE_CHANGED")
        AgentStep.objects.filter(pk=item["stepId"], runId=run).update(
            status="completed",
            completedAt=timezone.now(),
            updatedAt=timezone.now(),
            error=None,
            output=stringify(
                {
                    "revision": state["revision"],
                    "attemptId": result["attemptId"],
                    "replayed": result["replayed"],
                    "workHash": bound_hash(child),
                }
            ),
        )
        summaries.append(
            {
                "id": item["stepId"],
                "label": child["agentAction"]["candidate"]["label"],
                "status": "completed",
            }
        )
    # Attribute each sibling only its own source response/materials. All domain
    # mutations and receipts commit atomically; siblings never earn each other's work.
    for item, observed in zip(batch, value["children"], strict=True):
        investigation_outcomes.record_commit(
            run,
            state,
            item["work"],
            item["stepId"],
            outcome_before[item["stepId"]],
            result=observed["result"]["value"],
        )
    state["agentControl"]["lastSubagents"] = summaries


def interrupt_steps(work, error):
    if is_work(work):
        AgentStep.objects.filter(
            pk__in=[item["stepId"] for item in children(work)],
            runId_id=work["runId"],
            status="running",
        ).update(status="interrupted", error=error, updatedAt=timezone.now())


def yield_steps(work):
    """Retain saved responses and conversations without authorizing retries."""
    if is_work(work):
        AgentStep.objects.filter(
            pk__in=[item["stepId"] for item in children(work)],
            runId_id=work["runId"],
            status="running",
        ).update(
            status="pending", error=None, completedAt=None, updatedAt=timezone.now()
        )


def resume_steps(work):
    if is_work(work):
        from django.db.models import F

        AgentStep.objects.filter(
            pk__in=[item["stepId"] for item in children(work)], runId_id=work["runId"]
        ).update(
            status="pending", retryCount=F("retryCount") + 1, updatedAt=timezone.now()
        )


def public_children(run, state):
    reference = state.get("foregroundWork")
    if not reference:
        return state.get("agentControl", {}).get("lastSubagents", [])
    row = (
        AgentStep.objects.filter(pk=reference.get("stepId"), runId=run)
        .only("input")
        .first()
    )
    if row is None:
        return []
    work = json.loads(row.input)
    if not is_work(work):
        return []
    batch = children(work)
    saved = {
        step.pk: step
        for step in AgentStep.objects.filter(
            runId=run, pk__in=[item["stepId"] for item in batch]
        ).only("id", "status", "output")
    }
    result = []
    for item in batch:
        step = saved.get(item["stepId"])
        if step is None:
            continue
        status = step.status
        if status == "running" and json.loads(step.output or "{}").get("responseSaved"):
            status = "response_saved"
        result.append(
            {
                "id": step.pk,
                "label": item["work"]["agentAction"]["candidate"]["label"],
                "status": status,
            }
        )
    return result
