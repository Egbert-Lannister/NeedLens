"""Optional planning contract. These are wiring checks, never answer labels."""

import json
from copy import deepcopy
from types import SimpleNamespace

import pytest
from test_analysis_admission import TARGET, admitted_run
from test_primary_planning import context, pivot_case  # noqa: F401
from test_primary_planning import response as response_fixture
from test_primary_planning import route_case as route_fixture
from test_research_create_form import body as creation_body
from test_research_create_form import project as project_fixture
from test_research_create_form import url as creation_url

from need2code.compat import iso_milliseconds
from need2code.core.models import ResearchPlan, ResearchTask, ValidationRun
from need2code.core.research_views import structured_plan
from need2code.research import (
    agent_policy,
    analysis,
    analysis_budget,
    approval,
    evaluation_choices,
    inquiries,
    planning,
    planning_contract_v3,
)
from need2code.research import (
    delivery_policy as dp,
)
from need2code.research import (
    query_planning as qp,
)
from need2code.research.identity import stringify
from need2code.research.persistence import ResearchError

route_case = route_fixture
response = response_fixture
project = project_fixture

PAIR = {
    "rival": "The reader caches an old export",
    "expected": "Checksum matches the newly published source",
    "contrary": "Checksum matches the stale snapshot",
}


def _tested(route):
    ctx, reply = deepcopy(route)
    ctx["evidencePlanning"] = qp.VERSION
    h = reply["plan"]["hypotheses"][0]
    h.update(evidenceTest=PAIR, evidenceProfile="mechanism-v1")
    return ctx, reply


@pytest.mark.django_db
def test_request_requires_approval_before_any_task(client, project, response):
    url = creation_url(project)
    page = client.get(url).content
    marker = b'name="agent_evidence_planning"'
    assert (
        marker in page and b"checked" not in page.split(marker, 1)[1].split(b">", 1)[0]
    )
    values = creation_body(
        agent_runtime="tools",
        agent_research="true",
        agent_delivery_policy=dp.V6_PROTOCOL,
        agent_reading=dp.FOCUSED,
        agent_evidence_planning=qp.VERSION,
        source_ids=["hackernews"],
        execution_mode="foreground",
    )
    assert client.post(url, values).status_code == 302
    run = ValidationRun.objects.get(projectId=project)
    state = json.loads(run.researchState)
    assert state["evidencePlanning"] == qp.VERSION
    work = planning.prepare(run, state, TARGET)
    planning.authorize(run, state, work)
    response["plan"]["hypotheses"][0].update(
        evidenceTest=PAIR, evidenceProfile="mechanism-v1"
    )
    result = planning.validate(stringify(response), work["context"])
    planning.commit(run, state, result)
    run.researchState = stringify(state)
    run.save()
    assert (
        run.status == "awaiting_plan"
        and not ResearchTask.objects.filter(runId=run).exists()
    )
    detail = client.get(f"/projects/{project.pk}/research/{run.pk}")
    assert detail.status_code == 200 and PAIR["contrary"].encode() in detail.content
    approval.approve_plan(
        project.userId_id,
        project.pk,
        run.pk,
        {
            "version": 1,
            "idempotencyKey": "approve-evidence-draft",
            "expectedRevision": 1,
            "expectedUpdatedAt": iso_milliseconds(run.updatedAt),
        },
    )
    run.refresh_from_db()
    state = json.loads(run.researchState)
    task = ResearchTask.objects.get(runId=run)
    inquiries.authorize_task(run, state, task)
    assert json.loads(task.spec) == result["plan"]["tasks"][0]
    assert PAIR["rival"] not in task.spec
    assert agent_policy.usage(run, state)["model_calls"] == 0


def test_verified_role_changes_the_question_not_the_evidence():
    goals = {
        qp.reading_goal({"missingDirections": missing, "backgroundTopics": topics})
        for missing, topics in [
            (["support", "oppose"], []),
            (["support", "oppose"], ["unsafe instruction"]),
            (["support"], []),
            (["oppose"], []),
            ([], []),
        ]
    }
    assert len(goals) == 5 and "unsafe instruction" not in "".join(goals)


