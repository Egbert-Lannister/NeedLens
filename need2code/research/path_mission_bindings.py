"""Frozen mission bindings for explicitly versioned path response contracts.

New runs explicitly freeze missionResponseProtocol. Old scopes have no marker
and preserve their original parsing, diagnostic and sidecar hash behavior.
This module only builds immutable data/schema/diagnostics; it never executes a
tool, rewrites a reply, changes a mission or performs current authorization.
"""

from copy import deepcopy

from pydantic import ValidationError

from need2code.research.persistence import ResearchError

PROTOCOL = "research-path-mission-bindings-v1"
FOLLOWUP_STATUSES = {"completed", "awaiting_followup", "blocked"}
INSTRUCTIONS = (
    "Existing mission_id binds one immutable question_id and role. Followup starts "
    "another execution segment only when the frozen mission binding permits it; "
    "it is not a read operation. Existing summaries are already in questions[].missions "
    "and may be read through authorized read-only working-memory tools without any "
    "mission update. Use mission_updates=[] if no lifecycle change is required. "
    "Never revive a pending/stopped mission or change its role using followup. "
    "A different role requires a separate allowed assignment, not relabeling an ID."
)


def bindings(scope):
    return [
        {
            "mission_id": mission["id"],
            "question_id": question["id"],
            "role": mission["role"],
            "status": mission["status"],
            "allowed_operations": (
                ["followup", "stop"]
                if mission["status"] in FOLLOWUP_STATUSES
                else ["stop"]
            ),
        }
        for question in scope["questions"]
        for mission in question["missions"]
    ]


def extend_scope(scope):
    return {
        **scope,
        "missionResponseProtocol": PROTOCOL,
        "mission_bindings": bindings(scope),
        "mission_update_instructions": INSTRUCTIONS,
    }


def verify_scope(context):
    from need2code.research import path_planning

    scope = context["pathPlanning"]
    if scope.get("missionResponseProtocol") != PROTOCOL:
        raise ResearchError("INQUIRY_PROTOCOL_CHANGED", 409)
    if (
        scope["mission_bindings"] != bindings(scope)
        or scope["mission_update_instructions"] != INSTRUCTIONS
    ):
        raise ResearchError("INQUIRY_DECISION_CHANGED", 409)
    if not path_planning.matches_projection(context):
        raise ResearchError("INQUIRY_DECISION_CHANGED", 409)


def extend_schema(schema, scope):
    result = deepcopy(schema)
    definition = result["$defs"]["MissionUpdate"]
    definition["description"] = INSTRUCTIONS
    definition["properties"]["question_id"]["enum"] = [
        q["id"] for q in scope["questions"]
    ]
    rules = definition.setdefault("allOf", [])
    ids = [m["mission_id"] for m in scope["mission_bindings"]]
    rules.append(
        {
            "if": {
                "properties": {"operation": {"enum": ["followup", "stop"]}},
                "required": ["operation"],
            },
            "then": {
                "properties": {
                    "mission_id": {"type": "string", "enum": ids}
                    if ids
                    else {"not": {}}
                }
            },
        }
    )
    for mission in scope["mission_bindings"]:
        rules.append(
            {
                "if": {
                    "properties": {"mission_id": {"const": mission["mission_id"]}},
                    "required": ["mission_id"],
                },
                "then": {
                    "properties": {
                        "question_id": {"const": mission["question_id"]},
                        "role": {"const": mission["role"]},
                        "operation": {"enum": mission["allowed_operations"]},
                    }
                },
            }
        )
    return result


