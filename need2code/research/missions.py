"""Persistent question assistants. Only the parent transaction commits a segment."""

import json
from typing import Literal

from django.db import connection
from django.utils import timezone
from pydantic import ConfigDict, Field, ValidationError, model_validator

from need2code.core.inquiry_models import ResearchMission
from need2code.core.models import AgentStep

from . import evidence_corpus, inquiries
from .agent_contracts import Contract
from .definition import prepare_model_work
from .identity import bound_hash, stringify
from .model_client import strict_json
from .persistence import ResearchError

PROTOCOL = "research-mission-segment-v1"
ROLES = (
    "investigate",
    "counterevidence",
    "alternative_explanation",
    "market_difference",
)


def enabled(state):
    return (
        inquiries.enabled(state)
        and state.get("agentControl", {}).get("collaborationProfile") == "missions-v1"
    )


class MissionFinding(Contract):
    statement: str = Field(min_length=1, max_length=1000)
    evidence_refs: list[str] = Field(min_length=1, max_length=8)


class MissionResult(Contract):
    status: Literal["completed", "needs_followup", "blocked"]
    summary: str = Field(min_length=1, max_length=2000)
    findings: list[MissionFinding] = Field(max_length=8)
    next_questions: list[str]
    stop_reason: str = Field(min_length=1, max_length=1000)


class MissionUpdate(Contract):
    model_config = ConfigDict(
        json_schema_extra={
            "allOf": [
                {
                    "if": {"properties": {"operation": {"const": "assign"}}},
                    "then": {"properties": {"mission_id": {"type": "null"}}},
                    "else": {
                        "required": ["mission_id"],
                        "properties": {
                            "mission_id": {"type": "string", "minLength": 1}
                        },
                    },
                }
            ]
        }
    )
    operation: Literal["assign", "followup", "stop"]
    question_id: str
    mission_id: str | None = None
    role: Literal[
        "investigate", "counterevidence", "alternative_explanation", "market_difference"
    ]
    question: str = Field(min_length=1, max_length=1000)
    reason: str = Field(min_length=1, max_length=1000)

    @model_validator(mode="after")
    def operation_identity(self):
        if self.operation == "assign":
            if self.mission_id is not None:
                raise ValueError("A new assignment must not name an existing mission")
        elif not self.mission_id or not self.mission_id.strip():
            raise ValueError("Followup and stop must name an existing mission")
        return self


def _snapshot(row):
    return {
        "id": row.pk,
        "question_id": row.inquiry_id,
        "role": row.role,
        "status": row.status,
        "version": row.version,
        "segment": row.segment,
        "data": json.loads(row.data),
    }


def _verify_history(data, run, state):
    for item in data.get("history", []):
        corpus = item.get("corpus")
        if corpus:
            evidence_corpus.verify(
                run, state, corpus["evidence"], corpus["dependencies"]
            )


def public_for(inquiry, run, state):
    values = []
    for row in ResearchMission.objects.filter(inquiry=inquiry).order_by(
        "createdAt", "id"
    ):
        data = json.loads(row.data)
        _verify_history(data, run, state)
        values.append(
            {
                "id": row.pk,
                "question_id": inquiry.pk,
                "role": row.role,
                "status": row.status,
                "segment": row.segment,
                "version": row.version,
                "question": data.get("question", ""),
                "summary": data.get("summary", ""),
                "findings": data.get("findings", []),
                "evidence_refs": data.get("evidence_refs", []),
                "next_questions": data.get("next_questions", []),
                "stop_reason": data.get("stop_reason"),
                "review_status": "assistant_observation_requires_domain_review",
            }
        )
    return values


def candidates(run, state):
    if not enabled(state) or run.currentStage not in {"executing", "analyzing"}:
        return []
    authority = inquiries.approved_scope(run, state)
    if inquiries.segment_count(run) >= authority["limits"]["maxMissionSegments"]:
        return []
    from . import delivery_policy

    if delivery_policy.closure_requested(state):
        return []
    materials = None
    if delivery_policy.enabled(state):
        materials = [
            item
            for batch in evidence_corpus.iter_authorized_batches(run, state)
            for item in batch
            if item.get("kind") != "search_snippet"
        ]
    from .agent_actions import _candidate

    values = []
    for row in (
        ResearchMission.objects.filter(
            inquiry__runId=run, inquiry__revision=state["revision"], status="pending"
        )
        .select_related("inquiry")
        .order_by("createdAt", "id")
    ):
        question = json.loads(row.inquiry.data)
        if row.inquiry.authorityHash != bound_hash(authority):
            raise ResearchError("INQUIRY_SCOPE_CHANGED", 409)
        if materials is not None and not _has_related_material(materials, question):
            continue
        values.append(
            _candidate(
                run,
                state,
                "investigate",
                row.pk,
                _snapshot(row),
                "model",
                question["gap_ids"],
                detail=f"{row.role} · {json.loads(row.data)['question']}",
            )
        )
    return values


