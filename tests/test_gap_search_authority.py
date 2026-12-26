"""Exercise follow-up discovery through the same approval and replay boundaries as web runs."""

import json

import pytest
from django.db import transaction
from test_agent_actions import create_run

from need2code.compat import iso_milliseconds
from need2code.core.inquiry_models import ResearchDerivedTask
from need2code.core.models import (
    ResearchGapV3,
    ResearchPlan,
    ResearchTask,
    ResearchUsage,
)
from need2code.research import (
    agent_policy,
    analysis,
    approval,
    capability_eval,
    collection,
    delivery_policy,
    gap_search,
    inquiries,
    revisions,
)
from need2code.research.identity import stringify
from need2code.research.persistence import ResearchError
from need2code.research.plans import ResearchAutonomy, parse_plan

pytestmark = pytest.mark.django_db

MANUAL = "https://docs.archivist.org/guide"
ALTERNATIVE = "Library network export restrictions"


def _approved(
    *,
    enabled=True,
    limit=3,
    pivot=True,
    extra=(),
    search_version=delivery_policy.GAP_SEARCH,
    reading_version=delivery_policy.ADAPTIVE,
    **seed_fields,
):
    run, state, plan = create_run(tasks=False)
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
    state["sourceIds"] = ["web", *(task["sourceId"] for task in extra)]
    state["deliveryPolicy"] = delivery_policy.initial(
        delivery_policy.V6_PROTOCOL,
        adaptive=True,
        replacements=True,
        gap_search=enabled,
        search_version=search_version,
        reading_version=reading_version,
    )
    seed = {
        "id": "export-guide",
        "kind": "discover",
        "sourceId": "web",
        "language": "en",
        "query": "Archivist metadata export limits",
        "hypothesisIds": ["h2"],
        "rationale": "Check metadata formats in the publishing system",
    }
    if enabled and pivot:
        seed["searchPivot"] = {
            "focus": "metadata export",
            "publisher": "Archivist",
            "alternative": ALTERNATIVE,
            "gapKind": "counterevidence",
        }
    seed.update(seed_fields)
    plan = parse_plan(
        {
            **plan,
            "sourceIds": state["sourceIds"],
            "autonomy": ResearchAutonomy(maxDerivedQueries=limit).model_dump(),
            "tasks": [seed, *extra],
        }
    )
    row = ResearchPlan.objects.get(runId=run)
    row.data = stringify(plan)
    with transaction.atomic():
        row.save(update_fields=["data"])
        # create_run already supplies these gap IDs, but leaves kind blank.
        for gap in approval.gaps(plan):
            assert (
                ResearchGapV3.objects.filter(
                    runId=run.pk, revision=1, gapKey=gap["id"]
                ).update(kind=gap["kind"])
                == 1
            )
        inquiries.approve(run, state, row)
        approval.enqueue(run, state, plan["tasks"])
        run.researchState = stringify(state)
        run.save(update_fields=["researchState"])
    return run, state


def _pending(run):
    return ResearchTask.objects.get(runId=run, status="pending")


@pytest.mark.parametrize(
    "version,expected",
    [
        (delivery_policy.LEGACY_GAP_SEARCH, 0),
        (delivery_policy.GAP_SEARCH, 1),
    ],
)
def test_unavailable_detail_in_another_channel_does_not_close_the_web_search(
    monkeypatch, version, expected
):
    from need2code.research import planning

    extra = {
        "id": "unavailable",
        "kind": "extract",
        "sourceId": "zhihu",
        "language": "en",
        "hypothesisIds": ["h2"],
        "rationale": "First person account",
        "url": "https://zhuanlan.zhihu.com/p/1234",
    }
    run, state = _approved(search_version=version, extra=[extra])
    web, other = sorted(
        ResearchTask.objects.filter(runId=run),
        key=lambda t: json.loads(t.spec)["sourceId"],
    )
    _commit(run, state, "empty", task=web)
    monkeypatch.setattr(
        planning,
        "readiness",
        lambda *args: [
            {"sourceId": "zhihu", "discovery": "available", "detail": "needs_login"},
            {"sourceId": "web", "discovery": "available", "detail": "available"},
        ],
    )
    delivery_policy.advance(run, state)
    other.refresh_from_db()
    assert other.attempts == 0 and other.status == "pending"
    assert inquiries.derived_count(run) == expected
    assert delivery_policy.closure_requested(state) == (not expected)
    if expected:
        derived = (
            ResearchTask.objects.filter(runId=run, status="pending")
            .exclude(pk=other.pk)
            .get()
        )
        inquiries.authorize_task(run, state, derived)
        assert json.loads(derived.spec)["sourceId"] == "web"


