import copy
import json
from urllib.parse import urlencode

from test_store_github_sources import site as shared_site

site = shared_site

VIDEO = "Abcdef123_4"
REQUEST = {"kind": "extract", "url": f"https://youtu.be/{VIDEO}", "language": "en"}


def path(endpoint, params, cursor=None):
    return (
        "/www.googleapis.com/youtube/v3/"
        + endpoint
        + "?"
        + urlencode(
            {
                **params,
                **({"pageToken": cursor} if cursor else {}),
                "key": "synthetic-key",
            }
        )
    )


def comment(key, parent=None, text="I need my original notes"):
    return {
        "id": key,
        "snippet": {
            "videoId": VIDEO,
            "textDisplay": text,
            "authorDisplayName": "Unverified author",
            "publishedAt": "2026-10-01T00:00:00Z",
            **({"parentId": parent} if parent else {}),
        },
    }


def test_youtube_pages_complete_missing_replies_and_preserve_identity(
    site, monkeypatch
):
    routes, calls, collect = site
    monkeypatch.delenv("YOUTUBE_API_KEY", raising=False)
    assert collect("youtube", REQUEST)["status"] == "needs_configuration"
    assert not calls
    monkeypatch.setenv("YOUTUBE_API_KEY", "synthetic-key")
    routes[path("videos", {"part": "snippet", "id": VIDEO})] = (
        {
            "items": [
                {
                    "id": VIDEO,
                    "snippet": {
                        "title": "Original video",
                        "description": "Publisher describes a tool",
                        "channelTitle": "Publisher",
                    },
                }
            ]
        },
        {},
        200,
    )
    threads_params = {
        "part": "snippet,replies",
        "videoId": VIDEO,
        "maxResults": "100",
        "textFormat": "plainText",
    }
    thread = lambda key, count: {
        "id": "thread-" + key,
        "snippet": {
            "videoId": VIDEO,
            "totalReplyCount": count,
            "topLevelComment": comment(key),
        },
    }
    routes[path("commentThreads", threads_params)] = (
        {
            "items": [
                {**thread("top1", 3), "replies": {"comments": [comment("r1", "top1")]}},
                thread("top2", 1),
            ],
            "nextPageToken": "thread-page2",
        },
        {},
        200,
    )
    reply_params = lambda parent: {
        "part": "snippet",
        "parentId": parent,
        "maxResults": "100",
        "textFormat": "plainText",
    }
    routes[path("comments", reply_params("top1"))] = (
        {
            "items": [comment("r1", "top1"), comment("r2", "top1")],
            "nextPageToken": "reply-page2",
        },
        {},
        200,
    )
    routes[path("comments", reply_params("top1"), "reply-page2")] = (
        {"items": [comment("r3", "top1")]},
        {},
        200,
    )
    routes[path("comments", reply_params("top2"))] = (
        {"items": [comment("r4", "top2")]},
        {},
        200,
    )
    routes[path("commentThreads", threads_params, "thread-page2")] = (
        {"items": [thread("top3", 0)]},
        {},
        200,
    )

    body = collect("youtube", REQUEST)
    assert body["status"] == "partial" and len(calls) == 1
    assert body["evidence"][0]["kind"] == "product_description"
    assert body["evidence"][0]["metadata"]["transcript"] is False
    pages = [body]
    while "continuation" in pages[-1]:
        pages.append(collect("youtube", REQUEST, pages[-1]["continuation"]))
        assert len(pages) < 8
    assert len(pages) == len(calls) == 6
    assert [len(page["evidence"]) for page in pages] == [1, 3, 2, 1, 1, 1]
    assert pages[-1]["coverage"]["replies"] == "full"
    assert [item["parentId"] for item in pages[1]["evidence"]] == [VIDEO, "top1", VIDEO]
    assert "synthetic-key" not in json.dumps(pages)
    assert all(
        item["metadata"]["languageVerified"] is False
        for page in pages
        for item in page["evidence"]
    )
    assert (
        collect(
            "youtube",
            {**REQUEST, "url": "https://youtu.be/Xbcdef123_4"},
            body["continuation"],
        )["status"]
        == "access_denied"
    )
    # A denial on the next page does not erase the separately committed body.
    routes[path("commentThreads", threads_params)] = (
        {"error": "commentsDisabled"},
        {},
        403,
    )
    assert (
        collect("youtube", REQUEST, body["continuation"])["status"] == "access_denied"
    )
    assert body["evidence"][0]["text"] == "Publisher describes a tool"
    routes[path("commentThreads", threads_params)] = (
        {
            "items": [
                {
                    **thread("top1", 0),
                    "snippet": {
                        "videoId": "OtherVideo1",
                        "totalReplyCount": 0,
                        "topLevelComment": comment("top1"),
                    },
                }
            ]
        },
        {},
        200,
    )
    assert collect("youtube", REQUEST, body["continuation"])["status"] == "failed"
    bad = copy.deepcopy(pages[1]["continuation"])
    routes[path("comments", reply_params("top1"))] = (
        {"items": [comment("unrelated", "top9")]},
        {},
        200,
    )
    assert collect("youtube", REQUEST, bad)["status"] == "failed"


def test_youtube_search_and_reply_cursor_cycles_are_bounded(site, monkeypatch):
    routes, calls, collect = site
    monkeypatch.setenv("YOUTUBE_API_KEY", "synthetic-key")
    request = {"kind": "discover", "query": "notes", "language": "en"}
    params = {
        "part": "snippet",
        "type": "video",
        "maxResults": "20",
        "q": "notes",
        "relevanceLanguage": "en",
    }
    data = {
        "items": [
            {
                "id": {"videoId": VIDEO},
                "snippet": {"title": "Notes", "description": "Search snippet"},
            }
        ],
        "nextPageToken": "repeat",
    }
    routes[path("search", params)] = (data, {}, 200)
    routes[path("search", params, "repeat")] = (data, {}, 200)
    first = collect("youtube", request)
    second = collect("youtube", request, first["continuation"])
    assert second["status"] == "partial" and "continuation" not in second
    assert first["candidates"][0]["url"] == f"https://www.youtube.com/watch?v={VIDEO}"
    request = {**REQUEST, "kind": "replies"}
    params = {
        "part": "snippet,replies",
        "videoId": VIDEO,
        "maxResults": "100",
        "textFormat": "plainText",
    }
    data = {
        "items": [
            {
                "snippet": {
                    "videoId": VIDEO,
                    "totalReplyCount": 0,
                    "topLevelComment": comment("top1"),
                }
            }
        ],
        "nextPageToken": "repeat",
    }
    routes[path("commentThreads", params)] = (data, {}, 200)
    routes[path("commentThreads", params, "repeat")] = (data, {}, 200)
    first = collect("youtube", request)
    second = collect("youtube", request, first["continuation"])
    assert second["status"] == "partial" and "continuation" not in second
    assert second["coverage"]["body"] == "unavailable"
    assert second["coverage"]["replies"] == "partial" and len(calls) == 4
