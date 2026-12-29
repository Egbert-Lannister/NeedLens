"""Path wire fixes expose approval constraints without weakening validation."""

import copy
import json

import pytest
from test_agent_actions import add_material
from test_question_investigation import TARGET, path_choice, question_run

from need2code.core.inquiry_models import ResearchMission
from need2code.core.models import ResearchUsage
from need2code.research import (
    agent_observation,
    controller,
    path_mission_bindings,
    path_planning,
    path_response_v2,
)
from need2code.research.identity import stringify
from need2code.research.persistence import ResearchError

pytestmark = pytest.mark.django_db


def prepare(*, material=False):
    run, state, _ = question_run()
    assert state[path_response_v2.STATE_KEY] == path_response_v2.PROTOCOL
    if material:
        add_material(run)
    return run, state, controller.prepare(run, state, TARGET)


def schema_for(work):
    return json.loads(work["request"]["messages"][0]["content"].split("\nSchema: ")[1])


@pytest.mark.parametrize("mission_ids", [[], ["m1", "m2"]])
def test_followup_and_stop_only_accept_frozen_mission_ids(mission_ids):
    schema = {"$defs": {"MissionUpdate": {"properties": {"question_id": {}}}}}
    scope = {
        "questions": [{"id": "q1"}],
        "mission_bindings": [
            {
                "mission_id": mid,
                "question_id": "q1",
                "role": "support",
                "allowed_operations": ["followup", "stop"],
            }
            for mid in mission_ids
        ],
    }
    extended = path_mission_bindings.extend_schema(schema, scope)
    rule = extended["$defs"]["MissionUpdate"]["allOf"][0]
    assert rule["if"]["properties"]["operation"]["enum"] == ["followup", "stop"]
    expected = {"type": "string", "enum": mission_ids} if mission_ids else {"not": {}}
    assert rule["then"]["properties"]["mission_id"] == expected
    assert "allOf" not in schema["$defs"]["MissionUpdate"]


def test_new_wire_exposes_exact_evidence_whitelist_and_frozen_question_mapping():
    run, state, work = prepare(material=True)
    context = work["context"]
    scope = context["pathPlanning"]
    projection = context["observation"]["path_planning"]
    assert scope["responseProtocol"] == path_response_v2.PROTOCOL
    assert projection["evidence_refs"] == scope["evidence_refs"]
    assert projection["evidence_refs"]
    assert "plan" not in projection and "corpus" not in projection
    assert projection["candidate_questions"] == scope["candidate_questions"]
    candidates = {c["id"]: c for c in context["observation"]["candidates"]}
    for item in scope["candidate_questions"]:
        candidate = candidates[item["candidate_id"]]
        assert item["question_required"] == bool(candidate["gap_ids"])
        assert item["allowed_question_ids"] == [
            q["id"]
            for q in scope["questions"]
            if not candidate["gap_ids"] or set(candidate["gap_ids"]) & set(q["gap_ids"])
        ]
    assert work["agent"]["skills"][0]["name"] == path_response_v2.SKILL
    assert work["agent"]["skills"][0]["version"] == "2"
    assert (
        json.loads(work["request"]["messages"][1]["content"]) == context["observation"]
    )
    schema = schema_for(work)
    assert schema["$defs"]["ApprovedEvidenceRef"]["enum"] == scope["evidence_refs"]
    assert schema["properties"]["candidate_id"]["enum"] == scope["eligible_ids"]
    assert (
        schema["$defs"]["InvestigationPath"]["properties"]["candidate_id"]["enum"]
        == (scope["eligible_ids"])
    )
    # One shared whitelist in the wire schema, not a copy for each candidate.
    for ref in scope["evidence_refs"]:
        assert stringify(schema).count(ref) == 1
    controller.authorize(run, state, work)
    assert controller.validate(stringify(path_choice(work)), context)["candidate_id"]


def test_replay_uses_frozen_scope_even_when_search_inventory_changes(monkeypatch):
    run, state, work = prepare()
    context = work["context"]
    displayed = context["observation"]["path_planning"]

    def unexpected_read(*args):
        pytest.fail("A frozen decision must not query today's search inventory")

    monkeypatch.setattr(path_planning, "registered_searches", unexpected_read)
    controller.authorize(run, state, work)
    choice = path_choice(work)
    assert path_planning.validate(choice, context)["candidate_id"]
    displayed.pop("registered_searches")
    assert path_planning.validate(choice, context)["candidate_id"]
    displayed["eligible_ids"] = []
    with pytest.raises(ResearchError, match="INQUIRY_DECISION_CHANGED"):
        path_planning.validate(choice, context)


