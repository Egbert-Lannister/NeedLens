"""Versioned Python planning requests. Historical planner prompts stay untouched."""

import os
import re
from urllib.parse import urlsplit

from pydantic import BaseModel, ConfigDict, Field

from need2code.compat import js_trim, utf16_length
from need2code.core.models import (
    AgentDecision,
    ResearchGroupMembership,
    ResearchMemoryOperation,
    ResearchPlan,
    ResearchPreference,
)
from need2code.sources.catalog import source_catalog

from . import planning_contract_v2, planning_contract_v3
from .definition import prepare_model_work
from .identity import bound_hash, stringify
from .model_client import strict_json
from .persistence import ResearchError, next_timestamp
from .plans import Contract, Plan, Text, normalized, parse_plan
from .policies import PLANNING_PROTOCOL


class Clarification(Contract):
    id: Text
    question: Text
    reason: Text | None = None


class PlanningReply(BaseModel):
    """Request schema only. Validation stays in validate(); plan may be JSON null."""

    model_config = ConfigDict(extra="forbid")
    questions: list[Clarification] = Field(max_length=3)
    plan: Plan | None


def preferences(owner, project_id):
    member = ResearchGroupMembership.objects.filter(
        userId=owner, projectId=project_id
    ).first()
    if not member or not member.groupId:
        return []
    return list(
        ResearchPreference.objects.filter(
            userId=owner, groupId=member.groupId, revokedAt__isnull=True
        )
        .order_by("id")
        .values("id", "groupId", "kind", "text", "revision")
    )


def readiness(source_ids, owner=None):
    states = []
    for source_id in sorted(source_ids):
        discover = True
        detail = source_id in (
            "hackernews",
            "stackoverflow",
            "v2ex",
            "github",
            "reddit",
            "appstore",
            "googleplay",
            "youtube",
        )
        restricted = None
        browser_source = (
            next((s for s in source_catalog() if s["id"] == source_id), {}).get("auth")
            == "browser"
        )
        browser_present = (
            owner is not None
            and browser_source
            and ResearchMemoryOperation.objects.filter(
                userId=owner, scope="browser-session:python-v1", key=source_id
            ).exists()
        )
        if source_id == "youtube" and not os.environ.get("YOUTUBE_API_KEY"):
            restricted = "needs_configuration"
        elif source_id == "reddit":
            restricted = (
                "access_denied"
                if os.environ.get("REDDIT_API_ACCESS_APPROVED") != "true"
                else "needs_configuration"
                if not (
                    os.environ.get("REDDIT_ACCESS_TOKEN")
                    and os.environ.get("REDDIT_USER_AGENT")
                )
                else None
            )
        states.append(
            {
                "sourceId": source_id,
                "status": restricted or "unverified",
                "discovery": restricted
                or ("unverified" if discover else "unsupported"),
                "detail": restricted
                or (
                    "needs_login"
                    if browser_source and not browser_present
                    else "unverified"
                ),
                "reason": "Python native adapter; actual source access unverified"
                if detail
                else "Python public search/page or manual-login browser adapter; actual target access unverified; generic text does not establish reply identities",
            }
        )
    return states


def prepare(run, state, target, *, context_only=False):
    if state.get("planningProtocol") != PLANNING_PROTOCOL:
        raise ResearchError("PLANNING_PROTOCOL_NOT_VERIFIED")
    project = run.projectId
    context = {
        "protocol": PLANNING_PROTOCOL,
        "project": {
            key: getattr(project, key)
            for key in (
                "title",
                "ideaDescription",
                "targetUsers",
                "problemStatement",
                "keyQuestions",
            )
        },
        "objective": run.objective,
        "answers": state["answers"],
        "history": state["messages"],
        "markets": state["markets"],
        "sourceIds": state["sourceIds"],
        "sourceStatuses": readiness(state["sourceIds"], project.userId_id),
        "preferences": preferences(project.userId_id, project.pk),
        "sourceDefinitions": [
            s for s in source_catalog() if s["id"] in state["sourceIds"]
        ],
    }
    from . import inquiries

    if inquiries.enabled(state):
        from .plans import ResearchAutonomy

        context["inquiryProtocol"] = inquiries.PROTOCOL
        context["autonomy"] = ResearchAutonomy().model_dump()
    response_protocol = state.get("planningResponseProtocol")
    if response_protocol not in (
        None,
        planning_contract_v2.PROTOCOL,
        planning_contract_v3.PROTOCOL,
        planning_contract_v3.REPAIR_PROTOCOL,
    ):
        raise ResearchError("PLANNING_RESPONSE_PROTOCOL_NOT_VERIFIED")
    if response_protocol:
        context["responseProtocol"] = response_protocol
        context["approvedMarkets"] = planning_contract_v2.approved_markets(
            context["markets"]
        )
    if response_protocol == planning_contract_v3.REPAIR_PROTOCOL:
        if (
            state.get("deliveryPolicy", {}).get("protocol")
            != planning_contract_v3.REPAIR_DELIVERY
        ):
            raise ResearchError("PLANNING_RESPONSE_PROTOCOL_NOT_VERIFIED")
        context["deliveryContract"] = planning_contract_v3.REPAIR_DELIVERY
    latest_schema = response_protocol in (
        planning_contract_v3.PROTOCOL,
        planning_contract_v3.REPAIR_PROTOCOL,
    )
    return prepare_model_work(
        purpose="research_planning",
        context=context,
        target=target,
        skill_name=(
            "research-planning-v4"
            if response_protocol == planning_contract_v3.REPAIR_PROTOCOL
            else "research-planning-v3"
            if latest_schema
            else "research-planning-v2"
            if response_protocol
            else "research-planning"
        ),
        payload={
            **context,
            "taskTargetGuide": planning_contract_v3.task_target_guide(context),
        }
        if response_protocol == planning_contract_v3.REPAIR_PROTOCOL
        else context,
        contract=(
            planning_contract_v3.response_contract(context)
            if latest_schema
            else planning_contract_v2.PlanningResponse
            if response_protocol
            else PlanningReply
        ),
        schema_prefix="\nPlanningResponse schema: "
        if response_protocol
        else "\nPlan schema: ",
        context_only=context_only,
    )


