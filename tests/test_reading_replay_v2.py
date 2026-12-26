"""Exercise both reading profiles through approval, analysis and offline replay."""

import json
from copy import deepcopy

import pytest
from test_adaptive_policy import adaptive_state
from test_adaptive_reading import finish, process
from test_agent_actions import TARGET, create_run
from test_agent_observation import commit_analysis, material
from test_analysis_admission import admitted_run
from test_reading_view import render

from need2code.compat import iso_milliseconds
from need2code.core.models import ResearchPlan
from need2code.research import (
    analysis,
    analysis_budget,
    collection,
    delivery_policy,
    domain_response_repair,
    evaluation,
    evaluation_audit,
    inquiries,
    reads,
    revisions,
)
from need2code.research.identity import bound_hash, stringify
from need2code.research.persistence import ResearchError
from need2code.research.plans import ResearchAutonomy, parse_plan

pytestmark = pytest.mark.django_db
V1, V2 = delivery_policy.ADAPTIVE, delivery_policy.FOCUSED


def test_pre_upgrade_v1_receipts_remain_byte_compatible():
    # These digests were recorded with the previous selector, before adding v2.
    plan = {
        "objective": "Study export reliability",
        "sourceIds": ["manual"],
        "hypotheses": [
            {"id": "h1", "question": "Which export steps fail?", "importance": "core"}
        ],
        "markets": [{"language": "en", "priority": 1}],
    }
    items = [
        {
            "id": str(i),
            "kind": "manual",
            "sourceId": "manual",
            "independentKey": f"editor-{i}",
            "hypothesisIds": ["h1"],
            "language": "en",
            "text": text,
        }
        for i, text in enumerate(
            [
                "The export steps fail after a restart.",
                "Export fails without a source file.",
            ]
        )
    ]
    checkpoints = [
        {"capacity": 3, "outcomes": []},
        {"capacity": 2, "outcomes": [{"roles": [], "claimHash": None}]},
        {"capacity": 1, "outcomes": [{"roles": [], "claimHash": None}]},
    ]
    manifest = analysis_budget.build(plan, items, selection=V1, checkpoints=checkpoints)
    assert manifest["manifestHash"] == (
        "9391595d4a037cd490318c48b8ec74f02c0982122809d072bdf4890c97561898"
    )
    assert [r["bindingHash"] for r in manifest["rounds"]] == [
        "80a2cafe59ba2c669cc3f679a3cc105e04ba232aec11ea1fafff63d5c5d07b3d",
        "a1d9f50e4df085224649a88c74236ac5f5b081ab62641d34429da2a02ca61c3f",
    ]
    analysis_budget.verify(json.loads(stringify(manifest)), plan, items)


def test_focused_profile_cannot_be_added_to_an_older_delivery_contract():
    with pytest.raises(ResearchError, match="INVALID_DELIVERY_POLICY"):
        adaptive_state(
            agent_delivery_policy=delivery_policy.V5_PROTOCOL, agent_reading=V2
        )
    state = adaptive_state(agent_delivery_policy=delivery_policy.V5_PROTOCOL)
    policy = state["deliveryPolicy"]
    policy["config"]["analysisProfile"] = V2
    policy["configHash"] = bound_hash(policy["config"])
    with pytest.raises(ResearchError, match="DELIVERY_POLICY_CHANGED"):
        delivery_policy.enabled(state)


@pytest.mark.parametrize("version,other", [(V1, V2), (V2, V1)])
def test_approved_profile_is_bound_to_collection_and_survives_replan(version, other):
    run, state, plan = create_run()
    state.update(adaptive_state(agent_reading=version))
    row = ResearchPlan.objects.get(runId=run)
    row.data = stringify(
        parse_plan({**plan, "autonomy": ResearchAutonomy().model_dump()})
    )
    row.save(update_fields=["data"])
    inquiries.approve(run, state, row)
    original = inquiries.approved_scope(run, state)["deliveryPolicy"]
    assert original["config"]["analysisProfile"] == version
    work = collection.prepare(run, state, None)
    collection.authorize(run, state, work)
    swapped = {
        **state,
        "deliveryPolicy": adaptive_state(agent_reading=other)["deliveryPolicy"],
    }
    with pytest.raises(ResearchError, match="INQUIRY_APPROVAL_CHANGED"):
        inquiries.approved_scope(run, swapped)
    with pytest.raises(ResearchError, match="DELIVERY_POLICY_CHANGED"):
        collection.authorize(run, swapped, work)

    state["deliveryPolicy"]["closure"] = {"reason": "fixture"}
    analysis_budget.freeze(run, state)
    run.status, run.researchState = "paused", stringify(state)
    run.save()
    revisions.replan(
        run.projectId.userId_id,
        run.projectId_id,
        run.pk,
        {
            "expectedRevision": 1,
            "expectedUpdatedAt": iso_milliseconds(run.updatedAt),
            "idempotencyKey": "replan-with-frozen-reading",
            "research_again": True,
        },
    )
    run.refresh_from_db()
    revised = json.loads(run.researchState)
    assert revised["revision"] == 2
    assert "analysisAdmission" not in revised
    assert not delivery_policy.closure_requested(revised)
    assert delivery_policy.authority(revised) == original


