"""Interleaved analysis batches keep frozen authority and recovery routing."""

import json

import pytest
from django.db import transaction
from test_agent_actions import add_material, create_run
from test_parallel_contracts import freeze, rehash_children
from test_parallel_research import run_script

from need2code.core.models import AgentStep, ResearchProcessedEvidenceV3, ResearchTask
from need2code.research import (
    agent_policy,
    analysis,
    collection,
    controller,
    foreground,
    investigation_cycle,
    parallel,
)
from need2code.research.persistence import ResearchError


def batch(*, kind="analyze", cycle=True, stage="executing"):
    run, state, _ = create_run(stage)
    if kind == "analyze":
        add_material(run)
    state.update(
        agent_policy.initial_state(
            {"orchestration_mode": "agent", "agent_parallelism": 2}
        )
    )
    if cycle:
        state["agentControl"]["cycle"] = investigation_cycle.PROTOCOL
    else:
        state["agentControl"].pop("cycle", None)
    candidate = next(
        item for item in controller.candidates(run, state) if item["kind"] == kind
    )
    action = {
        "candidate": candidate,
        "summary": "Process approved evidence before requesting another page.",
        "gap_ids": candidate["gap_ids"],
        "decision_sequence": 0,
    }
    state["agentControl"]["pendingAction"] = action
    return run, state, freeze(run, state, action)


@pytest.mark.django_db
@pytest.mark.parametrize(
    ("stage", "kind"),
    [("executing", "collect_page"), ("executing", "analyze"), ("analyzing", "analyze")],
)
def test_cycle_batch_keeps_parent_child_marker_and_routes_by_frozen_work(stage, kind):
    run, state, work = batch(stage=stage, kind=kind)
    assert work["agentCycle"] == investigation_cycle.PROTOCOL
    expected = collection if kind == "collect_page" else analysis
    for item in parallel.children(work):
        child = item["work"]
        assert child["agentCycle"] == work["agentCycle"]
        assert child["stage"] == stage
        assert child["agentAction"]["candidate"]["kind"] == kind
        assert controller.handler_for_work(child) is expected
    parallel.authorize(run, state, work)
    assert ResearchTask.objects.filter(runId=run, status="pending").count() == 2


@pytest.mark.django_db
def test_analysis_batch_commits_during_collection_without_advancing_or_collecting():
    run, state, work = batch()
    original = (run.status, run.currentStage, run.approvalStatus)
    receipts = [
        {
            "id": item["stepId"],
            "result": {
                "value": {
                    "claims": [],
                    "reviewedPassageRefs": [
                        passage["ref"]
                        for passage in item["work"]["context"]["work"]["passages"]
                    ],
                },
                "attemptId": "saved-synthetic-" + item["stepId"],
                "replayed": True,
            },
        }
        for item in parallel.children(work)
    ]
    with transaction.atomic():
        parallel.commit(run, state, {"children": receipts})
    assert (run.status, run.currentStage, run.approvalStatus) == original
    assert run.currentStage == "executing"
    assert ResearchProcessedEvidenceV3.objects.filter(runId=run.pk).count() == 2
    assert ResearchTask.objects.filter(runId=run, status="pending").count() == 2
    assert AgentStep.objects.filter(runId=run, status="completed").count() == 2


@pytest.mark.django_db
@pytest.mark.parametrize("change", ["parent_missing", "child_missing", "mixed_kind"])
def test_rehashed_cycle_batch_cannot_mix_markers_or_action_kinds(change):
    _, _, work = batch()
    child = work["request"]["children"][1]["work"]
    if change == "parent_missing":
        work.pop("agentCycle")
    elif change == "child_missing":
        child.pop("agentCycle")
    else:
        child["agentAction"]["candidate"]["kind"] = "collect_page"
    rehash_children(work)
    with pytest.raises(ResearchError, match="^PARALLEL_WORK_CHANGED$"):
        parallel.children(work)


@pytest.mark.django_db
@pytest.mark.parametrize("target", ["parent", "child"])
def test_rehashed_cycle_batch_rejects_unrecognized_protocol(target):
    _, _, work = batch()
    selected = work if target == "parent" else work["request"]["children"][1]["work"]
    selected["agentCycle"] = "unrecognized-cycle"
    rehash_children(work)
    with pytest.raises(ResearchError, match="^AGENT_CYCLE_CHANGED$"):
        parallel.children(work)


@pytest.mark.django_db
@pytest.mark.parametrize("kind", ["collect_page", "analyze"])
def test_cycle_revocation_rejects_frozen_batch_and_foreground_recovery(kind):
    run, state, work = batch(kind=kind)
    state["agentControl"].pop("cycle")
    with pytest.raises(ResearchError, match="^AGENT_CYCLE_CHANGED$"):
        parallel.authorize(run, state, work)
    with pytest.raises(ResearchError, match="^AGENT_CYCLE_CHANGED$"):
        foreground._work(run, state)


