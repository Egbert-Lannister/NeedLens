"""Counterfactual new-v2 runs; real authorization/ledger/domain delivery, fake IO."""

import json
from copy import deepcopy
from pathlib import Path

import pytest
from test_research_tool_loop import run_script

from need2code.research import (
    missions,
    path_mission_bindings,
    path_planning,
    tool_turn_repair,
)
from need2code.research.persistence import ResearchError


def test_r5_first_meeting_reply_gets_all_determinate_bindings_in_one_feedback():
    fixture = json.loads(
        (Path(__file__).parent / "fixtures/r5_optional_failures.json").read_text(
            encoding="utf-8"
        )
    )
    original = fixture["meeting"]["work"]
    work = deepcopy(original)
    work["agentRuntime"]["responseRepair"] = tool_turn_repair.CONTRACT_V4_PROTOCOL
    work["context"]["pathPlanning"] = path_mission_bindings.extend_scope(
        work["context"]["pathPlanning"]
    )
    work["context"]["observation"]["path_planning"] = path_planning.prompt_projection(
        work["context"]["pathPlanning"]
    )
    feedback = tool_turn_repair.contract_feedback(work, fixture["meeting"]["raw"][0])
    paths = {issue["path"] for issue in feedback["issues"]}
    assert "$.paths[1].question_id" in paths
    assert "$.mission_updates[0].role" in paths
    assert feedback["frozen_mission_bindings"] == path_mission_bindings.bindings(
        work["context"]["pathPlanning"]
    )
    assert feedback["action_executed"] is False
    assert original == fixture["meeting"]["work"]
    old = tool_turn_repair.contract_feedback(original, fixture["meeting"]["raw"][0])
    assert "$.mission_updates[0].role" not in {issue["path"] for issue in old["issues"]}


def test_r5_finance_schema_error_only_new_v4_not_evidence_claim_repair():
    fixture = json.loads(
        (Path(__file__).parent / "fixtures/r5_optional_failures.json").read_text(
            encoding="utf-8"
        )
    )
    original = fixture["finance"]["work"]
    assert (
        tool_turn_repair.contract_feedback(original, fixture["finance"]["raw"][0])
        is None
    )
    work = deepcopy(original)
    work["agentRuntime"]["responseRepair"] = tool_turn_repair.CONTRACT_V4_PROTOCOL
    feedback = tool_turn_repair.contract_feedback(work, fixture["finance"]["raw"][0])
    assert [item["path"] for item in feedback["issues"]] == [
        "$.findings[3].evidence_refs"
    ]
    # This is only a synthetic second reply. No old response is rewritten or
    # accepted as evidence; an unknown citation still reaches the domain gate.
    reply = json.loads(fixture["finance"]["raw"][0])
    reply["findings"][3]["evidence_refs"] = ["outside-frozen-evidence"]
    assert tool_turn_repair.contract_feedback(work, json.dumps(reply)) is None
    with pytest.raises(ResearchError, match="MISSION_EVIDENCE_NOT_BOUND"):
        missions.validate(json.dumps(reply), work["context"])


