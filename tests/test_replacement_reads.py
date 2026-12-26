"""Read another approved original only after a web query produced no usable text."""

import json

import pytest
from django.db import transaction
from test_agent_actions import create_run
from test_question_investigation import query_for

from need2code.core.inquiry_models import ResearchDerivedTask
from need2code.core.models import ResearchPlan, ResearchTask
from need2code.research import (
    agent_policy,
    approval,
    delivery_policy,
    inquiries,
    replacement_reads,
)
from need2code.research.identity import bound_hash, stringify, text_hash
from need2code.research.persistence import ResearchError
from need2code.research.plans import ResearchAutonomy, parse_plan

pytestmark = pytest.mark.django_db
URLS = [
    "https://a.example.org/first",
    "https://b.example.org/second",
    "https://a.example.org/third",
    "https://c.example.org/fourth",
]


def complete(task, result):
    task.status = "completed"
    task.result = stringify(result)
    task.save(update_fields=["status", "result"])


def search(*, replacements=True, urls=URLS, first="empty"):
    run, state, plan = create_run(tasks=False)
    state.update(
        agent_policy.initial_state(
            {
                "orchestration_mode": "agent",
                "agent_runtime": "tools",
                "agent_research": True,
            }
        )
    )
    state["sourceIds"] = ["web"]
    state["deliveryPolicy"] = delivery_policy.initial(
        delivery_policy.V6_PROTOCOL, adaptive=True, replacements=replacements
    )
    plan = parse_plan(
        {
            **plan,
            "sourceIds": state["sourceIds"],
            "autonomy": ResearchAutonomy().model_dump(),
            "tasks": [
                {
                    "id": "d1",
                    "kind": "discover",
                    "sourceId": "web",
                    "language": "en",
                    "query": "Research workflow documentation",
                    "hypothesisIds": ["h1"],
                    "rationale": "Check the actual workflow",
                }
            ],
        }
    )
    row = ResearchPlan.objects.get(runId=run)
    row.data = stringify(plan)
    row.save(update_fields=["data"])
    with transaction.atomic():
        inquiries.approve(run, state, row)
        approval.enqueue(run, state, plan["tasks"])
        run.researchState = stringify(state)
        run.save()
        parent = ResearchTask.objects.get(runId=run)
        result = {
            "status": "available",
            "candidates": [{"url": url, "sourceId": "web"} for url in urls],
        }
        specs = [
            {
                **plan["tasks"][0],
                "id": f"d1:original:{n}",
                "kind": "extract",
                "url": url,
            }
            for n, url in enumerate(urls)
        ]
        inquiries.enqueue_followups(run, state, parent, specs, result)
        complete(parent, result)
        for child in ResearchTask.objects.filter(runId=run).exclude(pk=parent.pk):
            complete(
                child,
                {
                    "status": first
                    if json.loads(child.spec)["url"] == urls[0]
                    else "empty"
                },
            )
    return run, state, parent


def test_empty_pages_replace_one_at_a_time_with_approved_urls():
    run, state, parent = search(urls=[*URLS, "https://d.example.org/fifth"])
    assert len(state["deliveryPolicy"]["deferredProposals"]) == 3
    for url in URLS[2:]:
        assert replacement_reads.replenish(run, state, [], room=3)
        child = ResearchTask.objects.get(runId=run, status="pending")
        assert json.loads(child.spec)["url"] == url
        assert text_hash(child.taskKey) in state["deliveryPolicy"]["replacementKeys"]
        assert all(
            row["spec"]["url"] != url
            for row in state["deliveryPolicy"]["deferredProposals"]
        )
        assert not replacement_reads.replenish(run, state, [], room=3)
        proof = ResearchDerivedTask.objects.get(task=child, kind="source_followup")
        assert json.loads(proof.data)["parentTaskId"] == parent.pk
        inquiries.authorize_task(run, state, child)
        complete(child, {"status": "empty"})
    assert not replacement_reads.replenish(run, state, [], room=3)
    assert inquiries.derived_count(run) == 0
    assert ResearchTask.objects.filter(runId=run).count() == 5


