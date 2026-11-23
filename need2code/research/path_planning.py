"""Versioned path comparison: hard prerequisites constrain, heuristics advise."""

import json
from types import SimpleNamespace
from typing import Literal

from pydantic import Field, ValidationError

from . import evidence_corpus, inquiries, missions
from .agent_contracts import ActionChoice, Contract
from .identity import bound_hash
from .persistence import ResearchError

PROTOCOL = "research-path-planning-v1"


def enabled(state):
    return (
        inquiries.enabled(state)
        and state.get("agentControl", {}).get("planningProfile") == "paths-v1"
    )


class InvestigationPath(Contract):
    candidate_id: str = Field(pattern=r"^[0-9a-f]{64}$")
    question_id: str | None
    expected_information: str = Field(min_length=1, max_length=1000)
    why: str = Field(min_length=1, max_length=1000)
    steps: list[str] = Field(min_length=1, max_length=4)
    stop_condition: str = Field(min_length=1, max_length=1000)
    evidence_refs: list[str] = Field(max_length=8)


class DerivedQuery(Contract):
    question_id: str
    source_id: str
    query: str = Field(min_length=1, max_length=2048)
    intent: Literal["support", "challenge", "context"]
    gap_id: str
    expected_information: str = Field(min_length=1, max_length=2048)
    rationale: str = Field(min_length=1, max_length=2048)


class PathChoice(ActionChoice):
    paths: list[InvestigationPath] = Field(min_length=1, max_length=3)
    mission_updates: list[missions.MissionUpdate] = Field(
        default_factory=list, max_length=4
    )
    derived_queries: list[DerivedQuery] = Field(default_factory=list, max_length=2)


def hard_eligible(candidates):
    """No priority score can bypass available verification/analysis prerequisites."""
    kinds = {item["kind"] for item in candidates}
    required = (
        (kinds & {"semantic", "fidelity"})
        or (kinds & {"analyze"})
        or (kinds & {"evaluate_review"})
    )
    return [
        item["id"] for item in candidates if not required or item["kind"] in required
    ]


def relax_soft_ranking(investigation, candidates):
    result = {
        **investigation,
        "planning_protocol": PROTOCOL,
        "heuristic_eligible_ids": investigation["eligible_ids"],
        "eligible_ids": hard_eligible(candidates),
    }
    result["basis_hash"] = bound_hash(
        [investigation["basis_hash"], PROTOCOL, result["eligible_ids"]]
    )
    return result


def freeze(run, state, choices, investigation):
    from .collection import plan_row

    projection = inquiries.public_projection(run, state)
    corpus = evidence_corpus.scan(run, state)
    return {
        "protocol": PROTOCOL,
        "authority": inquiries.approved_scope(run, state),
        "plan": json.loads(plan_row(run, state).data),
        "questions": projection["questions"],
        "usage": projection["usage"],
        "missions_enabled": missions.enabled(state),
        "external_queries_enabled": not bool(state.get("capabilityExperiment")),
        "eligible_ids": hard_eligible(choices),
        "evidence_refs": sorted(
            {item["id"] for item in corpus["evidence"]}
            | {
                ref
                for item in investigation.get("assessments", [])
                for ref in item["evidence_refs"]
            }
        ),
        "corpus": corpus,
    }


def prompt_projection(scope):
    return {
        key: value
        for key, value in scope.items()
        if key not in {"plan", "corpus", "evidence_refs"}
    }


def fallback(context, reason):
    """Pure frozen-scope fallback; caller must restrict it to content failures."""
    scope = context["pathPlanning"]
    observation = context["observation"]
    candidates = {item["id"]: item for item in observation["candidates"]}
    eligible = set(scope["eligible_ids"])
    ordered = [
        key for key in observation["investigation"]["ordered_ids"] if key in eligible
    ]
    if not ordered or not eligible <= candidates.keys():
        raise ResearchError("INQUIRY_DECISION_CHANGED", 409)
    paths = []
    for key in ordered[:2]:
        candidate = candidates[key]
        question = next(
            (
                item
                for item in scope["questions"]
                if set(item["gap_ids"]) & set(candidate["gap_ids"])
            ),
            None,
        )
        assessment = next(
            item
            for item in observation["investigation"]["assessments"]
            if item["candidate_id"] == key
        )
        paths.append(
            {
                "candidate_id": key,
                "question_id": question["id"] if question else None,
                "expected_information": assessment["expected_gain"],
                "why": f"Rule fallback after invalid model content ({reason}); hard authorization prerequisites still apply.",
                "steps": [
                    candidate["label"],
                    "Reassess verified evidence before another action",
                ],
                "stop_condition": assessment["stop_condition"],
                "evidence_refs": assessment["evidence_refs"][:8],
            }
        )
    return validate(
        {
            "candidate_id": ordered[0],
            "summary": f"Rule fallback ({reason}): inspect one currently authorized unit, then reassess.",
            "gap_ids": candidates[ordered[0]]["gap_ids"],
            "paths": paths,
            "mission_updates": [],
            "derived_queries": [],
        },
        context,
    )


def authorize(run, state, scope, choices, investigation):
    if scope.get("protocol") != PROTOCOL or not enabled(state):
        raise ResearchError("INQUIRY_PROTOCOL_CHANGED", 409)
    current = freeze(run, state, choices, investigation)
    if bound_hash(current) != bound_hash(scope):
        raise ResearchError("INQUIRY_DECISION_CHANGED", 409)