def test_empty_evidence_whitelist_is_explicitly_empty_without_invalid_empty_enum():
    _, _, work = prepare()
    scope = work["context"]["pathPlanning"]
    assert scope["evidence_refs"] == []
    schema = schema_for(work)
    evidence = schema["$defs"]["InvestigationPath"]["properties"]["evidence_refs"]
    assert evidence["maxItems"] == 0
    assert "enum" not in schema["$defs"]["ApprovedEvidenceRef"]
    assert "[]" in work["request"]["messages"][0]["content"]


def test_all_gapless_candidates_do_not_create_empty_schema_combinators():
    _, _, work = prepare()
    scope = copy.deepcopy(work["context"]["pathPlanning"])
    for item in scope["candidate_questions"]:
        item["question_required"] = False
    schema = path_response_v2.response_contract(scope).model_json_schema()
    assert "allOf" not in schema["$defs"]["InvestigationPath"]
    assert '"enum":[]' not in stringify(schema)
    scope["eligible_ids"] = []
    with pytest.raises(ResearchError, match="INQUIRY_DECISION_CHANGED"):
        path_response_v2.response_contract(scope)


def assert_rejected_and_recovered(value, context):
    with pytest.raises(ResearchError, match="INVESTIGATION_PATH_OUTSIDE_APPROVAL"):
        path_planning.validate(value, context)
    recovered = controller.validate(stringify(value), context)
    assert "fallback" in recovered["summary"].lower()
    assert recovered["candidate_id"] in context["pathPlanning"]["eligible_ids"]
    assert not recovered["derived_queries"] and not recovered["mission_updates"]
    assert path_planning.validate(recovered, context) == recovered
    return recovered


def test_mission_identity_is_not_evidence_even_when_visible_in_questions():
    run, _, work = prepare()
    mission = ResearchMission.objects.filter(inquiry__runId=run).first()
    assert mission.pk in stringify(work["context"]["pathPlanning"]["questions"])
    unsafe = path_choice(work)
    unsafe["paths"][0]["evidence_refs"] = [mission.pk]
    recovered = assert_rejected_and_recovered(unsafe, work["context"])
    assert all(mission.pk not in path["evidence_refs"] for path in recovered["paths"])
    assert not ResearchUsage.objects.filter(runId=run).exists()


def test_unselected_candidate_with_gaps_requires_its_own_nonnull_question():
    _, _, work = prepare()
    value = path_choice(work)
    assert len(value["paths"]) == 2
    alternative = value["paths"][1]
    assert alternative["candidate_id"] != value["candidate_id"]
    mapping = next(
        item
        for item in work["context"]["pathPlanning"]["candidate_questions"]
        if item["candidate_id"] == alternative["candidate_id"]
    )
    assert mapping["question_required"] and alternative["question_id"] is not None
    path_schema = schema_for(work)["$defs"]["InvestigationPath"]
    condition = next(
        item
        for item in path_schema["allOf"]
        if item["if"]["properties"]["candidate_id"]["const"]
        == alternative["candidate_id"]
    )
    assert condition["then"]["properties"]["question_id"] == {
        "type": "string",
        "enum": mapping["allowed_question_ids"],
    }
    alternative["question_id"] = None
    assert_rejected_and_recovered(value, work["context"])
    alternative["question_id"] = mapping["allowed_question_ids"][0]
    assert controller.validate(stringify(value), work["context"]) == value


def test_wrong_question_is_still_rejected_for_an_unselected_candidate():
    _, _, work = prepare()
    value = path_choice(work)
    alternative = value["paths"][1]
    scope = work["context"]["pathPlanning"]
    mapping = next(
        item
        for item in scope["candidate_questions"]
        if item["candidate_id"] == alternative["candidate_id"]
    )
    wrong = next(
        q["id"]
        for q in scope["questions"]
        if q["id"] not in mapping["allowed_question_ids"]
    )
    alternative["question_id"] = wrong
    assert_rejected_and_recovered(value, work["context"])


def test_gapless_candidate_preserves_legacy_null_or_known_question_semantics():
    _, _, work = prepare()
    context = copy.deepcopy(work["context"])
    value = path_choice(work)
    alternative = value["paths"][1]
    candidate = next(
        c
        for c in context["observation"]["candidates"]
        if c["id"] == alternative["candidate_id"]
    )
    candidate["gap_ids"] = []
    context["pathPlanning"] = path_response_v2.extend_scope(
        context["pathPlanning"], context["observation"]["candidates"]
    )
    context["observation"]["path_planning"] = path_planning.prompt_projection(
        context["pathPlanning"]
    )
    mapping = next(
        item
        for item in context["pathPlanning"]["candidate_questions"]
        if item["candidate_id"] == alternative["candidate_id"]
    )
    assert mapping["question_required"] is False
    assert len(mapping["allowed_question_ids"]) == len(
        context["pathPlanning"]["questions"]
    )
    for question_id in [None, *mapping["allowed_question_ids"]]:
        alternative["question_id"] = question_id
        assert path_planning.validate(value, context) == value
    schema = path_response_v2.response_contract(
        context["pathPlanning"]
    ).model_json_schema()
    assert not any(
        clause["if"]["properties"]["candidate_id"]["const"]
        == alternative["candidate_id"]
        for clause in schema["$defs"]["InvestigationPath"]["allOf"]
    )


