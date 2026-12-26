"""Follow only attested, independently scoped records within the approved budget."""

import json

import pytest
from test_gap_search_authority import _approved, _commit, _pending

from need2code.research import delivery_policy, gap_search, inquiries, primary_leads
from need2code.research.persistence import ResearchError


def _lead(host, title, snippet=""):
    return {
        "sourceId": "web",
        "url": f"https://{host}/guide",
        "title": title,
        "snippet": snippet,
        "language": "en",
        "discoveryMethod": "web_search",
    }


def _scope():
    return {
        "query": "library renewal notices settings",
        "searchPivot": {
            "focus": "renewal notices",
            "publisher": "",
            "alternative": "library renewal notifications",
            "gapKind": "alternatives",
        },
    }


def _order(leads, **params):
    specs = [{"url": row["url"]} for row in leads]
    return primary_leads.by_record({**_scope(), **params}, specs, {"candidates": leads})


def test_two_new_record_owners_are_preferred_to_unrelated_search_hits():
    generic = _lead("docs.sports.org", "Competition notices")
    first = _lead("docs.books.org", "Renewal notices manual")
    other = _lead("help.readers.org", "Renewal notices", "Click to configure.")
    ordered, additional = _order([generic, first, other])
    assert {s["url"] for s in ordered[:2]} == additional == {first["url"], other["url"]}
    assert ordered[-1]["url"] == generic["url"]
    assert _order([generic, first], intent="challenge")[1] is None
    assert _order([generic, first], query="renewal impact study")[1] is None


@pytest.mark.django_db
def test_weak_lead_is_deferred_without_deleting_the_source_receipt():
    run, state = _approved(reading_version=delivery_policy.FOCUSED, **_scope())
    weak = _lead("forum.weak.org", "General announcements")
    good = _lead("help.library.org", "Renewal notices manual")
    root = _commit(run, state, "available", candidates=[weak, good])
    first = _pending(run)
    assert json.loads(first.spec)["url"] == good["url"]
    assert json.loads(root.result)["candidates"][0]["url"] == weak["url"]
    assert any(
        p["reason"] == "weak_additional_lead" and p["spec"]["url"] == weak["url"]
        for p in state["deliveryPolicy"]["deferredProposals"]
    )
    inquiries.authorize_task(run, state, first)


@pytest.mark.django_db
def test_issuer_found_on_third_hop_needs_a_new_domain_and_a_bound_receipt():
    run, state = _approved(reading_version=delivery_policy.FOCUSED, **_scope())
    _commit(run, state, "empty")
    delivery_policy.advance(run, state)
    for host in ("docs.books.org", "docs.readers.org"):
        parent = _commit(
            run,
            state,
            "available",
            candidates=[
                _lead(
                    host,
                    "Renewal notices user guide",
                    "Click to configure renewal notices.",
                )
            ],
        )
        _commit(run, state, "empty")
        delivery_policy.advance(run, state)
        latest = state["deliveryPolicy"]["searchTrail"][-1]
        assert latest["query"].startswith("site:" + host + " ")
        assert latest["approach"] == "publisher"
        assert parent.pk in latest["inputs"]
    assert inquiries.derived_count(run) == 3
    last = _pending(run)
    inquiries.authorize_task(run, state, last)
    _commit(run, state, "empty")
    delivery_policy.advance(run, state)
    assert inquiries.derived_count(run) == 3
    parent.result = parent.result.replace("readers.org", "different.org")
    parent.save(update_fields=["result"])
    with pytest.raises(ResearchError, match="DERIVED_QUERY_PROOF_CHANGED"):
        inquiries.authorize_task(run, state, last)


def test_repeated_site_or_a_generic_subset_does_not_extend_the_branch():
    used = ["site:docs.abc.org library export", "library export logs manual"]
    assert not gap_search._new_record(
        "publisher", "site:docs.abc.org archive", "", used
    )
    assert not gap_search._new_record("explore", "export manual", "", used)
    assert gap_search._new_record("explore", "export email settings", "", used)
