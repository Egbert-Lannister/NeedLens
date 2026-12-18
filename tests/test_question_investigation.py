"""Question paths, scoped derivations and durable assistants without paid calls."""

import json
import os
import subprocess
import sys
from types import SimpleNamespace

import pytest
from django.db import transaction
from test_agent_actions import add_material, create_run

from need2code.core.inquiry_models import ResearchDerivedTask, ResearchMission
from need2code.core.models import AgentStep, ResearchPlan, ResearchTask
from need2code.research import (
    agent_actions,
    agent_policy,
    collection,
    controller,
    inquiries,
    missions,
    parallel,
    path_planning,
)
from need2code.research.identity import bound_hash, stringify
from need2code.research.persistence import ResearchError
from need2code.research.plans import ResearchAutonomy, parse_plan

pytestmark = pytest.mark.django_db
TARGET = SimpleNamespace(
    model="synthetic",
    endpoint="http://127.0.0.1:9/v1",
    label="synthetic",
    key="synthetic",
)


def question_run(*, tasks=True, **limits):
    run, state, plan = create_run(tasks=tasks)
    state.update(
        agent_policy.initial_state(
            {
                "orchestration_mode": "agent",
                "agent_runtime": "tools",
                "agent_research": True,
                "agent_parallelism": 4,
            }
        )
    )
    # Explicit profiles also document the fixture contract if API defaults change.
    state["inquiryProtocol"] = inquiries.PROTOCOL
    state["agentControl"].update(
        planningProfile="paths-v1",
        collaborationProfile="missions-v1",
        contextProfile="projection-v1",
        retrievalProfile="hybrid-v1",
    )
    plan = parse_plan({**plan, "autonomy": ResearchAutonomy(**limits).model_dump()})
    row = ResearchPlan.objects.get(runId=run)
    row.data = stringify(plan)
    row.save(update_fields=["data"])
    with transaction.atomic():
        inquiries.approve(run, state, row)
        run.researchState = stringify(state)
        run.save()
    return run, state, plan


def query_for(run, state, *, text="accounts of abandoned research workflows"):
    question = inquiries.questions(run, state)[0]
    data = json.loads(question.data)
    return {
        "question_id": question.pk,
        "source_id": "hackernews",
        "query": text,
        "intent": "challenge",
        "gap_id": data["gap_ids"][0],
        "expected_information": "Independent experiences that contradict the working hypothesis",
        "rationale": "Resolve the approved question using counterevidence",
    }


def path_choice(prepared, *, selected=None):
    context = prepared["context"]
    scope = context["pathPlanning"]
    indexed = {item["id"]: item for item in context["observation"]["candidates"]}
    ids = scope["eligible_ids"]
    selected = selected or ids[-1]
    chosen = [selected, *[key for key in ids if key != selected]][:2]
    paths = []
    for key in chosen:
        candidate = indexed[key]
        question = next(
            (
                q
                for q in scope["questions"]
                if set(q["gap_ids"]) & set(candidate["gap_ids"])
            ),
            None,
        )
        paths.append(
            {
                "candidate_id": key,
                "question_id": question["id"] if question else None,
                "expected_information": "An account that distinguishes alternative explanations",
                "why": "The missing distinction changes which follow-up is useful",
                "steps": [
                    "Inspect this authorized unit",
                    "Reassess after verification",
                ],
                "stop_condition": "Stop when this assigned unit has been assessed",
                "evidence_refs": [],
            }
        )
    return {
        "candidate_id": selected,
        "summary": "Resolve the question's missing distinction",
        "gap_ids": indexed[selected]["gap_ids"],
        "paths": paths,
        "mission_updates": [],
        "derived_queries": [],
    }


