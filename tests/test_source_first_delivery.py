"""Opt-in direct selection of already approved source work."""

import json
from copy import deepcopy

import pytest
from django.db import transaction
from test_delivery_scheduling import delivery_run
from test_research_tool_loop import run_script

from need2code.core.models import ResearchTask
from need2code.research import agent_policy, controller, delivery_policy
from need2code.research.identity import stringify
from need2code.research.persistence import ResearchError


def test_approved_dispatch_requires_agent_and_known_version():
    with pytest.raises(ResearchError, match="INVALID_AGENT_DISPATCH"):
        agent_policy.initial_state({"agent_dispatch": agent_policy.APPROVED_FIRST})
    with pytest.raises(ResearchError, match="INVALID_AGENT_DISPATCH"):
        agent_policy.initial_state(
            {"agent_dispatch": "other", "orchestration_mode": "agent"}
        )


@pytest.mark.django_db
@pytest.mark.parametrize("with_delivery", [True, False])
def test_approved_first_dispatch_preserves_source_authority_and_recovery(with_delivery):
    from test_agent_actions import add_material, create_run

    from need2code.research import collection

    if with_delivery:
        run, state, _ = delivery_run()
    else:
        run, state, _ = create_run()
        state.update(agent_policy.initial_state({"orchestration_mode": "agent"}))
    state["agentControl"]["dispatchPolicy"] = agent_policy.APPROVED_FIRST
    add_material(run)
    with transaction.atomic():
        handler, action = controller.next_unit(run, state)
        assert handler == collection
        assert action["candidate"]["kind"] == "collect_page"
        assert action["candidate"] in controller.candidates(run, state)
        assert state["agentControl"]["decisionSequence"] == 0
        assert controller.next_unit(run, state) == (handler, action)
        ResearchTask.objects.filter(pk=action["candidate"]["ref"]).update(
            status="completed"
        )
        with pytest.raises(ResearchError, match="AGENT_ACTION_STALE"):
            controller.next_unit(run, state)


@pytest.mark.django_db
@pytest.mark.parametrize(
    "protocol", [delivery_policy.V2_PROTOCOL, delivery_policy.V3_PROTOCOL]
)
def test_source_selection_preserves_older_controller_and_reserve(protocol):
    run, state, _ = delivery_run(protocol=protocol)
    initial = controller.candidates(run, state)
    assert len(initial) >= 2 and all(item["kind"] == "collect_page" for item in initial)
    with transaction.atomic():
        handler, action = controller.next_unit(run, state)
    if protocol == delivery_policy.V2_PROTOCOL:
        assert handler == controller and action is None
        return
    assert delivery_policy.v2(state)
    assert action["candidate"] == initial[0]
    assert state["agentControl"]["decisionSequence"] == 0
    state["agentControl"]["actionsUsed"] = 99
    with transaction.atomic():
        _, next_action = controller.next_unit(run, state)
    assert state["deliveryPolicy"]["closure"]["reason"] == "completion_action_reserve"
    assert next_action["candidate"]["kind"] != "collect_page"


@pytest.mark.django_db
def test_dispatch_orders_extracts_and_balances_previously_used_scopes():
    run, state, _ = delivery_run(protocol=delivery_policy.V3_PROTOCOL)
    choices = controller.candidates(run, state)
    rows = {row.pk: row for row in ResearchTask.objects.filter(runId=run)}
    first, second = [rows[item["ref"]] for item in choices]
    original = json.loads(first.spec)

    def replace(row, **overrides):
        row.spec = stringify({**original, **overrides})
        row.save(update_fields=["spec"])

    # Isolate ranking independently of provider readiness/authorization.
    historic = deepcopy(first)
    historic.pk = "already-read"
    historic.taskKey = "already-read"
    historic.status = "completed"
    historic.attempts = 1
    historic.save(force_insert=True)
    replace(second, hypothesisIds=["h2"])
    assert delivery_policy.preferred_source(run, state, choices) == choices[1]
    replace(first, sourceId="web", hypothesisIds=["h1"])
    assert delivery_policy.preferred_source(run, state, choices) == choices[0]
    replace(second, kind="extract")
    assert delivery_policy.preferred_source(run, state, choices) == choices[1]


