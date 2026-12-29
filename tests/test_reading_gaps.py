"""Only approved, relevant originals should compete for a remaining gap."""

from test_focused_reading import replay
from test_reading_priority import original, plan


def _plan():
    p = plan("Do library renewal notices reduce overdue loans?")
    p["targetUsers"] = "library members"
    p["tasks"] = [
        {
            "hypothesisIds": ["h0"],
            "query": "library renewal notices loans",
            "searchPivot": {"focus": "renewal notices loans"},
        }
    ]
    return p


def test_author_guide_can_fill_a_gap_without_the_literal_audience():
    p = _plan()
    guide = original(
        "guide",
        "For renewal, check outstanding loans before the deadline. "
        "Bookstack shows the due date.",
        url="https://bookstack.org/blog/article",
        title="Renewal of outstanding loans",
    )
    assert not replay(p, [guide], profile="adaptive-evidence-v14")[0]
    assert replay(p, [guide])[0] == ["guide"]
    for change in [
        {"url": "https://another.org/blog/article"},
        {"url": "http://localhost/bookstack.org"},
        {"title": "Renewal notes"},
        {"text": "Bookstack renewal and loans. Check pending subscriptions."},
        {"text": guide["text"].replace("Bookstack", "[Bookstack](/logo)")},
        {"text": guide["text"].replace("renewal,", "renewal, " + "More. " * 55)},
        {"kind": "search_snippet"},
    ]:
        assert not replay(p, [{**guide, **change}])[0]


def test_manual_cannot_borrow_audience_from_footer_but_can_specify_scope():
    p = _plan()
    manual = original(
        "manual",
        "Insurance: select renewal before the deadline.\n"
        "Find more topics for your library.",
        url="https://docs.sending.org/manual/renewal",
        title="Insurance renewal settings",
    )
    assert replay(p, [manual], profile="adaptive-evidence-v14")[0] == ["manual"]
    selected, reasons, _ = replay(p, [manual])
    assert not selected
    assert reasons["manual"] == "outside_audience"
    for audience in (
        "Applies to library staff.\nSelect renewal notices before expiry.",
        "Library staff select renewal notices before expiry.",
        "We tried renewal notices for overdue loans.\nLibrary staff filled in forms.",
        "Control group renewal notices increased overdue loans from 5 to 8.\nLibrary.",
        "The library did not reduce overdue loans.\nRenewal notices were optional.",
    ):
        assert replay(p, [{**manual, "text": audience}])[0] == ["manual"]


def test_only_verified_background_defers_another_weak_overview():
    p = _plan()
    instructions = original(
        "settings",
        "Library renewal notices. Enable renewal before the deadline.",
        url="https://docs.lending.org/manual/renewal",
        title="Library renewal notices manual",
    )
    overview = original(
        "overview",
        "Library renewal is a topic. More notes. " + "Other details. " * 70,
        title="Library renewal",
        url="https://blog.lending.org/articles/1",
    )
    docs = [instructions, overview]
    assert set(replay(p, docs, profile="adaptive-evidence-v14")[0]) == {
        "overview",
        "settings",
    }
    selected, reasons, _ = replay(p, docs)
    assert selected == ["settings"]
    assert reasons["overview"] == "low_information_gain"
    assert "overview" in replay(p, docs, roles={"settings": []})[0]
    assert "overview" in replay(p, docs, roles={"settings": ["support"]})[0]
    for extra in (
        "Library renewal notices were never effective.",
        "We tried renewal notices.",
        "The baseline for overdue loans was 10%.",
    ):
        followup = {**overview, "text": overview["text"] + extra}
        assert "overview" in replay(p, [instructions, followup])[0]
