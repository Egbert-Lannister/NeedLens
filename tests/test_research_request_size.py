"""Only the model-facing representation changes, never the approval boundary."""

from copy import deepcopy

from need2code.research import (
    analysis,
    definition,
    planning,
    planning_contract_v3,
    validation_proposal,
)
from need2code.research.identity import stringify
from need2code.sources.catalog import source_catalog


def test_schema_titles_are_removed_without_losing_fields_or_branch_constraints():
    schema = {
        "title": "Entry",
        "required": ["title"],
        "properties": {
            "title": {"title": "Title", "type": "string", "minLength": 1},
            "row": {"$ref": "#/$defs/title"},
        },
        "$defs": {"title": {"type": "object", "const": {"title": "preserved"}}},
        "allOf": [{"if": {"required": ["title"]}, "then": {"maxProperties": 2}}],
    }
    before = deepcopy(schema)
    projected = definition.compact_schema(schema)
    assert schema == before
    del before["title"]
    del before["properties"]["title"]["title"]
    assert projected == before


def test_capability_projection_reconstructs_every_allowed_form_and_refusal():
    sources = source_catalog()
    ids = [s["id"] for s in sources]
    states = planning.readiness(ids)
    states[0].update(discovery="access_denied", detail="needs_login")
    context = {
        "sourceStatuses": states,
        "sourceDefinitions": sources,
        "sourceIds": ids,
        "markets": [{"language": "fr"}],
        "approvedMarkets": [{"marketId": "m1", "language": "fr"}],
        "validationSampling": validation_proposal.V4_PROTOCOL,
    }
    before = deepcopy(context)
    wire = planning._planner_payload(context)
    assert before == context
    columns = wire["sourceDefinitions"]["columns"]
    assert [
        dict(zip(columns, row, strict=True))
        for row in wire["sourceDefinitions"]["rows"]
    ] == sources
    recovered = {}
    for group in wire["sourceStatuses"]:
        for source_id in group["sourceIds"]:
            recovered[source_id] = {k: v for k, v in group.items() if k != "sourceIds"}
    assert [
        dict(sourceId=s["sourceId"], **recovered[s["sourceId"]]) for s in states
    ] == states
    forms = {
        (s, f["kind"], tuple(f["requiredTargetFields"]))
        for f in wire["taskTargetGuide"]["taskForms"]
        for s in f["sourceIds"]
    }
    assert states[0]["sourceId"] not in {s for s, _, _ in forms}
    expected = planning_contract_v3.task_target_guide(context)
    assert forms == {
        (f["sourceId"], f["kind"], tuple(f["requiredTargetFields"]))
        for f in expected["taskForms"]
    }
    legacy = {**context, "validationSampling": validation_proposal.V3_PROTOCOL}
    assert planning._planner_payload(legacy) == {**legacy, "taskTargetGuide": expected}
    assert len(stringify(wire)) < len(stringify(legacy))
    assert "one hypothesis" in wire["planChecks"][0]
    assert "planChecks" not in planning._planner_payload(legacy)


def test_read_projection_never_discards_a_unique_opening_or_passage():
    data = {
        "opening": "Library trial",
        "passages": [
            {"ref": "p0", "quote": "Library ", "start": 0},
            {"ref": "p1", "quote": "trial — no change", "start": 8},
        ],
        "responseRequirements": {"review": ["p0", "p1"]},
    }
    initial = deepcopy(data)
    wire = analysis._review_payload("analysis", data)
    assert data == initial
    assert "opening" not in wire
    assert wire["responseRequirements"] == data["responseRequirements"]
    assert wire["passages"] == [
        {"ref": p["ref"], "quote": p["quote"]} for p in data["passages"]
    ]
    data["passages"][0]["start"] = 3800
    assert analysis._review_payload("analysis", data)["opening"] == "Library trial"
    data["passages"][0]["start"] = 0
    data["opening"] = "Simulated data"
    assert analysis._review_payload("analysis", data)["opening"] == "Simulated data"


def test_semantic_projection_preserves_full_citations_and_qualifications():
    evidence = {
        "citations": [
            {"evidenceId": "doc1", "quote": "No benefit", "start": 1, "end": 11}
        ],
        "stance": "oppose",
        "limitations": ["short follow-up"],
        "independentKeys": ["owner"],
    }
    payload = {"claim": {**evidence, "storageKey": "internal", "analysisAdmission": {}}}
    assert analysis._review_payload("semantic", payload)["claim"] == evidence
    assert analysis._review_payload("fidelity", payload) == payload
    assert "storageKey" in payload["claim"]
