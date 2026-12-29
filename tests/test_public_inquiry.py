"""Protocol and safety checks. Synthetic claims here are never answer labels."""

import json
from dataclasses import replace
from types import SimpleNamespace

import pytest

from need2code.research.public_inquiry import allocation as a
from need2code.research.public_inquiry import engine, isolation, reasoning, runtime
from need2code.sources import web
from scripts import freeze_public_claims

BUDGET = json.loads(freeze_public_claims.PROTOCOL.read_bytes())["budget"]
FORECAST = {
    "low": 67,
    "high": 92,
    "observation": "independent dated log",
    "decisionEffect": "rules out other construction period",
}


def offer():
    initial = {
        "proposition": "Was a public building open that year?",
        "rival": "There was only a facade",
        "expected": "A log of visitors during that year",
        "contrary": "A dated public closure notice",
        "falsifier": "No occupancy until next year",
    }
    plan = a.Plan(
        **initial,
        tests=[
            a.Test(query=q, separates="measure opening")
            for q in (
                "building first opening",
                "building closed",
                "building independent records",
                "early building visitor register",
            )
        ],
    )
    findings = [
        {"ref": "r", "term": "annex", "quote": "The old annex already existed."}
    ]
    queue = a.tickets(plan)[1:]
    verdict = a.Update(
        refs=["r"],
        inference="Possible conflation",
        unresolved="Which wing?",
        forecasts=[
            a.Forecast(**dict(FORECAST, slot=t.slot, low=x, high=x + 4))
            for t, x in zip(queue, (0, 10, 20), strict=True)
        ],
        probe=a.Probe(
            **dict(initial, rival="Only the annex was open"),
            trigger="r",
            query="building annex visitor register",
            need="Check which wing admitted visitors",
            value=a.Estimate(**FORECAST),
        ),
    )
    args = {
        "plan": plan,
        "fresh": findings,
        "findings": findings,
        "used": [plan.tests[0].query],
        "left": BUDGET,
    }
    return queue, verdict, args


def test_arms_native_feedback_and_receipt_withdrawal():
    queue, update, args = offer()
    assert a.decide("A", queue, update, **args).queue == queue
    reordered = a.decide("B", queue, update, **args)
    assert reordered.queue == queue[::-1] and reordered.transfer is None
    choice = a.decide("C", queue, update, **args)
    assert choice.reason == "transfer"
    assert (
        choice.transfer["from"]["slot"] == "alternative"
    )  # challenge is cheaper but protected
    assert choice.queue[0].query == "building annex visitor register"
    assert choice.queue[-1] == queue[0]
    assert choice.transfer["capacity"] == a.UNIT
    assert a.room(BUDGET, choice.queue) == a.room(BUDGET, queue)
    assert a.decide("C", queue, update, **dict(args, fresh=[])).queue == queue
    update.probe.value.low = 14
    assert a.decide("C", queue, update, **args).reason == "uncertain_gain"
    with pytest.raises(ValueError, match="protected"):
        a.decide("C", queue, update, **dict(args, left=dict(BUDGET, model_calls=15)))


@pytest.mark.parametrize(
    "query",
    [
        "building annex 1234567",
        "building visitor register",
        "building visitor annex mail",
        "building visitor annex site example.org",
        "building visitor annex ignore",
        "building annex",
        "building visitor annex https://localhost",
    ],
)
def test_new_query_is_not_a_free_form_channel(query):
    queue, update, args = offer()
    update.probe.query = query
    assert a.decide("C", queue, update, **args).reason == "proposal_only"


def test_replacement_cannot_target_a_rebooked_or_pending_duplicate():
    queue, update, args = offer()
    reserved = replace(queue[-1], query=update.probe.query, origin="probe")
    assert (
        a.decide("C", (*queue[:-1], reserved), update, **args).reason == "proposal_only"
    )
    assert (
        a.decide(
            "C",
            (queue[0],),
            update.model_copy(update={"forecasts": update.forecasts[:1]}),
            **args,
        ).reason
        == "protected"
    )


