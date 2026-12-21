"""Explicit path-response wire constraints; domain authorization stays in v1.

Only new runs opt in. This changes information exposed to the model and the
advertised schema, never the existing path validator's approval or fallback
boundaries. Frozen v1 scopes and investigation ranking hashes remain unchanged.
"""

from copy import deepcopy

from .identity import stringify
from .persistence import ResearchError

PROTOCOL = "research-path-response-v2"
STATE_KEY = "pathPlanningResponseProtocol"
SKILL = "research-path-selection-v2"


def extend_scope(scope, choices):
    """Materialize exactly the question choices accepted by path validation."""
    indexed = {item["id"]: item for item in choices}
    questions = scope["questions"]
    return {
        **scope,
        "responseProtocol": PROTOCOL,
        "candidate_questions": [
            {
                "candidate_id": candidate_id,
                "question_required": bool(indexed[candidate_id]["gap_ids"]),
                "allowed_question_ids": [
                    question["id"]
                    for question in questions
                    if not indexed[candidate_id]["gap_ids"]
                    or set(indexed[candidate_id]["gap_ids"]) & set(question["gap_ids"])
                ],
            }
            for candidate_id in scope["eligible_ids"]
        ],
    }


def response_contract(scope):
    """Advertise frozen scope, sharing the evidence enum across all paths.

    The normal PathChoice parser still performs structural validation; the existing
    domain validator still rejects unauthorized IDs without a fallback or retry.
    The dynamic wire schema must not reclassify those failures as format errors.
    """
    from .path_planning import PathChoice

    if scope.get("responseProtocol") != PROTOCOL:
        raise ResearchError("INQUIRY_PROTOCOL_CHANGED", 409)
    schema = PathChoice.model_json_schema()
    eligible = list(scope["eligible_ids"])
    if not eligible:
        raise ResearchError("INQUIRY_DECISION_CHANGED", 409)
    question_ids = [question["id"] for question in scope["questions"]]
    refs = list(scope["evidence_refs"])
    schema["properties"]["candidate_id"]["enum"] = eligible
    schema["properties"]["paths"]["minItems"] = min(2, len(eligible))
    path = schema["$defs"]["InvestigationPath"]
    path["properties"]["candidate_id"]["enum"] = eligible
    path["properties"]["question_id"] = (
        {
            "anyOf": [
                {"type": "string", "enum": question_ids},
                {"type": "null"},
            ]
        }
        if question_ids
        else {"type": "null"}
    )
    schema["$defs"]["ApprovedEvidenceRef"] = (
        {"type": "string", "enum": refs} if refs else {"type": "string"}
    )
    evidence = path["properties"]["evidence_refs"]
    evidence["items"] = {"$ref": "#/$defs/ApprovedEvidenceRef"}
    evidence["description"] = (
        "Only IDs in path_planning.evidence_refs; [] is valid. "
        "Mission, task, candidate and question IDs are not evidence references."
    )
    if not refs:
        evidence["maxItems"] = 0
    question_conditions = [
        {
            "if": {
                "properties": {"candidate_id": {"const": item["candidate_id"]}},
                "required": ["candidate_id"],
            },
            "then": {
                "properties": {
                    "question_id": (
                        {"type": "string", "enum": item["allowed_question_ids"]}
                        if item["allowed_question_ids"]
                        else {"not": {}}
                    )
                },
                "required": ["question_id"],
            },
        }
        for item in scope["candidate_questions"]
        if item["question_required"]
    ]
    if question_conditions:
        path["allOf"] = question_conditions
    if "missionResponseProtocol" in scope:
        from . import path_mission_bindings

        if scope["missionResponseProtocol"] != path_mission_bindings.PROTOCOL:
            raise ResearchError("INQUIRY_PROTOCOL_CHANGED", 409)
        schema = path_mission_bindings.extend_schema(schema, scope)

    class FrozenPathResponse:
        @classmethod
        def model_json_schema(cls):
            return deepcopy(schema)

    return FrozenPathResponse


def check_request_size(work, limit):
    """Fail before reserving a call instead of truncating authorization lists."""
    if len(stringify(work["request"]).encode("utf-8")) > limit:
        raise ResearchError("AGENT_OBSERVATION_LIMIT", 413)