@pytest.mark.parametrize(
    "protocol",
    [
        delivery_policy.V3_PROTOCOL,
        delivery_policy.V4_PROTOCOL,
        delivery_policy.V5_PROTOCOL,
    ],
)
def test_two_approved_searches_dispatch_original_before_next_search_and_deliver(
    tmp_path,
    protocol,
):
    run_script(
        tmp_path,
        r"""
from test_delivery_scheduling import delivery_run
from fixture_model import answer
from need2code.research import agent, delivery, delivery_policy, evaluation
from need2code.core.models import ResearchSnapshot, ResearchClaimV3
run,state,_=delivery_run(protocol=PROTOCOL_UNDER_TEST)
assert len(controller.candidates(run,state))==2
sources=[]
def collect(source,owner,spec,saved,**kwargs):
    sources.append(spec['kind'])
    if spec['kind']=='discover':
        if len(sources)>1:return EMPTY.copy()
        return {**EMPTY,'status':'available','candidates':[{
           'sourceId':source,'url':'https://news.ycombinator.com/item?id=100',
           'title':'Research account','snippet':'I lose research notes.',
           'language':'en','discoveryMethod':'fixture_search'}]}
    return {**EMPTY,'status':'available','evidence':[{
        'sourceId':source,'kind':'comment','url':spec['url'],'title':'Research account',
        'text':'I am a researcher and I lose original research notes when the links disappear.',
        'language':'en','method':'fixture_original','completeness':'full',
        'metadata':{'languageVerified':True}}]}
collection.deep.collect_page=collect
async def request(target,body,timeout,cancelled):
    req=json.loads(body)
    payload=json.loads(req['messages'][1]['content'])
    assert 'path_planning' not in payload and 'mission' not in payload
    assert len(sources)==3
    value=answer(req)
    if PROTOCOL_UNDER_TEST == delivery_policy.V5_PROTOCOL and 'gapStatus' in value:
        value['gapStatus']['counterevidence']='answered'
    if 'optionId' in value and not payload.get('decisionFrame'):value['optionId']=''
    return reply(value)
model_client._request=request
for _ in range(60):
    if run.status!='running':break
    agent.advance(run.projectId.userId_id,run.projectId_id,run.pk,command(run))
    run.refresh_from_db()
    if len(sources)<3:
        assert not ResearchSnapshot.objects.filter(runId=run).exists()
assert sources==['discover','extract','discover'], (sources,run.status,run.error)
assert run.status=='awaiting_approval',(run.status,run.currentStage,run.error)
state=json.loads(run.researchState)
snapshot=ResearchSnapshot.objects.get(runId=run)
assert snapshot.approvedAt is None and snapshot.report
saved=json.loads(snapshot.evaluation)
assert evaluation.verify(saved,json.loads(snapshot.plan),json.loads(snapshot.evidence),
    expected_admission=state['analysisAdmission'])==saved
if PROTOCOL_UNDER_TEST == delivery_policy.V5_PROTOCOL:
    counter=[g for g in saved['gaps'] if g['kind']=='counterevidence']
    assert counter and all(g['status']=='open' for g in counter)
    assert saved['sufficiency']=='insufficient'
claims=[json.loads(c.data) for c in ResearchClaimV3.objects.filter(runId=run.pk)]
assert claims and all(c.get('semanticReview') and c.get('quoteFidelity') for c in claims)
assert delivery.current(run.projectId.userId_id,run.projectId_id,run.pk)['full_report_available']
if PROTOCOL_UNDER_TEST in (delivery_policy.V4_PROTOCOL, delivery_policy.V5_PROTOCOL):
    assert state['analysisAdmission']['deliveryContract'] == PROTOCOL_UNDER_TEST
    assert any(c['quoteFidelity'].get('citations') for c in claims)
    assert 'https://news.ycombinator.com/item?id=100' in snapshot.report
assert agent_policy.usage(run,state)['source_pages']==3
""".replace("PROTOCOL_UNDER_TEST", repr(protocol)),
    )
