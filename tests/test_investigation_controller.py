"""Research priorities affect real choices without changing their authority."""

import copy
import json
import os
import subprocess
import sys

import pytest
from django.db import transaction
from test_agent_actions import TARGET, add_material, create_run

from need2code.core import models as m
from need2code.research import agent_policy, controller, definition
from need2code.research.identity import stringify
from need2code.research.persistence import ResearchError


@pytest.fixture
def investigation(db):
    run, state, plan = create_run("analyzing")
    plan["hypotheses"][0]["importance"] = "supporting"
    m.ResearchPlan.objects.filter(runId=run).update(data=stringify(plan))
    add_material(run)
    state.update(agent_policy.initial_state({"orchestration_mode": "agent"}))
    run.researchState = stringify(state)
    run.save()
    return run, state, plan


def test_new_decision_explains_priority_and_refuses_lower_value_choice(investigation):
    run, state, _ = investigation
    prepared = controller.prepare(run, state, TARGET)
    observed = prepared["context"]["observation"]
    assert observed["observation_version"] == 3
    assert prepared["agent"]["skills"][0]["name"] == "research-investigation-selection"
    assert prepared["request"]["messages"][0]["content"].startswith(
        definition.SKILLS.load("research-investigation-selection").instructions
    )
    assert observed == json.loads(prepared["request"]["messages"][1]["content"])
    allowed = observed["investigation"]["eligible_ids"]
    assert len(allowed) == 1
    best = next(c for c in observed["candidates"] if c["id"] in allowed)
    lower = next(c for c in observed["candidates"] if c["id"] not in allowed)
    assert (
        "core_open_gap"
        in controller.assessment_for(observed["investigation"], best["id"])["reasons"]
    )
    for candidate, valid in ((best, True), (lower, False)):
        value = {
            "candidate_id": candidate["id"],
            "summary": "Interpret the original for the unresolved core question.",
            "gap_ids": candidate["gap_ids"],
        }
        if valid:
            assert controller.validate(stringify(value), prepared["context"]) == value
        else:
            with pytest.raises(ResearchError, match="AGENT_CHOICE_NOT_PRIORITIZED"):
                controller.validate(stringify(value), prepared["context"])
    with pytest.raises(ResearchError, match="AGENT_CHOICE_NOT_PRIORITIZED"):
        controller.validate(
            stringify(
                {
                    "candidate_id": best["id"],
                    "summary": "Do more research",
                    "gap_ids": [],
                }
            ),
            prepared["context"],
        )


def test_priority_basis_and_current_authority_are_rechecked(investigation):
    run, state, _ = investigation
    prepared = controller.prepare(run, state, TARGET)
    controller.authorize(run, state, prepared)
    forged = copy.deepcopy(prepared)
    forged["context"]["observation"]["investigation"]["eligible_ids"].reverse()
    forged["context"]["observation"]["investigation"]["assessments"][0]["priority"] += 1
    with pytest.raises(ResearchError, match="AGENT_INVESTIGATION_CHANGED"):
        controller.authorize(run, state, forged)
    m.ResearchPlan.objects.filter(runId=run).update(approvedAt=None)
    with pytest.raises(ResearchError):
        controller.authorize(run, state, prepared)


def test_old_decisions_keep_v2_and_can_replay_under_new_strategy(investigation):
    run, state, _ = investigation
    state["agentControl"].pop("strategy")
    state["agentControl"].pop("cycle", None)
    prepared = controller.prepare(run, state, TARGET)
    assert prepared["context"]["observation"]["observation_version"] == 2
    assert "investigation" not in prepared["context"]["observation"]
    old = copy.deepcopy(prepared)
    state["agentControl"]["strategy"] = agent_policy.INVESTIGATION_PROTOCOL
    controller.authorize(run, state, prepared)
    assert old == prepared
    # Old saved choices may select any original legal candidate, regardless of
    # how the new policy would rank a future, newly prepared decision.
    candidate = prepared["context"]["observation"]["candidates"][0]
    value = {
        "candidate_id": candidate["id"],
        "summary": "Replay the saved choice",
        "gap_ids": [],
    }
    assert controller.validate(stringify(value), prepared["context"]) == value