def test_new_scope_requires_explicit_approval_and_old_run_is_not_upgraded():
    run, state, _ = create_run()
    assert inquiries.public_projection(run, state) is None
    state["inquiryProtocol"] = inquiries.PROTOCOL
    with pytest.raises(ResearchError, match="INQUIRY_APPROVAL_REQUIRED"):
        inquiries.approved_scope(run, state)
    run, state, _ = question_run()
    assert inquiries.approved_scope(run, state)["limits"]["maxDerivedQueries"] == 24
    run, state, _ = question_run(maxDerivedQueries=12)
    assert inquiries.approved_scope(run, state)["limits"]["maxDerivedQueries"] == 12
    assert len(inquiries.questions(run, state)) == 2


def test_derived_query_is_immutable_deduplicated_and_authorized_on_collection():
    run, state, _ = question_run(maxDerivedQueries=1)
    proposal = query_for(run, state)
    with transaction.atomic():
        ids = inquiries.derive_queries(
            run, state, [proposal], decision_ref="decision-one"
        )
        assert (
            inquiries.derive_queries(
                run, state, [proposal], decision_ref="decision-two"
            )
            == []
        )
    task = ResearchTask.objects.get(pk=ids[0])
    prepared = collection.prepare(
        run, state, TARGET, selection={"kind": "collect_page", "ref": task.pk}
    )
    collection.authorize(run, state, prepared)
    assert prepared["request"]["task"]["query"] == proposal["query"]
    assert inquiries.derived_count(run) == 1
    with (
        transaction.atomic(),
        pytest.raises(ResearchError, match="DERIVED_QUERY_BUDGET_EXHAUSTED"),
    ):
        inquiries.derive_queries(
            run,
            state,
            [query_for(run, state, text="a different source query")],
            decision_ref="decision-three",
        )
    task.spec = task.spec.replace(proposal["query"], "unauthorized rewritten query")
    task.save(update_fields=["spec"])
    with pytest.raises(ResearchError, match="DERIVED_QUERY_PROOF_CHANGED"):
        collection.prepare(
            run, state, TARGET, selection={"kind": "collect_page", "ref": task.pk}
        )


@pytest.mark.parametrize(
    "change",
    [
        {"source_id": "reddit"},
        {"question_id": "other-question"},
        {"gap_id": "other-gap"},
        {"query": ""},
    ],
)
def test_derived_query_cannot_expand_scope(change):
    run, state, _ = question_run()
    with transaction.atomic(), pytest.raises(ResearchError):
        inquiries.derive_queries(
            run,
            state,
            [{**query_for(run, state), **change}],
            decision_ref="no-authority",
        )
    assert not ResearchDerivedTask.objects.exists()


def test_path_model_can_choose_below_soft_rank_but_must_compare_paths():
    run, state, _ = question_run()
    prepared = controller.prepare(run, state, TARGET)
    assert prepared["context"]["observation"]["observation_version"] == 4
    scores = prepared["context"]["observation"]["investigation"]
    chosen = scores["ordered_ids"][-1]
    value = path_choice(prepared, selected=chosen)
    assert (
        controller.validate(stringify(value), prepared["context"])["candidate_id"]
        == chosen
    )
    value["paths"] = value["paths"][:1]
    with pytest.raises(ResearchError, match="INVESTIGATION_PATH_COMPARISON_REQUIRED"):
        path_planning.validate(value, prepared["context"])
    controller.authorize(run, state, prepared)


def test_path_hard_prerequisites_block_collection_and_assistants_until_analysis():
    run, state, _ = question_run()
    add_material(run)
    prepared = controller.prepare(run, state, TARGET)
    choices = {
        item["id"]: item for item in prepared["context"]["observation"]["candidates"]
    }
    assert {
        choices[key]["kind"]
        for key in prepared["context"]["pathPlanning"]["eligible_ids"]
    } == {"analyze"}
    value = path_choice(prepared)
    value["candidate_id"] = next(
        key for key, item in choices.items() if item["kind"] == "collect_page"
    )
    with pytest.raises(ResearchError, match="INVESTIGATION_PATH_COMPARISON_REQUIRED"):
        path_planning.validate(value, prepared["context"])


