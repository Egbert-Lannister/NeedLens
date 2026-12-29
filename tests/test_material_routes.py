"""Cross-scope accounting is metadata. Only scope-local quotes remain evidence."""

import json
from copy import deepcopy

import pytest
from test_adaptive_reading import finish, process
from test_agent_actions import TARGET
from test_gap_evidence_choices import draft_reply, review_reply
from test_investigation_evaluation import commit as compile_evaluation
from test_reading_replay_v2 import _reading, _review

from need2code.core import models
from need2code.research import analysis, delivery_policy, evaluation, material_routes
from need2code.research.identity import bound_hash, stringify
from need2code.research.persistence import ResearchError


def test_markets_and_scopes_remain_distinct_without_exposing_other_materials():
    markets = [{"language": "en", "region": r} for r in ("CA", "NZ")]
    scopes = [{"hypothesisId": h, "market": m} for h in ("h1", "h2") for m in markets]
    project = [
        {"id": str(i), "kind": "manual", "sourceId": "manual", "text": "private field"}
        for i in range(4)
    ]
    external = [
        {"id": "lead", "kind": "search_snippet", "sourceId": "web"},
        {"id": "web", "kind": "article", "sourceId": "web"},
    ]
    units = [
        {
            **s,
            "evidenceId": str(i),
            "key": f"{i}-{j}",
            "admitted": (i < 3 and j == 1) or (i == 3 and j == 2),
            "reason": "covered_facets",
        }
        for i in range(4)
        for j, s in enumerate(scopes)
    ]
    source = {
        "analysisAdmission": {"scopes": scopes, "units": units},
        "evidence": project + external,
        "processedKeys": [u["key"] for u in units if u["admitted"]],
        "claims": [
            {"id": str(i), "data": {"analysisWorkKey": u["key"]}}
            for i, u in enumerate(u for u in units if u["admitted"])
        ],
        "observations": [
            {"ref": "c" + str(i), "claimId": str(i), "statement": "private claim"}
            for i in range(4)
        ],
    }
    first = {"hypothesis": {"id": "h1"}, "market": markets[1]}
    second = {"hypothesis": {"id": "h2"}, "market": markets[0]}
    reviews = {
        "scopes": [
            {
                "scope": first,
                "draft": {
                    "judgments": [{"observationRefs": ["c0", "c1"]}],
                    "omitted": [{"ref": "c2"}],
                },
                "review": {
                    "omissionsAccepted": True,
                    "decisionAccepted": True,
                    "judgments": [{"verdict": "passed"}],
                },
            },
            {
                "scope": second,
                "draft": {"judgments": [{"observationRefs": ["c3"]}], "omitted": []},
            },
        ]
    }
    before = deepcopy([source, reviews])
    view = material_routes.summary(source, reviews, second)
    assert "private" not in stringify(view)
    assert view["currentColumn"] == 3 and view["projectCount"] == 4
    assert view["routes"] == [
        {
            "origin": "project",
            "materials": "m1-m2",
            "statuses": ["skipped", "retained", "skipped", "skipped"],
        },
        {
            "origin": "project",
            "materials": "m3",
            "statuses": ["skipped", "omitted", "skipped", "skipped"],
        },
        {
            "origin": "project",
            "materials": "m4",
            "statuses": ["skipped", "skipped", "assigned", "skipped"],
        },
        {"origin": "external", "materials": "m5", "statuses": ["not_eligible"] * 4},
    ]
    assert before == [source, reviews]
    assert material_routes.rows(source)[0]["scopes"][1]["status"] == "available"
    reviews["scopes"][0]["review"]["omissionsAccepted"] = False
    rejected = material_routes.rows(source, reviews)[0]["scopes"][1]
    assert rejected["status"] == "rejected" and rejected["retained"] == 0
    source["observations"] = []
    source["claims"].pop()
    source["processedKeys"].remove("0-1")
    rows = material_routes.rows(source)
    assert rows[0]["scopes"][1]["status"] == "pending"
    assert rows[1]["scopes"][1]["status"] == "unverified"
    assert rows[3]["scopes"][2]["status"] == "no_claim"


