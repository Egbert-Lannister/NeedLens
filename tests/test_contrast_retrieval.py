"""Budget, provenance and replay constraints for opt-in contrast retrieval."""

import json
from copy import deepcopy
from pathlib import Path
from types import SimpleNamespace

import pytest
from django.db import transaction
from test_agent_actions import create_run
from test_analysis_admission import TARGET, admitted_run
from test_evidence_needs import plan_for
from test_gap_search_authority import _approved, _commit, _pending

from need2code.compat import utf16_length
from need2code.core.models import ResearchGapV3, ResearchPlan, ResearchTask
from need2code.research import (
    adaptive_reading,
    agent_policy,
    analysis,
    analysis_budget,
    approval,
    benchmark,
    contrast_search,
    delivery_policy,
    evidence,
    gap_search,
    inquiries,
    plans,
    thread_contrast,
)
from need2code.research.identity import stringify
from need2code.research.persistence import ResearchError
from need2code.sources.language import annotate


def web():
    plan = plan_for()
    task = {
        "id": "q",
        "kind": "discover",
        "sourceId": "web",
        "language": "en",
        "query": "warehouse shipping records",
        "rationale": "Inspect other causes",
        "hypothesisIds": ["h"],
        "intent": "context",
        "searchPivot": {
            "gapKind": "alternatives",
            "focus": "warehouse shipping",
            "alternative": "warehouse shipping denominator",
            "publisher": "",
            "target": "outcome",
        },
    }
    return plans.parse_plan({**plan, "tasks": [task]})


def test_approved_targets_are_separate_from_search_family():
    plan = web()
    task = plan["tasks"][0]
    with pytest.raises(ValueError):
        plans.SearchPivot.model_validate(task["searchPivot"])
    with pytest.raises(ResearchError):
        approval.check_need_contract(
            plan, {"deliveryPolicy": delivery_policy.initial()}
        )
    policy = delivery_policy.initial(
        delivery_policy.V6_PROTOCOL,
        adaptive=True,
        replacements=True,
        gap_search=True,
        reading_version=delivery_policy.FOCUSED,
    )
    approval.check_need_contract(plan, {"deliveryPolicy": policy})
    for name in ("outcome", "comparison", "confounding", "challenge_test"):
        task["searchPivot"]["target"] = name
        task["intent"] = "challenge" if name == "challenge_test" else "context"
        assert plans.parse_plan(plan) == plan
        gaps = [
            SimpleNamespace(
                gapKey=g["id"],
                hypothesisId="h",
                kind=g["kind"],
                region="",
                language="en",
            )
            for g in approval.gaps(plan)
        ]
        q = {g.gapKey: "q" for g in gaps}
        gap = gap_search._gap(task, q, gaps, plan)[0]
        assert gap.kind == name
        assert gap_search._gap({**task, "gapId": "missing"}, q, gaps, plan) is None
        del q[gap.gapKey]
        assert gap_search._gap(task, q, gaps, plan) is None
    for pivot in ("payment_behavior", "applicability", "confounding", "fake"):
        task["searchPivot"]["target"] = pivot
        with pytest.raises(ResearchError, match="INVALID_PLAN"):
            plans.parse_plan(plan)
    task["intent"] = "context"
    task["searchPivot"]["target"] = "outcome"
    plan["tasks"].append(deepcopy(task))
    plan["tasks"][1]["searchPivot"].pop("target")
    with pytest.raises(ResearchError, match="INVALID_PLAN"):
        plans.parse_plan(plan)


