"""Bounded public video/comment API pages; no transcript or identity inference.

Each call fetches one API page. Reply pages are drained before the next thread
page, so closing the foreground never starts an autonomous crawler.
"""

import re
from urllib.parse import parse_qs, urlencode, urlsplit

from .deep import collected, evidence, string
from .transport import SourceError

VIDEO = re.compile(r"[A-Za-z0-9_-]{11}")
COMMENT = re.compile(r"[A-Za-z0-9_.-]{1,256}")
LIMIT = 100


def video_id(raw):
    url = urlsplit(raw)
    host = (url.hostname or "").lower()
    if host in ("youtu.be", "www.youtu.be"):
        value = url.path.strip("/")
    elif host in (
        "youtube.com",
        "www.youtube.com",
        "m.youtube.com",
        "music.youtube.com",
    ):
        value = (
            parse_qs(url.query).get("v", [""])[0]
            if url.path == "/watch"
            else url.path.strip("/").split("/")[-1]
            if re.fullmatch(r"/(?:shorts|embed|live)/[^/]+/?", url.path)
            else ""
        )
    else:
        value = ""
    if not VIDEO.fullmatch(value):
        raise SourceError("unsupported", "Use a public YouTube video URL")
    return value


def items(data):
    if (
        not isinstance(data, dict)
        or not isinstance(data.get("items"), list)
        or len(data["items"]) > 100
        or any(not isinstance(row, dict) for row in data["items"])
    ):
        raise SourceError("failed", "Invalid YouTube API page")
    return data["items"]


def token(raw):
    if raw is not None and (
        not isinstance(raw, str)
        or not 1 <= len(raw) <= 4096
        or any(ord(c) < 33 or ord(c) > 126 for c in raw)
    ):
        raise SourceError("failed", "Invalid YouTube pagination token")
    return raw


def api(client, path, params, page_token=None):
    if not client.youtube_key:
        raise SourceError(
            "needs_configuration",
            "Set YOUTUBE_API_KEY for public video and comment collection",
        )
    if page_token is not None:
        params = {**params, "pageToken": token(page_token)}
    url = (
        "https://www.googleapis.com/youtube/v3/"
        + path
        + "?"
        + urlencode({**params, "key": client.youtube_key})
    )
    # A redirect may neither move the API key nor substitute a video/resource.
    return client.response(url, accepts=lambda destination: destination == url).json()


def snippet(row):
    value = row.get("snippet")
    if not isinstance(value, dict):
        raise SourceError("failed", "Missing YouTube snippet")
    return value


def comment(row, video, parent, request):
    key, data = string(row.get("id")), snippet(row)
    if (
        not COMMENT.fullmatch(key)
        or data.get("videoId", video) != video
        or data.get("parentId") != parent
        or not isinstance(data.get("textDisplay"), str)
    ):
        raise SourceError(
            "failed", "YouTube comment identity or text does not match its video/thread"
        )
    return evidence(
        "youtube",
        request,
        data["textDisplay"],
        url="https://www.youtube.com/watch?" + urlencode({"v": video, "lc": key}),
        canonicalUrl=f"https://www.youtube.com/watch?v={video}",
        externalId=key,
        parentId=parent if parent is not None else video,
        title="YouTube comment",
        author=string(data.get("authorDisplayName")) or None,
        publishedAt=string(data.get("publishedAt")) or None,
        metadata={
            "videoId": video,
            "authorIdentityVerified": False,
            "textFormat": "plainText",
            "reportedUpdatedAt": string(data.get("updatedAt")) or None,
        },
    )


