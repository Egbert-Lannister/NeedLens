"""A frozen batch cannot widen approval, identities, or remaining quotas."""

import copy
import json
from types import SimpleNamespace

import pytest
from django.db import transaction

from need2code.core.models import (
    AgentStep,
    ResearchPlan,
    ResearchProcessedEvidenceV3,
    ResearchTask,
)
from need2code.research import agent_policy, controller, parallel
from need2code.research.identity import bound_hash, stringify, text_hash
from need2code.research.persistence import ResearchError
from need2code.research.policies import FOREGROUND_PROTOCOL

pytestmark = pytest.mark.django_db
TARGET = SimpleNamespace(
    endpoint="https://fixture.invalid/v1", model="fixture", label="Fixture model"
)


def research(stage="executing", *, width=2):
    from test_agent_actions import add_material, create_run

    run, state, _ = create_run(stage)
    if stage == "analyzing":
        add_material(run)
    state.update(
        agent_policy.initial_state(
            {"orchestration_mode": "agent", "agent_parallelism": width}
        )
    )
    choice = controller.candidates(run, state)[-1]
    action = {
        "candidate": choice,
        "summary": "Inspect this approved research input.",
        "gap_ids": choice["gap_ids"],
        "decision_sequence": 0,
    }
    state["agentControl"]["pendingAction"] = action
    return run, state, action


def freeze(run, state, action):
    prepared = parallel.maybe_prepare(run, state, TARGET, action)
    assert prepared is not None
    identity = {
        "protocol": FOREGROUND_PROTOCOL,
        "runId": run.pk,
        "revision": state["revision"],
        "stage": run.currentStage,
        "round": state["round"],
        "planVersion": state["planVersion"],
        "input": prepared["context"],
    }
    work = {
        "protocol": FOREGROUND_PROTOCOL,
        "ownerId": run.projectId.userId_id,
        "runId": run.pk,
        "revision": state["revision"],
        "stage": run.currentStage,
        "purpose": prepared["purpose"],
        "context": prepared["context"],
        "request": prepared["request"],
        "requestSha256": text_hash(stringify(prepared["request"])),
        "target": {"endpoint": TARGET.endpoint, "model": TARGET.model},
        "targetLabel": TARGET.label,
        "identity": identity,
        "logicalTaskKey": bound_hash(identity),
        "agentAction": action,
    }
    if "agentCycle" in prepared:
        work["agentCycle"] = prepared["agentCycle"]
    parent = AgentStep.objects.create(
        id=prepared["stepId"],
        runId=run,
        sequence=1,
        stage=run.currentStage,
        tool="research_parallel",
        input=stringify(work),
    )
    parallel.attach_steps(parent, work)
    state["foregroundWork"] = {"stepId": parent.pk, "workHash": bound_hash(work)}
    run.researchState = stringify(state)
    run.save(update_fields=["researchState"])
    return work


def rehash_children(work):
    work["context"]["childHashes"] = [
        {"stepId": item["stepId"], "workHash": bound_hash(item["work"])}
        for item in work["request"]["children"]
    ]


@pytest.mark.parametrize("stage", ["executing", "analyzing"])
def test_preparation_keeps_the_selected_task_first_and_has_no_business_effects(stage):
    run, state, action = research(stage, width=4)
    before = copy.deepcopy(state)
    approval = ResearchPlan.objects.get(runId=run).approvedAt
    prepared = parallel.maybe_prepare(run, state, TARGET, action)
    children = prepared["request"]["children"]
    assert len(children) == 2
    assert children[0]["work"]["agentAction"] == action
    assert (
        len({item["work"]["agentAction"]["candidate"]["ref"] for item in children}) == 2
    )
    assert len({item["work"]["logicalTaskKey"] for item in children}) == 2
    assert state == before
    assert not AgentStep.objects.filter(runId=run).exists()
    assert not ResearchProcessedEvidenceV3.objects.filter(runId=run.pk).exists()
    assert ResearchTask.objects.filter(runId=run, status="pending").count() == 2
    assert ResearchPlan.objects.get(runId=run).approvedAt == approval


