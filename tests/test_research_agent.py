"""The kernel bridge preserves research commits, receipts, and physical billing."""

import json
import uuid
from types import SimpleNamespace

import pytest
from django.db import connection

from need2code.agent_runs import services, worker
from need2code.agent_runs.models import AgentRunJob
from need2code.compat import utf16_length
from need2code.core.models import (
    AgentDecision,
    AgentStep,
    Project,
    ResearchMemoryOperation,
    ResearchPlan,
    ResearchUsage,
    User,
    ValidationRun,
)
from need2code.harness.context import json_bytes
from need2code.research import agent, collection, ledger, model_client, planning
from need2code.research.identity import stringify, text_hash
from need2code.research.persistence import ResearchError


def bridge_arguments(handler, commit, *, cancelled=lambda: False):
    request = {
        "model": "fixture-model",
        "messages": [{"role": "user", "content": "frozen"}],
    }
    return {
        "call": ledger.Call(
            "owner", "run", 1, "lease", "a" * 64, 0, "research_planning"
        ),
        "work": {
            "stage": "planning",
            "request": request,
            "requestSha256": text_hash(stringify(request)),
            "context": {"expected": "frozen"},
        },
        "target": model_client.ModelTarget(
            "https://fixture.invalid/v1", "fixture-model", "fixture", "synthetic-secret"
        ),
        "handler": handler,
        "authorize": lambda: None,
        "cancelled": cancelled,
        "commit": commit,
        "runtime_cancelled": cancelled,
    }


def test_bridge_calls_model_and_commit_once_then_finishes_locally(monkeypatch):
    calls, validations, commits = [], [], []

    def validate(raw, context):
        validations.append((raw, context))
        return {"accepted": raw}

    def execute(call, request, *, target, authorize, validate, cancelled):
        calls.append((call, request, target))
        authorize()
        assert not cancelled()
        return {"value": validate("valid"), "attemptId": "attempt", "replayed": False}

    monkeypatch.setattr(model_client, "execute", execute)
    args = bridge_arguments(SimpleNamespace(validate=validate), commits.append)
    result = agent.execute_work(**args)

    assert len(calls) == 1
    assert calls[0] == (args["call"], args["work"]["request"], args["target"])
    assert validations == [("valid", {"expected": "frozen"})]
    assert commits == [
        {"value": {"accepted": "valid"}, "attemptId": "attempt", "replayed": False}
    ]
    assert result.value == {"attemptId": "attempt", "replayed": False}
    assert (result.model_turns, result.tool_calls) == (2, 1)


def test_bridge_preserves_valid_large_chinese_source_result(monkeypatch):
    value = {
        "status": "available",
        "coverage": {"body": "full"},
        "evidence": [{"text": "汉" * 1_500_000}],
    }
    raw = stringify(value)
    # The source collector's existing bound is UTF-16 units, not UTF-8 bytes.
    assert utf16_length(raw) < 2_000_000
    assert len(json_bytes(value)) > 8 * 1024 * 1024
    calls, commits = [], []

    def execute(call, request, *, target, authorize, validate, cancelled):
        calls.append(call)
        return {"value": validate(raw), "attemptId": "source-attempt", "replayed": True}

    def unexpected_model(*args, **kwargs):
        pytest.fail("A source step must never make a model request")

    monkeypatch.setattr(model_client, "execute", unexpected_model)
    args = bridge_arguments(
        SimpleNamespace(execute=execute, validate=collection.validate), commits.append
    )
    args["work"]["stage"] = "executing"
    result = agent.execute_work(**args)

    assert len(calls) == len(commits) == 1
    assert commits[0]["value"] == value
    assert result.value == {"attemptId": "source-attempt", "replayed": True}
    assert (result.model_turns, result.tool_calls) == (2, 1)


@pytest.mark.parametrize(
    "failure", [RuntimeError("lost commit"), ResearchError("STALE_EXECUTION")]
)
def test_bridge_preserves_domain_exception_without_retry(failure):
    executions, commits = [], []

    def execute(*args, **kwargs):
        executions.append(True)
        return {"value": {"valid": True}, "attemptId": "attempt", "replayed": False}

    def commit(receipt):
        commits.append(receipt)
        raise failure

    with pytest.raises(type(failure)) as error:
        agent.execute_work(**bridge_arguments(SimpleNamespace(execute=execute), commit))
    assert error.value is failure
    assert len(executions) == len(commits) == 1


@pytest.mark.parametrize("phase", ["before", "after"])
def test_bridge_cancellation_never_commits_model_result(phase):
    cancelled = phase == "before"
    executions, commits = [], []

    def execute(*args, **kwargs):
        nonlocal cancelled
        executions.append(True)
        cancelled = True
        return {"value": {"valid": True}, "attemptId": "attempt", "replayed": False}

    with pytest.raises(ResearchError, match="RUN_CANCELLED"):
        agent.execute_work(
            **bridge_arguments(
                SimpleNamespace(execute=execute),
                commits.append,
                cancelled=lambda: cancelled,
            )
        )
    assert executions == ([] if phase == "before" else [True])
    assert commits == []