def _commit(run, state, status, *urls, candidates=None, task=None):
    task = task or _pending(run)
    work = collection.prepare(
        run, state, None, selection={"kind": "collect_page", "ref": task.pk}
    )
    result = {
        "status": status,
        "coverage": {},
        "candidates": candidates
        if candidates is not None
        else [
            {"url": url, "sourceId": "web", "title": "Archivist metadata manual"}
            for url in urls
        ],
    }
    with transaction.atomic():
        collection.authorize(run, state, work)
        collection.commit(run, state, result, work=work)
    task.refresh_from_db()
    return task


def _missing(**options):
    run, state = _approved(**options)
    root = _commit(run, state, "available", MANUAL)
    child = _commit(run, state, "empty")
    return run, state, root, child


def test_v9_pivots_to_another_issuer_and_binds_the_receipt():
    run, state = _approved(
        reading_version=delivery_policy.FOCUSED,
        query="Archivist schedule renewal notices",
        searchPivot={
            "focus": "renewal notices",
            "publisher": "Archivist",
            "alternative": "Archivist renewal settings",
            "gapKind": "alternatives",
        },
    )
    root = _commit(run, state, "available", MANUAL)
    _commit(run, state, "blocked")
    delivery_policy.advance(run, state)
    followup = _pending(run)
    entry = state["deliveryPolicy"]["searchTrail"][0]
    assert entry["approach"] == "explore"
    assert json.loads(followup.spec)["query"] == "renewal notices user manual"
    assert agent_policy.usage(run, state)["model_calls"] == 0
    inquiries.authorize_task(run, state, followup)
    root.result = root.result.replace("metadata", "changed")
    root.save(update_fields=["result"])
    with pytest.raises(ResearchError, match="DERIVED_QUERY_PROOF_CHANGED"):
        inquiries.authorize_task(run, state, followup)


@pytest.mark.parametrize(
    "profile,expected",
    [
        ("adaptive-evidence-v9", "site:docs.reading.org renewal notices"),
        ("adaptive-evidence-v10", "site:docs.reading.org renewal notices"),
        # The approved alternative and the new issuer both name settings.
        (delivery_policy.FOCUSED, "site:docs.reading.org renewal notices settings"),
    ],
)
def test_exploration_can_find_an_unplanned_issuer_but_not_bypass_its_receipt(
    profile, expected
):
    run, state = _approved(
        reading_version=profile,
        query="Archivist schedule renewal notices",
        searchPivot={
            "focus": "renewal notices",
            "publisher": "Archivist",
            "alternative": "Archivist renewal settings",
            "gapKind": "alternatives",
        },
    )
    root = _commit(run, state, "available", MANUAL)
    _commit(run, state, "blocked")
    delivery_policy.advance(run, state)
    discovery = _commit(
        run,
        state,
        "available",
        candidates=[
            {
                "sourceId": "web",
                "url": "https://docs.reading.org/guide/notices",
                "title": "Renewal notices user guide",
                "snippet": "Click settings to configure renewal notices.",
                "language": "en",
                "discoveryMethod": "web_search",
            }
        ],
    )
    _commit(run, state, "empty")
    delivery_policy.advance(run, state)
    trail = state["deliveryPolicy"]["searchTrail"]
    assert [e["approach"] for e in trail] == ["explore", "publisher"]
    assert trail[-1]["root"] == root.pk
    assert discovery.pk in trail[-1]["inputs"]
    task = _pending(run)
    assert json.loads(task.spec)["query"] == expected
    assert inquiries.derived_count(run) == 2
    assert agent_policy.usage(run, state)["model_calls"] == 0
    inquiries.authorize_task(run, state, task)
    discovery.result = discovery.result.replace("reading.org", "elsewhere.org")
    discovery.save(update_fields=["result"])
    with pytest.raises(ResearchError, match="DERIVED_QUERY_PROOF_CHANGED"):
        inquiries.authorize_task(run, state, task)