def authorize(run, state, work):
    context = work["context"]
    if context.get("responseProtocol") == planning_contract_v3.REPAIR_PROTOCOL and (
        context.get("deliveryContract") != planning_contract_v3.REPAIR_DELIVERY
        or state.get("deliveryPolicy", {}).get("protocol")
        != planning_contract_v3.REPAIR_DELIVERY
    ):
        raise ResearchError("FROZEN_PLANNING_CONTEXT_CHANGED")
    if state.get("planningResponseProtocol") != context.get("responseProtocol"):
        raise ResearchError("FROZEN_PLANNING_CONTEXT_CHANGED")
    if "responseProtocol" in context and (
        context["responseProtocol"]
        not in (
            planning_contract_v2.PROTOCOL,
            planning_contract_v3.PROTOCOL,
            planning_contract_v3.REPAIR_PROTOCOL,
        )
        or state.get("planningResponseProtocol") != context["responseProtocol"]
        or context.get("approvedMarkets")
        != planning_contract_v2.approved_markets(state["markets"])
    ):
        raise ResearchError("FROZEN_PLANNING_CONTEXT_CHANGED")
    if "inquiryProtocol" in context and (
        state.get("inquiryProtocol") != context["inquiryProtocol"]
    ):
        raise ResearchError("INQUIRY_PROTOCOL_CHANGED")
    if (
        state.get("planningProtocol") != PLANNING_PROTOCOL
        or context.get("protocol") != PLANNING_PROTOCOL
        or run.objective != context["objective"]
        or any(
            bound_hash(state.get(key)) != bound_hash(context[other])
            for key, other in (
                ("markets", "markets"),
                ("sourceIds", "sourceIds"),
                ("answers", "answers"),
                ("messages", "history"),
            )
        )
    ):
        raise ResearchError("FROZEN_PLANNING_CONTEXT_CHANGED")
    # A subsequently confirmed preference does not change an existing request.
    # Revocation, modification, or group withdrawal invalidates used preferences.
    current = {
        item["id"]: item
        for item in preferences(run.projectId.userId_id, run.projectId_id)
    }
    if any(current.get(item["id"]) != item for item in context["preferences"]):
        raise ResearchError("MEMORY_ACCESS_REVOKED", 403)


def validate(raw, context):
    if "responseProtocol" not in context:
        return _validate_v1(raw, context)
    if len(raw.encode("utf-8")) > 262144:
        raise ResearchError("MODEL_RESPONSE_LIMIT", 413)
    response_contract = (
        planning_contract_v3
        if context["responseProtocol"]
        in (planning_contract_v3.PROTOCOL, planning_contract_v3.REPAIR_PROTOCOL)
        else planning_contract_v2
    )
    bound, audit = response_contract.bind_response(strict_json(raw), context, raw=raw)
    result = _validate_v1(stringify(bound), context)
    result["planningResponseAudit"] = audit
    return result


def execute(*args, **kwargs):
    from .planning_repair import execute as execute_with_repair

    return execute_with_repair(*args, **kwargs)


