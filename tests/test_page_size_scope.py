"""Transport and product guard checks with isolated, in-memory HTTP receipts."""

import gzip
import json
from copy import deepcopy
from types import SimpleNamespace

import httpx
import pytest
from django.db import transaction
from test_gap_search_authority import _commit
from test_review_cycle import _approved_review

from need2code.core.models import ResearchTask
from need2code.research import agent_policy, collection
from need2code.research import delivery_policy as dp
from need2code.research import replacement_reads as policy
from need2code.research.persistence import ResearchError
from need2code.sources import deep
from need2code.sources.transport import PageSizeExceeded, PublicHttp, SourceError

FIRST = "https://public.example/large"
OTHER = "https://public.example/other"
BODY = b"z" * 512


@pytest.fixture
def bounded(monkeypatch):
    monkeypatch.setenv("WEB_SCRAPE_PROVIDER", "builtin")
    client = httpx.Client
    calls: list[str] = []
    config = SimpleNamespace(calls=calls, status=200, body=BODY, headers={})

    def dispatch(request):
        calls.append(request.url.path)
        if request.url.path == "/redirect":
            return httpx.Response(302, headers={"location": FIRST})
        return httpx.Response(
            config.status,
            headers=config.headers,
            stream=httpx.ByteStream(config.body),
        )

    def offline(**kwargs):
        return client(**kwargs, transport=httpx.MockTransport(dispatch))

    monkeypatch.setattr(httpx, "Client", offline)
    config.http = PublicHttp(resolver=lambda *_: ["8.8.8.8"], max_bytes=96)
    return config


@pytest.mark.parametrize("gzip_body", [False, True])
def test_exact_200_get_only_and_no_partial_payload(bounded, gzip_body):
    if gzip_body:
        bounded.body = gzip.compress(BODY)
        bounded.headers = {"content-encoding": "gzip"}
    with pytest.raises(PageSizeExceeded) as caught:
        bounded.http.get(FIRST)
    error = caught.value
    assert error.status == "blocked" and error.matches(FIRST)
    assert not error.matches(OTHER) and not error.matches("http://localhost")
    assert FIRST not in str(error)
    # Even a valid direct 200 can never persist an incomplete body as evidence.
    collector = deep.NativeCollector(http=bounded.http)
    out = deep.collect_page(
        "web",
        "owner",
        {"url": FIRST, "kind": "extract", "language": "en"},
        collector=collector,
    )
    assert out["status"] == "blocked" and out["evidence"] == []
    assert collector.size_failure and collector.size_failure.matches(FIRST)
    assert "localPageSizeProof" not in out
    assert "continuation" not in out


@pytest.mark.parametrize("status", [206, 401, 403, 429, 503])
def test_oversized_unsuccessful_or_partial_responses_stay_restricted(bounded, status):
    bounded.status = status
    with pytest.raises(SourceError) as caught:
        bounded.http.get(FIRST)
    assert type(caught.value) is SourceError
    assert caught.value.status == "blocked"


def test_redirect_and_credentialed_fetch_cannot_grant_exceptions(bounded):
    cases: list[tuple[str, str, dict]] = [
        ("GET", FIRST, {"headers": {"Authorization": "fixture"}}),
        ("POST", FIRST, {"content": b"request"}),
        ("GET", OTHER.replace("/other", "/redirect"), {}),
    ]
    for method, url, args in cases:
        with pytest.raises(SourceError) as caught:
            bounded.http.request(method, url, **args)
        assert type(caught.value) is SourceError
    assert bounded.calls == ["/large", "/large", "/redirect", "/large"]


def test_subsequent_transport_failure_does_not_reuse_the_exception(bounded):
    client = deep.NativeCollector(http=bounded.http)
    page = {"url": FIRST, "kind": "extract", "language": "en"}
    first = deep.collect_page("web", "owner", page, collector=client)
    assert first["status"] == "blocked" and client.size_failure is not None
    bounded.status = 403
    second = deep.collect_page("web", "owner", page, collector=client)
    assert second["status"] == "blocked" and client.size_failure is None


def _approved(monkeypatch, schedule):
    original = agent_policy.initial_state

    def initial(body):
        if body.get("agent_review_loop") == dp.TEST_LOOP and schedule:
            body = dict(body, agent_review_schedule=schedule)
        return original(body)

    monkeypatch.setattr(agent_policy, "initial_state", initial)
    second = {
        "id": "alternative",
        "sourceId": "web",
        "kind": "discover",
        "language": "en",
        "hypothesisIds": ["h1"],
        "query": "Researcher recovered notes after refresh",
        "intent": "challenge",
        "rationale": "Look for contrary observations",
    }
    run, state = _approved_review(
        manual=False, extra=[second], version=dp.TEST_LOOP, source_pages=12
    )
    root = ResearchTask.objects.get(runId=run, spec__contains='"id":"exports"')
    _commit(run, state, "available", FIRST, task=root)
    page = ResearchTask.objects.get(runId=run, spec__contains=FIRST)
    work = collection.prepare(
        run, state, None, selection={"kind": "collect_page", "ref": page.pk}
    )
    collection.authorize(run, state, work)
    return run, state, page, work


