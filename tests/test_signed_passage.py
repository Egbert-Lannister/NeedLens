"""Local routing checks. All evidence and sites here are invented."""

from types import SimpleNamespace

import pytest

from need2code.research.public_inquiry import (
    access,
    contrast,
    engine,
    focus,
    isolation,
    runtime,
)
from need2code.research.public_inquiry.allocation import Ticket
from need2code.sources.transport import PageSizeExceeded, SourceError, parse_public_url

PUBLIC = "https://records.example/issued"
OTHER = "https://records.example/other"


def test_stronger_window_must_improve_both_subject_and_discriminator():
    topic = {"claim": "Lime versus Violet releases"}
    plan = SimpleNamespace(tests=[SimpleNamespace(query="Lime Violet")])
    test = Ticket("primary", "Lime", "weeks before departure")
    original = "Lime departure" + "   " * 900
    filler = "  " * 2000

    def choose(body):
        return focus.select(
            original + filler + body + filler,
            topic,
            test,
            len(original),
            plan=plan,
            target=None,
            baseline=(0, original),
        )

    for x in [
        "Lime Violet",
        "Lime weeks before departure",
        "[link](https://host.example/Lime/Violet/weeks/before)",
    ]:
        assert choose(x) == (0, original)
    excerpt = "Lime Violet weeks before departure"
    start, text = choose(excerpt)
    assert start > 0 and len(text) == len(original) and excerpt in text


@pytest.mark.parametrize("ordinal", [None, 2])
def test_occurrence_requires_literal_position_and_two_votes(ordinal):
    quote = "Transit remained available."
    raw = f"Alpha: {quote} Beta: {quote}"
    assert not isolation.exact_segments(raw, quote)
    assert not isolation.exact_segments(raw, quote, occurrence=True)
    assert not isolation.exact_segments(raw, quote, occurrence=3)

    def signed(a, b):
        def model(stage, prompt, packet):
            if stage == "analysis":
                return {
                    "exposed": False,
                    "occurrence": ordinal,
                    "finding": {
                        "quote": quote,
                        "observation": "Transit was available.",
                        "attribution": "Beta",
                        "limit": "One statement",
                        "term": "",
                    },
                }
            if ordinal is None:
                assert "occurrence" not in packet
                assert packet["matchOffsets"] == [raw.find(quote), raw.rfind(quote)]
            else:
                assert packet["occurrence"] == 2
            return {
                "role": "context",
                "accept": True,
                "publicTerm": False,
                "reason": "One report",
                "located": a if stage == "semantic" else b,
            }

        rt = SimpleNamespace(
            model=model,
            protocol=contrast.PROTOCOL,
            parent="receipt",
            note=lambda *args: None,
        )
        return engine._review(
            rt,
            {"claim": "Transit operated"},
            Ticket("p", "transit", "check"),
            ({"url": PUBLIC, "title": "Log", "offset": 9}, raw, raw),
        )

    assert not signed(2, 1)
    assert not signed(None, 2)
    assert not signed(3, 3)
    result = signed(2, 2)
    start = 9 + raw.rfind(quote)
    assert result["source"]["quoteSpans"] == [[start, start + len(quote)]]
    assert result["source"]["occurrence"] == 2


def test_ambiguous_positions_are_bounded_and_never_overlap():
    assert isolation.alternatives("aaaa", "aaa") == []
    assert isolation.alternatives("a " * 5, "a") == []
    assert isolation.alternatives("a b c", "a") == []
    assert isolation.alternatives("abc abc", "abc") == [0, 4]


@pytest.mark.parametrize(
    "failure,limited",
    [
        (SourceError("blocked", "Source response exceeds the byte limit"), False),
        (PageSizeExceeded(parse_public_url(OTHER)), False),
        (PageSizeExceeded(parse_public_url(PUBLIC)), True),
    ],
)
def test_only_local_direct_size_rejection_narrows_the_exclusion(
    monkeypatch, tmp_path, failure, limited
):
    budget = {"actions": 2, "searches": 0, "fetches": 2, "model_calls": 0, "windows": 0}

    def rejected(*args, **kwargs):
        raise failure

    monkeypatch.setattr(runtime, "source", rejected)
    for protocol in ["public-claim-abc-v2", contrast.PROTOCOL]:
        settings = {"budget": budget, "blocked": [], "protocol": protocol}
        rt = runtime.Runtime(tmp_path / protocol, settings, None, "initial")
        result = rt.event("page", "extract", {"url": PUBLIC})
        assert result["error"] == "SourceError"
        prior = access.previous(rt.rows)
        assert prior.reason(PUBLIC + "#section")
        assert (not prior.reason(OTHER)) == (limited and protocol == contrast.PROTOCOL)
        assert not prior.reason("https://other.example/report")


def test_rejected_address_stays_unavailable_across_redirects(monkeypatch):
    seen = []

    def check_redirects(self, url, headers, *, accepts, content):
        seen.extend(
            accepts(link)
            for link in (url, PUBLIC + "#anchor", "https://blocked.example/")
        )
        return SimpleNamespace(body=b"news")

    monkeypatch.setattr(runtime.NativeCollector, "response", check_redirects)
    rt = runtime.Collector({"blocked.example"}, {access.address(PUBLIC)})
    rt.response(OTHER, accepts=lambda u: True)
    assert seen == [True, False, False]
