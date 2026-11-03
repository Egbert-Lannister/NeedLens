import json
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlsplit

import pytest

from need2code.sources.deep import NativeCollector, collect_page
from need2code.sources.transport import PublicHttp


@pytest.mark.django_db(transaction=True)
def test_foreground_collection_replays_before_atomic_evidence_commit(
    native_site, monkeypatch
):
    import uuid

    from need2code.compat import iso_milliseconds
    from need2code.core.models import (
        AgentStep,
        CollectionCheckpointV3,
        Project,
        PublicComment,
        ResearchDocumentVersion,
        ResearchEvidence,
        ResearchGapV3,
        ResearchPlan,
        ResearchTask,
        ResearchUsage,
        User,
        ValidationRun,
    )
    from need2code.research import approval, collection, foreground, intake
    from need2code.research.identity import stringify

    http, calls, _ = native_site
    owner = User.objects.create(email="source-controller@example.test")
    project = Project.objects.create(
        userId=owner, title="Fixture", ideaDescription="Only English-language research"
    )
    PublicComment.objects.create(
        projectId=project,
        content="I have a research workflow and I need the original evidence to be retained.",
        sourceType="manual",
    )
    run_id = intake.create(
        owner.pk,
        project.pk,
        {"idempotencyKey": "source-creation", "source_ids": ["hackernews"]},
    )
    run = ValidationRun.objects.get(pk=run_id)
    state = json.loads(run.researchState)
    state["planVersion"] = 1
    run.status, run.researchState = "awaiting_plan", stringify(state)
    run.save()
    plan = {
        "objective": run.objective,
        "targetUsers": "Researchers",
        "markets": [{"language": "en", "priority": 1}],
        "hypotheses": [
            {
                "id": "h",
                "question": "Do researchers need provenance?",
                "importance": "core",
                "requiresDirectFeedback": True,
            }
        ],
        "sourceIds": ["hackernews"],
        "tasks": [
            {
                "id": "search",
                "kind": "discover",
                "sourceId": "hackernews",
                "query": "research workflow",
                "language": "en",
                "hypothesisIds": ["h"],
                "rationale": "Original accounts",
            }
        ],
        "assumptions": [],
    }
    ResearchPlan.objects.create(runId=run, revision=1, version=1, data=stringify(plan))

    def body(**extra):
        run.refresh_from_db()
        return {
            "expectedRevision": 1,
            "expectedUpdatedAt": iso_milliseconds(run.updatedAt),
            "idempotencyKey": uuid.uuid4().hex,
            **extra,
        }

    approved = body(version=1)
    approval.approve_plan(owner.pk, project.pk, run_id, approved)
    approval.approve_plan(owner.pk, project.pk, run_id, approved)
    assert ResearchTask.objects.filter(runId=run).count() == 1
    assert ResearchGapV3.objects.filter(runId=run_id).count() == 7
    assert ResearchEvidence.objects.filter(runId=run).count() == 1
    assert ResearchDocumentVersion.objects.count() == 1
    native = NativeCollector
    monkeypatch.setattr(
        collection.deep, "NativeCollector", lambda **kwargs: native(http=http, **kwargs)
    )
    original_commit = collection.commit

    def lost_commit(*args):
        raise RuntimeError("crash between durable source result and business commit")

    monkeypatch.setattr(collection, "commit", lost_commit)
    with pytest.raises(RuntimeError):
        foreground.advance(owner.pk, project.pk, run_id, body())
    assert len(calls) == 1 and ResearchUsage.objects.filter(runId=run).count() == 1
    assert CollectionCheckpointV3.objects.filter(runId=run_id).count() == 0
    frozen = AgentStep.objects.get(runId=run).input
    monkeypatch.setattr(collection, "commit", original_commit)
    foreground.resume(owner.pk, project.pk, run_id, body())
    foreground.advance(owner.pk, project.pk, run_id, body())
    assert len(calls) == 1
    assert AgentStep.objects.get(runId=run).input == frozen
    assert ResearchTask.objects.filter(runId=run).count() == 2
    assert CollectionCheckpointV3.objects.get(runId=run_id).pagesRead == 1
    assert (
        ResearchEvidence.objects.filter(runId=run, kind="search_snippet").count() == 1
    )
    foreground.advance(owner.pk, project.pk, run_id, body())
    while ResearchTask.objects.filter(runId=run, status="pending").exists():
        foreground.advance(owner.pk, project.pk, run_id, body())
    assert (
        ResearchEvidence.objects.filter(runId=run)
        .exclude(kind__in=["manual", "search_snippet"])
        .exists()
    )
    foreground.advance(owner.pk, project.pk, run_id, body())
    run.refresh_from_db()
    assert run.currentStage == "analyzing" and not run.leaseToken