def collect(client, request, cp):
    if request["kind"] == "discover":
        data = api(
            client,
            "search",
            {
                "part": "snippet",
                "type": "video",
                "maxResults": "20",
                "q": request.get("query", ""),
                "relevanceLanguage": request["language"],
            },
            cp.get("pageToken"),
        )
        candidates = []
        for row in items(data):
            key = (
                row.get("id", {}).get("videoId")
                if isinstance(row.get("id"), dict)
                else None
            )
            if not isinstance(key, str) or not VIDEO.fullmatch(key):
                raise SourceError(
                    "failed", "YouTube search returned a non-video identity"
                )
            details = snippet(row)
            candidates.append(
                {
                    "sourceId": "youtube",
                    "url": f"https://www.youtube.com/watch?v={key}",
                    "title": string(details.get("title")),
                    "snippet": string(details.get("description")),
                    "language": request["language"],
                    "discoveryMethod": "youtube_data_api",
                }
            )
        next_token = token(data.get("nextPageToken"))
        seen = cp.get("seenTokens", [])
        if not isinstance(seen, list) or any(token(value) is None for value in seen):
            raise SourceError("failed", "Invalid YouTube search checkpoint")
        repeated = next_token is not None and next_token in [*seen, cp.get("pageToken")]
        capped = cp["page"] >= LIMIT
        return {
            "status": "partial"
            if candidates and (repeated or capped)
            else "available"
            if candidates
            else "empty",
            "candidates": candidates,
            "warnings": ["Search pagination repeated or reached the bounded page limit"]
            if repeated or capped
            else [],
            "coverage": {
                "body": "unknown",
                "replies": "unknown",
                "scope": "API search window; descriptions are discovery leads",
            },
            **(
                {
                    "continuation": {
                        **cp,
                        "page": cp["page"] + 1,
                        "pageToken": next_token,
                        "seenTokens": [*seen, cp.get("pageToken")]
                        if cp.get("pageToken")
                        else seen,
                    }
                }
                if next_token and not repeated and not capped
                else {}
            ),
        }

    video = video_id(request["url"])
    if cp.get("videoId", video) != video:
        raise SourceError("access_denied", "YouTube checkpoint video changed")
    phase = cp["phase"]
    coverage = {
        "body": "full",
        "replies": "partial",
        "scope": "Public API window; descriptions are publisher context, never a transcript. Deleted, moderated and inaccessible comments are unavailable.",
    }
    if phase == "body":
        data = api(client, "videos", {"part": "snippet", "id": video})
        records = items(data)
        if not records:
            raise SourceError(
                "access_denied",
                "Video is missing or unavailable through the public API",
            )
        if len(records) != 1 or records[0].get("id") != video:
            raise SourceError("failed", "YouTube returned a different video")
        details = snippet(records[0])
        description = string(details.get("description"))
        body = evidence(
            "youtube",
            request,
            description,
            externalId=video,
            kind="product_description",
            title=string(details.get("title")),
            author=string(details.get("channelTitle")) or None,
            publishedAt=string(details.get("publishedAt")) or None,
            canonicalUrl=f"https://www.youtube.com/watch?v={video}",
            metadata={
                "channelId": string(details.get("channelId")),
                "authorIdentityVerified": False,
                "transcript": False,
            },
        )
        return collected(
            [body],
            coverage,
            {**cp, "videoId": video, "phase": "threads", "page": cp["page"] + 1},
        )
    if phase not in ("threads", "replies"):
        raise SourceError("failed", "Invalid YouTube checkpoint phase")
    queue = cp.get("replyQueue", [])
    if (
        not isinstance(queue, list)
        or len(queue) > 100
        or any(not isinstance(key, str) or not COMMENT.fullmatch(key) for key in queue)
    ):
        raise SourceError("failed", "Invalid YouTube reply queue")
    cursor = token(cp.get("pageToken"))
    seen = cp.get("seenTokens", [])
    if (
        not isinstance(seen, list)
        or len(seen) > LIMIT
        or any(not isinstance(value, str) for value in seen)
    ):
        raise SourceError("failed", "Invalid YouTube pagination history")
    batch = []
    endpoint, identity = ("comments", queue[0]) if queue else ("commentThreads", video)
    query = (
        {
            "part": "snippet",
            "parentId": identity,
            "maxResults": "100",
            "textFormat": "plainText",
        }
        if queue
        else {
            "part": "snippet,replies",
            "videoId": video,
            "maxResults": "100",
            "textFormat": "plainText",
        }
    )
    data = api(client, endpoint, query, cursor)
    for row in items(data):
        if endpoint == "comments":
            batch.append(comment(row, video, queue[0], request))
        else:
            details = snippet(row)
            top = details.get("topLevelComment")
            if details.get("videoId") != video or not isinstance(top, dict):
                raise SourceError(
                    "failed", "YouTube thread belongs to a different video"
                )
            batch.append(comment(top, video, None, request))
            replies = (
                row.get("replies", {}).get("comments", [])
                if isinstance(row.get("replies", {}), dict)
                else None
            )
            count = details.get("totalReplyCount")
            if (
                type(count) is not int
                or count < 0
                or not isinstance(replies, list)
                or len(replies) > count
                or any(not isinstance(item, dict) for item in replies)
            ):
                raise SourceError("failed", "Invalid YouTube reply coverage")
            for reply in replies:
                batch.append(comment(reply, video, top["id"], request))
            if count > len(replies):
                queue.append(top["id"])
    # Queue was originally empty for a thread page; do not confuse newly queued
    # reply work with the identity of the API page just consumed.
    next_token = token(data.get("nextPageToken"))
    page_identity = endpoint + ":" + identity + ":" + (cursor or "")
    next_identity = endpoint + ":" + identity + ":" + (next_token or "")
    repeated = page_identity in seen or bool(
        next_token and next_identity in [*seen, page_identity]
    )
    following = {
        **cp,
        "videoId": video,
        "page": cp["page"] + 1,
        "seenTokens": [*seen, page_identity],
    }
    if endpoint == "commentThreads":
        following.update(
            phase="replies" if queue else "threads",
            replyQueue=queue,
            pageToken=None if queue else next_token,
            nextThreads=next_token if queue else None,
        )
        remains = bool(queue or next_token)
    else:
        if not next_token:
            queue = queue[1:]
        next_threads = token(cp.get("nextThreads"))
        following.update(
            phase="replies" if queue else "threads",
            replyQueue=queue,
            pageToken=next_token if next_token else None if queue else next_threads,
            nextThreads=next_threads if queue else None,
        )
        remains = bool(queue or next_token or next_threads)
    limited = repeated or cp["page"] >= LIMIT
    if not remains and not limited:
        coverage["replies"] = "full"
    if request["kind"] == "replies":
        coverage["body"] = "unavailable"
    warnings = (
        [
            "Comment traversal repeated a cursor or reached the bounded page limit; coverage remains partial"
        ]
        if limited
        else []
    )
    return collected(
        batch, coverage, following if remains and not limited else None, warnings
    )
