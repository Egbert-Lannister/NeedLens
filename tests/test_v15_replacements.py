"""Unopened original records remain attached to the discovery that returned them."""

import json

import pytest
from test_gap_search_authority import _approved, _commit, _pending

from need2code.core.inquiry_models import ResearchDerivedTask
from need2code.core.models import ResearchGapV3, ResearchTask
from need2code.research import (
    agent_policy,
    delivery_policy,
    gap_search,
    inquiries,
    primary_leads,
    replacement_reads,
)
from need2code.research.persistence import ResearchError

pytestmark = pytest.mark.django_db


def _lead(path, title, snippet=""):
    return {
        "sourceId": "web",
        "url": "https://" + path,
        "title": title,
        "snippet": snippet,
        "language": "en",
        "discoveryMethod": "web_search",
    }


MANUAL = _lead("docs.archivist.org/manual", "Archivist renewal notices manual")
PEER = _lead(
    "blog.readers.org/kb/19", "Renewal options", "Click renewal to change its settings."
)
DISCUSSION = _lead(
    "users.org/posts/26", "Renewal notices", "Tips for sending renewal notices."
)
AD = _lead("help.sales.org/guide", "Renewal notices", "Sponsored. Click to buy now.")
SIBLING = _lead(
    "support.archivist.org/guide", "Renewal settings", "Click renewal to enable it."
)


def _start(*leads, profile=delivery_policy.FOCUSED):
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
    root = _commit(run, state, "available", candidates=list(leads))
    return run, state, root


def _original(candidate):
    return {
        "sourceId": "web",
        "kind": "article",
        "language": "en",
        "url": candidate["url"],
        "text": "To change renewal settings, click Configure on the notices screen.",
        "hypothesisIds": ["h2"],
    }


def test_peer_is_read_before_new_search_without_spending_a_model_call():
    run, state, root = _start(MANUAL, AD, SIBLING, DISCUSSION, PEER)
    primary = _commit(run, state, "blocked")
    assert json.loads(primary.spec)["url"] == MANUAL["url"]
    assert not replacement_reads.replenish(run, state, [], 0, primary_only=True)
    delivery_policy.advance(run, state)
    alternate = _pending(run)
    assert json.loads(alternate.spec)["url"] == PEER["url"]
    assert json.loads(alternate.spec)["id"].endswith(":original:4")
    assert not inquiries.derived_count(run)
    assert agent_policy.usage(run, state)["model_calls"] == 0
    proof = ResearchDerivedTask.objects.get(task=alternate)
    assert json.loads(proof.data)["parentTaskId"] == root.pk
    inquiries.authorize_task(run, state, alternate)
    _commit(run, state, "available")
    assert not replacement_reads.replenish(run, state, [_original(PEER)], room=1)


def test_new_issuers_share_the_existing_replacement_limit_and_preserve_retry_state():
    peers = [PEER] + [
        {**PEER, "url": f"https://docs.{issuer}.org/kb/27"}
        for issuer in ("library", "campus")
    ]
    run, state, _ = _start(MANUAL, *peers)
    first = _pending(run)
    first.attempts = 1
    first.save(update_fields=["attempts"])
    assert not replacement_reads.replenish(run, state, [], 3, primary_only=True)
    first.refresh_from_db()
    assert first.status == "pending" and first.attempts == 1
    _commit(run, state, "blocked")
    for peer in peers[:2]:
        assert replacement_reads.replenish(run, state, [], 3, primary_only=True)
        task = _pending(run)
        assert json.loads(task.spec)["url"] == peer["url"]
        inquiries.authorize_task(run, state, task)
        _commit(run, state, "empty")
    assert not replacement_reads.replenish(run, state, [], 3, primary_only=True)
    assert len(state["deliveryPolicy"]["replacementKeys"]) == 2