def test_reddit_qualification_tree_and_unknown_branch(native_site):
    http, calls, _ = native_site
    request = {
        "kind": "extract",
        "url": "https://www.reddit.com/r/test/comments/abc/example/",
        "language": "en",
    }

    def collector(**overrides):
        return NativeCollector(
            http=http,
            **{
                "reddit_access_approved": True,
                "reddit_token": "synthetic-test-token",
                "reddit_user_agent": "Need2Code-test",
                **overrides,
            },
        )

    denied = collect_page(
        "reddit", "owner", request, collector=collector(reddit_access_approved=False)
    )
    assert denied["status"] == "access_denied" and not calls
    missing = collect_page(
        "reddit", "owner", request, collector=collector(reddit_token=None)
    )
    assert missing["status"] == "needs_configuration" and not calls
    first = collect_page("reddit", "owner", request, collector=collector())
    assert first["coverage"]["replies"] == "partial"
    assert first["continuation"]["pending"] == ["c2", "c3", "c4"]
    assert first["evidence"][1]["parentId"] == "t3_abc"
    before = json.dumps(first["continuation"])
    second = collect_page(
        "reddit", "owner", request, first["continuation"], collector=collector()
    )
    assert second["evidence"][0]["parentId"] == "t1_c1"
    assert second["changes"][0]["externalId"] == "t1_c3"
    assert second["coverage"]["replies"] == "partial" and "continuation" not in second
    assert json.dumps(first["continuation"]) == before
    search = {"kind": "discover", "query": "focused question", "language": "en"}
    page = collect_page("reddit", "owner", search, collector=collector())
    repeated = collect_page(
        "reddit", "owner", search, page["continuation"], collector=collector()
    )
    assert repeated["warnings"] and "continuation" not in repeated
    count = len(calls)
    bad = {**first["continuation"], "pending": ["malicious&query=another"]}
    assert (
        collect_page("reddit", "owner", request, bad, collector=collector())["status"]
        == "failed"
    )
    assert len(calls) == count


