"""Progress counts verified coverage, never pages, paraphrases or model claims."""

import json
from copy import deepcopy

import pytest
from django.db import connection
from django.test.utils import CaptureQueriesContext
from test_agent_actions import create_run
from test_agent_observation import extract, material, review

from need2code.compat import utf16_length
from need2code.core import models as m
from need2code.research import analysis, approval, evaluation, investigation_progress
from need2code.research.identity import bound_hash, stringify
from need2code.research.persistence import ResearchError

pytestmark = pytest.mark.django_db


def fixture(
    *, roles=("support", "oppose"), direct=False, optional=False, hypotheses=None
):
    run, state, plan = create_run("analyzing", tasks=False)
    if direct:
        for hypothesis in plan["hypotheses"]:
            hypothesis["requiresDirectFeedback"] = True
    if optional:
        plan["hypotheses"][1]["importance"] = "supporting"
    m.ResearchPlan.objects.filter(runId=run).update(data=stringify(plan))
    material_id = material(run)
    if hypotheses is not None:
        m.ResearchEvidence.objects.filter(pk=material_id).update(
            hypothesisIds=stringify(hypotheses)
        )
    finish_analysis(run, state, roles)
    return run, state, plan, material_id


def finish_analysis(run, state, roles):
    extract(run, state, roles=roles)
    for row in analysis.claim_rows(run, state):
        if "quoteFidelity" not in json.loads(row.data):
            review(run, state, row)


def saved_for(source, *, answered=(), rejected=False):
    entries = []
    for hypothesis in source["plan"]["hypotheses"]:
        for market in source["plan"]["markets"]:
            scope = {"hypothesis": hypothesis, "market": market}
            available = [
                item
                for item in source["observations"]
                if item["hypothesisId"] == hypothesis["id"]
                and item["language"] == market["language"]
                and analysis.region(item.get("region"))
                == analysis.region(market.get("region"))
            ]
            judgments, reviews, used = [], [], set()
            for gap in approval.gaps(source["plan"]):
                if (
                    gap["hypothesisId"] != hypothesis["id"]
                    or gap["language"] != market["language"]
                    or analysis.region(gap.get("region"))
                    != analysis.region(market.get("region"))
                ):
                    continue
                picked = available if gap["kind"] in answered else []
                if gap["kind"] == "counterevidence":
                    picked = [item for item in picked if item["role"] == "oppose"]
                refs = [item["ref"] for item in picked]
                used.update(refs)
                judgments.append(
                    {
                        "gapId": gap["id"],
                        "status": "answered" if picked else "open",
                        "observationRefs": refs,
                    }
                )
                reviews.append(
                    {
                        "gapId": gap["id"],
                        "verdict": "rejected" if rejected else "passed",
                        "witnesses": [
                            {
                                "ref": item["ref"],
                                "start": 0,
                                "end": utf16_length(item["citation"]["quote"]),
                                "text": item["citation"]["quote"],
                            }
                            for item in picked
                        ],
                        "reason": "Synthetic, source-bound review",
                    }
                )
            entries.append(
                {
                    "key": bound_hash(scope),
                    "scope": scope,
                    "draft": {
                        "judgments": judgments,
                        "consideredRefs": [item["ref"] for item in available],
                        "omitted": [
                            {
                                "ref": item["ref"],
                                "reason": "Synthetic fixture leaves this observation unused",
                            }
                            for item in available
                            if item["ref"] not in used
                        ],
                        "opportunity": "unknown",
                        "optionId": "",
                        "needsPublicEvidence": True,
                        "needsUserEvidence": True,
                        "suggestedTasks": [],
                    },
                    "review": {
                        "judgments": reviews,
                        "omissionsAccepted": True,
                        "decisionAccepted": True,
                        "reason": "Synthetic review",
                    },
                }
            )
    return {"inputHash": bound_hash(source), "scopes": entries}


def measure(run, state, prior=None, **kwargs):
    source = evaluation.inputs(run, state)
    saved = saved_for(source, **kwargs)
    result = investigation_progress.advance(
        source, saved, prior, owner_id=run.projectId.userId_id
    )
    return result, source, saved


def reseal(value):
    value["checkpointHash"] = bound_hash(
        {key: item for key, item in value.items() if key != "checkpointHash"}
    )
    return value


def check(value, run, plan):
    return investigation_progress.checked(
        value, owner_id=run.projectId.userId_id, run_id=run.pk, revision=1, plan=plan
    )


