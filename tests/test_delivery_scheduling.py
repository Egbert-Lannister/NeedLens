"""New delivery scheduling across real domain boundaries, with old-run checks."""

import os
import subprocess
import sys
from types import SimpleNamespace

import pytest
from django.db import transaction
from test_agent_actions import add_material, create_run

from need2code.core.models import ResearchPlan, ResearchTask
from need2code.research import (
    agent_policy,
    collection,
    context_tools,
    controller,
    delivery_policy,
    inquiries,
    missions,
    parallel,
    tool_loop,
)
from need2code.research.identity import stringify
from need2code.research.persistence import ResearchError
from need2code.research.plans import ResearchAutonomy, parse_plan

pytestmark = pytest.mark.django_db
TARGET = SimpleNamespace(model="synthetic")


def delivery_run(*, tasks=True, single_source=False, protocol=delivery_policy.PROTOCOL):
    run, state, plan = create_run(tasks=tasks)
    if single_source:
        plan["tasks"] = plan["tasks"][:1]
        ResearchTask.objects.filter(runId=run).exclude(
            spec=stringify(plan["tasks"][0])
        ).delete()
    state.update(
        agent_policy.initial_state(
            {
                "orchestration_mode": "agent",
                "agent_runtime": "tools",
                "agent_research": True,
                "agent_profiles": {"retrievalProfile": "lexical-v1"},
                "agent_delivery_policy": protocol,
            }
        )
    )
    plan = parse_plan({**plan, "autonomy": ResearchAutonomy().model_dump()})
    row = ResearchPlan.objects.get(runId=run)
    row.data = stringify(plan)
    row.save(update_fields=["data"])
    with transaction.atomic():
        inquiries.approve(run, state, row)
        run.researchState = stringify(state)
        run.save()
    return run, state, plan


def test_delivery_is_explicit_and_approval_binds_config():
    old = agent_policy.initial_state({"orchestration_mode": "agent"})
    assert "deliveryPolicy" not in old
    with pytest.raises(ResearchError, match="INVALID_DELIVERY_POLICY"):
        agent_policy.initial_state({"agent_delivery_policy": delivery_policy.PROTOCOL})
    run, state, _ = delivery_run()
    assert inquiries.approved_scope(run, state)[
        "deliveryPolicy"
    ] == delivery_policy.authority(state)
    state["deliveryPolicy"]["config"]["maxSourceCalls"] += 1
    with pytest.raises(ResearchError, match="DELIVERY_POLICY_CHANGED"):
        inquiries.approved_scope(run, state)


def test_source_routes_without_runtime_and_keeps_authorization():
    run, state, _ = delivery_run()
    task = ResearchTask.objects.filter(runId=run).first()
    prepared = collection.prepare(
        run, state, TARGET, selection={"kind": "collect_page", "ref": task.pk}
    )
    assert prepared["context"]["directSource"] == delivery_policy.DIRECT_SOURCE
    assert tool_loop.prepare(run, state, prepared, TARGET) == prepared
    assert "agentRuntime" not in prepared
    collection.authorize(run, state, prepared)
    prepared["context"]["deliveryPolicyHash"] = "tampered"
    with pytest.raises(ResearchError, match="DELIVERY_POLICY_CHANGED"):
        collection.authorize(run, state, prepared)
    old, old_state, _ = create_run()
    assert "directSource" not in collection.prepare(old, old_state, TARGET)["context"]


def test_direct_source_without_delivery_rechecks_opt_in_and_task():
    run, state, _ = create_run()
    state.update(
        agent_policy.initial_state(
            {
                "orchestration_mode": "agent",
                "agent_runtime": "tools",
                "agent_dispatch": agent_policy.APPROVED_FIRST,
            }
        )
    )
    prepared = collection.prepare(run, state, TARGET)
    assert tool_loop.prepare(run, state, prepared, TARGET) == prepared
    assert "agentRuntime" not in prepared
    collection.authorize(run, state, prepared)
    state["agentControl"].pop("dispatchPolicy")
    with pytest.raises(ResearchError, match="DELIVERY_POLICY_CHANGED"):
        collection.authorize(run, state, prepared)


def test_empty_or_unrelated_mission_is_deferred_without_spending_segment():
    run, state, _ = delivery_run()
    assert missions.candidates(run, state) == []
    item = add_material(run)
    from need2code.core.models import ResearchEvidence

    row = ResearchEvidence.objects.get(
        pk=item["id"] if isinstance(item, dict) else item
    )
    row.hypothesisIds = stringify(["h1"])
    row.save(update_fields=["hypothesisIds"])
    choices = missions.candidates(run, state)
    assert len(choices) == 1
    assert inquiries.segment_count(run) == 0