@pytest.fixture
def native_site():
    calls = []
    fail = {"enabled": False}

    class Handler(BaseHTTPRequestHandler):
        def log_message(self, *_args):
            pass

        def do_GET(self):
            calls.append(self.path)
            parsed = urlsplit(self.path)
            query = parse_qs(parsed.query)
            code = 200
            if "hn.algolia.com" in parsed.path:
                page = int(query["page"][0])
                data = {
                    "hits": [
                        {
                            "objectID": "10",
                            "title": "Research",
                            "story_text": "<p>Original story</p>",
                        }
                    ]
                    if page == 0
                    else [],
                    "nbPages": 2,
                }
            elif "oauth.reddit.com" in parsed.path:
                assert (
                    self.headers.get("Authorization") == "Bearer synthetic-test-token"
                )
                if "/search" in parsed.path:
                    data = {
                        "data": {
                            "after": "t3_next",
                            "children": [
                                {
                                    "kind": "t3",
                                    "data": {
                                        "permalink": "/r/test/comments/abc/example/",
                                        "title": "A question",
                                        "selftext": "Original snippet",
                                    },
                                }
                            ],
                        }
                    }
                elif "/api/morechildren" in parsed.path:
                    data = {
                        "json": {
                            "errors": [],
                            "data": {
                                "things": [
                                    {
                                        "kind": "t1",
                                        "data": {
                                            "name": "t1_c2",
                                            "body": "A reply to the first comment",
                                            "parent_id": "t1_c1",
                                            "link_id": "t3_abc",
                                        },
                                    },
                                    {
                                        "kind": "t1",
                                        "data": {
                                            "name": "t1_c3",
                                            "body": "[deleted]",
                                            "parent_id": "t3_abc",
                                        },
                                    },
                                    {
                                        "kind": "more",
                                        "data": {"children": [], "count": 1},
                                    },
                                ]
                            },
                        }
                    }
                else:
                    data = [
                        {
                            "data": {
                                "children": [
                                    {
                                        "kind": "t3",
                                        "data": {
                                            "name": "t3_abc",
                                            "selftext": "Original topic",
                                            "title": "A question",
                                        },
                                    },
                                    {
                                        "kind": "t1",
                                        "data": {
                                            "name": "t1_c1",
                                            "body": "First comment",
                                            "parent_id": "t3_abc",
                                            "replies": {
                                                "data": {
                                                    "children": [
                                                        {
                                                            "kind": "more",
                                                            "data": {
                                                                "children": [
                                                                    "c2",
                                                                    "c3",
                                                                    "c4",
                                                                ],
                                                                "count": 3,
                                                            },
                                                        }
                                                    ]
                                                }
                                            },
                                        },
                                    },
                                ]
                            }
                        }
                    ]
            elif "hacker-news.firebaseio.com" in parsed.path:
                key = parsed.path.rsplit("/", 1)[-1].removesuffix(".json")
                if fail["enabled"] and key == "12":
                    code, data = 503, {"error": "temporary"}
                else:
                    data = {
                        "10": {"id": 10, "kids": [11, 12], "title": "Link only"},
                        "11": {
                            "id": 11,
                            "parent": 10,
                            "text": "<p>We need a reliable process.</p>",
                            "by": "author",
                        },
                        "12": {"id": 12, "deleted": True},
                    }.get(key)
            elif "v2ex.com/api/topics" in parsed.path:
                data = [{"id": 42, "content": "Original topic", "replies": 3}]
            elif "v2ex.com/api/replies" in parsed.path:
                data = [
                    {
                        "id": 101,
                        "content": "One visible reply",
                        "member": {"username": "user"},
                    }
                ]
            elif "stackexchange.com" in parsed.path:
                if "/search/" in parsed.path:
                    data = {"items": [], "has_more": False, "backoff": 2}
                elif "/answers/20/comments" in parsed.path:
                    data = {
                        "items": [
                            {
                                "comment_id": 21,
                                "post_id": 20,
                                "body": "<p>Answer comment</p>",
                            }
                        ],
                        "has_more": False,
                    }
                elif "/questions/10/comments" in parsed.path:
                    data = {
                        "items": [
                            {
                                "comment_id": 11,
                                "post_id": 10,
                                "body": "<p>Question comment</p>",
                            }
                        ],
                        "has_more": False,
                        "backoff": 1,
                    }
                elif "/questions/10/answers" in parsed.path:
                    data = {
                        "items": [
                            {
                                "answer_id": 20,
                                "question_id": 10,
                                "body": "<p>Answer text</p>",
                                "is_accepted": True,
                            }
                        ],
                        "has_more": False,
                    }
                else:
                    data = {
                        "items": [
                            {
                                "question_id": 10,
                                "title": "Question",
                                "body": "<p>Question body</p>",
                            }
                        ],
                        "has_more": False,
                    }
            else:
                code, data = 404, {}
            raw = json.dumps(data).encode()
            self.send_response(code)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(raw)))
            self.end_headers()
            self.wfile.write(raw)

    server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()

    class TestGateway:
        def get(self, raw, **kwargs):
            parsed = urlsplit(raw)
            assert parsed.scheme == "https"
            assert kwargs["accepts"](raw) and not kwargs["accepts"](
                "https://other.invalid/path"
            )
            local = f"http://fixture.example:{server.server_port}/{parsed.hostname}{parsed.path}?{parsed.query}"
            kwargs.pop("accepts")
            return PublicHttp(resolver=lambda *_: ["127.0.0.1"]).get(local, **kwargs)

    try:
        yield TestGateway(), calls, fail
    finally:
        server.shutdown()
        server.server_close()
        thread.join()


