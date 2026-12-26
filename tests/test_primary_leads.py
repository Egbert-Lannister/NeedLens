"""Prioritize unopened primary records without changing the discovery receipt."""

from copy import deepcopy

import pytest

from need2code.research import primary_leads


def _leads():
    return [
        ("forum.org/posts/tips", "Library renewal notices", "Click for renewal tips."),
        ("help.archive.org/v1", "Renewal notices", "Enable renewal notices."),
        ("help.archive.org/v2", "Renewal notices", "Click notices to edit renewal."),
        ("docs.library.org/notify", "Library renewal", "Renewal notices manual"),
        ("docs.seller.org", "Library notices", "Renewal notices. Buy now."),
        ("docs.other.org/renewal", "Renewal", "Click renewal to review the policy."),
    ]


def _window():
    leads = [
        {"sourceId": "web", "url": "https://" + path, "title": title, "snippet": text}
        for path, title, text in _leads()
    ]
    specs = [{"url": c["url"], "id": i} for i, c in enumerate(leads)]
    return specs, {"candidates": leads}


def test_new_issuer_must_match_more_than_a_topic_and_keep_original_url():
    specs, result = _window()
    original = deepcopy((specs, result))
    ordered = primary_leads.prioritize(
        {"query": "renewal notices user manual"}, specs, result
    )
    # An explicit step on the second help page and a different publisher.
    assert [s["id"] for s in ordered][:2] == [2, 3]
    assert sorted(ordered, key=lambda s: s["id"]) == specs
    assert (specs, result) == original


@pytest.mark.parametrize(
    "request_data",
    [
        {"query": "renewal notices", "intent": "challenge"},
        {"query": "renewal notices user reviews"},
        {"query": "renewal notices dataset"},
        {"query": "renewal"},
        {"query": "unrelated clinical question"},
    ],
)
def test_do_not_replace_empirical_or_challenge_search_with_a_manual(request_data):
    specs, result = _window()
    assert primary_leads.prioritize(request_data, specs, result) == specs