def test_committed_decision_keeps_expected_value_distinct_from_result(investigation):
    run, state, _ = investigation
    prepared = controller.prepare(run, state, TARGET)
    observed = prepared["context"]["observation"]
    candidate = next(
        c
        for c in observed["candidates"]
        if c["id"] in observed["investigation"]["eligible_ids"]
    )
    value = {
        "candidate_id": candidate["id"],
        "summary": "Investigate an unanswered core question",
        "gap_ids": candidate["gap_ids"],
    }
    step = m.AgentStep.objects.create(
        runId=run,
        sequence=1,
        stage="analyzing",
        tool="research_agent_decision",
        input=stringify(prepared),
    )
    state["foregroundWork"] = {"stepId": step.pk}
    with transaction.atomic():
        controller.commit(run, state, value)
    action = state["agentControl"]["pendingAction"]
    assert (
        action["investigation"]["basis_hash"] == observed["investigation"]["basis_hash"]
    )
    assert not m.ResearchProcessedEvidenceV3.objects.filter(runId=run.pk).exists()
    assert not m.ResearchUsage.objects.filter(runId=run).exists()
    assert m.AgentDecision.objects.get(runId=run).requiresApproval is False
    controller.completed(state, {"agentAction": action}, {"attemptId": "synthetic"})
    assert (
        state["agentControl"]["lastReceipt"]["investigation"] == action["investigation"]
    )


def test_real_model_selection_then_work_uses_core_scope_and_replays_free(tmp_path):
    from test_parallel_research import COMMON

    script = (
        COMMON
        + r"""
from need2code.core.models import ResearchPlan
from need2code.research import definition
from need2code.harness.skills import SkillRegistry
from pathlib import Path
from tempfile import TemporaryDirectory
run=setup('analyzing',width=1)
state=json.loads(run.researchState)
state['agentControl']['pendingAction']=None
planrow=ResearchPlan.objects.get(runId=run)
plan=json.loads(planrow.data);plan['hypotheses'][0]['importance']='supporting'
planrow.data=stringify(plan);planrow.save()
run.researchState=stringify(state);run.save()
target=model_client.ModelTarget('https://fixture.invalid/v1','fixture','fixture','synthetic')
model_client.configured_target=lambda _:target
calls=[]
async def request(target,body,timeout,cancelled):
    req=json.loads(body);payload=json.loads(req['messages'][1]['content']);calls.append(req)
    if 'investigation' in payload:
        c=next(c for c in payload['candidates'] if c['id'] in payload['investigation']['eligible_ids'])
        value={'candidate_id':c['id'],'summary':'Read the original for the open core question.','gap_ids':c['gap_ids']}
    else:
        assert payload['hypothesis']['id']=='h2'
        value={'claims':[],'reviewedPassageRefs':[p['ref'] for p in payload['passages']]}
    return 200,{},json.dumps({'choices':[{'message':{'content':json.dumps(value)},'finish_reason':'stop'}],
        'usage':{'prompt_tokens':10,'completion_tokens':5,'total_tokens':15}}).encode()
model_client._request=request
original=controller.commit
def crash(*args,**kwargs):raise ResearchError('SYNTHETIC_COMMIT_CRASH')
controller.commit=crash
try:advance(run)
except ResearchError as e:assert e.code=='SYNTHETIC_COMMIT_CRASH'
else:raise AssertionError('expected interruption')
frozen=AgentStep.objects.get(runId=run,tool='research_agent_decision').input
assert len(calls)==1 and ResearchUsage.objects.filter(runId=run).count()==1
controller.commit=original
installed=definition.SKILLS
empty_skills=TemporaryDirectory()
definition.SKILLS=SkillRegistry(Path(empty_skills.name))
resume(run);advance(run)
assert len(calls)==1
assert AgentStep.objects.get(runId=run,tool='research_agent_decision').input==frozen
action=json.loads(run.researchState)['agentControl']['pendingAction']
assert action['investigation']['assessment']['expected_gain']=='interpret_existing_original'
definition.SKILLS=installed
empty_skills.cleanup()
advance(run)
assert len(calls)==2 and ResearchUsage.objects.filter(runId=run).count()==2
assert ResearchProcessedEvidenceV3.objects.filter(runId=run.pk).count()==1
assert run.currentStage=='analyzing' and run.status=='running'
"""
    )
    result = subprocess.run(
        [sys.executable, "-c", script],
        env={
            **os.environ,
            "NEED2CODE_DATABASE": str(tmp_path / "investigation.db"),
            "NEED2CODE_SECRET_KEY": "synthetic-investigation",
            "DJANGO_SETTINGS_MODULE": "need2code.settings",
        },
        capture_output=True,
        text=True,
        check=False,
        timeout=90,
    )
    assert result.returncode == 0, result.stdout + result.stderr
