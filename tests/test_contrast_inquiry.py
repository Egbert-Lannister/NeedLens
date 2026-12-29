"""Host invariants for the new optional claim protocol, never accuracy cases."""

from types import SimpleNamespace

from test_guided_inquiry import eligible, initial

from need2code.research.public_inquiry import allocation as a
from need2code.research.public_inquiry import contrast, guided
from need2code.research.public_inquiry import reasoning as r


def vote(*, accept=True, main=False, second=False):
    return contrast.Review(
        accept=accept,
        publicTerm=main,
        alternatePublic=second,
        role="context",
        reason="Scope retained",
    )


def test_two_phrases_never_pool_approvals_or_change_the_fact():
    plan = guided.parse_plan(initial())
    vocab = guided.vocabulary(plan)
    f = contrast.Finding(
        quote=eligible()["quote"],
        term="station",
        alternateTerm="interlock",
        observation="The station reports a problem.",
        attribution="Station report",
        limit="One time",
    )

    def certify(fact, first, last):
        return contrast.certify(
            "r", fact, [first, last], {"reviews": ["hash", "hash2"]}, vocab
        )

    yes = vote(main=True, second=True)
    backup = certify(f, yes, yes)
    assert backup["term"] == "interlock" and backup["termOrigin"] == "alternateTerm"
    assert (
        "alternateTerm" not in backup
        and guided.menu(plan, [backup])["0"] == "interlock"
    )
    assert not certify(f, yes, None)
    assert not certify(f, yes, vote(accept=False, second=True))
    for left, right in [
        (vote(main=True), vote(second=True)),
        (yes, vote(main=True)),
        (vote(), yes),
    ]:
        checked = certify(f, left, right)
        assert not checked["term"] and checked["role"] == "context"
    for term in ("lock", "not there", "station", "https://x.org"):
        assert not certify(f.model_copy(update={"alternateTerm": term}), yes, yes)[
            "term"
        ]
    assert (
        certify(
            f.model_copy(update={"term": "interlock", "alternateTerm": "issue"}),
            yes,
            yes,
        )["term"]
        == "interlock"
    )


def test_untrusted_target_and_price_cannot_fund_a_probe():
    plan = guided.parse_plan(initial())
    fresh = [dict(eligible(), role="context")]
    menu = guided.menu(plan, fresh)
    raw = {
        "path": [1, 2, 0],
        "rival": "another explanation",
        "expected": "failure",
        "contrary": "normal",
        "falsifier": "available controls",
        "need": "matched controls",
        "low": 42,
        "high": 60,
        "decisionEffect": "weaken causal inference",
    }
    valid = contrast._proposal(raw, menu, plan, fresh)
    assert valid and a.permitted(a.Probe.model_validate(valid), plan, fresh, [])
    for bad in (
        {"trigger": "wrong"},
        {"query": "arbitrary text"},
        {"path": [0, 55, 3]},
        {"low": 88},
        {"expected": "normal"},
        {"need": "an existing fact-check"},
    ):
        assert not contrast._proposal(dict(raw, **bad), menu, plan, fresh)
    assert not contrast._proposal(raw, menu, plan, [])
    assert not contrast._proposal(raw, {}, plan, fresh)
    update = {
        "refs": ["a"],
        "inference": "tentative",
        "unresolved": "Are there matched controls?",
    }
    assert contrast.target([update], fresh)["basis"] == "a"
    assert contrast.target([dict(update, refs=["b"])], fresh) is None
    assert contrast.target([update], []) is None


def test_rejected_abstention_does_not_receive_automatic_credit():
    draft = r.Answer(verdict="insufficient", refs=[], explanation="I cannot decide.")
    audit = r.Audit(accept=False, reason="A decisive fact was missed")
    assert r.close(draft, audit, []) == draft.model_dump()
    assert contrast.close(draft, audit, []) is None
    assert (
        contrast.close(draft, audit.model_copy(update={"accept": True}), [])
        == draft.model_dump()
    )
    assert not contrast.active(SimpleNamespace())