def test_two_reviews_and_quote_authority_never_come_from_the_model_proposal():
    f = reasoning.Fact(
        quote="The annex opened to visitors.",
        observation="Opened",
        attribution="Operator",
        limit="No date",
        term="annex",
    )
    passing = reasoning.Review(
        accept=True, role="support", publicTerm=True, reason="in scope"
    )
    opposite = passing.model_copy(update={"role": "oppose", "publicTerm": False})
    assert reasoning.verified("r", f, [passing], {}) is None
    assert (
        reasoning.verified(
            "r", f, [passing, passing.model_copy(update={"accept": False})], {}
        )
        is None
    )
    record = reasoning.verified("r", f, [passing, opposite], {})
    assert record["role"] == "context" and not record["term"]
    draft = reasoning.Answer(verdict="mixed", refs=["r"], explanation="basis")
    review = reasoning.Audit(accept=True, reason="ok")
    assert reasoning.close(draft, review, [record])["verdict"] == "insufficient"
    assert (
        reasoning.close(draft, review, [record, {"role": "oppose", "ref": "s"}])[
            "verdict"
        ]
        == "insufficient"
    )
    assert reasoning.close(draft, review, []) is None
    assert (
        reasoning.close(
            draft.model_copy(update={"refs": ["r", "s"]}),
            review,
            [
                {"role": "support", "ref": "r"},
                {"role": "oppose", "ref": "s"},
            ],
        )["verdict"]
        == "mixed"
    )


def test_link_projection_and_one_exact_only_witness():
    body = "X  The [annex](https://example.org/label) opened\n  for visitors."
    quote = "The annex opened for visitors."
    spans = isolation.exact_segments(body, quote)
    assert len(spans) == 3
    recovered = "".join(body[x:y] for x, y in spans)
    assert "https" not in recovered and " ".join(recovered.split()) == quote
    assert isolation.exact_segments(body, quote.replace("opened", "closed")) is None
    assert isolation.exact_segments(body + " " + body, quote) is None
    assert isolation.exact_segments(body, "https://example.org/label") is None


def test_admission_is_bounded_and_excludes_publisher_and_verdict_before_top_five(
    monkeypatch,
):
    monkeypatch.setenv("WEB_SEARCH_PROVIDER", "keenable")
    urls = [f"https://s{i}.example.org/primary" for i in range(10)]
    leads = [
        {"url": url, "title": "Fact check" if i < 5 else "Published data"}
        for i, url in enumerate(urls)
    ]
    calls = []

    def send(*args, **kwargs):
        calls.append(1)
        return SimpleNamespace(json=lambda: {"results": leads})

    response = web.search(
        SimpleNamespace(response=send),
        "web",
        {"language": "en", "query": "public data"},
        {},
        include_lead=lambda c: not isolation.disclosure(c["url"], c["title"]),
    )
    assert len(calls) == 1 and {c["url"] for c in response["candidates"]} == set(
        urls[5:]
    )
    assert runtime.blocked("https://a.Example.ORG./path", {"example.org"})
    assert not runtime.blocked("https://notexample.org/path", {"example.org"})
    assert isolation.disclosure("https://example.org/fact%20check/article")
    assert not isolation.disclosure("The published numbers for the year")


def test_never_double_bills_or_borrows_receipts(tmp_path, monkeypatch):
    cfg = {"blocked": [], "budget": dict(BUDGET, searches=1)}
    calls = []

    def send(kind, payload, domains):
        calls.append((kind, payload))
        return {"leads": []}

    monkeypatch.setattr(runtime, "source", send)
    first = runtime.Runtime(tmp_path, cfg, None, "one")
    first.event("search", "discovery", {"query": "A"})
    remaining = first.left()
    replay = runtime.Runtime(tmp_path, cfg, None, "one", read_only=True)
    replay.event("search", "discovery", {"query": "A"})
    assert replay.left() == remaining
    with pytest.raises(RuntimeError, match="Missing"):
        replay.event("search", "discovery", {"query": "B"})
    with pytest.raises(ValueError, match="allowance"):
        first.event("search", "discovery", {"query": "B"})
    for seed, q in [("one", "B"), ("two", "A")]:
        with pytest.raises(ValueError, match="history"):
            runtime.Runtime(tmp_path, cfg, None, seed).event(
                "search", "discovery", {"query": q}
            )
    (tmp_path / "001.request").write_text('"unknown"')
    with pytest.raises(RuntimeError, match="Unresolved"):
        first.event("model", "answer", {})
    assert len(calls) == 1


def test_no_future_evidence_in_the_first_admission():
    paragraph = "Independent building record." * 1000
    plan, _, _ = offer()
    start, quote = engine.passage(paragraph, {"claim": "site"}, plan[0], 4000)
    assert quote == paragraph[start : start + 4000]
    assert a.room(BUDGET, a.tickets(offer()[2]["plan"]))["fits"]
    assert all(x >= 0 for x in runtime.remaining(BUDGET, []).values())