@pytest.mark.parametrize(
    "change", ["state_missing", "scope_missing", "unknown", "mapping", "projection"]
)
def test_frozen_marker_and_mapping_are_bound_during_authorization(change):
    run, state, work = prepare()
    if change == "state_missing":
        state.pop(path_response_v2.STATE_KEY)
    elif change == "scope_missing":
        work["context"]["pathPlanning"].pop("responseProtocol")
    elif change == "unknown":
        state[path_response_v2.STATE_KEY] = "unknown-path-protocol"
        work["context"]["pathPlanning"]["responseProtocol"] = "unknown-path-protocol"
    elif change == "mapping":
        work["context"]["pathPlanning"]["candidate_questions"][0][
            "allowed_question_ids"
        ] = []
    else:
        work["context"]["observation"]["path_planning"]["evidence_refs"] = ["invented"]
    with pytest.raises(ResearchError, match="INQUIRY_(PROTOCOL|DECISION)_CHANGED"):
        controller.authorize(run, state, work)


def test_old_state_keeps_original_scope_projection_schema_and_frozen_recovery(
    monkeypatch,
):
    run, state, _ = question_run()
    state.pop(path_response_v2.STATE_KEY)

    def no_upgrade(*args, **kwargs):
        raise AssertionError(
            "Legacy path scope must not load the new response contract"
        )

    monkeypatch.setattr(path_response_v2, "extend_scope", no_upgrade)
    monkeypatch.setattr(path_response_v2, "response_contract", no_upgrade)
    work = controller.prepare(run, state, TARGET)
    scope = work["context"]["pathPlanning"]
    assert "responseProtocol" not in scope and "candidate_questions" not in scope
    shown = dict(work["context"]["observation"]["path_planning"])
    assert shown.pop("registered_searches") == path_planning.registered_searches(scope)
    assert shown == {
        key: value
        for key, value in scope.items()
        if key not in {"plan", "corpus", "evidence_refs"}
    }
    assert schema_for(work) == path_planning.PathChoice.model_json_schema()
    assert work["agent"]["skills"][0]["name"] == "research-path-selection"
    frozen = stringify(work)
    monkeypatch.setattr(controller, "prepare_model_work", no_upgrade)
    controller.authorize(run, state, work)
    assert stringify(work) == frozen
    assert controller.validate(stringify(path_choice(work)), work["context"])[
        "candidate_id"
    ]
    state[path_response_v2.STATE_KEY] = path_response_v2.PROTOCOL
    with pytest.raises(ResearchError, match="INQUIRY_PROTOCOL_CHANGED"):
        controller.authorize(run, state, work)


def test_v2_whole_wire_budget_includes_schema_and_never_truncates_scope(monkeypatch):
    run, state, work = prepare(material=True)
    payload_bytes = len(stringify(work["context"]["observation"]).encode("utf-8"))
    wire_bytes = len(stringify(work["request"]).encode("utf-8"))
    assert wire_bytes > payload_bytes
    monkeypatch.setattr(agent_observation, "MAX_OBSERVATION_BYTES", payload_bytes + 1)
    with pytest.raises(ResearchError, match="AGENT_OBSERVATION_LIMIT"):
        controller.prepare(run, state, TARGET)
    assert not ResearchUsage.objects.filter(runId=run).exists()


def test_format_fallback_remains_local_and_cannot_invent_new_authority():
    run, _, work = prepare()
    value = controller.validate("{bad json", work["context"])
    assert "fallback" in value["summary"].lower()
    assert value["mission_updates"] == [] and value["derived_queries"] == []
    assert controller.validate(stringify(value), work["context"]) == value
    assert not ResearchUsage.objects.filter(runId=run).exists()


@pytest.mark.parametrize("change", ["unknown", "projection"])
def test_protocol_or_projection_mismatch_is_not_a_content_fallback(change):
    _, _, work = prepare()
    if change == "unknown":
        work["context"]["pathPlanning"]["responseProtocol"] = "unknown"
    else:
        work["context"]["observation"]["path_planning"].pop("responseProtocol")
    with pytest.raises(ResearchError, match="INQUIRY_(PROTOCOL|DECISION)_CHANGED"):
        controller.validate(stringify(path_choice(work)), work["context"])