def test_invalid_path_content_falls_back_without_new_authority_or_model_retry():
    run, state, _ = question_run()
    add_material(run)
    prepared = controller.prepare(run, state, TARGET)
    value = controller.validate("{bad json", prepared["context"])
    choices = {
        item["id"]: item for item in prepared["context"]["observation"]["candidates"]
    }
    assert choices[value["candidate_id"]]["kind"] == "analyze"
    assert "fallback" in value["summary"].lower()
    assert value["mission_updates"] == [] and value["derived_queries"] == []
    unsafe = path_choice(prepared)
    unsafe["paths"][0]["evidence_refs"] = ["outside-approved-corpus"]
    recovered = controller.validate(stringify(unsafe), prepared["context"])
    scope = prepared["context"]["pathPlanning"]
    approved = set(scope["evidence_refs"])
    assert recovered["candidate_id"] in scope["eligible_ids"]
    assert "fallback" in recovered["summary"].lower()
    assert recovered["mission_updates"] == [] and recovered["derived_queries"] == []
    assert all(set(path["evidence_refs"]) <= approved for path in recovered["paths"])
    assert "outside-approved-corpus" not in {
        ref for path in recovered["paths"] for ref in path["evidence_refs"]
    }


def test_registered_searches_are_shown_without_changing_the_authorized_scope():
    run, state, _ = question_run()
    prepared = controller.prepare(run, state, TARGET)
    scope = prepared["context"]["pathPlanning"]
    observation = prepared["context"]["observation"]
    digest = bound_hash(scope)
    shown = observation["path_planning"]["registered_searches"]
    assert "registered_searches" not in scope
    assert {item["query"] for item in shown["queries"]} == {
        "first query",
        "second query",
    }
    assert {item["status"] for item in shown["queries"]} == {"pending"}
    assert shown["unfetched_pages"] == []
    assert (
        bound_hash(
            path_planning.freeze(
                run, state, observation["candidates"], observation["investigation"]
            )
        )
        == digest
    )
    proposal = query_for(run, state)
    parent = ResearchTask.objects.filter(runId=run).first()
    spec = json.loads(parent.spec)
    url = "https://news.ycombinator.com/item?id=11149329"
    followup = {**spec, "id": "followup-original", "kind": "extract", "url": url}
    result = {
        "status": "available",
        "candidates": [{"url": url, "sourceId": spec["sourceId"]}],
    }
    with transaction.atomic():
        inquiries.derive_queries(run, state, [proposal], decision_ref="shown-query")
        inquiries.enqueue_followups(run, state, parent, [followup], result)
    shown = path_planning.prompt_projection(scope)["registered_searches"]
    assert bound_hash(scope) == digest
    assert proposal["query"] in {item["query"] for item in shown["queries"]}
    assert {"url": url, "source_id": "hackernews"} in shown["unfetched_pages"]
    current = path_planning.freeze(
        run, state, observation["candidates"], observation["investigation"]
    )
    assert "registered_searches" not in current


def test_over_budget_choice_keeps_the_selected_page_and_drops_extra_queries():
    run, state, _ = question_run(maxDerivedQueries=1)
    prepared = controller.prepare(run, state, TARGET)
    value = path_choice(prepared)
    first = query_for(run, state, text="a distinct unpaid review question")
    second = query_for(run, state, text="a different source query")
    value["derived_queries"] = [first, second]
    with pytest.raises(ResearchError, match="DERIVED_QUERY_BUDGET_EXHAUSTED"):
        path_planning.validate(value, prepared["context"])
    recovered = controller.validate(stringify(value), prepared["context"])
    assert recovered["candidate_id"] == value["candidate_id"]
    assert recovered["derived_queries"] == [first]
    assert "fallback" not in recovered["summary"].lower()
    with transaction.atomic():
        inquiries.derive_queries(run, state, [first], decision_ref="kept-query")
    with (
        transaction.atomic(),
        pytest.raises(ResearchError, match="DERIVED_QUERY_BUDGET_EXHAUSTED"),
    ):
        inquiries.derive_queries(run, state, [second], decision_ref="over-quota")