def validate(value, context):
    try:
        value = PathChoice.model_validate(value).model_dump()
    except ValidationError:
        raise ResearchError("INVALID_INVESTIGATION_PATH", 422) from None
    scope = context["pathPlanning"]
    candidates = {item["id"]: item for item in context["observation"]["candidates"]}
    questions = {item["id"]: item for item in scope["questions"]}
    eligible = set(scope["eligible_ids"])
    paths = value["paths"]
    if (
        value["candidate_id"] not in eligible
        or len({item["candidate_id"] for item in paths}) != len(paths)
        or value["candidate_id"] not in {item["candidate_id"] for item in paths}
        or len(paths) < min(2, len(eligible))
    ):
        raise ResearchError("INVESTIGATION_PATH_COMPARISON_REQUIRED", 422)
    for path in paths:
        candidate = candidates.get(path["candidate_id"])
        question = questions.get(path["question_id"])
        if (
            candidate is None
            or path["candidate_id"] not in eligible
            or not set(path["evidence_refs"]) <= set(scope["evidence_refs"])
            or any(
                not path[key].strip()
                for key in ("why", "expected_information", "stop_condition")
            )
            or any(not step.strip() or len(step) > 1000 for step in path["steps"])
            or (
                candidate["gap_ids"]
                and (
                    question is None
                    or not set(candidate["gap_ids"]) & set(question["gap_ids"])
                )
            )
            or path["question_id"] is not None
            and question is None
        ):
            raise ResearchError("INVESTIGATION_PATH_OUTSIDE_APPROVAL", 422)
    selected = candidates[value["candidate_id"]]
    if (
        not set(value["gap_ids"]) <= set(selected["gap_ids"])
        or not value["summary"].strip()
    ):
        raise ResearchError("INVALID_AGENT_CHOICE", 422)
    if (value["mission_updates"] or value["derived_queries"]) and selected["kind"] in {
        "transition",
        "request_input",
        "propose_revision",
    }:
        raise ResearchError("INVESTIGATION_PATH_PENDING_WORK", 422)
    if value["derived_queries"] and context["observation"]["stage"] != "executing":
        raise ResearchError("DERIVED_QUERY_STAGE_UNAVAILABLE", 422)
    if value["derived_queries"] and not scope["external_queries_enabled"]:
        raise ResearchError("CAPABILITY_SOURCE_COLLECTION_FORBIDDEN", 422)
    if (
        len(value["derived_queries"]) + scope["usage"]["derived_queries"]
        > scope["authority"]["limits"]["maxDerivedQueries"]
    ):
        raise ResearchError("DERIVED_QUERY_BUDGET_EXHAUSTED", 422)
    for proposal in value["derived_queries"]:
        question = questions.get(proposal["question_id"])
        if question is None:
            raise ResearchError("DERIVED_QUERY_OUTSIDE_APPROVAL", 422)
        inquiries.validate_query(
            proposal,
            SimpleNamespace(pk=question["id"], data=json.dumps(question)),
            scope["authority"],
            scope["plan"],
        )
    if (
        value["mission_updates"]
        and scope["usage"]["mission_segments"]
        >= scope["authority"]["limits"]["maxMissionSegments"]
    ):
        raise ResearchError("MISSION_BUDGET_EXHAUSTED", 422)
    if value["mission_updates"] and not scope["missions_enabled"]:
        raise ResearchError("MISSION_PROFILE_DISABLED", 422)
    seen = set()
    for update in value["mission_updates"]:
        question = questions.get(update["question_id"])
        if (
            question is None
            or not update["question"].strip()
            or not update["reason"].strip()
        ):
            raise ResearchError("MISSION_OUTSIDE_APPROVAL", 422)
        marker = (update["question_id"], update["role"], update["mission_id"])
        if (
            marker in seen
            or update["mission_id"] is not None
            and update["mission_id"] == selected["ref"]
        ):
            raise ResearchError("MISSION_CHANGED", 422)
        seen.add(marker)
        registered = {mission["id"]: mission for mission in question["missions"]}
        if update["operation"] == "assign":
            if update["mission_id"] is not None or any(
                mission["role"] == update["role"] and mission["status"] == "pending"
                for mission in registered.values()
            ):
                raise ResearchError("MISSION_ALREADY_ASSIGNED", 422)
        else:
            mission = registered.get(update["mission_id"])
            if (
                mission is None
                or mission["role"] != update["role"]
                or (
                    update["operation"] == "followup"
                    and mission["status"]
                    not in {"completed", "awaiting_followup", "blocked"}
                )
            ):
                raise ResearchError("MISSION_FOLLOWUP_NOT_READY", 422)
    return value


def commit(run, state, choice, context, *, decision_ref):
    candidate = next(
        item
        for item in context["observation"]["candidates"]
        if item["id"] == choice["candidate_id"]
    )
    inquiries.derive_queries(
        run, state, choice["derived_queries"], decision_ref=decision_ref
    )
    missions.apply_updates(
        run, state, choice["mission_updates"], selected_ref=candidate["ref"]
    )
    selected = next(
        item
        for item in choice["paths"]
        if item["candidate_id"] == choice["candidate_id"]
    )
    state["inquiryLastPath"] = {
        "protocol": PROTOCOL,
        "selected_candidate_id": choice["candidate_id"],
        "why": selected["why"],
        "expected_information": selected["expected_information"],
        "stop_condition": selected["stop_condition"],
        "alternatives": choice["paths"],
        "decision_ref": decision_ref,
        "corpus": context["pathPlanning"]["corpus"],
        "derived_queries": choice["derived_queries"],
        "mission_updates": choice["mission_updates"],
    }