@pytest.mark.django_db
@pytest.mark.parametrize("stage", ["executing", "analyzing"])
def test_legacy_batches_keep_unmarked_work_and_original_handlers(stage):
    kind = "collect_page" if stage == "executing" else "analyze"
    run, state, work = batch(kind=kind, cycle=False, stage=stage)
    assert "agentCycle" not in work
    for item in parallel.children(work):
        assert "agentCycle" not in item["work"]
        assert controller.handler_for_work(item["work"]) is (
            collection if kind == "collect_page" else analysis
        )
    parallel.authorize(run, state, work)


@pytest.mark.django_db
@pytest.mark.parametrize("kind", ["semantic", "fidelity"])
def test_cycle_claim_reviews_remain_serial(kind):
    run, state, work = batch()
    action = json.loads(json.dumps(work["agentAction"]))
    action["candidate"]["kind"] = kind
    assert parallel.maybe_prepare(run, state, None, action) is None


def test_collection_stage_analysis_batch_replays_model_target_and_saved_responses(
    tmp_path,
):
    run_script(
        tmp_path,
        r"""
from need2code.research import agent, investigation_cycle
run=setup('analyzing')
run.currentStage='executing'
state=json.loads(run.researchState)
state['agentControl']['cycle']=investigation_cycle.PROTOCOL
choices=controller.candidates(run,state)
candidate=next(item for item in choices if item['kind']=='analyze')
state['agentControl']['pendingAction']={
    'candidate':candidate,'summary':'Analyze the approved original first.',
    'gap_ids':candidate['gap_ids'],'decision_sequence':0}
run.researchState=stringify(state);run.save()
target=model_client.ModelTarget('https://fixture.invalid/v1','fixture','fixture','synthetic')
model_client.configured_target=lambda _:target
calls=[];names=[]
original_execute=agent.execute_work
def capture(**kwargs):
    if kwargs['work'].get('delegation'):
        names.append(kwargs['agent_name'])
        assert kwargs['handler'] is analysis
    return original_execute(**kwargs)
agent.execute_work=capture
async def request(target,body,timeout,cancelled):
    payload=json.loads(json.loads(body)['messages'][1]['content'])
    calls.append(payload['hypothesis']['id'])
    value={'claims':[],'reviewedPassageRefs':[p['ref'] for p in payload['passages']]}
    answer={'choices':[{'message':{'content':json.dumps(value)},'finish_reason':'stop'}],
            'usage':{'prompt_tokens':10,'completion_tokens':5,'total_tokens':15}}
    return 200,{},json.dumps(answer).encode()
model_client._request=request
original_commit=analysis.commit
commits=[]
def fail_second(run,state,value,*,work=None):
    original_commit(run,state,value,work=work)
    commits.append(work['logicalTaskKey'])
    if len(commits)==2: raise ResearchError('SYNTHETIC_CYCLE_COMMIT_FAILURE')
analysis.commit=fail_second
try: advance(run)
except ResearchError as error: assert error.code=='SYNTHETIC_CYCLE_COMMIT_FAILURE',error.code
else: raise AssertionError('Expected atomic commit failure')
assert sorted(calls)==['h1','h2']
assert set(names)=={'research-analyst'}
assert ResearchUsage.objects.filter(runId=run).count()==2
assert not ResearchProcessedEvidenceV3.objects.filter(runId=run.pk).exists()
parent=AgentStep.objects.get(runId=run,tool='research_parallel')
frozen=json.loads(parent.input)
assert frozen['agentCycle']==investigation_cycle.PROTOCOL
assert frozen['stage']=='executing'
assert all(item['work']['agentCycle']==frozen['agentCycle'] for item in parallel.children(frozen))
resume(run)
analysis.commit=original_commit
def forbidden(*args,**kwargs): raise AssertionError('Saved model responses must be replayed')
model_client._request=forbidden
collection.deep.collect_page=forbidden
advance(run)
assert sorted(calls)==['h1','h2']
assert ResearchUsage.objects.filter(runId=run).count()==2
assert ResearchProcessedEvidenceV3.objects.filter(runId=run.pk).count()==2
assert ResearchTask.objects.filter(runId=run,status='pending').count()==2
assert AgentStep.objects.filter(runId=run,status='completed').count()==3
assert all(json.loads(row.output)['replayed'] for row in AgentStep.objects.filter(runId=run))
assert run.currentStage=='executing' and run.status=='running'
""",
    )
