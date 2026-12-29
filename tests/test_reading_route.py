"""Adversarial admission and interpretation checks with hand-written inputs."""

from types import SimpleNamespace

import pytest

from need2code.research import (
    delivery_policy,
    query_planning,
    reading_route,
    review_decision,
)
from need2code.research.identity import stringify


def _row(key, scope="a"):
    return {
        "key": key,
        "evidenceId": key,
        "independentKey": key,
        "scope": scope,
        "needed": False,
        "project": False,
        "direct": False,
        "counter": False,
        "score": 70,
    }


def _fit():
    return SimpleNamespace(
        kind="context", challenge=False, detail=0, practices=set(), process=set()
    )


@pytest.mark.parametrize(
    "block",
    [
        "needed",
        "project",
        "direct",
        "counter",
        "account",
        "measurement",
        "practices",
        "process",
        "load",
        "seen",
        "different_scope",
        "filtered",
        "ok",
    ],
)
def test_single_use_at_next_matching_scope_and_only_unprotected_slots(block):
    old, other = _row("one"), _row("two")
    other["score"] = 47
    candidates = [old, other]
    focus = SimpleNamespace(fit={"one": _fit(), "two": _fit()}, record_priority={})
    seen = {"a": set()}
    units = {k: {"passages": [{"quote": "example"}]} for k in ("one", "two")}
    if block in old:
        old[block] = True
    if block in ("account", "measurement"):
        focus.fit["one"].kind = block
    if block in ("practices", "process"):
        getattr(focus.fit["one"], block).add("unique")
    if block == "load":
        units["two"]["passages"].append({"quote": "extra"})
    if block == "seen":
        seen["a"].add("two")
    if block == "different_scope":
        other["scope"] = "c"
    if block == "filtered":
        candidates.pop()
    routes = {"a": {"pick": "two", "over": ["one"], "reviewHash": "r"}}
    assert (
        reading_route.apply(
            routes, [_row("three", "b")], candidates, units, focus, seen
        )
        == []
    )
    assert "a" in routes
    result = [old]
    [entry] = reading_route.apply(routes, result, candidates, units, focus, seen)
    assert not routes
    assert result == ([other] if block == "ok" else [old])
    assert (entry["status"] == "substituted") == (block == "ok")


def test_context_is_not_conflict_or_a_measured_falsification():
    finding = {
        "ref": "a:0",
        "role": "support",
        "hypothesisFit": "direct",
        "audienceFit": "match",
    }
    other = dict(finding, ref="b:0", role="oppose")
    data = {
        "version": delivery_policy.TEST_LOOP,
        "priorTests": [{"trigger": "old"}],
        "findings": [finding, other],
        "freshRefs": ["b:0"],
    }
    ctx = {"reviewDecision": data}
    choice = {
        "decision": "continue",
        "trigger": "b:0",
        "reason": "test",
        "update": {
            "compared": "old",
            "effect": "conflict",
            "inference": "inconsistent",
            "opposingRef": "a:0",
            "missing": "independent check",
            "boundary": "same period",
        },
    }

    def valid():
        return review_decision.validate(stringify(choice), ctx) == choice

    assert valid()
    other["role"] = "context"
    assert not valid()
    del choice["update"]["opposingRef"]
    choice["update"]["effect"] = "weakens_expected"
    assert not valid()
    other["role"] = "oppose"
    assert valid()
    other["audienceFit"] = "uncertain"
    assert not valid()
    choice["update"]["effect"] = "unresolved"
    assert valid()
    data["freshRefs"] = []
    assert not valid()


def test_unique_top_performs_no_body_scan(monkeypatch):
    from test_query_planning import PAIR

    from need2code.research import local_probes

    def fail(*_):
        raise AssertionError("a strictly lower prediction score cannot win")

    monkeypatch.setattr(local_probes, "match", fail)
    first = _row("one")
    first["reason"] = "independent_source"
    other = dict(first, key="two")

    def unit(quote):
        return {"hypothesis": {"evidenceTest": PAIR}, "passages": [{"quote": quote}]}

    fit = _fit()
    fit.quality = 1
    fit.terms = set()
    assert (
        query_planning.select_window(
            first,
            [first, other],
            {
                "one": unit("matches the stale snapshot"),
                "two": unit("matches the source"),
            },
            {"one": fit, "two": fit},
            {"a": {"support": {"x"}}},
            queries=[{}],
        )
        == first
    )