@pytest.mark.django_db
@pytest.mark.parametrize("schedule", [dp.GUIDED_REVIEW, None])
def test_old_requests_and_profiles_have_no_local_exceptions(monkeypatch, schedule):
    run, state, page, work = _approved(monkeypatch, schedule)
    assert "pageGuard" not in work["request"]
    work["request"]["pageGuard"] = {"taskId": page.pk, "priorBlock": False}
    with pytest.raises(ResearchError, match="COLLECTION_TASK_CHANGED"):
        collection.authorize(run, state, work)


@pytest.mark.django_db(transaction=True)
def test_v4_signed_receipt_admits_other_page_never_retries_same_page(
    monkeypatch, bounded
):
    run, state, page, work = _approved(monkeypatch, dp.REVISIT_REVIEW)
    request = work["request"]
    assert request["pageGuard"] == {"taskId": page.pk, "priorBlock": False}
    # A pre-change inflight request replays unchanged. A new marker is bound
    # to the authorized task and cannot be redirected to its sibling.
    legacy = deepcopy(work)
    del legacy["request"]["pageGuard"]
    collection.authorize(run, state, legacy)
    changed = deepcopy(work)
    changed["request"]["pageGuard"]["taskId"] = "sibling"
    with pytest.raises(ResearchError, match="COLLECTION_TASK_CHANGED"):
        collection.authorize(run, state, changed)

    call = SimpleNamespace(
        run_id=run.pk,
        revision=state["revision"],
        owner_id=run.projectId.userId_id,
        purpose="source_page",
    )
    ticket = {"row": SimpleNamespace(pk="local")}
    monkeypatch.setattr(collection.ledger, "begin", lambda *args: ticket)
    monkeypatch.setattr(
        collection.ledger,
        "finish",
        lambda ticket, data, *args: ticket.update(replay=data["response"]),
    )
    monkeypatch.setattr(
        collection.configuration,
        "collector",
        lambda *args, **kwargs: deep.NativeCollector(http=bounded.http),
    )

    def execute(work):
        return collection.execute(
            call,
            work["request"],
            target=collection.target(call.owner_id),
            authorize=lambda: collection.authorize(run, state, work),
            validate=lambda s: collection.validate(s, work["context"]),
            cancelled=lambda: False,
        )

    value = execute(work)["value"]
    assert value["localPageSizeProof"] and value["status"] == "blocked"
    replay = execute(work)
    assert replay["replayed"] and value == replay["value"]
    assert bounded.calls == ["/large"]
    with transaction.atomic():
        collection.commit(run, state, value, work=work)
    page.refresh_from_db()
    assert page.status == "failed" and page.attempts == 1
    blocked = policy.blocked_hosts([page])
    assert policy.restricted(FIRST, blocked)
    assert policy.restricted(FIRST + "?utm_source=test#copy", blocked)
    assert not policy.restricted(OTHER, blocked)
    for attribute, replacement in [
        ("runId_id", "other-run"),
        ("revision", 999),
        ("pk", "sibling"),
        ("spec", page.spec.replace("/large", "/other")),
        ("result", json.dumps(dict(value, localPageSizeProof="forgery"))),
        ("result", json.dumps(dict(value, localPageSizeProof="\ud800" * 64))),
        ("result", json.dumps(dict(value, error="substituted"))),
        ("result", json.dumps(dict(value, status="access_denied"))),
    ]:
        altered = deepcopy(page)
        setattr(altered, attribute, replacement)
        assert policy.restricted(OTHER, policy.blocked_hosts([altered]))
    for status in policy.RESTRICTED:
        refused = deepcopy(page)
        refused.result = json.dumps({"status": status})
        mixed = policy.blocked_hosts([page, refused])
        assert policy.restricted(OTHER, mixed)
        assert policy.restricted("https://sub.public.example/report", mixed)
        assert not policy.restricted("https://notpublic.example/report", mixed)
    # The same exception string from an untrusted producer grants nothing.
    fake = dict(value)
    policy.attest_size(call, request, fake, SourceError("blocked", value["error"]))
    assert "localPageSizeProof" not in fake
    page.result = json.dumps(fake)
    assert policy.restricted(OTHER, policy.blocked_hosts([page]))
    page.refresh_from_db()
    # Only an approved result can offer a new page. No slot is added.
    root = ResearchTask.objects.get(runId=run, status="pending")
    _commit(run, state, "available", FIRST, OTHER, task=root)
    next_page = ResearchTask.objects.get(runId=run, status="pending")
    assert json.loads(next_page.spec)["url"] == OTHER
    later = collection.prepare(
        run, state, None, selection={"kind": "collect_page", "ref": next_page.pk}
    )
    collection.authorize(run, state, later)
    assert later["request"]["pageGuard"]["priorBlock"]
    client = deep.NativeCollector(http=bounded.http)
    policy.guard_collector(client, call)
    assert client.page_guard is not None
    assert not client.page_guard(FIRST) and client.page_guard(OTHER)
    with pytest.raises(SourceError, match="permitted source scope"):
        client.response("https://public.example/redirect", accepts=lambda u: True)
    assert bounded.calls == ["/large", "/redirect"]
    with pytest.raises(SourceError, match="permitted source scope"):
        client.response(OTHER, accepts=lambda u: False)
    assert bounded.calls == ["/large", "/redirect"]
    monkeypatch.setenv("WEB_SCRAPE_PROVIDER", "firecrawl")
    response = deep.collect_page(
        "web", call.owner_id, later["request"]["task"], collector=client
    )
    assert response["status"] == "blocked"
    assert bounded.calls == ["/large", "/redirect"]