def _has_related_material(materials, question):
    from .plans import normalized

    return any(
        set(item.get("hypothesisIds", [])) & set(question["hypothesis_ids"])
        and item.get("language") == question["language"]
        and (
            not normalized(question.get("region", ""))
            or normalized(item.get("market", "")) == normalized(question["region"])
        )
        for item in materials
    )


def prepare(run, state, target, *, selection):
    if not enabled(state):
        raise ResearchError("MISSION_PROFILE_DISABLED", 409)
    authority = inquiries.approved_scope(run, state)
    row = (
        ResearchMission.objects.filter(
            pk=selection["ref"],
            inquiry__runId=run,
            inquiry__revision=state["revision"],
            status="pending",
        )
        .select_related("inquiry")
        .first()
    )
    if row is None or selection["kind"] != "investigate":
        raise ResearchError("MISSION_CHANGED", 409)
    from . import delivery_policy

    if delivery_policy.enabled(state) and selection["ref"] not in {
        item["ref"] for item in candidates(run, state)
    }:
        raise ResearchError("MISSION_RELATED_MATERIAL_REQUIRED", 409)
    data = json.loads(row.data)
    _verify_history(data, run, state)
    corpus = evidence_corpus.scan(run, state)
    context = {
        "protocol": PROTOCOL,
        "authorityHash": bound_hash(authority),
        "mission": _snapshot(row),
        "inquiry": {"id": row.inquiry_id, **json.loads(row.inquiry.data)},
        "corpus": corpus,
    }
    from . import agent_observation

    payload = {
        "mission": {
            key: value for key, value in context["mission"].items() if key != "data"
        },
        "question": data["question"],
        "approved_question": context["inquiry"],
        "previous": {key: value for key, value in data.items() if key != "history"},
        "prior_segments": [
            {key: value for key, value in item.items() if key != "corpus"}
            for item in data.get("history", [])
        ],
        "feedback": agent_observation.build(run, state, full_corpus=True),
        "corpus": {
            "active_count": corpus["active_count"],
            "sha256": bound_hash(corpus),
        },
        "instructions": "Search/read authorized originals using tools. Return observations for the parent; do not create source tasks, modify claims, approve conclusions, or delegate children.",
    }
    return prepare_model_work(
        purpose="research_mission",
        context=context,
        target=target,
        skill_name="research-mission",
        payload=payload,
        contract=MissionResult,
    )


def authorize(run, state, work):
    context = work["context"]
    authority = inquiries.approved_scope(run, state)
    frozen = context["mission"]
    row = (
        ResearchMission.objects.filter(
            pk=frozen["id"], inquiry__runId=run, inquiry__revision=state["revision"]
        )
        .select_related("inquiry")
        .first()
    )
    if (
        not enabled(state)
        or context.get("protocol") != PROTOCOL
        or context["authorityHash"] != bound_hash(authority)
        or row is None
        or _snapshot(row) != frozen
        or row.status != "pending"
        or inquiries.segment_count(run) >= authority["limits"]["maxMissionSegments"]
    ):
        raise ResearchError("MISSION_CHANGED", 409)
    if {"id": row.inquiry_id, **json.loads(row.inquiry.data)} != context["inquiry"]:
        raise ResearchError("INQUIRY_SCOPE_CHANGED", 409)
    _verify_history(json.loads(row.data), run, state)
    evidence_corpus.verify(
        run, state, context["corpus"]["evidence"], context["corpus"]["dependencies"]
    )


def validate(raw, context):
    if len(raw.encode("utf-8")) > 32768:
        raise ResearchError("MODEL_RESPONSE_LIMIT", 413)
    try:
        value = MissionResult.model_validate(strict_json(raw)).model_dump()
    except ValidationError:
        raise ResearchError("INVALID_MISSION_RESULT", 422) from None
    available = {item["id"] for item in context["corpus"]["evidence"]}
    if (
        not value["summary"].strip()
        or not value["stop_reason"].strip()
        or any(not text.strip() or len(text) > 1000 for text in value["next_questions"])
        or any(
            not finding["statement"].strip()
            or not set(finding["evidence_refs"]) <= available
            for finding in value["findings"]
        )
    ):
        raise ResearchError("MISSION_EVIDENCE_NOT_BOUND", 422)
    return value


def execute(call, request, *, target, authorize, validate, cancelled):
    from .model_client import execute as model_execute

    return model_execute(
        call,
        request,
        target=target,
        authorize=authorize,
        validate=validate,
        cancelled=cancelled,
    )


def isolate_failure(run, state, work, error):
    from . import optional_failure

    return optional_failure.isolate_failure(run, state, work, error)