def test_bridge_rejects_unjournalled_execution_receipt():
    commits = []
    handler = SimpleNamespace(
        execute=lambda *args, **kwargs: {"value": "missing receipt"}
    )
    with pytest.raises(ResearchError, match="RESEARCH_EXECUTION_RECEIPT_INVALID"):
        agent.execute_work(**bridge_arguments(handler, commits.append))
    assert commits == []


@pytest.mark.django_db(transaction=True)
def test_worker_uses_real_planning_ledger_and_commit_then_waits_for_approval(
    monkeypatch,
):
    owner = User.objects.create(email=f"bridge-{uuid.uuid4().hex}@example.invalid")
    objective = "Only English-language market research"
    project = Project.objects.create(
        userId=owner, title="Fixture", ideaDescription=objective
    )
    plan = {
        "objective": objective,
        "targetUsers": "Developers",
        "markets": [{"language": "en", "priority": 1}],
        "hypotheses": [
            {
                "id": "h1",
                "question": "Does this workflow cause pain?",
                "importance": "core",
                "requiresDirectFeedback": True,
            }
        ],
        "sourceIds": ["hackernews"],
        "tasks": [
            {
                "id": "t1",
                "kind": "discover",
                "sourceId": "hackernews",
                "query": "evidence workflow",
                "language": "en",
                "hypothesisIds": ["h1"],
                "rationale": "Find original workflow accounts",
                "intent": "context",
                "expectedInformation": "Direct descriptions of current work",
            }
        ],
        "assumptions": ["Audience and source evidence remain unverified"],
        "decisionFrame": {
            "protocol": "decision-frame-v1",
            "question": "Investigate this user workflow?",
            "stage": "explore",
            "scope": "Public evidence",
            "investmentLimit": "To be agreed",
            "options": [
                {"id": "research", "label": "Research", "action": "public_research"},
                {"id": "hold", "label": "Defer", "action": "hold"},
            ],
        },
    }
    target = model_client.ModelTarget(
        "https://fixture.invalid/v1", "fixture-model", "fixture", "synthetic-secret"
    )
    requests, commits = [], []

    # New planning responses select an approved market; the server restores
    # objective, scope and permissions before the existing plan commit.
    wire_plan = {
        key: value
        for key, value in plan.items()
        if key not in {"objective", "markets", "sourceIds", "autonomy"}
    }
    wire_plan["tasks"] = [
        {
            **{
                key: value
                for key, value in task.items()
                if key not in {"language", "region"}
            },
            "marketId": "market-1",
        }
        for task in plan["tasks"]
    ]

    async def request(current_target, body, timeout, cancelled):
        assert current_target is target
        assert not connection.in_atomic_block
        requests.append(body)
        response = {
            "choices": [
                {
                    "message": {
                        "content": stringify({"questions": [], "plan": wire_plan})
                    },
                    "finish_reason": "stop",
                }
            ],
            "usage": {"prompt_tokens": 20, "completion_tokens": 30, "total_tokens": 50},
        }
        return 200, {}, stringify(response).encode("utf-8")

    actual_commit = planning.commit

    def commit(*args):
        commits.append(True)
        return actual_commit(*args)

    monkeypatch.setattr(model_client, "configured_target", lambda _: target)
    monkeypatch.setattr(model_client, "_request", request)
    monkeypatch.setattr(planning, "commit", commit)
    run_id = services.create(
        owner.pk,
        project.pk,
        {
            "idempotencyKey": uuid.uuid4().hex,
            "objective": objective,
            "source_ids": ["hackernews"],
            "execution_mode": "worker",
            "step_limit": 5,
        },
    )

    assert worker.run_once() is True
    assert worker.run_once() is False
    run = ValidationRun.objects.get(pk=run_id)
    job = AgentRunJob.objects.get(run=run)
    step = AgentStep.objects.get(runId=run)
    usage = ResearchUsage.objects.get(runId=run)
    frozen = json.loads(step.input)
    attempts = ResearchMemoryOperation.objects.filter(
        userId=owner.pk, scope__startswith=f"research-model:v1:{run_id}:"
    )

    assert job.error is None, job.error
    assert len(requests) == len(commits) == attempts.count() == 1
    assert requests[0] == stringify(frozen["request"]).encode("utf-8")
    assert json.loads(attempts.get().result)["status"] == "response"
    assert usage.totalTokens == 50 and usage.status == "success"
    assert (run.status, job.status, job.steps) == ("awaiting_plan", "waiting", 1)
    assert run.leaseToken is None and job.claim_token is None
    assert step.status == "completed"
    assert json.loads(step.output)["replayed"] is False
    assert ResearchPlan.objects.get(runId=run).version == 1
    assert AgentDecision.objects.get(runId=run).requiresApproval is True
    assert "foregroundWork" not in json.loads(run.researchState)
    assert "synthetic-secret" not in step.input