def test_eligible_original_ends_replacements_and_unusable_material_does_not():
    run, state, _ = search(first="available")
    original = {
        "sourceId": "web",
        "kind": "article",
        "language": "en",
        "url": URLS[0],
        "text": "A published workflow case study.",
        "hypothesisIds": ["h1"],
    }
    assert not replacement_reads.replenish(run, state, [original], room=1)
    unusable = [
        {**original, "kind": "search_snippet"},
        {**original, "text": "  "},
        {**original, "language": "zh"},
        {**original, "metadata": {"languageVerified": False}},
        {**original, "hypothesisIds": ["h2"]},
        {**original, "url": "https://elsewhere.example.org/unrelated"},
    ]
    assert replacement_reads.replenish(run, state, unusable, room=1)
    child = ResearchTask.objects.get(runId=run, status="pending")
    complete(child, {"status": "available"})
    assert not replacement_reads.replenish(
        run, state, [{**original, "url": URLS[2]}], room=1
    )


@pytest.mark.parametrize(
    "outcome",
    [
        "blocked",
        "access_denied",
        "permission_denied",
        "needs_login",
        "needs_configuration",
        "rate_limited",
    ],
)
def test_never_revisit_restricted_host(outcome):
    run, state, _ = search(first=outcome)
    assert replacement_reads.replenish(run, state, [], room=1)
    child = ResearchTask.objects.get(runId=run, status="pending")
    assert json.loads(child.spec)["url"] == URLS[3]
    complete(child, {"status": "empty"})
    assert not replacement_reads.replenish(run, state, [], room=1)


def test_redirected_page_must_match_the_actual_response_body_before_it_counts():
    run, state, _ = search()
    child = next(
        task
        for task in ResearchTask.objects.filter(runId=run)
        if json.loads(task.spec).get("url") == URLS[0]
    )
    page = {
        "url": "https://www.a.example.org/final",
        "sourceId": "web",
        "kind": "article",
        "text": "A primary report.",
        "language": "en",
        "hypothesisIds": ["h1"],
    }
    complete(child, {"status": "partial", "evidence": [page]})
    assert not replacement_reads.replenish(run, state, [page], room=1)
    assert replacement_reads.replenish(
        run, state, [{**page, "text": "Unrelated."}], room=1
    )


def test_same_url_is_not_another_attempt():
    run, state, _ = search(urls=[*URLS[:2], URLS[0], URLS[3]])
    assert replacement_reads.replenish(run, state, [], room=1)
    child = ResearchTask.objects.get(runId=run, status="pending")
    assert json.loads(child.spec)["url"] == URLS[3]
    complete(child, {"status": "empty"})
    assert not replacement_reads.replenish(run, state, [], room=1)
    assert ResearchTask.objects.filter(runId=run).count() == 4


@pytest.mark.parametrize("field", ["parent_result", "parent_spec", "child_spec"])
def test_replacement_rechecks_the_frozen_chain(field):
    run, state, parent = search()
    if field == "parent_result":
        result = json.loads(parent.result)
        result["candidates"][2]["url"] = "https://outside.example.org/changed"
        complete(parent, result)
    else:
        task = (
            parent
            if field == "parent_spec"
            else ResearchTask.objects.filter(runId=run).exclude(pk=parent.pk).first()
        )
        task.spec = stringify(
            {**json.loads(task.spec), "rationale": "Changed after approval"}
        )
        task.save(update_fields=["spec"])
    with pytest.raises(ResearchError, match="DERIVED_QUERY_PROOF_CHANGED"):
        replacement_reads.replenish(run, state, [], room=2)
    assert not ResearchTask.objects.filter(runId=run, status="pending").exists()