def test_closure_retains_pending_tasks_and_freezes_admission_once():
    run, state, _ = delivery_run()
    add_material(run)
    state["agentControl"]["actionsUsed"] = 70
    original = list(ResearchTask.objects.filter(runId=run).values_list("pk", "status"))
    with transaction.atomic():
        delivery_policy.advance(run, state)
    assert state["deliveryPolicy"]["closure"]["reason"] == "completion_action_reserve"
    assert {item["taskId"] for item in state["deliveryPolicy"]["deferredTasks"]} == {
        key for key, _ in original
    }
    assert (
        list(ResearchTask.objects.filter(runId=run).values_list("pk", "status"))
        == original
    )
    manifest = stringify(state["analysisAdmission"])
    with transaction.atomic():
        delivery_policy.advance(run, state)
    assert stringify(state["analysisAdmission"]) == manifest
    transition = collection.prepare(
        run, state, TARGET, selection={"kind": "transition", "ref": None}
    )
    assert transition["request"]["task"] is None
    collection.authorize(run, state, transition)


def test_required_analysis_and_single_paths_action_dispatch_locally():
    run, state, _ = delivery_run(tasks=False)
    add_material(run)
    with transaction.atomic():
        handler, action = controller.next_unit(run, state)
    assert action["candidate"]["kind"] == "analyze"
    assert handler.__name__.endswith("analysis")
    assert state["agentControl"]["decisionSequence"] == 0


def test_execution_stagnation_closes_at_source_boundary_without_finishing_tasks(
    monkeypatch,
):
    run, state, _ = delivery_run()
    used = {"actions": 0, "model_calls": 0, "source_pages": 0, "embedding_calls": 0}
    monkeypatch.setattr(agent_policy, "usage", lambda *_: dict(used))
    with transaction.atomic():
        delivery_policy.advance(run, state)
    assert delivery_policy.can_explore(state)
    used.update(source_pages=8, actions=8)
    with transaction.atomic():
        delivery_policy.advance(run, state)
    assert state["deliveryPolicy"]["closure"]["reason"] == "source_no_original_progress"
    assert ResearchTask.objects.filter(runId=run, status="pending").count() == 2
    assert not state["analysisAdmission"]["admittedKeys"]


def test_model_reserve_defers_unstarted_selection_and_preserves_query_proposal(
    monkeypatch,
):
    run, state, plan = delivery_run()
    choice = controller.candidates(run, state)[0]
    state["agentControl"]["pendingAction"] = {"candidate": choice}
    monkeypatch.setattr(
        agent_policy,
        "usage",
        lambda *_: {
            "actions": 2,
            "model_calls": 50,
            "source_pages": 1,
            "embedding_calls": 0,
        },
    )
    with transaction.atomic():
        delivery_policy.advance(run, state)
    assert state["deliveryPolicy"]["closure"]["reason"] == "completion_model_reserve"
    assert state["agentControl"]["pendingAction"] is None
    assert state["deliveryPolicy"]["deferredActions"][0]["candidateId"] == choice["id"]
    assert not delivery_policy.admit_query(run, state, plan["tasks"][0])
    assert (
        state["deliveryPolicy"]["deferredProposals"][0]["reason"]
        == "exploration_closed"
    )


def test_source_parallel_batch_respects_delivery_cap_and_action_reserve(monkeypatch):
    run, state, _ = delivery_run()
    state["agentControl"]["parallelism"] = 4
    candidate = controller.candidates(run, state)[0]
    action = {
        "candidate": candidate,
        "summary": "Read source",
        "gap_ids": candidate["gap_ids"],
        "decision_sequence": 0,
    }
    used = {"actions": 0, "model_calls": 0, "source_pages": 23, "embedding_calls": 0}
    monkeypatch.setattr(agent_policy, "usage", lambda *_: dict(used))
    assert parallel.maybe_prepare(run, state, TARGET, action) is None
    used.update(source_pages=0, actions=100 - delivery_policy.reserve(state) - 1)
    assert parallel.maybe_prepare(run, state, TARGET, action) is None


