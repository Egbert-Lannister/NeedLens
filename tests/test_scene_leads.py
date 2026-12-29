"""Only approved topic/scene facets may promote an unopened record."""

from copy import deepcopy

import pytest

from need2code.research import primary_leads


def _rank(rows, *, kind="context", zh=False, enabled=True, target=None, peer="en"):
    query, focus, question, audience, scene = (
        (
            "恒温库 校准 传感器",
            "校准 传感器",
            "恒温库如何校准传感器？",
            "恒温库管理员",
            "恒温库",
        )
        if zh
        else (
            "library renewal notices",
            "renewal notices",
            "Do library renewal notices work?",
            "library staff",
            "library",
        )
    )
    language = "zh" if zh else "en"
    seed = {
        "query": focus,
        "language": language,
        "intent": kind,
        "hypothesisIds": ["h1"],
        "searchPivot": {
            "focus": focus,
            "gapKind": "counterevidence" if kind == "challenge" else "alternatives",
        },
    }
    if target:
        seed["searchPivot"]["target"] = target
    plan = {
        "hypotheses": [
            {"id": "h1", "question": question},
            {
                "id": "h2",
                "question": "Can aviation technicians calibrate their aircraft?",
            },
        ],
        "targetUsers": audience,
        "tasks": [
            seed,
            {"query": query, "hypothesisIds": ["h1"], "language": peer},
            {"query": scene, "hypothesisIds": ["h2"], "language": language},
        ],
    }
    leads = [
        {"url": "https://" + path, "title": title, "snippet": body, "sourceId": "web"}
        for path, title, body in rows
    ]
    specs = [{"url": lead["url"], "index": i} for i, lead in enumerate(leads)]
    result = {"candidates": leads}
    original = deepcopy((seed, plan, specs, result))
    got, strong = primary_leads.by_record(
        {"query": focus + " manual", "intent": kind},
        specs,
        result,
        seed=seed,
        scene_records=True,
        process_context=True,
        scene_plan=plan if enabled else None,
    )
    assert sorted(got, key=lambda s: s["index"]) == specs
    assert original == (seed, plan, specs, result)
    return [
        s["index"]
        for i, s in enumerate(got)
        if not i or strong is None or s["url"] in strong
    ][:2]


def test_scene_match_beats_technical_overlap_and_controls_second_slot():
    rows = [
        (
            "docs.tickets.org/renewal",
            "Renewal notices",
            "Click renewal notices to view the subscription.",
        ),
        (
            "docs.readers.org/setup",
            "Notification settings",
            "Library renewal notices require staff permissions. Click Enable.",
        ),
        (
            "help.readers.org/setup",
            "Notification settings",
            "Library renewal notices. Click Enable.",
        ),
    ]
    assert _rank(rows, enabled=False)[0] == 0
    assert _rank(rows) == [1, 0]
    assert _rank(rows[1:]) == [0]
    assert _rank(rows, peer="zh")[0] == 0


def test_chinese_missing_step_can_use_a_different_same_question_scene_query():
    rows = [
        ("help.factory.org/press", "校准传感器", "点击校准传感器。"),
        ("help.store.org/permit", "温度控制", "恒温库校准须先确认权限。"),
        ("shop.other.org/fees", "校准传感器", "广告推广，恒温库校准传感器必须启用。"),
    ]
    assert _rank(rows, zh=True, peer="zh") == [1, 0]


def test_generic_tips_cannot_unlock_another_request():
    rows = [
        ("docs.readers.org/feed", "Library renewal notices", "Introductory notes."),
        (
            "docs.unrelated.org/feed",
            "Library renewal notices",
            "Configure shipping permissions.\n\nRenewal notices.",
        ),
        (
            "news.store.org/feed",
            "Library renewal notices",
            "Click the newsletter to see all library renewal notices.",
        ),
    ]
    assert len(_rank(rows)) == 1


def test_shared_fragment_of_a_different_setting_cannot_claim_the_second_slot():
    rows = [
        ("docs.instruments.org/one", "设备手册", "恒温箱校准须先确认权限。"),
        ("help.coolers.org/two", "操作手册", "恒温库校准须先确认权限。"),
    ]
    assert _rank(rows, zh=True, peer="zh") == [1]


@pytest.mark.parametrize("kind", ["context", "challenge"])
def test_preserve_firsthand_experience_and_empirical_comparison(kind):
    rows = [
        (
            "docs.reader.org/guide",
            "Library renewal notices",
            "Click renewal notices to select a date.",
        ),
        (
            "users.reader.org/posts/2",
            "Our experience",
            "We tested renewal notices and delivery failed.",
        ),
        (
            "users.reader.org/posts/3",
            "Study",
            "Randomized control group for library renewal notices found no effect.",
        ),
    ]
    assert set(_rank(rows, kind=kind)) == {1, 2}


def test_advertisement_and_private_location_are_never_promoted():
    rows = [
        (
            "127.0.0.1/manual",
            "Library renewal notices",
            "Library renewal notices failed for the control group.",
        ),
        (
            "docs.shop.org/pay",
            "Library renewal notices",
            "Sponsored. We tested library renewal notices and delivery failed.",
        ),
        (
            "help.reader.org/guide",
            "Library renewal notices",
            "Library renewal notices are only available before cutoff.",
        ),
    ]
    assert _rank(rows, kind="challenge") == [2]


def test_registered_comparison_policy_is_preserved():
    rows = [
        (
            "news.store.org/guide",
            "Library renewal notices",
            "Library renewal notices are available.",
        ),
        (
            "help.reader.org/guide",
            "Library renewal notices",
            "Library renewal notices are only available before cutoff.",
        ),
    ]
    assert _rank(rows, target="comparison") == _rank(
        rows, target="comparison", enabled=False
    )