def test_approval_budget_and_closed_runs_are_not_upgraded():
    run, state, _ = search(replacements=False)
    assert not replacement_reads.replenish(run, state, [], room=2)
    state["deliveryPolicy"] = delivery_policy.initial(
        delivery_policy.V6_PROTOCOL, adaptive=True, replacements=True
    )
    with pytest.raises(ResearchError, match="INQUIRY_APPROVAL_CHANGED"):
        replacement_reads.replenish(run, state, [], room=2)
    run, state, _ = search()
    assert not replacement_reads.replenish(run, state, [], room=0)
    state["deliveryPolicy"]["closure"] = {"reason": "source_call_limit"}
    assert not replacement_reads.replenish(run, state, [], room=1)
    assert not ResearchTask.objects.filter(runId=run, status="pending").exists()


def test_cannot_inflate_the_limit_or_opt_an_unsupported_policy_in():
    for protocol, adaptive in [
        (delivery_policy.V6_PROTOCOL, False),
        (delivery_policy.V5_PROTOCOL, True),
    ]:
        with pytest.raises(ResearchError, match="INVALID_DELIVERY_POLICY"):
            delivery_policy.initial(protocol, adaptive=adaptive, replacements=True)
    run, state, _ = search()
    policy = state["deliveryPolicy"]
    policy["config"]["maxReplacementReads"] = 90
    policy["configHash"] = bound_hash(policy["config"])
    with pytest.raises(ResearchError, match="DELIVERY_POLICY_CHANGED"):
        replacement_reads.replenish(run, state, [], room=2)


@pytest.mark.parametrize("room", [1, 2])
def test_shared_balance_and_restrictions_for_two_approved_web_queries(room):
    run, state, _ = search(first="blocked")
    proposal = {**query_for(run, state), "source_id": "web"}
    with transaction.atomic():
        (parent_id,) = inquiries.derive_queries(
            run, state, [proposal], decision_ref="investigate"
        )
        parent = ResearchTask.objects.get(pk=parent_id)
        new_urls = [
            "https://x.example.org/one",
            "https://y.example.org/two",
            "https://a.example.org/restricted",
            "https://z.example.org/another",
        ]
        result = {
            "status": "available",
            "candidates": [{"sourceId": "web", "url": url} for url in new_urls],
        }
        specs = [
            {
                **json.loads(parent.spec),
                "id": f"followup-{i}",
                "kind": "extract",
                "url": url,
            }
            for i, url in enumerate(new_urls)
        ]
        inquiries.enqueue_followups(run, state, parent, specs, result)
        complete(parent, result)
        for item in ResearchTask.objects.filter(runId=run, status="pending"):
            complete(item, {"status": "empty"})
        assert replacement_reads.replenish(run, state, [], room=room)
    pending = list(ResearchTask.objects.filter(runId=run, status="pending"))
    assert len(pending) == room
    for task in pending:
        assert json.loads(task.spec)["url"] in (URLS[3], new_urls[3])
        inquiries.authorize_task(run, state, task)
    assert inquiries.derived_count(run) == 1


def test_advance_waits_for_replacement_before_closing_exploration():
    run, state, _ = search()
    with transaction.atomic():
        delivery_policy.advance(run, state)
        assert not delivery_policy.closure_requested(state)
        pending = ResearchTask.objects.get(runId=run, status="pending")
        assert json.loads(pending.spec)["url"] == URLS[2]
        delivery_policy.advance(run, state)
        assert ResearchTask.objects.filter(runId=run, status="pending").count() == 1
        complete(pending, {"status": "empty"})
        delivery_policy.advance(run, state)
        pending = ResearchTask.objects.get(runId=run, status="pending")
        assert json.loads(pending.spec)["url"] == URLS[3]
        complete(pending, {"status": "empty"})
        delivery_policy.advance(run, state)
        assert delivery_policy.closure_requested(state)
        assert state["deliveryPolicy"]["closure"]["reason"] == "no_ready_source_work"