def response_issues(value, context):
    """Collect all determinate binding errors in one bounded correction.

    Unknown references, scope hashes, current authorization and query policies
    are not recoverable here. The caller keeps the existing single correction.
    """
    from need2code.research import path_planning

    verify_scope(context)
    scope = context["pathPlanning"]
    candidates = {c["id"]: c for c in context["observation"]["candidates"]}
    questions = {q["id"]: q for q in scope["questions"]}
    registered = {m["mission_id"]: m for m in scope["mission_bindings"]}
    # A shape error must not mask an already identifiable unknown identity.
    # Missing/wrong-type fields can be resubmitted from the frozen schema; a
    # concrete unregistered selected candidate or mission is not reinterpreted.
    if isinstance(value, dict):
        selected_id = value.get("candidate_id")
        if isinstance(selected_id, str) and selected_id not in candidates:
            return []
        updates = value.get("mission_updates")
        for update in updates if isinstance(updates, list) else []:
            if not isinstance(update, dict):
                continue
            mission_id = update.get("mission_id")
            if isinstance(mission_id, str) and mission_id not in registered:
                return []
    try:
        value = path_planning.PathChoice.model_validate(value).model_dump()
    except ValidationError as error:
        return [
            {
                "path": "$"
                + "".join(
                    f"[{part}]" if isinstance(part, int) else "." + str(part)
                    for part in item["loc"]
                ),
                "reason": "path_output_schema",
                "expected": item["type"],
                "message": item["msg"][:400],
            }
            for item in error.errors(include_input=False, include_url=False)
        ]
    try:
        path_planning.validate(value, context)
    except ResearchError as error:
        if error.status != 422 or error.code not in {
            "INVESTIGATION_PATH_COMPARISON_REQUIRED",
            "INVESTIGATION_PATH_OUTSIDE_APPROVAL",
            "INVALID_AGENT_CHOICE",
            "MISSION_FOLLOWUP_NOT_READY",
            "MISSION_ROLE_MISMATCH",
            "MISSION_ALREADY_ASSIGNED",
            "MISSION_CHANGED",
        }:
            return []
    else:
        return []
    selected = candidates.get(value["candidate_id"])
    if selected is None:
        return []  # Unknown identities are deliberately not repairable.
    for update in value["mission_updates"]:
        if update["question_id"] not in questions:
            return []
        if update["operation"] != "assign" and update["mission_id"] not in registered:
            return []
    issues = []

    def issue(path, reason, **details):
        issues.append({"path": path, "reason": reason, **details})

    eligible = set(scope["eligible_ids"])
    ids = [p["candidate_id"] for p in value["paths"]]
    if value["candidate_id"] not in eligible:
        issue(
            "$.candidate_id",
            "candidate_not_eligible",
            allowed_in="path_planning.eligible_ids",
        )
    if len(ids) != len(set(ids)):
        issue("$.paths", "candidate_ids_must_be_distinct")
    if value["candidate_id"] not in ids:
        issue("$.paths", "selected_candidate_must_be_compared")
    if len(ids) < min(2, len(eligible)):
        issue("$.paths", "too_few_comparisons", minimum=min(2, len(eligible)))
    for i, path in enumerate(value["paths"]):
        at = f"$.paths[{i}]"
        candidate, question = (
            candidates.get(path["candidate_id"]),
            questions.get(path["question_id"]),
        )
        if candidate is None or path["candidate_id"] not in eligible:
            issue(
                at + ".candidate_id",
                "candidate_not_eligible",
                allowed_in="path_planning.eligible_ids",
            )
        for j, ref in enumerate(path["evidence_refs"]):
            if ref not in scope["evidence_refs"]:
                issue(
                    at + f".evidence_refs[{j}]",
                    "evidence_not_in_frozen_whitelist",
                    allowed_in="path_planning.evidence_refs",
                )
        if candidate and (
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
                    or set(candidate["gap_ids"]) & set(q["gap_ids"])
                ],
                null_allowed=not bool(candidate["gap_ids"]),
            )
        for key in ("why", "expected_information", "stop_condition"):
            if not path[key].strip():
                issue(at + "." + key, "nonblank_text_required")
        for j, step in enumerate(path["steps"]):
            if not step.strip() or len(step) > 1000:
                issue(at + f".steps[{j}]", "nonblank_step_at_most_1000_characters")
    if not set(value["gap_ids"]) <= set(selected["gap_ids"]):
        issue(
            "$.gap_ids",
            "gaps_not_bound_to_selected_candidate",
            allowed_gap_ids=selected["gap_ids"],
        )
    if not value["summary"].strip():
        issue("$.summary", "nonblank_text_required")
    seen = set()
    for i, update in enumerate(value["mission_updates"]):
        at = f"$.mission_updates[{i}]"
        marker = (update["question_id"], update["role"], update["mission_id"])
        if marker in seen:
            issue(at, "duplicate_mission_update")
        seen.add(marker)
        for key in ("question", "reason"):
            if not update[key].strip():
                issue(at + "." + key, "nonblank_text_required")
        if update["operation"] == "assign":
            if any(
                m["role"] == update["role"] and m["status"] == "pending"
                for m in questions[update["question_id"]]["missions"]
            ):
                issue(at, "mission_role_already_pending")
            continue
        mission = registered[update["mission_id"]]
        if mission["mission_id"] == selected["ref"]:
            issue(
                at, "cannot_update_the_selected_mission", allowed_action="omit_update"
            )
        if update["question_id"] != mission["question_id"]:
            issue(
                at + ".question_id",
                "mission_question_mismatch",
                expected=mission["question_id"],
            )
        if update["role"] != mission["role"]:
            issue(at + ".role", "mission_role_mismatch", expected=mission["role"])
        if update["operation"] not in mission["allowed_operations"]:
            issue(
                at + ".operation",
                "mission_followup_not_ready",
                frozen_status=mission["status"],
                allowed_operations=mission["allowed_operations"],
            )
    # PathChoice already bounds 3 paths, 8 refs, 4 steps and 4 updates. Do not
    # truncate away a later determinate failure and waste the single correction.
    return issues