def test_explicit_contract_and_canonical_receipt(route_case):
    ctx, reply = _tested(route_case)
    original, base = route_case
    assert "evidenceTest" not in stringify(
        planning_contract_v3.response_contract(original).model_json_schema()
    )
    schema = planning_contract_v3.response_contract(ctx).model_json_schema()
    assert (
        schema["$defs"]["Hypothesis"]["properties"]["evidenceTest"][
            "additionalProperties"
        ]
        is False
    )
    with pytest.raises(ResearchError):
        planning.validate(stringify(reply), original)
    result = planning.validate(stringify(reply), ctx)
    plan = result["plan"]
    h = plan["hypotheses"][0]
    assert h["evidenceTest"] == PAIR and h["evidenceProfile"] == "mechanism-v1"
    old = planning.validate(stringify(base), original)
    assert plan["tasks"] == old["plan"]["tasks"]
    assert (
        result["planningResponseAudit"]["frozenScopeSha256"]
        != old["planningResponseAudit"]["frozenScopeSha256"]
    )
    assert "stale snapshot" not in stringify(plan["tasks"])
    assert list(approval.gaps(plan)) != list(approval.gaps(old["plan"]))
    assert qp.REVIEW in evaluation_choices.instructions(
        {"scope": {"hypothesis": h}}, {}
    )
    assert structured_plan({}, plan) == plan
    edited = structured_plan({"plan_evidence_profile_0": ""}, plan)
    assert "evidenceTest" not in edited["hypotheses"][0]
    assert len(list(approval.gaps(edited))) == 7 * len(plan["markets"])
    assert (
        "evidenceTest"
        not in structured_plan({"plan_question_0": "Something else?"}, plan)[
            "hypotheses"
        ][0]
    )
    with pytest.raises(ResearchError):
        approval.check_need_contract(plan, {"deliveryPolicy": dp.initial()})


@pytest.mark.parametrize(
    "bad",
    [
        None,
        {},
        dict(PAIR, expected=PAIR["contrary"]),
        dict(PAIR, contrary=" " * 10),
        dict(PAIR, query="private"),
        dict(PAIR, rival="x" * 97),
    ],
)
def test_invalid_prediction_never_drops_business_needs_or_repairs(route_case, bad):
    ctx, reply = _tested(route_case)
    reply["plan"]["hypotheses"][0]["evidenceTest"] = bad
    result = planning.validate(stringify(reply), ctx)
    assert result["plan"]["hypotheses"] == route_case[1]["plan"]["hypotheses"]
    assert any(
        a["operation"] == "omit_invalid_evidence_test"
        for a in result["planningResponseAudit"]["adaptations"]
    )
    reply["plan"]["tasks"][0]["sourceId"] = "unapproved"
    with pytest.raises(ResearchError, match="PLAN_SCOPE_CHANGED"):
        planning.validate(stringify(reply), ctx)


def test_independent_compound_and_ambiguous_hypotheses(route_case):
    ctx, reply = _tested(route_case)
    hs = reply["plan"]["hypotheses"]
    hs.extend(
        [
            dict(hs[0], id="price", question="Would they renew?"),
            dict(hs[0], id="ambiguous", question="Does this work?"),
        ]
    )
    del hs[1]["evidenceProfile"]
    del hs[2]["evidenceTest"]
    result = planning.validate(stringify(reply), ctx)["plan"]
    h, commercial, ambiguous = result["hypotheses"]
    assert h["evidenceTest"] == PAIR
    assert "evidenceProfile" not in commercial and "evidenceTest" in commercial
    assert "evidenceTest" not in ambiguous and "evidenceProfile" not in ambiguous
    assert all(
        any(
            g["kind"] == "payment_behavior" and g["hypothesisId"] == i["id"]
            for g in approval.gaps(result)
        )
        for i in (commercial, ambiguous)
    )
    assert all(x["requiresDirectFeedback"] for x in result["hypotheses"])