@pytest.mark.parametrize(
    "version,site",
    [
        (delivery_policy.PRIOR_FOCUSED, "other.org"),
        ("adaptive-evidence-v7", "docs.archivist.org"),
        (delivery_policy.FOCUSED, "docs.archivist.org"),
    ],
)
def test_named_site_priority_is_versioned_and_bound_to_search_receipt(version, site):
    run, state = _approved(reading_version=version, limit=1)
    leads = [
        {
            "sourceId": "web",
            "url": "https://other.org/manual",
            "title": "Metadata export",
        },
        {"sourceId": "web", "url": MANUAL, "title": "Archivist help center"},
    ]
    root = _commit(run, state, "available", candidates=leads)
    for task in list(ResearchTask.objects.filter(runId=run, status="pending")):
        _commit(run, state, "empty", task=task)
    delivery_policy.advance(run, state)
    task = _pending(run)
    assert json.loads(task.spec)["query"] == f"site:{site} metadata export"
    inquiries.authorize_task(run, state, task)
    assert inquiries.derived_count(run) == 1
    assert agent_policy.usage(run, state)["model_calls"] == 0
    root.result = root.result.replace("Archivist help center", "Changed")
    root.save(update_fields=["result"])
    with pytest.raises(ResearchError, match="DERIVED_QUERY_PROOF_CHANGED"):
        inquiries.authorize_task(run, state, task)


@pytest.mark.parametrize(
    "version,expected",
    [
        (
            delivery_policy.PRIOR_FOCUSED,
            "site:developer.other.org export metadata file",
        ),
        ("adaptive-evidence-v7", "site:developer.other.org export metadata file"),
        (delivery_policy.FOCUSED, ALTERNATIVE),
    ],
)
def test_blocked_manual_and_an_unrelated_record_do_not_use_the_site_budget(
    version, expected
):
    run, state = _approved(
        reading_version=version,
        limit=1,
        searchPivot={
            "focus": "export metadata file",
            "publisher": "Archivist",
            "alternative": ALTERNATIVE,
            "gapKind": "counterevidence",
        },
    )
    leads = [
        {"sourceId": "web", "url": MANUAL, "title": "Archivist help center"},
        {
            "sourceId": "web",
            "url": "https://developer.other.org/announcement",
            "title": "Metadata file",
        },
    ]
    _commit(run, state, "available", candidates=leads)
    for task in list(ResearchTask.objects.filter(runId=run, status="pending")):
        status = "blocked" if json.loads(task.spec)["url"] == MANUAL else "empty"
        _commit(run, state, status, task=task)
    delivery_policy.advance(run, state)
    task = _pending(run)
    assert json.loads(task.spec)["query"] == expected
    inquiries.authorize_task(run, state, task)
    assert inquiries.derived_count(run) == 1
    assert agent_policy.usage(run, state)["model_calls"] == 0