def test_compatible_challenges_only_and_fallback_is_bounded():
    from need2code.research.evidence_needs import search_kind

    for pivot in ("pain_intensity", "alternatives", "counterevidence"):
        assert (
            search_kind({"evidenceProfile": "effect-v1"}, pivot, True)
            == "challenge_test"
        )
        assert search_kind({}, pivot, True) == pivot
    assert (
        search_kind({"evidenceProfile": "effect-v1"}, "payment_behavior", True) is None
    )
    assert (
        gap_search._intent(
            {"intent": "support"}, SimpleNamespace(kind="challenge_test")
        )
        == "challenge"
    )
    seed = web()["tasks"][0]["searchPivot"]
    first = ("scene", "warehouse shipping exceptions and records", "")
    alt = ("alternative", seed["alternative"], "")
    base = [first, alt]
    assert list(contrast_search.prefer_alternative(seed, iter(base))) == [alt, first]
    for prior in (
        ("site", first[1], ""),
        ("term", first[1], "label"),
        ("scene", "warehouse shipping", ""),
    ):
        assert list(contrast_search.prefer_alternative(seed, iter([prior, alt]))) == [
            prior,
            alt,
        ]


def page():
    texts = [
        "warehouse shipping guide",
        "warehouse shipping introduction",
        "warehouse shipping denominator and reporting interval",
    ]
    return [
        {
            "url": f"https://{domain}.org/page",
            "sourceId": "web",
            "title": "Shipping",
            "snippet": text,
        }
        for domain, text in zip(("first", "second", "third"), texts, strict=True)
    ]


def test_complement_is_local_and_keeps_alternatives():
    seed = web()["tasks"][0]
    candidates = page()

    def rank():
        return contrast_search.complement(seed, candidates, candidates)

    assert rank() == [candidates[0], candidates[2], candidates[1]]
    candidates[2]["snippet"] = (
        "warehouse shipping\nAnother subject uses this denominator"
    )
    assert rank() is candidates
    candidates = page()
    candidates[2]["url"] = "https://docs.first.org/record"
    assert rank() is candidates
    candidates = page()
    for text in (
        "Unrelated title\nSystem mismatch and delays",
        "同步中断，报表有差额",
        "warehouse shipping denominator",
    ):
        candidates[1]["snippet"] = text
        assert rank() is candidates
    candidates = page()
    seed["searchPivot"].pop("target")
    assert rank() is candidates


@pytest.mark.django_db
def test_pair_admission_never_adds_a_weak_or_third_lead():
    run, state = _approved(reading_version=delivery_policy.FOCUSED)
    seed = web()["tasks"][0]
    candidates = page()
    specs = [{**seed, "kind": "extract", "url": c["url"]} for c in candidates]

    def take(strong):
        return delivery_policy.admit_followups(
            run, state, specs, complementary=strong, contrast=(seed, candidates)
        )

    assert take(set()) == specs[:1]
    assert take({specs[1]["url"]}) == specs[:2]
    assert take(None) == [specs[0], specs[2]]
    state["deliveryPolicy"]["closure"] = {"reason": "no_ready_source_work"}
    assert take(None) == []


