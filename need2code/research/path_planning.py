"""Versioned path comparison: hard prerequisites constrain, heuristics advise."""

import json
from types import SimpleNamespace
from typing import Literal

from pydantic import Field, ValidationError

from . import evidence_corpus, inquiries, missions, path_response_v2
from .agent_contracts import ActionChoice, Contract
from .identity import bound_hash
from .persistence import ResearchError
from .plans import normalized, task_key

PROTOCOL = "research-path-planning-v1"
MAX_REGISTERED_QUERIES = 32
MAX_UNFETCHED_PAGES = 16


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

    response_protocol = state.get(path_response_v2.STATE_KEY)
    if response_protocol not in (None, path_response_v2.PROTOCOL):
        raise ResearchError("INQUIRY_PROTOCOL_CHANGED", 409)
    projection = inquiries.public_projection(run, state)
    corpus = evidence_corpus.scan(run, state)
    scope = {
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
    from . import delivery_policy, path_mission_bindings

    if delivery_policy.v2(state):
        scope = path_mission_bindings.extend_scope(scope)
    return (
        path_response_v2.extend_scope(scope, choices)
        if response_protocol == path_response_v2.PROTOCOL
        else scope
    )


def _visible_status(status):
    if status == "completed":
        return "completed"
    if status in {"pending", "running"}:
        return "pending"
    return None


def registered_searches(scope):
    """Queries and unfetched pages for the model. Not part of the authorized scope."""
    plan = scope.get("plan") if isinstance(scope.get("plan"), dict) else {}
    authority = (
        scope.get("authority") if isinstance(scope.get("authority"), dict) else {}
    )
    run_id = authority.get("runId")
    revision = authority.get("revision")
    tasks = []
    proofs = []
    if isinstance(run_id, str) and type(revision) is int:
        from need2code.core.inquiry_models import ResearchDerivedTask
        from need2code.core.models import ResearchTask

        tasks = list(
            ResearchTask.objects.filter(runId_id=run_id, revision=revision).order_by(
                "createdAt", "id"
            )
        )
        proofs = list(
            ResearchDerivedTask.objects.filter(
                inquiry__runId_id=run_id,
                inquiry__revision=revision,
                kind__in=("query", "source_followup"),
            )
            .select_related("task")
            .order_by("createdAt", "id")
        )
    by_key = {row.taskKey: row for row in tasks}
    queries: list[dict[str, str]] = []
    seen = set()

    def add_query(query, source_id, status):
        visible = _visible_status(status)
        if (
            not isinstance(query, str)
            or not query.strip()
            or not isinstance(source_id, str)
            or visible is None
        ):
            return
        marker = (source_id, normalized(query))
        if marker in seen or len(queries) >= MAX_REGISTERED_QUERIES:
            return
        seen.add(marker)
        queries.append({"query": query, "status": visible, "source_id": source_id})

    for task in plan.get("tasks") or []:
        if not isinstance(task, dict) or task.get("kind") != "discover":
            continue
        row = by_key.get(task_key(task))
        add_query(
            task.get("query"),
            task.get("sourceId"),
            row.status if row else "pending",
        )
    for proof in proofs:
        if proof.kind != "query":
            continue
        spec = json.loads(proof.task.spec)
        add_query(spec.get("query"), spec.get("sourceId"), proof.task.status)
    pages: list[dict[str, str]] = []
    seen_urls = set()
    for proof in proofs:
        if proof.kind != "source_followup" or proof.task.status != "pending":
            continue
        spec = json.loads(proof.task.spec)
        url = spec.get("url")
        source_id = spec.get("sourceId")
        if (
            not isinstance(url, str)
            or not url
            or url in seen_urls
            or not isinstance(source_id, str)
        ):
            continue
        if len(pages) >= MAX_UNFETCHED_PAGES:
            break
        seen_urls.add(url)
        pages.append({"url": url, "source_id": source_id})
    return {"queries": queries, "unfetched_pages": pages}


def _approved_projection(scope):
    return {
        key: value
        for key, value in scope.items()
        if key
        not in (
            {"plan", "corpus"}
            if scope.get("responseProtocol") == path_response_v2.PROTOCOL
            else {"plan", "corpus", "evidence_refs"}
        )
    }


def prompt_projection(scope):
    # Read the live search inventory only when preparing a new request.
    return {
        **_approved_projection(scope),
        "registered_searches": registered_searches(scope),
    }


def matches_projection(context):
    """Compare authorization fields without rereading mutable search history.

    Older frozen prompts have no search inventory. Newer ones capture the
    inventory at dispatch time, and later source work can change it.
    """
    observed = context["observation"].get("path_planning")
    if not isinstance(observed, dict):
        return False
    saved = {
        key: value for key, value in observed.items() if key != "registered_searches"
    }
    return bound_hash(saved) == bound_hash(
        _approved_projection(context["pathPlanning"])
    )


def within_query_budget(value, context):
    """Keep the selected page and only as many new queries as the quota allows."""
    if not isinstance(value, dict):
        return value
    scope = context["pathPlanning"]
    remaining = (
        scope["authority"]["limits"]["maxDerivedQueries"]
        - scope["usage"]["derived_queries"]
    )
    if type(remaining) is not int or remaining < 0:
        remaining = 0
    queries = value.get("derived_queries")
    if not isinstance(queries, list):
        return value
    return {**value, "derived_queries": queries[:remaining]}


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
    if (
        scope.get("protocol") != PROTOCOL
        or not enabled(state)
        or state.get(path_response_v2.STATE_KEY) != scope.get("responseProtocol")
        or scope.get("responseProtocol") not in (None, path_response_v2.PROTOCOL)
    ):
        raise ResearchError("INQUIRY_PROTOCOL_CHANGED", 409)
    current = freeze(run, state, choices, investigation)
    if bound_hash(current) != bound_hash(scope):
        raise ResearchError("INQUIRY_DECISION_CHANGED", 409)


def validate(value, context):
    scope = context["pathPlanning"]
    if "missionResponseProtocol" in scope:
        from . import path_mission_bindings

        path_mission_bindings.verify_scope(context)
    response_protocol = scope.get("responseProtocol")
    if response_protocol not in (None, path_response_v2.PROTOCOL):
        raise ResearchError("INQUIRY_PROTOCOL_CHANGED", 409)
    if response_protocol == path_response_v2.PROTOCOL and not matches_projection(
        context
    ):
        raise ResearchError("INQUIRY_DECISION_CHANGED", 409)
    try:
        value = PathChoice.model_validate(value).model_dump()
    except ValidationError:
        raise ResearchError("INVALID_INVESTIGATION_PATH", 422) from None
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
                scope.get("missionResponseProtocol")
                and mission is not None
                and mission["role"] != update["role"]
            ):
                raise ResearchError("MISSION_ROLE_MISMATCH", 422)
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