def _search_with_terms(*, second_status="empty", **options):
    run, state = _approved(**options)
    leads = [
        (
            "https://www.archivist.org/records/metadata",
            "Archivist metadata export: “Schema mapping”",
            "Metadata export instructions for catalog editors.",
        ),
        (
            "https://catalog.openlibrary.org/records/crosswalk",
            "Metadata export documentation",
            "Select “Schema mapping” before starting the metadata export.",
        ),
        (
            "https://www.archivist.org/billing",
            "Archivist “Billing cycle”",
            "Select “Billing cycle” to change your payment date.",
        ),
    ]
    candidates = [
        {
            "sourceId": "web",
            "url": url,
            "title": title,
            "snippet": snippet,
            "language": "en",
            "discoveryMethod": "web_search",
        }
        for url, title, snippet in leads
    ]
    root = _commit(run, state, "available", candidates=candidates)
    # Response order must not depend on the database's task ordering.
    children = {
        json.loads(task.spec)["url"]: task
        for task in ResearchTask.objects.filter(runId=run, status="pending")
    }
    _commit(run, state, "empty", task=children[leads[0][0]])
    _commit(run, state, second_status, task=children[leads[1][0]])
    snippets = analysis.originals(run, state)
    plan = json.loads(ResearchPlan.objects.get(runId=run).data)
    assert len(snippets) == len(candidates)
    assert all(item["kind"] == "search_snippet" for item in snippets)
    assert not any(
        analysis.eligible(item, plan, hypothesis, plan["markets"][0])
        for item in snippets
        for hypothesis in plan["hypotheses"]
    )
    delivery_policy.advance(run, state)
    return run, state, root


def test_new_terms_are_frozen_as_one_query_without_an_extra_model_call():
    run, state, root = _search_with_terms(limit=1)
    (entry,) = state["deliveryPolicy"]["searchTrail"]
    task = _pending(run)
    assert entry["root"] == root.pk
    assert entry["approach"] == "term"
    assert entry["term"].casefold() == "schema mapping"
    query = json.loads(task.spec)["query"].casefold()
    assert "schema mapping" in query and ("metadata" in query or "export" in query)
    assert "billing" not in query and "before starting" not in query
    work = collection.prepare(run, state, None)
    run.researchState = stringify(state)
    run.save(update_fields=["researchState"])
    run.refresh_from_db()
    resumed = json.loads(run.researchState)
    delivery_policy.advance(run, resumed)
    assert _pending(run).pk == task.pk
    assert _pending(run).attempts == 0
    assert collection.prepare(run, resumed, None) == work
    collection.authorize(run, resumed, work)
    _commit(run, resumed, "empty")
    delivery_policy.advance(run, resumed)
    # The original search also had a deferred third URL. Its replacement
    # read may still run after the single new query has used the allowance.
    if not delivery_policy.closure_requested(resumed):
        assert json.loads(_pending(run).spec)["kind"] == "extract"
        _commit(run, resumed, "empty")
        delivery_policy.advance(run, resumed)
    assert delivery_policy.closure_requested(resumed)
    assert inquiries.derived_count(run) == 1
    assert agent_policy.usage(run, resumed)["model_calls"] == 0
    assert not ResearchUsage.objects.filter(runId=run).exists()


@pytest.mark.parametrize("change", ["term", "snippet"])
def test_frozen_term_is_bound_to_its_exact_search_results(change):
    run, state, root = _search_with_terms()
    work = collection.prepare(run, state, None)
    collection.authorize(run, state, work)
    (entry,) = state["deliveryPolicy"]["searchTrail"]
    assert entry["approach"] == "term"
    if change == "term":
        entry["term"] = "unrelated label"
    else:
        result = json.loads(root.result)
        result["candidates"][1]["snippet"] = "No matching documentation."
        root.result = stringify(result)
        root.save(update_fields=["result"])
    with pytest.raises(ResearchError, match="DERIVED_QUERY_PROOF_CHANGED"):
        collection.authorize(run, state, work)
    assert _pending(run).attempts == 0


@pytest.mark.parametrize("blocked", ["blocked", "needs_login", "rate_limited"])
def test_restricted_result_cannot_corroborate_a_new_term(blocked):
    run, state, _ = _search_with_terms(second_status=blocked)
    query = json.loads(_pending(run).spec)["query"].casefold()
    assert "schema mapping" not in query
    assert "billing" not in query
    assert "openlibrary.org" not in query
    inquiries.authorize_task(run, state, _pending(run))