def test_derived_query_schema_advertises_the_enforced_intents():
    schema = path_planning.PathChoice.model_json_schema()
    assert schema["$defs"]["DerivedQuery"]["properties"]["intent"]["enum"] == [
        "support",
        "challenge",
        "context",
    ]


def test_malformed_query_intent_falls_back_without_committing_proposals():
    run, state, _ = question_run()
    prepared = controller.prepare(run, state, TARGET)
    value = path_choice(prepared)
    value["derived_queries"] = [
        {**query_for(run, state), "intent": "Find relevant public issues"}
    ]
    result = controller.validate(stringify(value), prepared["context"])
    assert "INVALID_INVESTIGATION_PATH" in result["summary"]
    assert result["candidate_id"] in prepared["context"]["pathPlanning"]["eligible_ids"]
    assert result["derived_queries"] == [] and result["mission_updates"] == []
    assert not ResearchDerivedTask.objects.exists()


def test_valid_query_intent_does_not_relax_source_authority():
    run, state, _ = question_run()
    prepared = controller.prepare(run, state, TARGET)
    value = path_choice(prepared)
    value["derived_queries"] = [{**query_for(run, state), "source_id": "reddit"}]
    with pytest.raises(ResearchError, match="DERIVED_QUERY_OUTSIDE_APPROVAL"):
        controller.validate(stringify(value), prepared["context"])
    assert not ResearchDerivedTask.objects.exists()


def test_assign_with_existing_mission_is_content_error_without_reassignment():
    run, state, _ = question_run()
    prepared = controller.prepare(run, state, TARGET)
    mission = ResearchMission.objects.filter(inquiry__runId=run).first()
    value = path_choice(prepared)
    value["mission_updates"] = [
        {
            "operation": "assign",
            "question_id": mission.inquiry_id,
            "mission_id": mission.pk,
            "role": mission.role,
            "question": "Inspect the approved question",
            "reason": "Same assigned question",
        }
    ]
    result = controller.validate(stringify(value), prepared["context"])
    assert "INVALID_INVESTIGATION_PATH" in result["summary"]
    assert result["mission_updates"] == [] and result["derived_queries"] == []
    mission.refresh_from_db()
    assert mission.status == "pending" and mission.version == 1


@pytest.mark.parametrize("operation", ["followup", "stop"])
def test_mission_existing_operations_require_an_identity(operation):
    from pydantic import ValidationError

    with pytest.raises(ValidationError):
        missions.MissionUpdate.model_validate(
            {
                "operation": operation,
                "question_id": "approved-question",
                "role": "investigate",
                "question": "Inspect an original",
                "reason": "Gap remains",
            }
        )
    schema = missions.MissionUpdate.model_json_schema()
    assert schema["allOf"][0]["else"]["required"] == ["mission_id"]


def test_parent_decision_queues_query_and_specialist_without_child_domain_commits():
    run, state, _ = question_run()
    prepared = controller.prepare(run, state, TARGET)
    selected = next(
        item["id"]
        for item in prepared["context"]["observation"]["candidates"]
        if item["kind"] == "collect_page"
    )
    value = path_choice(prepared, selected=selected)
    value["derived_queries"] = [query_for(run, state)]
    question = inquiries.questions(run, state)[0]
    value["mission_updates"] = [
        {
            "operation": "assign",
            "question_id": question.pk,
            "mission_id": None,
            "role": "counterevidence",
            "question": "What contradicts the approved workflow hypothesis?",
            "reason": "Seek evidence that changes the tentative interpretation",
        }
    ]
    value = controller.validate(stringify(value), prepared["context"])
    step = AgentStep.objects.create(
        runId=run,
        sequence=99,
        stage=run.currentStage,
        tool="research_agent_decision",
        input=stringify(prepared),
    )
    state["foregroundWork"] = {"stepId": step.pk}
    before_stage = run.currentStage
    with transaction.atomic():
        controller.commit(run, state, value)
    assert inquiries.derived_count(run) == 1
    assert (
        ResearchMission.objects.filter(role="counterevidence", status="pending").count()
        == 1
    )
    assert run.currentStage == before_stage and run.approvalStatus == "not_requested"
    assert state["inquiryLastPath"]["selected_candidate_id"] == selected