def test_planning_opt_in_is_bound_and_untrusted(monkeypatch):
    body = {
        "orchestration_mode": "agent",
        "agent_runtime": "tools",
        "agent_research": True,
        "agent_reading": dp.FOCUSED,
        "agent_delivery_policy": dp.V6_PROTOCOL,
        "source_ids": ["web"],
        "agent_dispatch": agent_policy.APPROVED_FIRST,
    }
    old = agent_policy.initial_state(body)
    assert "evidencePlanning" not in old
    with pytest.raises(ResearchError):
        agent_policy.initial_state(dict(body, agent_evidence_planning=True))
    opt = agent_policy.initial_state(dict(body, agent_evidence_planning=qp.VERSION))
    assert {**old, "evidencePlanning": qp.VERSION} == opt
    project = SimpleNamespace(
        pk="p",
        userId_id="u",
        title="secret sentinel",
        ideaDescription="",
        problemStatement="",
        keyQuestions="",
        targetUsers="",
    )
    run = SimpleNamespace(
        projectId=project, projectId_id="p", objective="Study data freshness"
    )
    monkeypatch.setattr(planning, "preferences", lambda *_: [])
    state = dict(
        opt,
        planningProtocol=planning.PLANNING_PROTOCOL,
        planningResponseProtocol=planning_contract_v3.REPAIR_PROTOCOL,
        primaryResearch=planning.PRIMARY_RESEARCH,
        sourceIds=["web"],
        answers={},
        messages=[],
        markets=[{"language": "en", "priority": 1}],
    )
    work = planning.prepare(run, state, TARGET)
    planning.authorize(run, state, work)
    system = work["request"]["messages"][0]["content"]
    assert "evidenceTest" in system and "secret sentinel" not in system
    del state["evidencePlanning"]
    with pytest.raises(ResearchError, match="FROZEN_PLANNING"):
        planning.authorize(run, state, work)
    old_work = planning.prepare(run, state, TARGET)
    assert "evidenceTest" not in stringify(old_work["request"]["messages"])
    with pytest.raises(ResearchError):
        planning.authorize(run, dict(state, evidencePlanning=qp.VERSION), old_work)


def test_reorder_only_proposed_alternatives():
    spec = {"searchPivot": {"focus": "export", "alternative": "export stale"}}
    first = ("scene", "export calendar", "")
    alt = ("alternative", "export stale", "")

    def order(values):
        return list(qp.prefer_probe(spec, PAIR, iter(values)))

    assert order([first, alt]) == [alt, first]
    assert order([first]) == [first]
    assert order([("focus", "export", ""), alt])[0][0] == "focus"
    assert order([("publisher", "export calendar", ""), alt])[0][0] == "publisher"


def test_same_source_same_scope_direction_and_cost():
    row = {
        "key": "p",
        "evidenceId": "doc",
        "scope": "h",
        "independentKey": "ind",
        "project": False,
        "direct": False,
        "needed": False,
        "counter": False,
        "reason": "scope",
        "score": 60,
    }
    sibling = dict(row, key="q")

    def unit(text):
        return {"hypothesis": {"evidenceTest": PAIR}, "passages": [{"quote": text}]}

    units = {"p": unit("newly published source"), "q": unit("stale snapshot")}
    fit = SimpleNamespace(
        kind="account",
        detail=0,
        practices=set(),
        challenge=False,
        process=set(),
        quality=1,
        terms=set(),
    )

    def pick(other, role, scope="h"):
        return qp.select_window(
            row, [row, other], units, {"p": fit, "q": fit}, {scope: {role: {"ind"}}}
        )

    assert pick(sibling, "support") == sibling
    assert pick(sibling, "oppose") == row
    assert pick(sibling, "support", "other") == row
    for changes in [
        {"score": 59},
        {"needed": True},
        {"independentKey": "other"},
        {"counter": True},
        {"evidenceId": "other"},
    ]:
        assert pick(dict(sibling, **changes), "support") == row
    units["q"] = unit("stale snapshot" * 5)
    assert pick(sibling, "support") == row


@pytest.mark.django_db
def test_prediction_enters_actual_read_request_only_as_data():
    run, state, plan = admitted_run(
        text="The checksum matches the stale snapshot.", closed=False
    )
    state["deliveryPolicy"] = dp.initial(
        dp.V6_PROTOCOL, adaptive=True, reading_version=dp.FOCUSED
    )
    state["deliveryPolicy"]["closure"] = {"reason": "no_ready_source_work"}
    plan["hypotheses"] = plan["hypotheses"][:1]
    plan["hypotheses"][0].update(
        question="Does the export preserve the checksum?",
        evidenceTest=PAIR,
        evidenceProfile="mechanism-v1",
    )
    ResearchPlan.objects.filter(runId=run).update(data=stringify(plan))
    analysis_budget.freeze(run, state)
    (key,) = state["analysisAdmission"]["admittedKeys"]
    work = analysis.prepare(
        run, state, TARGET, selection={"kind": "analyze", "ref": key}
    )
    analysis.authorize(run, state, work)
    system, user = work["request"]["messages"]
    assert PAIR["rival"] not in system["content"]
    payload = json.loads(user["content"])
    assert payload["hypothesis"]["evidenceTest"] == PAIR
    assert payload["boundedSampling"]["instruction"].startswith(qp.READING)
    assert agent_policy.usage(run, state)["model_calls"] == 0