def test_v1_approval_and_new_revision_retain_the_original_search_scope():
    run, state, _ = _search_with_terms(search_version=delivery_policy.LEGACY_GAP_SEARCH)
    (entry,) = state["deliveryPolicy"]["searchTrail"]
    assert entry["approach"] == "alternative"
    assert json.loads(_pending(run).spec)["query"] == ALTERNATIVE
    inquiries.authorize_task(run, state, _pending(run))
    upgraded = delivery_policy.initial(
        delivery_policy.V6_PROTOCOL, adaptive=True, replacements=True, gap_search=True
    )
    with pytest.raises(ResearchError, match="INQUIRY_APPROVAL_CHANGED"):
        inquiries.approved_scope(run, {**state, "deliveryPolicy": upgraded})

    run.status, run.researchState = "paused", stringify(state)
    run.save()
    revisions.replan(
        run.projectId.userId_id,
        run.projectId_id,
        run.pk,
        {
            "expectedRevision": 1,
            "expectedUpdatedAt": iso_milliseconds(run.updatedAt),
            "idempotencyKey": "replan-legacy-search",
            "research_again": True,
        },
    )
    run.refresh_from_db()
    revised = json.loads(run.researchState)
    assert revised["revision"] == 2
    assert revised["deliveryPolicy"]["config"]["gapSearch"] == "gap-search-v1"
    assert (
        revised["deliveryPolicy"]["configHash"] == state["deliveryPolicy"]["configHash"]
    )
    assert not revised["deliveryPolicy"].get("searchTrail")
    assert inquiries.derived_count(run) == 1


@pytest.mark.parametrize(
    "version,other",
    [("gap-search-v1", "gap-search-v2"), ("gap-search-v2", "gap-search-v1")],
)
@pytest.mark.parametrize("remove_trail", [False, True])
def test_cross_version_proof_cannot_be_replayed_as_an_ordinary_query(
    version, other, remove_trail
):
    run, state, _, _ = _missing(search_version=version)
    delivery_policy.advance(run, state)
    work = collection.prepare(run, state, None)
    collection.authorize(run, state, work)
    proof = ResearchDerivedTask.objects.get(task=_pending(run), kind="query")
    saved = json.loads(proof.data)
    prefix, digest = saved["decision_ref"].split(":", 1)
    assert prefix == version
    saved["decision_ref"] = f"{other}:{digest}"
    proof.data = stringify(saved)
    proof.save(update_fields=["data"])
    if remove_trail:
        del state["deliveryPolicy"]["searchTrail"]
    with pytest.raises(ResearchError, match="DERIVED_QUERY_PROOF_CHANGED"):
        collection.authorize(run, state, work)
    assert _pending(run).attempts == 0


@pytest.mark.django_db(transaction=True)
def test_writing_the_decision_requires_the_dispatch_transaction():
    run, state, _, _ = _missing()
    with pytest.raises(ResearchError, match="INQUIRY_COMMIT_REQUIRES_TRANSACTION"):
        gap_search.pursue(run, state, [], room=2)
    assert not inquiries.derived_count(run)
    assert not state["deliveryPolicy"].get("searchTrail")


def test_approved_query_without_a_pivot_can_still_follow_a_publisher():
    run, state, _, _ = _missing(pivot=False)
    delivery_policy.advance(run, state)
    task = _pending(run)
    spec = json.loads(task.spec)
    assert spec["query"].startswith("site:docs.archivist.org ")
    assert "searchPivot" not in spec
    inquiries.authorize_task(run, state, task)


@pytest.mark.parametrize("size", [2048, 2049])
def test_site_query_must_fit_the_derived_limit_including_its_host(size):
    prefix = "site:docs.archivist.org "
    query = "metadata " + "甲" * (size - len(prefix + "metadata "))
    run, state, _, _ = _missing(pivot=False, query=query)
    delivery_policy.advance(run, state)
    if size == 2048:
        task = _pending(run)
        assert json.loads(task.spec)["query"] == prefix + query
        inquiries.authorize_task(run, state, task)
    else:
        # No other new words available. Do not issue a clipped query.
        assert delivery_policy.closure_requested(state)
        assert not inquiries.derived_count(run)


def test_overlong_site_candidate_does_not_hide_a_shorter_approved_choice():
    focus = "metadata " + "甲" * 2030
    run, state, _, _ = _missing(pivot=False, query=focus + " limits")
    delivery_policy.advance(run, state)
    task = _pending(run)
    assert json.loads(task.spec)["query"] == focus
    inquiries.authorize_task(run, state, task)