@pytest.mark.django_db
@pytest.mark.parametrize(
    "profile",
    [
        "adaptive-evidence-v5",
        "adaptive-evidence-v6",
        "adaptive-evidence-v7",
        "adaptive-evidence-v8",
        "adaptive-evidence-v9",
        "adaptive-evidence-v10",
        "adaptive-evidence-v11",
        "adaptive-evidence-v12",
        "adaptive-evidence-v13",
        "adaptive-evidence-v14",
        "adaptive-evidence-v15",
        "adaptive-evidence-v16",
        "adaptive-evidence-v17",
        "adaptive-evidence-v18",
        "adaptive-evidence-v19",
        "adaptive-evidence-v20",
        "adaptive-evidence-v21",
        "adaptive-evidence-v22",
        "adaptive-evidence-v23",
    ],
)
def test_draft_and_review_replay_bind_routes_without_granting_new_evidence(profile):
    run, state, plan = _reading(profile)
    first = analysis.prepare(run, state, TARGET)
    analysis.authorize(run, state, first)
    assert first["context"]["analysisAdmission"]["profile"] == profile
    system = first["request"]["messages"][0]["content"]
    requirement = (
        "the shortest complete set of unique refs"
        if profile in delivery_policy.FLOW_VERSIONS
        else "the shortest complete set of refs"
    )
    assert (requirement in system) == (profile in delivery_policy.CHAIN_VERSIONS)
    process(run, state, review_now=False)
    for row in analysis.claim_rows(run, state):
        _review(run, state, row)
    delivery_policy.advance(run, state)
    finish(run, state, empty=True)
    run.currentStage = "evaluating"
    routed = profile in {
        "adaptive-evidence-v6",
        "adaptive-evidence-v7",
        "adaptive-evidence-v8",
        "adaptive-evidence-v9",
        "adaptive-evidence-v10",
        "adaptive-evidence-v11",
        "adaptive-evidence-v12",
        "adaptive-evidence-v13",
        "adaptive-evidence-v14",
        "adaptive-evidence-v15",
        "adaptive-evidence-v16",
        "adaptive-evidence-v17",
        "adaptive-evidence-v18",
        "adaptive-evidence-v19",
        "adaptive-evidence-v20",
        "adaptive-evidence-v21",
        "adaptive-evidence-v22",
        "adaptive-evidence-v23",
    }
    while True:
        work = evaluation.prepare(run, state, TARGET)
        evaluation.authorize(run, state, work)
        context = work["context"]
        if context["phase"] == "compile":
            break
        wire = json.loads(work["request"]["messages"][1]["content"])
        assert ("materialRoutes" in wire) == routed
        assert ("materialRoutes" in work["request"]["messages"][0]["content"]) == routed
        if routed:
            assert wire["materialRoutes"] == context["materialRoutes"]
            assert all(
                row["materialKey"].startswith("m") for row in wire["evidence"].values()
            )
            bad = deepcopy(work)
            bad["context"]["materialRoutes"]["projectCount"] += 1
            with pytest.raises(ResearchError, match="EVALUATION_INPUT_CHANGED"):
                evaluation.authorize(run, state, bad)
        if context["phase"] == "draft":
            reply = draft_reply(wire["evidence"])
            bad = deepcopy(reply)
            bad["evidenceUse"]["m1"] = {"gaps": ["audience"], "reason": "Wrong key"}
            with pytest.raises(ResearchError, match="INVALID_EVALUATION_OUTPUT"):
                evaluation.validate(stringify(bad), context)
        else:
            reply = review_reply()
        value = evaluation.validate(stringify(reply), context)
        step = models.AgentStep.objects.create(
            runId=run,
            sequence=models.AgentStep.objects.filter(runId=run).count() + 1,
            stage="evaluating",
            tool="fixture-evaluation",
            input=stringify(work),
        )
        state["foregroundWork"] = {"stepId": step.pk}
        evaluation.commit(run, state, value)
        state.pop("foregroundWork")
    result = json.loads(compile_evaluation(run, state, work).data)
    source = result["inputSnapshot"]
    assert ("materialRoutesHash" in result) == routed
    evaluation.verify(
        result, plan, source["evidence"], expected_admission=state["analysisAdmission"]
    )
    if routed:
        assert result["materialRoutesHash"] == bound_hash(
            material_routes.rows(source, result["reviews"])
        )
        result["materialRoutesHash"] = "a" * 64
        result["compileHash"] = bound_hash(
            {k: v for k, v in result.items() if k != "compileHash"}
        )
        with pytest.raises(ResearchError, match="EVALUATION_DERIVATION_CHANGED"):
            evaluation.verify(result, plan, source["evidence"])