@pytest.mark.parametrize("mode", ["one", "historical", "workflow"])
def test_default_and_single_agent_modes_do_not_prepare_children(mode, monkeypatch):
    run, state, action = research(width=1)
    if mode == "historical":
        state["agentControl"].pop("parallelism")
    elif mode == "workflow":
        state.pop("agentControl")
        state.pop("orchestrationProtocol")
    monkeypatch.setattr(
        parallel.agent_actions,
        "prepare",
        lambda *args: pytest.fail("A serial action must not prepare child work"),
    )
    assert parallel.maybe_prepare(run, state, TARGET, action) is None


@pytest.mark.parametrize(
    "stage,quota",
    [
        ("executing", "actions"),
        ("executing", "source_pages"),
        ("analyzing", "model_calls"),
    ],
)
def test_one_remaining_action_or_physical_call_falls_back_before_preparation(
    stage, quota, monkeypatch
):
    run, state, action = research(stage, width=4)
    counts = {"actions": 0, "source_pages": 0, "model_calls": 0}
    counts[quota] = state["agentControl"]["limits"][quota] - 1
    monkeypatch.setattr(agent_policy, "usage", lambda *_: counts)
    monkeypatch.setattr(
        parallel.agent_actions,
        "prepare",
        lambda *args: pytest.fail(
            "A quota-limited serial action must not prepare children"
        ),
    )
    assert parallel.maybe_prepare(run, state, TARGET, action) is None


@pytest.mark.parametrize(
    "stage,kind",
    [
        ("planning", "plan"),
        ("executing", "transition"),
        ("executing", "request_input"),
        ("executing", "propose_revision"),
        ("analyzing", "semantic"),
        ("analyzing", "fidelity"),
        ("evaluating", "evaluate"),
        ("reporting", "report"),
    ],
)
def test_reviews_handoffs_transitions_and_approval_stages_are_serial(stage, kind):
    run, state, action = research(width=4)
    run.currentStage = stage
    action["candidate"]["kind"] = kind
    assert parallel.maybe_prepare(run, state, TARGET, action) is None
    assert parallel.maybe_prepare(run, state, TARGET, None) is None


def test_two_candidates_for_the_same_domain_work_are_not_independent(monkeypatch):
    run, state, action = research()
    seed = action["candidate"]
    alias = {**seed, "id": "different-choice-for-the-same-work"}
    monkeypatch.setattr(controller, "candidates", lambda *_: [seed, alias])
    assert parallel.maybe_prepare(run, state, TARGET, action) is None


@pytest.mark.parametrize(
    "field,value",
    [
        ("request", {"sourceId": "unapproved"}),
        ("target", {"endpoint": "https://unapproved.invalid", "model": "other"}),
        ("revision", 2),
        ("ownerId", "another-owner"),
        ("runId", "another-run"),
        ("logicalTaskKey", "f" * 64),
        ("delegation", {"parentStepId": "another-parent"}),
    ],
)
def test_changed_child_payload_is_rejected_before_authorization(field, value):
    run, state, action = research()
    work = freeze(run, state, action)
    work["request"]["children"][1]["work"][field] = value
    with pytest.raises(ResearchError, match="^PARALLEL_WORK_CHANGED$"):
        parallel.children(work)


@pytest.mark.parametrize("collision", ["step", "ref", "task_key", "internal"])
def test_recomputed_hashes_cannot_alias_work_or_add_internal_actions(collision):
    run, state, action = research()
    work = freeze(run, state, action)
    first, second = work["request"]["children"]
    if collision == "step":
        second["stepId"] = first["stepId"]
    elif collision == "ref":
        second["work"]["agentAction"]["candidate"]["ref"] = first["work"][
            "agentAction"
        ]["candidate"]["ref"]
    elif collision == "task_key":
        second["work"]["logicalTaskKey"] = first["work"]["logicalTaskKey"]
    else:
        second["work"]["request"] = {"internal": "evaluation"}
        second["work"]["requestSha256"] = text_hash(
            stringify(second["work"]["request"])
        )
    rehash_children(work)
    with pytest.raises(ResearchError, match="^PARALLEL_WORK_CHANGED$"):
        parallel.children(work)