def test_mission_contract_failure_continues_real_reviews_to_sealed_snapshot(tmp_path):
    run_script(
        tmp_path,
        r"""
from fixture_model import answer
from test_native_reply import envelope
from need2code.research import agent, delivery, delivery_policy, inquiries, missions, path_response_v2, evaluation
from need2code.research.plans import parse_plan, ResearchAutonomy
from need2code.core.models import ResearchPlan, ResearchSnapshot, ResearchClaimV3
from need2code.core.inquiry_models import ResearchMission

run,state,plan=create_run()
state.update(agent_policy.initial_state({
    'orchestration_mode':'agent','agent_runtime':'tools','agent_research':True,
    'agent_delivery_policy':delivery_policy.V2_PROTOCOL,
    'agent_profiles':{'retrievalProfile':'lexical-v1'},
    'agent_budgets':{'actions':100,'source_pages':100,'model_calls':100},
}))
state[path_response_v2.STATE_KEY]=path_response_v2.PROTOCOL
plan=parse_plan({**plan,'autonomy':ResearchAutonomy().model_dump()})
row=ResearchPlan.objects.get(runId=run);row.data=stringify(plan);row.save()
with transaction.atomic():
    inquiries.approve(run,state,row)
    add_material(run)
    candidate=missions.candidates(run,state)[0]
    state['agentControl']['pendingAction']={
        'candidate':candidate,'summary':'Inspect already approved material',
        'gap_ids':candidate['gap_ids'],'decision_sequence':0}
    run.researchState=stringify(state);run.save()
failed_mission=candidate['ref'];sources=[];mission_calls=[]
def collect(source,owner,spec,saved,**kwargs):
    sources.append(spec['query']);return EMPTY.copy()
collection.deep.collect_page=collect

async def request(target,body,timeout,cancelled):
    req=json.loads(body);calls.append(req)
    payload=json.loads(req['messages'][1]['content'])
    native='tools' in req
    if 'mission' in payload:
        assert native and req['thinking']=={'type':'disabled'}
        mission_calls.append(req)
        return 200,{},stringify(envelope('<DSML>unusable literal reply</DSML>'))
    if 'path_planning' in payload:
        scope=payload['path_planning'];indexed={item['id']:item for item in payload['candidates']}
        ids=[key for key in scope['eligible_ids'] if indexed[key]['kind']=='collect_page']
        assert ids, 'must close exploration before trying empty optional missions'
        selected=ids[0];compared=[selected,*[key for key in scope['eligible_ids'] if key!=selected]][:2]
        paths=[]
        for key in compared:
            binding=next(item for item in scope['candidate_questions'] if item['candidate_id']==key)
            paths.append({'candidate_id':key,'question_id':binding['allowed_question_ids'][0] if binding['allowed_question_ids'] else None,
                'expected_information':'Read the approved original source','why':'Original material is needed',
                'steps':['Read registered source'],'stop_condition':'Source response saved','evidence_refs':[]})
        value={'candidate_id':selected,'summary':'Read approved sources','gap_ids':indexed[selected]['gap_ids'],
            'paths':paths,'mission_updates':[],'derived_queries':[]}
    else:
        assert not native, 'required analysis and reviews retain content JSON reasoning'
        value=answer(req)
        if 'optionId' in value and not payload.get('decisionFrame'):value['optionId']=''
    return (200,{},stringify(envelope(stringify(value)))) if native else reply(value)
model_client._request=request

for _ in range(60):
    if run.status!='running':break
    agent.advance(run.projectId.userId_id,run.projectId_id,run.pk,command(run))
    run.refresh_from_db()
assert run.status=='awaiting_approval',(run.status,run.error,run.currentStage)
assert len(mission_calls)==2 and len(sources)==2
mission=ResearchMission.objects.get(pk=failed_mission)
assert mission.status=='technical_failed' and mission.segment==0
assert inquiries.segment_count(run)==0
failed=AgentStep.objects.filter(runId=run,status='failed',error='MODEL_INVALID_JSON')
assert any(json.loads(row.output).get('isolated') for row in failed)
state=json.loads(run.researchState)
report=delivery_policy.optional_failure_report(run,state)
assert len(report['failures'])==1
snapshot=ResearchSnapshot.objects.get(runId=run)
value=json.loads(snapshot.evaluation)
assert evaluation.verify(value,json.loads(snapshot.plan),json.loads(snapshot.evidence))==value
assert value['inputSnapshot']['optionalFailureReport']==report
assert state['analysisAdmission']['optionalFailureReport']==report
claims=list(ResearchClaimV3.objects.filter(runId=run.pk))
assert claims and all(json.loads(row.data).get('semanticReview') and json.loads(row.data).get('quoteFidelity') for row in claims)
assert snapshot.report and 'MODEL_INVALID_JSON' in snapshot.report
delivered=delivery.current(run.projectId.userId_id,run.projectId_id,run.pk)
assert delivered['full_report_available'] is True and delivered['snapshot']
assert delivered['candidate_claim_count'] == len(claims)
assert delivered['stage_summary'] is None
assert agent_policy.usage(run,state)['model_calls']<30
""",
    )