@pytest.mark.parametrize("information", ["   ", " " * 2050 + "Original results"])
def test_blank_information_never_creates_an_invalid_derived_query(information):
    run, state, _, _ = _missing(expectedInformation=information)
    delivery_policy.advance(run, state)
    task = _pending(run)
    spec = json.loads(task.spec)
    assert spec["expectedInformation"] == (information.strip() or spec["rationale"])
    inquiries.authorize_task(run, state, task)


def test_advance_binds_gap_and_waits_for_each_new_response_before_freezing():
    run, state = _approved()
    root = _commit(run, state, "available", MANUAL)
    delivery_policy.advance(run, state)
    assert not inquiries.derived_count(run)
    child = _commit(run, state, "empty")
    delivery_policy.advance(run, state)
    first = _pending(run)
    proof = ResearchDerivedTask.objects.get(task=first, kind="query")
    spec = json.loads(first.spec)
    gap = ResearchGapV3.objects.get(
        runId=run.pk, revision=1, hypothesisId="h2", kind="counterevidence"
    )
    assert spec["kind"] == "discover" and spec["sourceId"] == "web"
    assert spec["gapId"] == gap.gapKey
    assert spec["hypothesisIds"] == ["h2"]
    assert spec["gapId"] in json.loads(proof.inquiry.data)["gap_ids"]
    assert spec["query"] == "site:docs.archivist.org metadata export"
    (entry,) = state["deliveryPolicy"]["searchTrail"]
    assert set(entry["inputs"]) == {root.pk, child.pk}
    assert "analysisAdmission" not in state
    assert not delivery_policy.closure_requested(state)
    # A resumed dispatcher sees the pending task. No duplicate task or call.
    state = json.loads(stringify(state))
    delivery_policy.advance(run, state)
    assert _pending(run).pk == first.pk
    _commit(run, state, "empty")
    delivery_policy.advance(run, state)
    second = _pending(run)
    assert json.loads(second.spec)["query"] == ALTERNATIVE
    _commit(run, state, "empty")
    delivery_policy.advance(run, state)
    assert delivery_policy.closure_requested(state)
    assert "analysisAdmission" in state
    assert inquiries.derived_count(run) == 2
    assert not ResearchUsage.objects.filter(runId=run).exists()


def test_second_search_rechecks_the_previous_query_response():
    run, state, _, _ = _missing()
    delivery_policy.advance(run, state)
    first = _commit(run, state, "empty")
    delivery_policy.advance(run, state)
    second = _pending(run)
    inquiries.authorize_task(run, state, second)
    first.result = stringify({"status": "blocked"})
    first.save(update_fields=["result"])
    with pytest.raises(ResearchError, match="DERIVED_QUERY_PROOF_CHANGED"):
        inquiries.authorize_task(run, state, second)


def test_trail_projection_does_not_expose_receipt_or_unavailable_materials():
    run, state, _, _ = _missing()
    delivery_policy.advance(run, state)
    (entry,) = delivery_policy.public(state)["searchTrail"]
    assert entry["query"] == json.loads(_pending(run).spec)["query"]
    assert not {"taskId", "inputs", "root", "receipt"} & entry.keys()
    for denied in ("purged", "contentBlock"):
        assert "searchTrail" not in delivery_policy.public({**state, denied: True})


@pytest.mark.parametrize("change", ["root", "child", "trail", "deleted", "reference"])
def test_collection_replay_rejects_changes_to_the_gap_decision(change):
    run, state, root, child = _missing()
    assert gap_search.pursue(run, state, [], room=3)
    query = _pending(run)
    work = collection.prepare(run, state, None)
    collection.authorize(run, state, work)
    if change in {"root", "child"}:
        row = root if change == "root" else child
        row.result = stringify({**json.loads(row.result), "status": "blocked"})
        row.save(update_fields=["result"])
    elif change == "trail":
        state["deliveryPolicy"]["searchTrail"][0]["reason"] = "altered"
    elif change == "deleted":
        del state["deliveryPolicy"]["searchTrail"]
    else:
        proof = ResearchDerivedTask.objects.get(task=query)
        proof.data = stringify({**json.loads(proof.data), "decision_ref": "unrelated"})
        proof.save(update_fields=["data"])
    with pytest.raises(ResearchError, match="DERIVED_QUERY_PROOF_CHANGED"):
        collection.authorize(run, state, work)
    assert _pending(run).attempts == 0