def test_first_verified_roles_and_witnessed_gaps_have_bounded_provenance():
    run, state, plan, _ = fixture()
    with CaptureQueriesContext(connection) as queries:
        result, source, saved = measure(
            run, state, answered={"audience", "counterevidence"}
        )
    assert result["madeProgress"] and result["noProgressRounds"] == 0
    assert len(result["newMilestoneKeys"]) == 8
    assert {item["kind"] for item in result["milestones"]} == {
        "reviewed_support",
        "reviewed_opposition",
        "answered_gap",
    }
    assert len(result["history"]) == 1
    assert all(
        item["observationBindings"] and item["firstRound"] == 1
        for item in result["milestones"]
    )
    assert all(
        "statement" not in item and "text" not in stringify(item)
        for item in result["milestones"]
    )
    assert check(result, run, plan) == result
    assert all(query["sql"].lstrip().startswith("SELECT") for query in queries)
    with CaptureQueriesContext(connection) as replay_queries:
        assert (
            investigation_progress.advance(
                source, saved, result, owner_id=run.projectId.userId_id
            )
            == result
        )
    assert not replay_queries


def test_duplicate_and_paraphrased_pages_do_not_reset_no_progress():
    run, state, _, _ = fixture()
    first, _, _ = measure(run, state)
    material(run, marker="copied-original")
    finish_analysis(run, state, ("support", "oppose"))
    state["round"] = 2
    second, _, _ = measure(run, state, first)
    assert not second["madeProgress"] and second["noProgressRounds"] == 1
    material(
        run,
        marker="paraphrased-original",
        text="Some synthetic researchers lose notes at work. Other synthetic researchers keep their notes.",
    )
    finish_analysis(run, state, ("support", "oppose"))
    state["round"] = 3
    third, _, _ = measure(run, state, second)
    assert not third["madeProgress"] and third["noProgressRounds"] == 2
    assert third["milestones"] == first["milestones"]
    assert third["newMilestoneKeys"] == []


def test_new_opposition_is_progress_but_repeated_opposition_is_not():
    run, state, _, _ = fixture(roles=("support",))
    first, _, _ = measure(run, state)
    material(run, marker="counterexample")
    finish_analysis(run, state, ("oppose",))
    state["round"] = 2
    second, _, _ = measure(run, state, first, answered={"counterevidence"})
    kinds = {
        item["kind"]
        for item in second["milestones"]
        if item["key"] in second["newMilestoneKeys"]
    }
    assert second["madeProgress"] and kinds == {"reviewed_opposition", "answered_gap"}
    state["round"] = 3
    third, _, _ = measure(run, state, second, answered={"counterevidence"})
    assert third["newMilestoneKeys"] == [] and third["noProgressRounds"] == 1


def test_answer_reopened_then_reanswered_is_not_recredited():
    run, state, _, _ = fixture()
    first, _, _ = measure(run, state, answered={"audience"})
    state["round"] = 2
    second, _, _ = measure(run, state, first)
    assert not second["madeProgress"] and second["noProgressRounds"] == 1
    state["round"] = 3
    third, _, _ = measure(run, state, second, answered={"audience"})
    assert not third["madeProgress"] and third["noProgressRounds"] == 2


def test_direct_feedback_requirement_is_not_replaced_by_public_answer():
    run, state, _, _ = fixture(direct=True)
    result, _, _ = measure(run, state, answered=set(approval.GAP_KINDS))
    assert {item["kind"] for item in result["milestones"]} == {
        "reviewed_support",
        "reviewed_opposition",
    }
    assert len(result["milestones"]) == 4


def test_verified_direct_feedback_has_its_own_milestone():
    run, state, _, _ = fixture(direct=True)
    first, _, _ = measure(run, state)
    from need2code.research import evidence

    evidence.store(
        run,
        1,
        [
            {
                "sourceId": "manual",
                "kind": "manual",
                "url": "manual://verified-direct",
                "text": "Some synthetic researchers lose notes.",
                "language": "en",
                "method": "user_supplement",
                "completeness": "full",
                "metadata": {"directFeedbackVerified": True},
            }
        ],
        ["h1", "h2"],
    )
    finish_analysis(run, state, ("support",))
    state["round"] = 2
    second, _, _ = measure(run, state, first, answered={"audience"})
    added = [
        item
        for item in second["milestones"]
        if item["key"] in second["newMilestoneKeys"]
    ]
    assert {item["kind"] for item in added} == {"direct_feedback", "answered_gap"}
    assert second["madeProgress"]