def _validate_v1(raw, context):
    if len(raw.encode("utf-8")) > 262144:
        raise ResearchError("MODEL_RESPONSE_LIMIT", 413)
    result = strict_json(raw)
    if not isinstance(result, dict) or set(result) != {"questions", "plan"}:
        raise ResearchError("INVALID_PLANNING_OUTPUT", 422)
    questions = result["questions"]
    if not isinstance(questions, list) or len(questions) > 3:
        raise ResearchError("INVALID_PLANNING_OUTPUT", 422)
    ids = set()
    for question in questions:
        if (
            not isinstance(question, dict)
            or set(question) - {"id", "question", "reason"}
            or not {"id", "question"} <= set(question)
            or any(
                not isinstance(value, str)
                or not js_trim(value)
                or utf16_length(js_trim(value)) > 4096
                for value in question.values()
            )
        ):
            raise ResearchError("INVALID_PLANNING_OUTPUT", 422)
        question.update({key: js_trim(value) for key, value in question.items()})
        if question["id"] in ids or question["id"] in context["answers"]:
            raise ResearchError("REPEATED_CLARIFICATION", 422)
        ids.add(question["id"])
    if result["plan"] is None:
        if not questions:
            raise ResearchError("INVALID_PLANNING_OUTPUT", 422)
        return result
    if (
        questions
        or not isinstance(result["plan"], dict)
        or len(result["plan"].get("tasks", [])) > 8
    ):
        raise ResearchError("INVALID_PLANNING_OUTPUT", 422)
    proposed = result["plan"]
    if context.get("inquiryProtocol") == "research-inquiries-v1":
        # These limits are server defaults shown for approval, not model authority.
        proposed = {**proposed, "autonomy": context["autonomy"]}
    elif proposed.get("autonomy") is not None:
        raise ResearchError("PLAN_AUTONOMY_NOT_ENABLED", 422)
    plan = parse_plan(proposed)
    if plan["objective"] != context["objective"] or any(
        source not in context["sourceIds"] for source in plan["sourceIds"]
    ):
        raise ResearchError("PLAN_SCOPE_CHANGED", 422)

    def markets(values):
        return sorted(
            (m["language"], normalized(m.get("region", "")), m["priority"])
            for m in values
        )

    if markets(plan["markets"]) != markets(context["markets"]):
        raise ResearchError("PLAN_SCOPE_CHANGED", 422)
    if "decisionFrame" not in plan:
        raise ResearchError("DECISION_FRAME_REQUIRED", 422)
    frame = plan["decisionFrame"]
    if len(frame["options"]) > 5 or not any(
        option["action"] == "hold" for option in frame["options"]
    ):
        raise ResearchError("DECISION_FRAME_HOLD_REQUIRED", 422)
    statuses = {s["sourceId"]: s for s in context["sourceStatuses"]}
    unavailable = {
        "unsupported",
        "needs_configuration",
        "needs_login",
        "access_denied",
        "permission_denied",
    }
    known_urls = set(
        re.findall(
            r'https?://[^\s"\x27<>\\]+',
            stringify(
                {
                    "project": context["project"],
                    "answers": context["answers"],
                    "history": context["history"],
                }
            ),
        )
    )
    for task in plan["tasks"]:
        capability = "discovery" if task["kind"] == "discover" else "detail"
        if statuses[task["sourceId"]][capability] in unavailable:
            raise ResearchError("SOURCE_CAPABILITY_UNAVAILABLE", 422)
        for url in ([task["url"]] if task.get("url") else []) + task.get("urls", []):
            normalized_url = urlsplit(url)._replace(fragment="").geturl().rstrip("/")
            if normalized_url not in {
                urlsplit(item)._replace(fragment="").geturl().rstrip("/")
                for item in known_urls
            }:
                raise ResearchError("PLANNER_INVENTED_URL", 422)
    if not plan["tasks"] and not all(
        statuses[source][cap] in unavailable
        for source in plan["sourceIds"]
        for cap in ("discovery", "detail")
    ):
        raise ResearchError("INITIAL_TASK_REQUIRED", 422)
    narratives = [
        plan["objective"],
        plan["targetUsers"],
        *plan["assumptions"],
        *[h["question"] for h in plan["hypotheses"]],
    ]
    for task in plan["tasks"]:
        narratives.extend(
            task[key]
            for key in ("query", "rationale", "expectedInformation")
            if key in task
        )
    if (
        any(utf16_length(text) > 4096 for text in narratives)
        or sum(len(text.encode("utf-8")) for text in narratives) > 65536
    ):
        raise ResearchError("PLANNING_TEXT_BUDGET", 422)
    return {"questions": [], "plan": plan}


def commit(run, state, result):
    for audit_key in ("planningResponseAudit", "planningRepairAudit"):
        if audit_key in result:
            state[audit_key] = result[audit_key]
        else:
            # These fields describe the latest response only; historical
            # receipts remain attached to their journaled model calls/steps.
            state.pop(audit_key, None)
    state["sourceStatuses"] = readiness(state["sourceIds"])
    state["questions"] = result["questions"]
    plan = result["plan"]
    if plan:
        state["planVersion"] += 1
        ResearchPlan.objects.create(
            runId=run,
            revision=state["revision"],
            version=state["planVersion"],
            data=stringify(plan),
        )
        run.status = "awaiting_plan"
        content = "Research plan prepared for approval."
    else:
        run.status = "clarifying"
        content = "\n".join(q["question"] for q in result["questions"])
    state["messages"].append({"role": "assistant", "content": content})
    run.updatedAt = next_timestamp(run.updatedAt)
    AgentDecision.objects.create(
        runId=run,
        decision="PLAN_READY" if plan else "CLARIFICATION_REQUIRED",
        rationale=content,
        requiresApproval=True,
    )