def _failed_site():
    site = _lead("docs.archivist.org/", "Archivist help center")
    run, state, root = _start(DISCUSSION, AD, site, PEER)
    child = _commit(run, state, "available")
    assert json.loads(child.spec)["url"] == DISCUSSION["url"]
    assert gap_search.pursue(run, state, [], room=2)
    branch = _commit(run, state, "available", candidates=[MANUAL])
    assert json.loads(branch.spec)["query"].startswith("site:docs.archivist.org ")
    _commit(run, state, "needs_login")
    return run, state, root, branch


def test_a_third_party_article_does_not_retire_the_peer_after_a_failed_site_search():
    run, state, root, _ = _failed_site()
    originals = [_original(DISCUSSION)]
    assert replacement_reads.replenish(run, state, originals, 1, primary_only=True)
    pending = _pending(run)
    assert json.loads(pending.spec)["url"] == PEER["url"]
    proof = ResearchDerivedTask.objects.get(task=pending)
    assert json.loads(proof.data)["parentTaskId"] == root.pk
    inquiries.authorize_task(run, state, pending)
    assert not replacement_reads.replenish(run, state, originals, 1, primary_only=True)


@pytest.mark.parametrize("change", ["root", "branch", "trail"])
def test_tampered_receipts_cannot_trigger_another_read(change):
    run, state, root, branch = _failed_site()
    if change == "trail":
        state["deliveryPolicy"]["searchTrail"][0]["reason"] = "changed"
    else:
        task = root if change == "root" else branch
        task.result = task.result.replace("archivist.org", "changed.org")
        task.save(update_fields=["result"])
    with pytest.raises(ResearchError, match="DERIVED_QUERY_PROOF_CHANGED"):
        replacement_reads.replenish(
            run, state, [_original(DISCUSSION)], 1, primary_only=True
        )
    assert not ResearchTask.objects.filter(runId=run, status="pending").exists()


@pytest.mark.parametrize("case", ["closed", "legacy", "success", "no_peer"])
def test_no_extra_reads_for_closed_gaps_legacy_runs_or_weak_candidates(case):
    profile = "adaptive-evidence-v14" if case == "legacy" else delivery_policy.FOCUSED
    run, state, _ = _start(
        MANUAL, AD, SIBLING, DISCUSSION if case == "no_peer" else PEER, profile=profile
    )
    _commit(run, state, "available" if case == "success" else "empty")
    if case == "closed":
        ResearchGapV3.objects.filter(runId=run.pk, kind="alternatives").update(
            status="answered"
        )
    originals = [_original(MANUAL)] if case == "success" else []
    assert not replacement_reads.replenish(run, state, originals, 1, primary_only=True)
    if case != "legacy":
        assert not replacement_reads.replenish(run, state, originals, 1)


def test_a_compound_term_needs_a_local_action_and_a_document_path():
    facets = ["批量退回", "逾期图书", "通知"]
    snippet = "请点击逾期图书按钮，选择需要归档的记录。"
    row = _lead("campus.org/official/training/1", "逾期图书归档", snippet)
    assert primary_leads.replacement_rank(row, facets) == 1
    for other in [
        {**row, "url": "https://campus.org/posts/1"},
        {**row, "url": "https://campus.org/official/login"},
        {**row, "url": "https://127.0.0.1/official/1"},
        {**row, "snippet": "逾期图书。"},
        {**row, "snippet": "点击查看。" + "其他内容" * 80 + "逾期图书。"},
        {**row, "snippet": "点击确定逾期期限。当期图册和图书分类。"},
    ]:
        assert not primary_leads.replacement_rank(other, facets)


@pytest.mark.parametrize(
    "query,intent,gap_kind",
    [
        ("Renewal notices user reviews", "context", "alternatives"),
        ("Renewal notices dataset", "context", "alternatives"),
        ("Renewal notices", "challenge", "counterevidence"),
        ("Renewal notices", "support", "alternatives"),
    ],
)
def test_manual_recovery_never_substitutes_for_empirical_evidence(
    query, intent, gap_kind
):
    assert not primary_leads.replacement_facets(
        {
            "query": query,
            "intent": intent,
            "searchPivot": {"focus": "renewal notices", "gapKind": gap_kind},
        }
    )