def test_supporting_hypothesis_does_not_reset_core_stop_counter():
    run, state, _, _ = fixture(optional=True, hypotheses=["h2"])
    result, _, _ = measure(run, state, answered={"audience"})
    assert result["newMilestoneKeys"] and not result["newCoreMilestoneKeys"]
    assert not result["madeProgress"] and result["noProgressRounds"] == 1


def test_rejected_gap_review_does_not_credit_answer():
    run, state, _, _ = fixture()
    result, _, _ = measure(run, state, answered=set(approval.GAP_KINDS), rejected=True)
    assert {item["kind"] for item in result["milestones"]} == {
        "reviewed_support",
        "reviewed_opposition",
    }


@pytest.mark.parametrize("field", ["quote", "review", "statement", "claim_key"])
def test_tampered_or_unreviewed_inputs_never_count(field):
    run, state, _, _ = fixture()
    source = evaluation.inputs(run, state)
    claim = source["claims"][0]["data"]
    if field == "quote":
        claim["citations"][0]["quote"] = "Invented quote"
    elif field == "review":
        del claim["quoteFidelity"]
    elif field == "statement":
        source["observations"][0]["statement"] = "Invented statement"
    else:
        claim["storageKey"] = "python-claim:" + "f" * 64
    saved = saved_for(source)
    with pytest.raises(ResearchError):
        investigation_progress.advance(source, saved, owner_id=run.projectId.userId_id)


@pytest.mark.parametrize(
    "field",
    [
        "ownerId",
        "runId",
        "revision",
        "planHash",
        "checkpointHash",
        "noProgressRounds",
        "madeProgress",
    ],
)
def test_progress_identity_hash_and_counter_cannot_be_reused_or_changed(field):
    run, state, plan, _ = fixture()
    result, _, _ = measure(run, state)
    corrupted = deepcopy(result)
    corrupted[field] = {
        "revision": 2,
        "noProgressRounds": 22,
        "madeProgress": False,
    }.get(field, "f" * 64)
    if field != "checkpointHash":
        reseal(corrupted)
    with pytest.raises(ResearchError):
        check(corrupted, run, plan)


@pytest.mark.parametrize(
    "field", ["firstRound", "core", "kind", "gapId", "observationBindings"]
)
def test_resealed_milestone_shape_and_history_are_validated(field):
    run, state, plan, _ = fixture()
    result, _, _ = measure(run, state)
    corrupted = deepcopy(result)
    corrupted["milestones"][0][field] = {
        "firstRound": 2,
        "core": False,
        "kind": "invented",
        "gapId": "invented",
        "observationBindings": [],
    }[field]
    reseal(corrupted)
    with pytest.raises(ResearchError):
        check(corrupted, run, plan)


def test_round_sequence_and_missing_baseline_fail_closed():
    run, state, _, _ = fixture()
    first, _, _ = measure(run, state)
    state["round"] = 3
    with pytest.raises(ResearchError, match="INVESTIGATION_PROGRESS_BASELINE_MISSING"):
        measure(run, state, first)
    with pytest.raises(ResearchError, match="INVESTIGATION_PROGRESS_BASELINE_MISSING"):
        measure(run, state)


def test_same_round_with_new_inputs_is_not_a_replay():
    run, state, _, _ = fixture()
    first, _, _ = measure(run, state)
    with pytest.raises(ResearchError, match="INVESTIGATION_PROGRESS_CHANGED"):
        measure(run, state, first, answered={"audience"})


def test_new_round_does_not_mutate_prior_ledger():
    run, state, _, _ = fixture()
    first, _, _ = measure(run, state)
    original = deepcopy(first)
    state["round"] = 2
    second, _, _ = measure(run, state, first, answered={"audience"})
    assert first == original
    assert second["history"][1]["previousHash"] == first["history"][0]["receiptHash"]


def test_resealed_receipt_cannot_reset_no_progress_counter():
    run, state, plan, _ = fixture()
    first, _, _ = measure(run, state)
    state["round"] = 2
    second, _, _ = measure(run, state, first)
    receipt = second["history"][-1]
    receipt["noProgressRounds"] = second["noProgressRounds"] = 0
    receipt["receiptHash"] = bound_hash(
        {key: item for key, item in receipt.items() if key != "receiptHash"}
    )
    reseal(second)
    with pytest.raises(ResearchError):
        check(second, run, plan)