def _reading(version):
    run, state, plan = admitted_run(closed=False)
    state["deliveryPolicy"] = delivery_policy.initial(
        delivery_policy.V6_PROTOCOL, adaptive=True, reading_version=version
    )
    state["deliveryPolicy"]["closure"] = {"reason": "no_ready_source_work"}
    for index, situation in enumerate(["after a crash", "while changing devices"]):
        material(
            run,
            marker=str(index),
            text=f"Some synthetic researchers lose notes. The evidence workflow needs improvement {situation}.",
        )
    manifest = analysis_budget.freeze(run, state)
    assert manifest["selection"] == manifest["profile"] == version
    assert manifest["admittedKeys"] and not manifest["stopReason"]
    return run, state, plan


@pytest.mark.parametrize("version,other", [(V1, V2), (V2, V1)])
def test_valid_manifest_from_the_other_profile_cannot_authorize_work(version, other):
    run, state, plan = _reading(version)
    originals = analysis.originals(run, state)
    prepared = analysis.prepare(run, state, TARGET)
    analysis.authorize(run, state, prepared)
    assert domain_response_repair.enabled(prepared)
    changed = deepcopy(state)
    changed["deliveryPolicy"] = delivery_policy.initial(
        delivery_policy.V6_PROTOCOL, adaptive=True, reading_version=other
    )
    changed["deliveryPolicy"]["closure"] = state["deliveryPolicy"]["closure"]
    with pytest.raises(ResearchError, match="ANALYSIS_ADMISSION_CHANGED"):
        analysis_budget.freeze(run, changed)
    with pytest.raises(ResearchError, match="ANALYSIS_ADMISSION_CHANGED"):
        analysis_budget.admitted(changed, plan, originals[:1])
    with pytest.raises(ResearchError, match="ANALYSIS_ADMISSION_CHANGED"):
        analysis.authorize(run, changed, prepared)
    del changed["analysisAdmission"]
    new = analysis_budget.freeze(run, changed)
    assert (
        new["rounds"][0]["bindingHash"]
        != state["analysisAdmission"]["rounds"][0]["bindingHash"]
    )
    with pytest.raises(ResearchError, match="ANALYSIS_ADMISSION_CHANGED"):
        analysis.authorize(run, changed, prepared)


def _review(run, state, row):
    for phase, citation in (
        (
            "semantic",
            {
                "audienceFit": "match",
                "grounding": "explicit",
                "role": "support",
                "groundedStatement": "Some synthetic researchers lose notes.",
                "limitationNote": None,
            },
        ),
        (
            "fidelity",
            {"decision": "passed_direct_support_match", "witnessIds": ["c0s0"]},
        ),
    ):
        prepared = analysis.prepare(
            run, state, TARGET, selection={"kind": phase, "ref": row.pk}
        )
        analysis.authorize(run, state, prepared)
        commit_analysis(
            run,
            state,
            prepared,
            {
                "citations": [
                    {"citationIndex": 0, "reason": "Original account.", **citation}
                ]
            },
        )


@pytest.mark.parametrize("version", [V1, V2])
def test_replay_checks_claims_stop_boundary_and_resealed_outcomes(version):
    run, state, plan = _reading(version)
    first = deepcopy(state["analysisAdmission"])
    process(run, state, review_now=False)
    delivery_policy.advance(run, state)
    assert state["analysisAdmission"] == first
    for row in analysis.claim_rows(run, state):
        _review(run, state, row)
    with pytest.raises(ResearchError, match="ANALYSIS_INCOMPLETE"):
        evaluation.inputs(run, state)
    source = evaluation.inputs(run, state, reading=True)
    with pytest.raises(ResearchError, match="ANALYSIS_INCOMPLETE"):
        evaluation_audit.derive(source, {})
    delivery_policy.advance(run, state)
    manifest = finish(run, state, empty=True)
    assert manifest["selection"] == version
    key = first["admittedKeys"][0]
    assert analysis_budget.binding(manifest, key) == analysis_budget.binding(first)
    source = json.loads(stringify(evaluation.inputs(run, state)))
    evaluation_audit.verify_claims(source)
    summary = reads.reading_summary(run.pk, state, source["evidence"])
    assert summary["completed_units"] == len(manifest["admittedKeys"])
    steps = deepcopy(manifest["checkpoints"])
    steps[1]["outcomes"][0]["claimHash"] = "0" * 64
    source["analysisAdmission"] = analysis_budget.build(
        plan,
        source["evidence"],
        selection=version,
        checkpoints=steps,
        delivery_contract=manifest["deliveryContract"],
        optional_failure_report=manifest["optionalFailureReport"],
    )
    with pytest.raises(ResearchError, match="ANALYSIS_ADMISSION_CHANGED"):
        evaluation_audit.verify_claims(source)


@pytest.mark.parametrize("language,term", [("zh", "新信息"), ("en", "new information")])
def test_approval_and_progress_explain_only_the_selected_profile(language, term):
    for version in (V1, V2):
        state = adaptive_state(agent_reading=version)
        agent = {"delivery_policy": delivery_policy.public(state)}
        for name in ("approval_scope", "agent_status"):
            page = render(name, agent, language)
            assert (term in page) == (version == V2)
            assert "最多分析" not in page and "Analyze up to" not in page