@pytest.mark.django_db
def test_actual_authorized_discovery_keeps_the_parent_proof_and_challenge():
    run, state, _ = create_run(tasks=False)
    state.update(
        agent_policy.initial_state(
            {
                "orchestration_mode": "agent",
                "agent_runtime": "tools",
                "agent_research": True,
                "agent_dispatch": agent_policy.APPROVED_FIRST,
            }
        )
    )
    state["sourceIds"] = ["web"]
    state["deliveryPolicy"] = delivery_policy.initial(
        delivery_policy.V6_PROTOCOL,
        adaptive=True,
        replacements=True,
        gap_search=True,
        reading_version=delivery_policy.FOCUSED,
    )
    plan = web()
    plan["autonomy"] = plans.ResearchAutonomy(maxDerivedQueries=1).model_dump()
    plan["tasks"][0]["intent"] = "challenge"
    plan["tasks"][0]["searchPivot"].update(
        target="challenge_test", gapKind="counterevidence"
    )
    plan = plans.parse_plan(plan)
    approval.check_need_contract(plan, state)
    row = ResearchPlan.objects.get(runId=run)
    row.data = stringify(plan)
    with transaction.atomic():
        row.save(update_fields=["data"])
        keys = {}
        for gap in approval.gaps(plan):
            keys[gap["kind"]] = gap["id"]
            ResearchGapV3.objects.create(
                runId=run.pk,
                revision=1,
                gapKey=gap["id"],
                hypothesisId="h",
                kind=gap["kind"],
                language="en",
                data=stringify(gap),
            )
        inquiries.approve(run, state, row)
        approval.enqueue(run, state, plan["tasks"])
        run.researchState = stringify(state)
        run.save(update_fields=["researchState"])
    rows = [{**r, "discoveryMethod": "search", "language": "en"} for r in page()]
    root = _commit(run, state, "available", candidates=rows)
    children = list(ResearchTask.objects.filter(runId=run, status="pending"))
    assert {json.loads(t.spec)["url"] for t in children} == {
        rows[0]["url"],
        rows[2]["url"],
    }
    for child in children:
        inquiries.authorize_task(run, state, child)
        _commit(run, state, "empty", task=child)
    delivery_policy.advance(run, state)
    followup = _pending(run)
    spec = json.loads(followup.spec)
    assert spec["intent"] == "challenge" and spec["gapId"] == keys["challenge_test"]
    assert agent_policy.usage(run, state)["model_calls"] == 0
    inquiries.authorize_task(run, state, followup)
    root.result = root.result.replace("denominator", "modified")
    root.save(update_fields=["result"])
    for task in [*children, followup]:
        with pytest.raises(ResearchError, match="DERIVED_QUERY_PROOF_CHANGED"):
            inquiries.authorize_task(run, state, task)


def replies():
    q = "Is there a viable indie business in web analytics given current pricing?"
    h = {
        "id": "h",
        "importance": "core",
        "requiresDirectFeedback": False,
        "question": q,
        "readingStrategy": "thread-contrast-v1",
    }
    p = {
        "hypotheses": [h],
        "objective": q,
        "markets": [{"language": "en", "priority": 1}],
        "sourceIds": ["hackernews"],
        "tasks": [],
        "targetUsers": "Operators",
        "assumptions": [],
    }
    docs = []
    for i, body in enumerate(
        (
            "Web analytics is an indie business. A business can be viable for developers. "
            * 3,
            "I am a paying customer.",
            "I switched to a free plan.",
        )
    ):
        docs.append(
            {
                "id": str(i),
                "sourceId": "hackernews",
                "kind": "discussion",
                "language": "en",
                "hypothesisIds": ["h"],
                "text": body,
                "parentId": "99",
                "externalId": str(i),
                "author": str(i),
                "independentKey": "thread:99",
                "canonicalUrl": "https://news.ycombinator.com/item?id=99",
                "url": f"https://news.ycombinator.com/item?id={i}",
                "metadata": {},
            }
        )
    return p, docs


def choose(p, docs, after=False):
    units = list(analysis.all_works(p, docs))
    steps = [{"capacity": 1, "outcomes": []}]
    if after:
        steps.append({"capacity": 1, "outcomes": [{"roles": [], "claimHash": None}]})
    keys, reasons, _ = adaptive_reading.select(
        p,
        docs,
        units,
        steps,
        delivery_policy.V6_PROTOCOL,
        None,
        selection=delivery_policy.FOCUSED,
    )
    return [(w["evidenceId"], reasons[w["key"]]) for w in units if w["key"] in keys]


def test_thread_selection_replays_only_an_authorized_reply():
    plan, docs = replies()
    assert choose(plan, docs) == [("1", "thread_contrast")]
    assert choose(plan, docs, after=True) == [("1", "thread_contrast")]
    del plan["hypotheses"][0]["readingStrategy"]
    assert choose(plan, docs)[0][0] == "0"