def test_mission_followup_preserves_evidence_and_global_segments():
    run, state, _ = question_run(maxMissionSegments=2)
    original = add_material(run)
    row = ResearchMission.objects.filter(inquiry__runId=run).first()
    prepared = missions.prepare(
        run, state, TARGET, selection={"kind": "investigate", "ref": row.pk}
    )
    result = {
        "status": "needs_followup",
        "summary": "The original raises a possible missing distinction",
        "findings": [
            {
                "statement": "The source describes lost notes",
                "evidence_refs": [original],
            }
        ],
        "next_questions": ["Does this recur in the approved population?"],
        "stop_reason": "The original alone does not establish recurrence",
    }
    with transaction.atomic():
        missions.commit(run, state, result, work=prepared)
    row.refresh_from_db()
    assert row.segment == 1 and row.status == "awaiting_followup"
    update = {
        "operation": "followup",
        "question_id": row.inquiry_id,
        "mission_id": row.pk,
        "role": row.role,
        "question": "Does the observed issue recur?",
        "reason": "Check the unresolved distinction",
    }
    with transaction.atomic():
        missions.apply_updates(run, state, [update])
    second = missions.prepare(
        run, state, TARGET, selection={"kind": "investigate", "ref": row.pk}
    )
    payload = json.loads(second["request"]["messages"][1]["content"])
    assert payload["prior_segments"][0]["evidence_refs"] == [original]
    assert prepared["context"]["mission"] != second["context"]["mission"]
    with pytest.raises(ResearchError, match="MISSION_CHANGED"):
        missions.authorize(run, state, prepared)
    with transaction.atomic():
        missions.commit(run, state, {**result, "status": "completed"}, work=second)
    assert inquiries.segment_count(run) == 2 and missions.candidates(run, state) == []
    with (
        transaction.atomic(),
        pytest.raises(ResearchError, match="MISSION_BUDGET_EXHAUSTED"),
    ):
        missions.apply_updates(run, state, [update])


def test_mission_accepts_more_than_three_followup_questions():
    questions = [f"Unresolved question {index}" for index in range(4)]
    schema = missions.MissionResult.model_json_schema()["properties"]["next_questions"]
    assert "maxItems" not in schema
    accepted = missions.MissionResult.model_validate(
        {
            "status": "needs_followup",
            "summary": "The segment left several distinctions open",
            "findings": [],
            "next_questions": questions,
            "stop_reason": "The assigned unit is waiting on a parent decision",
        }
    )
    assert accepted.next_questions == questions
    run, state, _ = question_run()
    row = ResearchMission.objects.filter(inquiry__runId=run).first()
    prepared = missions.prepare(
        run, state, TARGET, selection={"kind": "investigate", "ref": row.pk}
    )
    with pytest.raises(ResearchError, match="MISSION_EVIDENCE_NOT_BOUND"):
        missions.validate(
            stringify({**accepted.model_dump(), "next_questions": [" "]}),
            prepared["context"],
        )


def test_mission_rejects_unbound_evidence_and_changed_original():
    run, state, _ = question_run()
    original = add_material(run)
    row = ResearchMission.objects.first()
    prepared = missions.prepare(
        run, state, TARGET, selection={"kind": "investigate", "ref": row.pk}
    )
    result = {
        "status": "completed",
        "summary": "A proposed finding",
        "findings": [{"statement": "Unsupported", "evidence_refs": ["invented"]}],
        "next_questions": [],
        "stop_reason": "Assigned unit completed",
    }
    with pytest.raises(ResearchError, match="MISSION_EVIDENCE_NOT_BOUND"):
        missions.validate(stringify(result), prepared["context"])
    from need2code.core.models import ResearchEvidence

    saved = ResearchEvidence.objects.get(pk=original)
    ResearchEvidence.objects.filter(pk=original).update(
        data=stringify({**json.loads(saved.data), "text": "changed"})
    )
    with pytest.raises(ResearchError, match="CONTEXT_EVIDENCE_CHANGED"):
        missions.authorize(run, state, prepared)