@pytest.mark.parametrize("blocked", ["blocked", "needs_login", "rate_limited"])
def test_blocked_host_is_excluded_from_both_site_pivots_and_new_extractions(blocked):
    run, state = _approved()
    _commit(run, state, "available", MANUAL)
    _commit(run, state, blocked)
    delivery_policy.advance(run, state)
    assert json.loads(_pending(run).spec)["query"] == ALTERNATIVE
    allowed = "https://library.example.org/exports"
    _commit(
        run,
        state,
        "available",
        MANUAL + "/other",
        "https://help.docs.archivist.org/download",
        allowed,
    )
    child = _pending(run)
    assert json.loads(child.spec)["url"] == allowed
    inquiries.authorize_task(run, state, child)


def test_blocked_discovery_service_cannot_be_retried_with_new_terms():
    run, state = _approved()
    _commit(run, state, "rate_limited")
    delivery_policy.advance(run, state)
    assert delivery_policy.closure_requested(state)
    assert not inquiries.derived_count(run)


def test_old_delivery_does_not_opt_in_or_accept_a_replaced_configuration():
    run, state, _, _ = _missing(enabled=False)
    assert not gap_search.pursue(run, state, [], room=8)
    state["deliveryPolicy"] = delivery_policy.initial(
        delivery_policy.V6_PROTOCOL, adaptive=True, replacements=True, gap_search=True
    )
    with pytest.raises(ResearchError, match="INQUIRY_APPROVAL_CHANGED"):
        gap_search.pursue(run, state, [], room=8)
    assert not inquiries.derived_count(run)


@pytest.mark.parametrize("limit", [0, 1])
def test_first_round_and_fallback_share_the_approved_query_allowance(limit):
    run, state, _, _ = _missing(limit=limit)
    delivery_policy.advance(run, state)
    if limit:
        _commit(run, state, "empty")
        delivery_policy.advance(run, state)
    assert inquiries.derived_count(run) == limit
    assert delivery_policy.closure_requested(state)


@pytest.mark.parametrize(
    "gate", ["source_pages", "actions", "model_calls", "closed_gap", "fixed"]
)
def test_boundaries_do_not_schedule_unusable_searches(gate, monkeypatch):
    run, state, _, _ = _missing()
    limits = state["agentControl"]["limits"]
    if gate == "fixed":
        monkeypatch.setattr(capability_eval, "fixed_corpus", lambda *_: True)
    elif gate == "closed_gap":
        ResearchGapV3.objects.filter(
            runId=run.pk, hypothesisId="h2", kind="counterevidence"
        ).update(status="answered")
    elif gate == "actions":
        state["agentControl"]["actionsUsed"] = (
            limits["actions"] - delivery_policy.reserve(state) - 1
        )
    elif gate == "model_calls":
        limits["model_calls"] = delivery_policy.reserve(state)
    else:
        limits["source_pages"] = 1
    delivery_policy.advance(run, state)
    assert delivery_policy.closure_requested(state)
    assert not inquiries.derived_count(run)
    assert not ResearchTask.objects.filter(runId=run, status="pending").exists()


def test_last_page_before_no_progress_cutoff_is_not_spent_on_discovery(monkeypatch):
    run, state = _approved()
    _commit(run, state, "available", MANUAL)
    delivery_policy.advance(run, state)
    _commit(run, state, "empty")
    usage = delivery_policy.exploration_usage(run, state)
    usage["source_pages"] = delivery_policy.CONFIG["maxSourcesWithoutOriginal"] - 1
    monkeypatch.setattr(delivery_policy, "exploration_usage", lambda *_: usage)
    delivery_policy.advance(run, state)
    assert delivery_policy.closure_requested(state)
    assert not inquiries.derived_count(run)
