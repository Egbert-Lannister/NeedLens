import json

from test_store_github_sources import site as shared_site

site = shared_site


def test_discourse_native_post_continuation_preserves_parent_and_missing_status(site):
    routes, calls, collect = site
    routes["/forum.example/t/12.json"] = (
        {
            "id": 12,
            "title": "Original topic",
            "post_stream": {
                "stream": [101, 102, 103],
                "posts": [
                    {
                        "id": 101,
                        "topic_id": 12,
                        "post_number": 1,
                        "cooked": "<p>The original problem</p>",
                    }
                ],
            },
        },
        {},
        200,
    )
    routes["/forum.example/t/12/posts.json?post_ids%5B%5D=102&post_ids%5B%5D=103"] = (
        {
            "post_stream": {
                "posts": [
                    {
                        "id": 102,
                        "topic_id": 12,
                        "post_number": 2,
                        "reply_to_post_number": 1,
                        "cooked": "<p>A native reply</p>",
                    }
                ]
            }
        },
        {},
        200,
    )
    request = {
        "kind": "extract",
        "url": "https://forum.example/t/original/12",
        "language": "en",
    }
    first = collect("discourse", request)
    assert first["continuation"]["pending"] == [102, 103]
    next_page = collect("discourse", request, first["continuation"])
    assert next_page["evidence"][0]["parentId"] == "topic:12:post:1"
    assert (
        next_page["coverage"]["replies"] == "partial"
        and "continuation" not in next_page
    )
    assert len(calls) == 2


def test_official_zhihu_preserves_returned_identity_full_excerpt_and_omissions(
    site, monkeypatch
):
    routes, calls, collect = site
    monkeypatch.setenv("ZHIHU_ACCESS_SECRET", "synthetic-zhihu-test")
    monkeypatch.delenv("ZHIHU_OPENAPI_BASE_URL", raising=False)
    content = "原文内容" * 250
    routes[
        "/developer.zhihu.com/api/v1/content/zhihu_search?Query=research&Count=10"
    ] = (
        {
            "Code": 0,
            "Data": {
                "HasMore": True,
                "Items": [
                    {
                        "ContentType": "answer",
                        "ContentID": "34",
                        "Url": "https://www.zhihu.com/question/12/answer/34",
                        "Title": "Original answer",
                        "ContentText": content,
                        "EditTime": 1700000000,
                        "CommentInfoList": [{"text": "No stable identity"}],
                    },
                    {
                        "ContentType": "answer",
                        "Url": "https://other.example/wrong",
                        "ContentText": "Wrong source",
                    },
                ],
            },
        },
        {},
        200,
    )
    response = collect(
        "zhihu", {"kind": "discover", "query": "research", "language": "zh"}
    )
    assert len(response["evidence"]) == 1
    item = response["evidence"][0]
    assert (
        item["text"] == content
        and item["canonicalUrl"] == "https://www.zhihu.com/question/12/answer/34"
    )
    assert (
        not item.get("publishedAt")
        and item["metadata"]["updatedAt"] == "2023-11-14T22:13:20.000Z"
    )
    assert item["metadata"]["omittedUnidentifiedCommentExcerpts"] == 1
    assert response["coverage"]["replies"] == "unknown" and response["warnings"]
    assert len(calls) == 1


def test_multiple_original_urls_checkpoint_and_unknown_source(site, monkeypatch):
    routes, calls, collect = site
    monkeypatch.setenv("WEB_SCRAPE_PROVIDER", "builtin")
    for suffix in ("one", "two"):
        routes["/example.com/" + suffix] = (
            f"<main>An original {suffix} page</main>".encode(),
            {},
            200,
        )
    request = {
        "kind": "extract",
        "urls": ["https://example.com/one", "https://example.com/two"],
        "language": "en",
    }
    first = collect("web", request)
    assert first["continuation"]["urlIndex"] == 1 and len(calls) == 1
    second = collect("web", request, first["continuation"])
    assert (
        "continuation" not in second
        and second["evidence"][0]["url"] == "https://example.com/two"
    )
    assert collect("unknown-source", request)["status"] == "unsupported"
    assert json.loads(json.dumps(first))["continuation"]["inner"] is None