def test_rehashed_external_request_still_must_match_the_saved_child():
    run, state, action = research()
    work = freeze(run, state, action)
    child = work["request"]["children"][1]["work"]
    child["request"]["task"]["query"] = "a replacement request"
    child["requestSha256"] = text_hash(stringify(child["request"]))
    rehash_children(work)
    assert len(parallel.children(work)) == 2
    with pytest.raises(ResearchError, match="^PARALLEL_WORK_CHANGED$"):
        parallel.authorize(run, state, work)


@pytest.mark.parametrize("change", ["missing", "stored_input", "parallelism"])
def test_authorization_requires_all_persisted_children_and_original_width(change):
    run, state, action = research()
    work = freeze(run, state, action)
    second = work["request"]["children"][1]
    parallel.authorize(run, state, work)
    if change == "missing":
        AgentStep.objects.filter(pk=second["stepId"]).delete()
    elif change == "stored_input":
        AgentStep.objects.filter(pk=second["stepId"]).update(input="{}")
    else:
        state["agentControl"]["parallelism"] = 1
    with pytest.raises(ResearchError, match="^PARALLEL_WORK_CHANGED$"):
        parallel.authorize(run, state, work)


def test_revoked_plan_approval_invalidates_the_entire_frozen_batch():
    run, state, action = research()
    work = freeze(run, state, action)
    ResearchPlan.objects.filter(runId=run).update(approvedAt=None)
    with pytest.raises(ResearchError, match="^APPROVED_PLAN_REQUIRED$"):
        parallel.authorize(run, state, work)
    assert ResearchTask.objects.filter(runId=run, status="pending").count() == 2


def test_changed_second_task_invalidates_the_batch_before_any_business_commit():
    run, state, action = research()
    work = freeze(run, state, action)
    child = work["request"]["children"][1]["work"]
    task = ResearchTask.objects.get(pk=child["context"]["taskId"])
    task.spec = stringify({**json.loads(task.spec), "query": "changed after freezing"})
    task.save(update_fields=["spec"])
    with pytest.raises(ResearchError, match="^AGENT_ACTION_STALE$"):
        parallel.authorize(run, state, work)
    assert ResearchTask.objects.filter(runId=run, status="pending").count() == 2


@pytest.mark.parametrize("stage", ["executing", "analyzing"])
def test_whole_batch_commits_original_work_without_advancing_or_approving(stage):
    run, state, action = research(stage)
    work = freeze(run, state, action)
    approval = ResearchPlan.objects.get(runId=run).approvedAt
    original_state = (run.status, run.currentStage, run.approvalStatus)
    children = parallel.children(work)
    receipts = []
    for item in children:
        value = {"status": "empty", "coverage": {}, "evidence": [], "candidates": []}
        if stage == "analyzing":
            value = {
                "claims": [],
                "reviewedPassageRefs": [
                    p["ref"] for p in item["work"]["context"]["work"]["passages"]
                ],
            }
        receipts.append(
            {
                "id": item["stepId"],
                "result": {
                    "value": value,
                    "attemptId": "saved-attempt-" + item["stepId"],
                    "replayed": True,
                },
            }
        )
    with transaction.atomic():
        parallel.commit(run, state, {"children": receipts})
    assert (run.status, run.currentStage, run.approvalStatus) == original_state
    assert ResearchPlan.objects.get(runId=run).approvedAt == approval
    assert AgentStep.objects.filter(runId=run, status="completed").count() == 2
    assert [item["id"] for item in state["agentControl"]["lastSubagents"]] == [
        item["stepId"] for item in children
    ]
    if stage == "executing":
        assert ResearchTask.objects.filter(runId=run, status="completed").count() == 2
    else:
        assert ResearchProcessedEvidenceV3.objects.filter(runId=run.pk).count() == 2


def test_every_child_consumes_an_action_and_resumption_does_not_reserve_again():
    run, state, _ = research(width=4)
    state["agentControl"]["limits"]["actions"] = 3
    with transaction.atomic():
        agent_policy.reserve_action(run, state, count=2)
        assert state["agentControl"]["actionsUsed"] == 2
        with pytest.raises(ResearchError, match="^AGENT_BUDGET_EXHAUSTED$"):
            agent_policy.reserve_action(run, state, count=2)
        state["foregroundWork"] = {"stepId": "already-frozen"}
        agent_policy.reserve_action(run, state, count=2)
    assert state["agentControl"]["actionsUsed"] == 2
