"""A proposed test can guide follow-up but must never count as evidence."""

from copy import deepcopy
from types import SimpleNamespace

import pytest
from django.template.loader import render_to_string
from test_planning_contract_v2 import context as context_fixture
from test_planning_contract_v2 import response as response_fixture
from test_report_datasets import snapshot as snapshot_fixture

from need2code.research import planning, report_layout, report_v4, reporting
from need2code.research import planning_contract_v3 as contract
from need2code.research.identity import stringify
from need2code.research.persistence import ResearchError
from need2code.research.plans import parse_plan

context = context_fixture
response = response_fixture
snapshot = snapshot_fixture


def proposal(key="h1"):
    return {
        "hypothesisId": key,
        "procedure": "Compare two search interfaces on matched queries with new editors.",
        "metric": "Measure median time from query entry to opening the right page.",
        "records": "Check server timestamps against screen recordings including failures.",
        "decisionRule": "Stop if accuracy declines. Expand only if correct searches speed up.",
    }


def current(context):
    return {
        **context,
        "responseProtocol": contract.REPAIR_PROTOCOL,
        "deliveryContract": contract.REPAIR_DELIVERY,
        "primaryResearch": "primary-sources-v1",
    }


def test_proposal_is_approved_content_not_authority(context, response):
    old = current(context)
    del old["primaryResearch"]
    assert "validationProposal" not in stringify(
        contract.response_contract(old).model_json_schema()
    )
    active = current(context)
    schema = contract.response_contract(active).model_json_schema()
    assert schema["$defs"]["ProposalFrame"]["properties"]["validationProposal"] == {
        "$ref": "#/$defs/ValidationProposal"
    }
    assert (
        schema["$defs"]["ValidationProposal"]["properties"]["procedure"]["maxLength"]
        == 300
    )
    original = planning.validate(stringify(response), old)["plan"]
    assert planning.validate(stringify(response), active)["plan"] == original
    response["plan"]["decisionFrame"]["validationProposal"] = proposal()
    with pytest.raises(ResearchError, match="INVALID_PLANNING_OUTPUT"):
        planning.validate(stringify(response), old)
    plan = planning.validate(stringify(response), active)["plan"]
    assert parse_plan(plan) == plan
    assert plan["sourceIds"] == original["sourceIds"]
    assert plan["tasks"] == original["tasks"]
    html = render_to_string(
        "research/plan_summary.html",
        {"plan": plan, "request": SimpleNamespace(session={"language": "zh"})},
    )
    assert "拟议验证方法" in html
    assert "执行以下验证仍需另行批准" in html
    assert all(value in html for value in proposal().values())


def test_old_v1_response_cannot_inject_the_new_proposal(context, response):
    active = current(context)
    plan = planning.validate(stringify(response), active)["plan"]
    del context["responseProtocol"]
    legacy = {"questions": [], "plan": plan}
    assert planning.validate(stringify(legacy), context)["plan"] == plan
    plan["decisionFrame"]["validationProposal"] = proposal()
    with pytest.raises(ResearchError, match="INVALID_PLANNING_OUTPUT"):
        planning.validate(stringify(legacy), context)


@pytest.mark.parametrize(
    "changes",
    [
        {"hypothesisId": "missing"},
        {"hypothesisId": "secondary"},
        {"evidence": "Do not accept findings from the planning call."},
        {"procedure": "https://example.invalid"},
        {"metric": "x" * 301},
        {"records": None},
        {"decisionRule": "Step one\n## Forged finding"},
        {"decisionRule": "[link](javascript:alert(1))"},
    ],
)
def test_reject_out_of_scope_or_unsafe_proposals(context, response, changes):
    response["plan"]["hypotheses"].append(
        {
            **response["plan"]["hypotheses"][0],
            "id": "secondary",
            "importance": "supporting",
        }
    )
    response["plan"]["decisionFrame"]["validationProposal"] = {**proposal(), **changes}
    with pytest.raises(ResearchError, match="INVALID_PLANNING_OUTPUT"):
        planning.validate(stringify(response), current(context))


def test_approved_test_changes_no_findings_and_cannot_be_hidden(snapshot):
    plan, result = snapshot
    plan.update(objective="Compare search", targetUsers="Editors")
    prior = report_layout.datasets(plan, result, question=True)
    plan["decisionFrame"]["validationProposal"] = proposal("primary")
    before = deepcopy(result)
    current_data = report_layout.datasets(plan, result, question=True)
    assert result == before
    assert {k: v for k, v in current_data.items() if k != "next_steps"} == {
        k: v for k, v in prior.items() if k != "next_steps"
    }
    assert "next_steps" in report_layout.required(current_data)
    sections = report_layout.adaptive(current_data)["sections"]
    with pytest.raises(ResearchError, match="INVALID_REPORT_LAYOUT"):
        report_layout.validate(
            {"sections": [s for s in sections if s["dataset"] != "next_steps"]},
            current_data,
        )
    panel = current_data["next_steps"]
    assert "仍需另行批准" in panel["note"]
    assert "单列反例" in panel["rows"][0]["value"]
    actions = reporting.action_plan(plan, result)
    assert "Keep contrary cases" in actions
    assert proposal()["metric"] in actions
    assert proposal()["metric"] not in stringify(report_layout.payload(plan, result))
    result["scopes"][0]["reviewAccepted"] = False
    assert "real baseline" in reporting.action_plan(plan, result)
    result["scopes"][0].update(reviewAccepted=True, sufficiency="sufficient")
    assert report_v4.proposed_check(plan, result, False) is None
    assert proposal()["metric"] not in reporting.action_plan(plan, result)


def test_proposal_in_both_markdown_exports_does_not_reuse_stale_option(snapshot):
    plan, result = snapshot
    plan.update(objective="Compare search", targetUsers="Editors", assumptions=[])
    result["analysisCoverage"]["units"] = [
        {"evidenceId": key, "admitted": True} for key in ("a", "b")
    ]
    result["reviews"] = {"scopes": []}
    for scope in result["scopes"]:
        scope["judgments"] = []
    previous = reporting.report_text(plan, result)
    assert "Proposed plan wording" in previous
    plan["decisionFrame"]["validationProposal"] = proposal("primary")
    report = reporting.report_text(plan, result)
    actions = reporting.action_plan(plan, result)
    for text in (report, actions):
        assert "Proposed plan wording" not in text
        assert "Requires separate approval" in text
        for key in ("procedure", "metric", "records", "decisionRule"):
            assert text.count(proposal()[key]) == 1
    assert proposal()["metric"] not in report.split("## Next validation")[0]
    sealed = report_layout.seal(plan, result, report, 1, None)
    report_layout.verify(sealed, plan, result, report, 1)
    with pytest.raises(ResearchError, match="REPORT_LAYOUT_CHANGED"):
        report_layout.verify(sealed, plan, result, previous, 1)
    del plan["decisionFrame"]["validationProposal"]
    assert reporting.report_text(plan, result) == previous