def test_hn_real_pages_tree_atomic_checkpoint_and_owner(native_site):
    http, calls, fail = native_site
    request = {"kind": "discover", "query": "research evidence", "language": "en"}
    first = collect_page(
        "hackernews", "owner", request, collector=NativeCollector(http=http)
    )
    assert first["status"] == "available" and first["continuation"]["page"] == 2
    wrong_owner = collect_page(
        "hackernews",
        "other",
        request,
        first["continuation"],
        collector=NativeCollector(http=http),
    )
    assert wrong_owner["status"] == "access_denied" and len(calls) == 1
    second = collect_page(
        "hackernews",
        "owner",
        request,
        first["continuation"],
        collector=NativeCollector(http=http),
    )
    assert second["status"] == "empty" and "continuation" not in second
    request = {
        "kind": "extract",
        "url": "https://news.ycombinator.com/item?id=10",
        "language": "en",
    }
    body = collect_page(
        "hackernews", "owner", request, collector=NativeCollector(http=http)
    )
    assert body["evidence"] == [] and body["continuation"]["ids"] == ["11", "12"]
    checkpoint = json.dumps(body["continuation"], sort_keys=True)
    fail["enabled"] = True
    failed = collect_page(
        "hackernews",
        "owner",
        request,
        body["continuation"],
        collector=NativeCollector(http=http),
    )
    assert (
        failed["status"] == "failed"
        and failed["evidence"] == []
        and "continuation" not in failed
    )
    assert json.dumps(body["continuation"], sort_keys=True) == checkpoint
    fail["enabled"] = False
    replies = collect_page(
        "hackernews",
        "owner",
        request,
        body["continuation"],
        collector=NativeCollector(http=http),
    )
    assert replies["coverage"]["replies"] == "complete_for_requested_scope"
    assert replies["evidence"][0]["parentId"] == "10"
    assert replies["changes"][0]["deleted"] is True


def test_v2ex_repeated_page_does_not_claim_full_replies(native_site):
    http, _calls, _fail = native_site
    request = {"kind": "extract", "url": "https://www.v2ex.com/t/42", "language": "zh"}
    body = collect_page("v2ex", "owner", request, collector=NativeCollector(http=http))
    first = collect_page(
        "v2ex",
        "owner",
        request,
        body["continuation"],
        collector=NativeCollector(http=http),
    )
    repeated = collect_page(
        "v2ex",
        "owner",
        request,
        first["continuation"],
        collector=NativeCollector(http=http),
    )
    assert first["evidence"][0]["parentId"] == "topic:42"
    assert repeated["evidence"] == [] and "continuation" not in repeated
    assert repeated["coverage"]["replies"] == "partial"
    assert "exceeds visible pages" in repeated["coverage"]["reason"]


def test_stackexchange_parentage_and_backoff(native_site):
    http, _calls, _fail = native_site
    request = {
        "kind": "extract",
        "url": "https://stackoverflow.com/questions/10/topic",
        "language": "en",
    }
    cp = None
    pages = []
    for _ in range(4):
        result = collect_page(
            "stackoverflow", "owner", request, cp, collector=NativeCollector(http=http)
        )
        assert result["status"] in ("partial", "available"), result
        pages.append(result)
        cp = result.get("continuation")
    assert cp is None
    assert pages[1]["retryAfterMs"] == 1000
    assert pages[1]["evidence"][0]["parentId"] == "stackoverflow:question:10"
    assert pages[2]["evidence"][0]["parentId"] == "stackoverflow:question:10"
    assert pages[3]["evidence"][0]["parentId"] == "stackoverflow:answer:20"
    assert pages[3]["coverage"]["replies"] == "complete_for_requested_scope"