def test_profiles_disable_only_the_selected_capability():
    run, state, _ = question_run()
    state["agentControl"]["planningProfile"] = "rules-v1"
    assert (
        controller.prepare(run, state, TARGET)["context"]["observation"][
            "observation_version"
        ]
        == 3
    )
    state["agentControl"]["collaborationProfile"] = "batches-v1"
    assert not any(
        item["kind"] == "investigate" for item in agent_actions.candidates(run, state)
    )
    assert inquiries.approved_scope(run, state)["limits"]["maxDerivedQueries"] == 24


def test_parallel_missions_obey_remaining_run_segment_quota():
    run, state, _ = question_run(maxMissionSegments=1)
    candidate = missions.candidates(run, state)[0]
    action = {
        "candidate": candidate,
        "summary": "Investigate this question",
        "gap_ids": candidate["gap_ids"],
        "decision_sequence": 0,
    }
    assert parallel.maybe_prepare(run, state, TARGET, action) is None


def test_parallel_question_roles_commit_only_at_parent_boundary():
    from test_parallel_contracts import freeze

    run, state, _ = question_run(maxMissionSegments=3)
    row = ResearchMission.objects.filter(inquiry__runId=run).last()
    row.role = "counterevidence"
    row.save(update_fields=["role"])
    candidate = missions.candidates(run, state)[0]
    action = {
        "candidate": candidate,
        "summary": "Compare question investigations",
        "gap_ids": candidate["gap_ids"],
        "decision_sequence": 0,
    }
    state["agentControl"]["pendingAction"] = action
    work = freeze(run, state, action)
    assert work["context"]["protocol"] == parallel.MISSION_PROTOCOL
    children = parallel.children(work)
    assert len(children) == 2
    assert {child["work"]["context"]["mission"]["role"] for child in children} == {
        "investigate",
        "counterevidence",
    }
    parallel.authorize(run, state, work)
    assert inquiries.segment_count(run) == 0
    result = {
        "status": "blocked",
        "summary": "No authorized original answers this question yet",
        "findings": [],
        "next_questions": ["Acquire an original through the parent"],
        "stop_reason": "Evidence is missing",
    }
    receipts = [
        {
            "id": child["stepId"],
            "result": {
                "value": result,
                "attemptId": "synthetic-saved-receipt",
                "replayed": True,
            },
        }
        for child in children
    ]
    with transaction.atomic():
        parallel.commit(run, state, {"children": receipts})
    assert inquiries.segment_count(run) == 2
    assert run.currentStage == "executing"
    assert ResearchTask.objects.filter(runId=run, status="pending").count() == 2


def test_source_followup_keeps_parent_proof_and_does_not_spend_query_quota():
    run, state, _ = question_run()
    parent = ResearchTask.objects.filter(runId=run).first()
    spec = json.loads(parent.spec)
    url = "https://news.ycombinator.com/item?id=123"
    followup = {**spec, "id": "followup-original", "kind": "extract", "url": url}
    result = {
        "status": "available",
        "candidates": [{"url": url, "sourceId": spec["sourceId"]}],
    }
    with transaction.atomic():
        inquiries.enqueue_followups(run, state, parent, [followup], result)
        parent.result = stringify(result)
        parent.status = "completed"
        parent.save(update_fields=["result", "status"])
    proof = ResearchDerivedTask.objects.get(kind="source_followup")
    inquiries.authorize_task(run, state, proof.task)
    assert inquiries.derived_count(run) == 0
    parent.result = stringify({"status": "empty", "candidates": []})
    parent.save(update_fields=["result"])
    with pytest.raises(ResearchError, match="DERIVED_QUERY_PROOF_CHANGED"):
        inquiries.authorize_task(run, state, proof.task)