def test_newly_approved_revision_gets_its_own_exploration_window(monkeypatch):
    import json

    from need2code.compat import iso_milliseconds
    from need2code.research import approval, model_client, revisions

    run, state, plan = delivery_run(protocol=delivery_policy.V3_PROTOCOL)
    state["agentControl"].update(actionsUsed=70, parallelism=2)
    run.status, run.researchState = "paused", stringify(state)
    run.save()
    owner = run.projectId.userId_id
    original_usage = agent_policy.usage
    calls = {"model_calls": 95, "source_pages": 24}
    monkeypatch.setattr(
        agent_policy,
        "usage",
        lambda run, state: {**original_usage(run, state), **calls},
    )
    lifetime = agent_policy.usage(run, state)
    assert delivery_policy.exploration_usage(run, state) == lifetime
    revisions.replan(
        owner,
        run.projectId_id,
        run.pk,
        {
            "expectedRevision": 1,
            "expectedUpdatedAt": iso_milliseconds(run.updatedAt),
            "idempotencyKey": "start-another-revision",
            "research_again": True,
        },
    )
    run.refresh_from_db()
    state = json.loads(run.researchState)
    ResearchPlan.objects.create(runId=run, revision=2, version=1, data=stringify(plan))
    state["planVersion"] = 1
    run.status, run.researchState = "awaiting_plan", stringify(state)
    run.save()
    approval.approve_plan(
        owner,
        run.projectId_id,
        run.pk,
        {
            "expectedRevision": 2,
            "expectedUpdatedAt": iso_milliseconds(run.updatedAt),
            "idempotencyKey": "approve-another-revision",
            "version": 1,
        },
    )
    run.refresh_from_db()
    state = json.loads(run.researchState)
    assert agent_policy.usage(run, state) == lifetime
    target = model_client.ModelTarget("https://fixture.invalid/v1", "m", "m", "fake")
    with transaction.atomic():
        _, action = controller.next_unit(run, state)
        assert action["candidate"]["kind"] == "collect_page"
        batch = parallel.maybe_prepare(run, state, target, action)
        assert len(batch["request"]["children"]) == 2
        calls["source_pages"] += 24
        delivery_policy.advance(run, state)
    closure = state["deliveryPolicy"]["closure"]
    assert closure["reason"] == "source_call_limit"
    assert closure["used"]["source_pages"] == 24
    assert agent_policy.usage(run, state)["source_pages"] == 48


def test_followup_admission_is_bounded_and_retains_unadmitted_specs():
    run, state, plan = delivery_run()
    original = plan["tasks"][0]
    specs = [
        {
            **original,
            "id": f"original-{i}",
            "kind": "extract",
            "url": f"https://news.ycombinator.com/item?id={i + 1}",
        }
        for i in range(6)
    ]
    accepted = delivery_policy.admit_followups(run, state, specs)
    assert len(accepted) == 2
    assert len(state["deliveryPolicy"]["deferredProposals"]) == 4
    assert all(
        item["reason"] == "per_discovery_limit"
        for item in state["deliveryPolicy"]["deferredProposals"]
    )


def test_lexical_description_is_versioned_without_changing_hybrid_schema():
    run, state, _ = delivery_run()
    scope = context_tools.freeze_full_scope(run, state)
    old = context_tools.registry(scope, authorize=lambda: None)
    new = context_tools.registry(scope, authorize=lambda: None, lexical_guidance=True)
    old_tool = next(
        item for item in old.definitions() if item["name"] == "research_find_evidence"
    )
    new_tool = next(
        item for item in new.definitions() if item["name"] == "research_find_evidence"
    )
    assert "substring" not in old_tool["description"]
    assert "entire query" in new_tool["description"]
    assert old_tool["parameters"] == new_tool["parameters"]