@pytest.mark.parametrize(
    "change",
    [
        {"language": "zh"},
        {"author": "2"},
        {"parentId": "other"},
        {"canonicalUrl": "https://news.ycombinator.com/item?id=98"},
        {"text": "If I am a paying customer, can I cancel?"},
        {"text": "He said ‘I am a paying customer’."},
        {"text": "> I am a paying customer."},
        {"metadata": {"languageVerified": False}},
        {"hypothesisIds": ["other"]},
    ],
)
def test_unrelated_ineligible_or_quoted_replies_do_not_replace(change):
    p, docs = replies()
    docs[1].update(change)
    assert choose(p, docs)[0][0] == "0"


def test_payment_does_not_establish_exit_or_license_more_context():
    assert thread_contrast._signal("I switched from the free plan to premium.") is None
    p, docs = replies()
    docs[1]["text"] += " such long terms" * 40
    assert choose(p, docs) == [("2", "thread_contrast")]
    p, docs = replies()
    p["tasks"] = [
        {
            "intent": "context",
            "language": "en",
            "sourceId": "hackernews",
            "hypothesisIds": ["h"],
            "expectedInformation": "paying customer " + "explanation " * 120,
        }
    ]
    assert choose(p, docs) == [("2", "thread_contrast")]


@pytest.mark.django_db
def test_archived_replies_reach_the_actual_request_with_their_own_source():
    # Development fixture. A prepared request has no extraction or verdict.
    suite = (
        Path(__file__).resolve().parents[1]
        / "benchmarks/research-pilot-model-reviewed-v1"
    )
    case = next(
        c for c in benchmark.load_suite(suite) if c.id == "self-hosted-analytics"
    )
    page = benchmark.FrozenCorpus(case).discover(
        "hackernews", {"query": case.question.objective, "language": "en"}, None
    )["candidates"]
    docs = {d.url: d for d in case.documents}
    run, state, _ = admitted_run(closed=False)
    plan, _ = replies()
    h = plan["hypotheses"][0]
    plan["objective"] = h["question"] = case.question.objective
    originals = {}
    for lead in page[:3]:
        for item in docs[lead["url"]].evidence:
            if item.role == "original":
                material = annotate(item.raw)
                key = evidence.store(run, 1, [material], [h["id"]])[0]
                originals[key] = item

    def prepare(opt_in):
        if opt_in:
            h["readingStrategy"] = "thread-contrast-v1"
        else:
            h.pop("readingStrategy", None)
        state.pop("analysisAdmission", None)
        state["deliveryPolicy"] = delivery_policy.initial(
            delivery_policy.V6_PROTOCOL,
            adaptive=True,
            reading_version=delivery_policy.FOCUSED,
        )
        state["deliveryPolicy"]["closure"] = {"reason": "no_ready_source_work"}
        approval.check_need_contract(plans.parse_plan(plan), state)
        ResearchPlan.objects.filter(runId=run).update(data=stringify(plan))
        analysis_budget.freeze(run, state)
        (key,) = state["analysisAdmission"]["admittedKeys"]
        work = analysis.prepare(
            run, state, TARGET, selection={"kind": "analyze", "ref": key}
        )
        analysis.authorize(run, state, work)
        source = work["context"]["material"]
        item = originals[source["id"]]
        assert source["author"] == item.raw["author"]
        passages = work["context"]["work"]["passages"]
        assert all(p["evidenceId"] == source["id"] for p in passages)
        assert "".join(p["quote"] for p in passages) == item.body
        messages = stringify(work["request"]["messages"])
        assert "thread-contrast-v1" not in messages
        return item.id, source["independentKey"], messages

    old, left, first = prepare(False)
    new, right, second = prepare(True)
    assert (old, new) == ("d005:0", "d005:7")
    assert left == right
    assert len(second.encode()) <= len(first.encode())
    assert utf16_length(second) <= utf16_length(first)
    assert agent_policy.usage(run, state)["model_calls"] == 0