def commit(run, state, value, *, work=None):
    if not connection.in_atomic_block:
        raise ResearchError("MISSION_COMMIT_REQUIRES_TRANSACTION", 500)
    if work is None:
        work = json.loads(
            AgentStep.objects.get(pk=state["foregroundWork"]["stepId"], runId=run).input
        )
    context = work["context"]
    authorize(run, state, work)
    value = validate(stringify(value), context)
    authority = inquiries.approved_scope(run, state)
    row = ResearchMission.objects.select_for_update().get(
        pk=context["mission"]["id"], inquiry__runId=run
    )
    if (
        _snapshot(row) != context["mission"]
        or inquiries.segment_count(run) >= authority["limits"]["maxMissionSegments"]
    ):
        raise ResearchError("MISSION_CHANGED", 409)
    # Parallel authorization has already checked every sibling before writes.
    # Each mission commits only its own record; domain claims remain untouched.
    evidence_corpus.verify(
        run, state, context["corpus"]["evidence"], context["corpus"]["dependencies"]
    )
    data = json.loads(row.data)
    refs = sorted(
        {ref for finding in value["findings"] for ref in finding["evidence_refs"]}
    )
    row.segment += 1
    session = None
    step_id = None
    if work.get("logicalTaskKey"):
        from . import session_store

        session = session_store.read_session(run, state, work)
        step_id = (
            AgentStep.objects.filter(runId=run, input=stringify(work))
            .values_list("pk", flat=True)
            .first()
        )
    history = [
        *data.get("history", []),
        {
            "step_id": step_id,
            "logical_task_key": work.get("logicalTaskKey"),
            "session_id": session["sessionId"] if session else None,
            "turn_refs": [
                {"turn_id": turn["stepId"], "input_hash": turn["inputHash"]}
                for turn in session["turns"]
                if turn["result"] is not None
            ]
            if session
            else [],
            "segment": row.segment,
            "summary": value["summary"],
            "evidence_refs": refs,
            "corpus": context["corpus"],
        },
    ]
    row.data = stringify({**data, **value, "evidence_refs": refs, "history": history})
    row.status = (
        "awaiting_followup" if value["status"] == "needs_followup" else value["status"]
    )
    row.version += 1
    row.updatedAt = timezone.now()
    row.save(update_fields=["data", "status", "segment", "version", "updatedAt"])


def apply_updates(run, state, updates, *, selected_ref=None):
    if not updates:
        return
    if not connection.in_atomic_block:
        raise ResearchError("MISSION_COMMIT_REQUIRES_TRANSACTION", 500)
    authority = inquiries.approved_scope(run, state)
    registered = {row.pk: row for row in inquiries.questions(run, state)}
    if inquiries.segment_count(run) >= authority["limits"]["maxMissionSegments"]:
        raise ResearchError("MISSION_BUDGET_EXHAUSTED", 409)
    for raw in updates:
        update = MissionUpdate.model_validate(raw).model_dump()
        inquiry = registered.get(update["question_id"])
        if (
            inquiry is None
            or not update["question"].strip()
            or not update["reason"].strip()
        ):
            raise ResearchError("MISSION_OUTSIDE_APPROVAL", 422)
        if update["operation"] == "assign":
            if (
                update["mission_id"] is not None
                or ResearchMission.objects.filter(inquiry__runId=run).count() >= 384
            ):
                raise ResearchError("MISSION_LIMIT", 409)
            duplicate = ResearchMission.objects.filter(
                inquiry=inquiry, role=update["role"], status="pending"
            )
            if duplicate.exists():
                raise ResearchError("MISSION_ALREADY_ASSIGNED", 409)
            ResearchMission.objects.create(
                inquiry=inquiry,
                role=update["role"],
                data=stringify(
                    {
                        "question": update["question"],
                        "assignment_reason": update["reason"],
                        "history": [],
                        "summary": "",
                        "findings": [],
                        "evidence_refs": [],
                    }
                ),
            )
            continue
        row = ResearchMission.objects.filter(
            pk=update["mission_id"], inquiry=inquiry
        ).first()
        if row is None or row.pk == selected_ref or row.role != update["role"]:
            raise ResearchError("MISSION_CHANGED", 409)
        if update["operation"] == "followup" and row.status not in {
            "completed",
            "awaiting_followup",
            "blocked",
        }:
            raise ResearchError("MISSION_FOLLOWUP_NOT_READY", 409)
        data = json.loads(row.data)
        _verify_history(data, run, state)
        data.update(question=update["question"], assignment_reason=update["reason"])
        row.data, row.status = (
            stringify(data),
            "stopped" if update["operation"] == "stop" else "pending",
        )
        row.version += 1
        row.updatedAt = timezone.now()
        row.save(update_fields=["data", "status", "version", "updatedAt"])