def response_issues(value, context):
    """Diagnose rejected frozen output; never authorize, rewrite or execute it.

    Only the new tool-response protocol consumes these diagnostics. Existing
    validators and their fallback/error classifications remain unchanged.
    """
    if "missionResponseProtocol" in context["pathPlanning"]:
        from . import path_mission_bindings

        return path_mission_bindings.response_issues(value, context)
    try:
        validate(value, context)
    except ResearchError as error:
        if error.code not in {
            "INVESTIGATION_PATH_COMPARISON_REQUIRED",
            "INVESTIGATION_PATH_OUTSIDE_APPROVAL",
            "INVALID_AGENT_CHOICE",
        }:
            return []
    else:
        return []
    value = PathChoice.model_validate(value).model_dump()
    scope = context["pathPlanning"]
    candidates = {item["id"]: item for item in context["observation"]["candidates"]}
    questions = {item["id"]: item for item in scope["questions"]}
    eligible = set(scope["eligible_ids"])
    issues = []

    def issue(path, reason, **details):
        issues.append({"path": path, "reason": reason, **details})

    if value["candidate_id"] not in eligible:
        issue(
            "$.candidate_id",
            "candidate_not_eligible",
            allowed_in="path_planning.eligible_ids",
        )
    ids = [item["candidate_id"] for item in value["paths"]]
    if len(set(ids)) != len(ids):
        issue("$.paths", "candidate_ids_must_be_distinct")
    if value["candidate_id"] not in ids:
        issue("$.paths", "selected_candidate_must_be_compared")
    if len(ids) < min(2, len(eligible)):
        issue("$.paths", "too_few_comparisons", minimum=min(2, len(eligible)))
    for index, path in enumerate(value["paths"]):
        at = f"$.paths[{index}]"
        candidate = candidates.get(path["candidate_id"])
        question = questions.get(path["question_id"])
        if candidate is None or path["candidate_id"] not in eligible:
            issue(
                at + ".candidate_id",
                "candidate_not_eligible",
                allowed_in="path_planning.eligible_ids",
            )
        for ref_index, ref in enumerate(path["evidence_refs"]):
            if ref not in scope["evidence_refs"]:
                issue(
                    at + f".evidence_refs[{ref_index}]",
                    "evidence_not_in_frozen_whitelist",
                    allowed_in="path_planning.evidence_refs",
                    empty_list_allowed=True,
                )
        if candidate is not None and (
            (
                candidate["gap_ids"]
                and (
                    question is None
                    or not set(candidate["gap_ids"]) & set(question["gap_ids"])
                )
            )
            or (path["question_id"] is not None and question is None)
        ):
            issue(
                at + ".question_id",
                "question_not_bound_to_candidate",
                allowed_question_ids=[
                    q["id"]
                    for q in questions.values()
                    if not candidate["gap_ids"]
                    or set(q["gap_ids"]) & set(candidate["gap_ids"])
                ],
                null_allowed=not bool(candidate["gap_ids"]),
            )
        for key in ("why", "expected_information", "stop_condition"):
            if not path[key].strip():
                issue(at + "." + key, "nonblank_text_required")
        for step_index, step in enumerate(path["steps"]):
            if not step.strip() or len(step) > 1000:
                issue(
                    at + f".steps[{step_index}]",
                    "nonblank_step_at_most_1000_characters",
                )
    selected = candidates.get(value["candidate_id"])
    if selected is not None and not set(value["gap_ids"]) <= set(selected["gap_ids"]):
        issue(
            "$.gap_ids",
            "gaps_not_bound_to_selected_candidate",
            allowed_gap_ids=selected["gap_ids"],
        )
    if not value["summary"].strip():
        issue("$.summary", "nonblank_text_required")
    return issues[:16]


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
        **(
            {"responseProtocol": context["pathPlanning"]["responseProtocol"]}
            if "responseProtocol" in context["pathPlanning"]
            else {}
        ),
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