def test_parallel_question_sessions_restore_saved_responses_without_rebilling(tmp_path):
    script = r"""
import django
django.setup()
import json, sys, uuid
from django.core.management import call_command
from django.db import connection
sys.path.insert(0, "tests")
from test_question_investigation import question_run
from need2code.compat import iso_milliseconds
from need2code.core.inquiry_models import ResearchMission
from need2code.core.models import ResearchUsage, AgentStep
from need2code.research import missions, model_client, foreground, inquiries, session_store
from need2code.research.identity import stringify
from need2code.research.persistence import ResearchError
call_command("migrate", verbosity=0)
run, state, _ = question_run(maxMissionSegments=2)
target = model_client.ModelTarget("http://127.0.0.1:9/v1", "synthetic", "synthetic", "synthetic")
model_client.configured_target = lambda _: target
candidate = missions.candidates(run, state)[0]
state["agentControl"]["pendingAction"] = {"candidate": candidate, "summary": "Investigate two approved questions", "gap_ids": candidate["gap_ids"], "decision_sequence": 0}
run.researchState = stringify(state); run.save()
calls = []
counts = {}
async def request(target, body, timeout, cancelled):
    assert not connection.in_atomic_block
    req = json.loads(body)
    payload = json.loads(req["messages"][1]["content"])
    key = payload["mission"]["id"]
    counts[key] = counts.get(key, 0) + 1
    calls.append(key)
    value = {"tool": {"name": "research_list_skills", "arguments": {}}} if counts[key] == 1 else {
        "status": "blocked", "summary": "The assigned question still needs an original", "findings": [],
        "next_questions": ["Which approved source can resolve this question?"], "stop_reason": "No original is available"}
    return 200, {}, json.dumps({"choices": [{"message": {"content": json.dumps(value)}, "finish_reason": "stop"}],
        "usage": {"prompt_tokens": 10, "completion_tokens": 5, "total_tokens": 15}}).encode()
model_client._request = request
def body():
    run.refresh_from_db()
    return {"expectedRevision": 1, "expectedUpdatedAt": iso_milliseconds(run.updatedAt), "idempotencyKey": uuid.uuid4().hex}
original = missions.commit
commits = []
def crash(*args, **kwargs):
    commits.append(1)
    if len(commits) == 2:
        raise ResearchError("SYNTHETIC_MISSION_COMMIT_CRASH")
    return original(*args, **kwargs)
missions.commit = crash
try:
    foreground.advance(run.projectId.userId_id, run.projectId_id, run.pk, body())
except ResearchError as exc:
    assert exc.code == "SYNTHETIC_MISSION_COMMIT_CRASH", exc.code
else:
    raise AssertionError("Expected parent commit crash")
assert inquiries.segment_count(run) == 0
assert len(calls) == 4 and ResearchUsage.objects.filter(runId=run).count() == 4
assert AgentStep.objects.filter(runId=run, tool=session_store.SESSION_TOOL).count() == 2
missions.commit = original
foreground.resume(run.projectId.userId_id, run.projectId_id, run.pk, body())
foreground.advance(run.projectId.userId_id, run.projectId_id, run.pk, body())
run.refresh_from_db()
assert inquiries.segment_count(run) == 2
assert ResearchMission.objects.filter(inquiry__runId=run, status="blocked").count() == 2
assert len(calls) == 4 and ResearchUsage.objects.filter(runId=run).count() == 4
assert run.currentStage == "executing" and run.status == "running"
"""
    result = subprocess.run(
        [sys.executable, "-c", script],
        check=False,
        env={
            **os.environ,
            "NEED2CODE_DATABASE": str(tmp_path / "question-sessions.db"),
            "NEED2CODE_SECRET_KEY": "synthetic-question-sessions",
            "DJANGO_SETTINGS_MODULE": "need2code.settings",
        },
        capture_output=True,
        text=True,
        timeout=90,
    )
    assert result.returncode == 0, result.stdout + result.stderr
