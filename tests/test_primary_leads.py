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


def _ranked(
    rows,
    *,
    intent="challenge",
    enabled=True,
    query="library renewal notices",
    focus="renewal notices",
):
    leads = [
        {"sourceId": "web", "url": "https://" + path, "title": title, "snippet": text}
        for path, title, text in rows
    ]
    specs = [{"url": c["url"], "id": i} for i, c in enumerate(leads)]
    original = deepcopy((leads, specs))
    seed = {
        "intent": intent,
        "query": query,
        "searchPivot": {
            "focus": focus,
            "gapKind": "counterevidence" if intent == "challenge" else "alternatives",
        },
    }
    ordered, strong = primary_leads.by_record(
        {"intent": intent, "query": "broader search"},
        specs,
        {"candidates": leads},
        scene_records=enabled,
        seed=seed,
    )
    assert sorted(ordered, key=lambda s: s["id"]) == specs
    assert original == (leads, specs)
    if strong is not None:
        assert strong.issubset({s["url"] for s in specs})
    return [s["id"] for s in ordered]


def test_reported_failure_precedes_manual_limit_and_unrelated_limits_stay_local():
    rows = [
        ("library.org/info", "Renewal notices", "Works for everyone."),
        ("docs.test.org/manual", "Renewal notices", "Billing failed."),
        ("docs.info.org/guide", "Guide", "Renewal notices.\n\nFile exports failed."),
        (
            "docs.books.org/guide",
            "Policies",
            "Renewal notices are unsupported for shared cards.",
        ),
        (
            "users.org/posts/1",
            "Our experience",
            "We used renewal notices and delivery failed.",
        ),
    ]
    assert _ranked(rows, enabled=False) == list(range(len(rows)))
    assert _ranked(rows)[:2] == [4, 3]
    assert _ranked(rows, query="renewal notices user reviews")[:2] == [4, 0]


def test_a_different_publisher_never_replaces_a_first_person_failure():
    rows = [
        (
            "users.org/posts/1",
            "We tested renewal notices.",
            "We used renewal notices and they failed.",
        ),
        ("users.org/posts/2", "Our own test", "We saw renewal notices delayed."),
        ("docs.books.org/guide", "Manual", "Renewal notices cannot be forwarded."),
    ]
    assert _ranked(rows) == [0, 1, 2]


def test_multiple_document_owners_and_safety_filters():
    rows = [
        ("127.0.0.1/docs", "Renewal notices unsupported", ""),
        ("help.paid.org/guide", "Renewal notices unsupported", "Sponsored"),
        ("docs.books.org/one", "Renewal notices are only available before cutoff.", ""),
        ("help.books.org/two", "Renewal notices are blocked after cutoff.", ""),
        ("help.readers.org/manual", "Renewal notices must be signed.", ""),
    ]
    assert _ranked(rows)[:2] == [2, 4]


def test_compound_object_with_operational_detail_can_outrank_a_generic_match():
    rows = [
        ("community.org/posts/1", "归还新规则", "图书馆现在可以归还书籍。"),
        (
            "readers.org/blog/1",
            "归还时怎么处理尚未归档的图书？",
            "归还时逐一核对未完成的图书记录。",
        ),
        ("help.campus.org/manual", "借阅流程", "归还逾期图书时需要签字。"),
    ]
    assert _ranked(
        rows,
        intent="context",
        query="图书馆 归还 逾期图书 签字",
        focus="归还逾期图书签字",
    ) == [2, 1, 0]


def test_constraint_must_be_in_the_same_window_as_the_compound_object():
    rows = [
        ("help.campus.org/a", "自动催办提醒", "超时后处理。"),
        (
            "docs.library.org/faq",
            "超时催办",
            "收到逾期提醒后，必须核对图书实际归还记录。",
        ),
    ]
    assert _ranked(
        rows, query="归还 逾期图书 自动提醒", focus="归还 逾期图书 自动提醒"
    ) == [1, 0]
