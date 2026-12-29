"""Recorded access failures affect only the same, already authorised branch."""

from types import SimpleNamespace

import pytest

from need2code.research.public_inquiry import access, contrast, engine, runtime
from need2code.research.public_inquiry.allocation import Ticket

FIRST = "https://source.example/report"
SECOND = "https://source.example/revision"
OTHER = "https://other.example/contrary"


def prior(status, url=FIRST):
    return {"kind": "page", "request": {"url": url}, "result": {"status": status}}


def test_authority_is_scoped_to_attempt_and_does_not_follow_failures():
    policy = access.previous([prior("access_denied")])
    assert policy.reason(SECOND) == "restricted_origin"
    assert policy.reason("https://child.source.example/") == "restricted_origin"
    for ok in [OTHER, "https://notsource.example/", "https://source.example.co/"]:
        assert not policy.reason(ok)
    for status in ("quarantined", 400):
        isolated = access.previous([prior(status)])
        assert isolated.reason(FIRST) == "failed_address"
        assert not isolated.reason(SECOND)
    for status in ("failed", None, "partial"):
        assert not access.previous([prior(status)]).reason(FIRST)
    assert not access.previous([]).reason(FIRST)


@pytest.mark.parametrize("modern", [False, True])
def test_unavailable_leads_change_only_explicitly_selected_protocol(modern):
    urls = []
    body = "A bounded, inspectable observation."
    notes = []
    rt = SimpleNamespace(
        protocol=contrast.PROTOCOL if modern else None,
        rows=[prior("blocked")],
        budget={"window_chars": 4000},
        parent="page",
        note=lambda name, data: notes.append(name),
    )

    def event(kind, stage, request):
        if kind == "search":
            return {
                "leads": [
                    {"url": u, "title": "Report", "snippet": "description"}
                    for u in [SECOND, OTHER]
                ]
            }
        if kind == "page":
            urls.append(request["url"])
            return {"pages": [{"url": urls[-1], "title": "Report", "text": body}]}

    def select(stage, text, data):
        ids = [item["id"] for item in data["candidates"]]
        return {"order": ids, "exposed": [], "why": "record"}

    rt.event = event
    rt.model = select
    res = engine._read(rt, {"claim": "test"}, Ticket("primary", "record", "test"), [])
    assert urls == [OTHER if modern else SECOND]
    assert res[1] == body
    assert ("unavailable_lead" in notes) is modern


def test_backup_cannot_retry_a_just_denied_host_or_duplicate_a_body():
    for result, second_attempt in [
        ({"status": "blocked"}, False),
        ({"status": "failed"}, True),
        ({"pages": [{"text": "same", "url": FIRST, "title": "t"}]}, True),
    ]:
        urls = []
        rt = SimpleNamespace(
            protocol=contrast.PROTOCOL,
            rows=[{"kind": "window", "request": {"body": runtime.digest("same")}}],
            model=lambda *args: {"order": [0, 1], "exposed": [], "why": "record"},
            note=lambda *args: None,
            parent="receipt",
            budget={"window_chars": 4000},
        )

        def event(kind, stage, request, urls=urls, result=result):
            if kind == "search":
                return {
                    "leads": [
                        {"url": u, "title": "t", "snippet": "s"}
                        for u in [FIRST, SECOND]
                    ]
                }
            assert kind == "page"
            urls.append(request["url"])
            return result

        rt.event = event
        assert (
            engine._read(rt, {"claim": "test"}, Ticket("p", "test", "test"), []) is None
        )
        assert urls == ([FIRST, SECOND] if second_attempt else [FIRST])