def test_r3_combination_delivers_after_discovery_extraction_and_source_replay(tmp_path):
    """Real foreground/ledger/approval scopes; only source/provider boundaries fake."""
    from test_research_tool_loop import PREFIX

    def run_script(tmp_path, script):
        try:
            result = subprocess.run(
                [sys.executable, "-c", PREFIX + script],
                check=False,
                capture_output=True,
                text=True,
                timeout=180,
                env={
                    **os.environ,
                    "NEED2CODE_DATABASE": str(tmp_path / "delivery.db"),
                    "NEED2CODE_SECRET_KEY": "synthetic-delivery",
                    "DJANGO_SETTINGS_MODULE": "need2code.settings",
                },
            )
        except subprocess.TimeoutExpired as error:
            pytest.fail(str(error.stdout) + str(error.stderr))
        assert result.returncode == 0, result.stdout + result.stderr

    run_script(
        tmp_path,
        r"""
from test_delivery_scheduling import delivery_run
from fixture_model import answer
from need2code.research import agent, delivery, inquiries, path_response_v2, evaluation
from need2code.core.models import ResearchSnapshot, ResearchClaimV3
def advance(run):
    agent.advance(run.projectId.userId_id,run.projectId_id,run.pk,command(run))
    run.refresh_from_db()
run,state,plan=delivery_run(single_source=True)
state[path_response_v2.STATE_KEY]=path_response_v2.PROTOCOL
run.researchState=stringify(state);run.save()
assert not controller.candidates(run,state)[0]['kind']=='investigate'
source_calls=[]
def collect(source,owner,spec,saved,**kwargs):
    source_calls.append((spec['kind'],spec.get('url',spec.get('query'))))
    if spec['kind']=='discover':
        offset=100 if spec['query']=='first query' else 200
        return {**EMPTY,'status':'available','candidates':[
            {'sourceId':'hackernews','url':f'https://news.ycombinator.com/item?id={offset+i}',
             'title':'Original researcher account','snippet':'I lose original research notes.',
             'language':'en','discoveryMethod':'fixture_search'} for i in range(6)]}
    return {**EMPTY,'status':'partial','coverage':{'complete':False},'evidence':[
        {'sourceId':'hackernews','kind':'comment','url':spec['url'],
         'title':'Original researcher account',
         'text':'I am a researcher and I spend time finding the original notes because our evidence links are often missing.',
         'language':'en','method':'fixture_original','completeness':'partial',
         'metadata':{'languageVerified':True}}]}
collection.deep.collect_page=collect
async def request(target,body,timeout,cancelled):
    req=json.loads(body);calls.append(req)
    payload=json.loads(req['messages'][1]['content'])
    if 'path_planning' in payload:
        scope=payload['path_planning'];indexed={item['id']:item for item in payload['candidates']}
        ids=[key for key in scope['eligible_ids'] if indexed[key]['kind']=='collect_page']
        assert ids, 'exploration must close before empty local missions'
        selected=ids[0];compared=[selected,*[key for key in scope['eligible_ids'] if key!=selected]][:2]
        paths=[]
        for key in compared:
            binding=next(item for item in scope['candidate_questions'] if item['candidate_id']==key)
            paths.append({'candidate_id':key,'question_id':binding['allowed_question_ids'][0] if binding['allowed_question_ids'] else None,
                          'expected_information':'Obtain the approved original account','why':'Original material is still missing',
                          'steps':['Read the registered source unit'],'stop_condition':'The source result is saved','evidence_refs':[]})
        value={'candidate_id':selected,'summary':'Read a registered source before making claims',
               'gap_ids':indexed[selected]['gap_ids'],'paths':paths,'mission_updates':[],'derived_queries':[]}
    else:
        value=answer(req)
        if 'optionId' in value and not payload.get('decisionFrame'):
            value['optionId']=''
    return reply(value)
model_client._request=request
original_commit=collection.commit;crashed=False
def crash_once(run,state,value,**kwargs):
    global crashed
    work=json.loads(AgentStep.objects.get(pk=state['foregroundWork']['stepId']).input)
    if (work.get('request',{}).get('task') or {}).get('kind')=='extract' and not crashed:
        crashed=True
        raise RuntimeError('fixture interruption after durable source response')
    return original_commit(run,state,value,**kwargs)
collection.commit=crash_once
for _ in range(60):
    if run.status!='running': break
    try:
        advance(run)
    except RuntimeError as error:
        assert 'fixture interruption' in str(error)
        before=(len(source_calls),ResearchUsage.objects.filter(runId=run).count())
        controls.stop(run.projectId.userId_id,run.projectId_id,run.pk,'pause',command(run))
        resume(run);advance(run)
        assert (len(source_calls),ResearchUsage.objects.filter(runId=run).count())==before
assert crashed
assert run.status=='awaiting_approval',(run.status,run.error,run.currentStage)
state=json.loads(run.researchState)
assert state['deliveryPolicy']['closure']['reason']=='no_ready_source_work'
assert len(state['deliveryPolicy']['deferredProposals'])==4
assert len(source_calls)==3 and sum(kind=='extract' for kind,_ in source_calls)==2
assert inquiries.segment_count(run)==0
domain=[json.loads(row.input) for row in AgentStep.objects.filter(runId=run) if row.input]
sources=[work for work in domain if work.get('purpose')=='source_page' and work.get('request',{}).get('task')]
assert sources and all('agentRuntime' not in work and work['context']['directSource']=='research-direct-source-v1' for work in sources)
processed=list(ResearchProcessedEvidenceV3.objects.filter(runId=run.pk))
claims=list(ResearchClaimV3.objects.filter(runId=run.pk))
assert len(processed)==2 and len(claims)==2
assert all(json.loads(row.data).get('semanticReview') and json.loads(row.data).get('quoteFidelity') for row in claims)
snapshot=ResearchSnapshot.objects.get(runId=run)
value=json.loads(snapshot.evaluation)
assert evaluation.verify(value,json.loads(snapshot.plan),json.loads(snapshot.evidence))==value
assert value['sufficiency']=='insufficient' and snapshot.report
delivered=delivery.current(run.projectId.userId_id,run.projectId_id,run.pk)
assert delivered['full_report_available'] is True and delivered['snapshot']
assert delivered['stage_summary'] is None
counts=agent_policy.usage(run,state)
assert counts['model_calls']<20 and counts['source_pages']==3
assert not any(work.get('purpose')=='research_mission' for work in domain)
""",
    )
