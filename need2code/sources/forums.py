"""Public Discourse posts and official Zhihu search content, with native identities."""

import os
import re
import time
from urllib.parse import urlencode, urlsplit

from need2code.compat import utf16_slice

from .catalog import accepts_url
from .deep import collected, date, evidence, html, rows, string
from .services import configured_request
from .transport import SourceError, parse_public_url


def discourse(client, request, cp):
    parsed = urlsplit(request.get("url", ""))
    match = re.fullmatch(r"/t/(?:[^/]+/)?([0-9]+)(?:/[0-9]+)?/?", parsed.path)
    if not match:
        raise SourceError("unsupported", "Supply an original Discourse topic URL")
    root = match[1]
    origin = f"{parsed.scheme}://{parsed.netloc}"
    remaining = cp.get("pending", [])
    if not isinstance(remaining, list) or any(
        type(key) is not int or key <= 0 for key in remaining
    ):
        raise SourceError("failed", "Invalid Discourse post checkpoint")
    if cp["phase"] == "body":
        data = client.json(f"{origin}/t/{root}.json")
        if str(data.get("id")) != root or not isinstance(data.get("post_stream"), dict):
            raise SourceError("failed", "Discourse returned a different topic")
        stream = data["post_stream"]
        records = rows(stream.get("posts"))
        returned = {item.get("id") for item in records}
        remaining = [key for key in stream.get("stream", []) if key not in returned]
        title = string(data.get("title"))
    else:
        if not remaining:
            raise SourceError("failed", "Missing Discourse post continuation")
        data = client.json(
            f"{origin}/t/{root}/posts.json?"
            + urlencode([("post_ids[]", key) for key in remaining[:20]])
        )
        records = rows((data.get("post_stream") or {}).get("posts"))
        if any(item.get("id") not in remaining[:20] for item in records):
            raise SourceError(
                "failed", "Discourse continuation returned unrequested posts"
            )
        returned = {item.get("id") for item in records}
        missing = [key for key in remaining[:20] if key not in returned]
        remaining = remaining[20:]
        title = cp.get("title", "")
        cp = {**cp, "unavailable": cp.get("unavailable", False) or bool(missing)}
    items = []
    for row in records:
        number = row.get("post_number")
        if type(number) is not int or number < 1 or str(row.get("topic_id")) != root:
            raise SourceError("failed", "Invalid Discourse topic/post identity")
        items.append(
            evidence(
                "discourse",
                request,
                html(row.get("cooked")),
                externalId=f"topic:{root}:post:{number}",
                parentId=f"topic:{root}:post:{row.get('reply_to_post_number') or 1}"
                if number > 1
                else None,
                url=f"{origin}/t/{root}/{number}",
                title=title,
                author=row.get("username"),
                publishedAt=row.get("created_at"),
                votes=row.get("like_count"),
                method="discourse_public_json",
                metadata={
                    "nativePostId": row.get("id"),
                    "updatedAt": row.get("updated_at"),
                },
            )
        )
    return collected(
        items,
        {
            "body": "complete",
            "replies": "partial"
            if remaining or cp.get("unavailable")
            else "complete_for_requested_scope",
            "scope": "Public topic post stream; unavailable/deleted posts are not reconstructed",
        },
        {**cp, "phase": "replies", "pending": remaining, "title": title}
        if remaining
        else None,
    )


def zhihu_search(client, request, cp):
    secret = os.environ.get("ZHIHU_ACCESS_SECRET") or os.environ.get(
        "ZHIHU_OPENAPI_SECRET"
    )
    if not secret:
        raise SourceError(
            "needs_configuration", "Zhihu official search secret is not configured"
        )
    if cp.get("next") or cp.get("page", 1) != 1:
        raise SourceError(
            "unsupported", "Official search did not expose a stable continuation cursor"
        )
    query = utf16_slice(" ".join(request.get("query", "").split()), 0, 100)
    if len(query) < 2:
        raise SourceError("failed", "Zhihu query must have at least two characters")
    target = "https://developer.zhihu.com/api/v1/content/zhihu_search?" + urlencode(
        {"Query": query, "Count": 10}
    )
    base = os.environ.get("ZHIHU_OPENAPI_BASE_URL")
    if base:
        response = configured_request(
            base,
            "api/v1/content/zhihu_search",
            params={"Query": query, "Count": 10},
            token=secret,
            headers={"X-Request-Timestamp": str(int(time.time()))},
            cancelled=client.cancelled,
            deadline=client.deadline,
        )
    else:
        response = client.response(
            target,
            headers={
                "Authorization": f"Bearer {secret}",
                "X-Request-Timestamp": str(int(time.time())),
            },
            accepts=lambda url: url == target,
        )
    envelope = response.json()
    if envelope.get("Code", envelope.get("code", 0)) not in (0, 200):
        raise SourceError(
            "failed", "Zhihu official search returned an unsuccessful business status"
        )
    data = envelope.get("Data", envelope.get("data"))
    if not isinstance(data, dict) or not isinstance(data.get("Items"), list):
        raise SourceError("failed", "Invalid official search payload")
    items, candidates = [], []
    for row in rows(data["Items"])[:10]:
        try:
            url = str(parse_public_url(row.get("Url")))
        except SourceError:
            continue
        if not accepts_url("zhihu", url):
            continue
        parsed, kind, body = (
            urlsplit(url),
            string(row.get("ContentType")).lower(),
            string(row.get("ContentText")),
        )
        structured = (
            kind == "answer"
            and parsed.hostname in ("zhihu.com", "www.zhihu.com")
            and re.fullmatch(r"/(?:question/[0-9]+/)?answer/[0-9]+/?", parsed.path)
            or kind == "article"
            and parsed.hostname == "zhuanlan.zhihu.com"
            and re.fullmatch(r"/p/[0-9]+/?", parsed.path)
            or kind == "question"
            and parsed.hostname in ("zhihu.com", "www.zhihu.com")
            and re.fullmatch(r"/question/[0-9]+/?", parsed.path)
        )
        candidates.append(
            {
                "sourceId": "zhihu",
                "url": url,
                "title": string(row.get("Title")),
                "language": request["language"],
                "discoveryMethod": "zhihu_openapi_search",
                **({"snippet": utf16_slice(body, 0, 500)} if not structured else {}),
            }
        )
        if structured and body.strip():
            items.append(
                evidence(
                    "zhihu",
                    {**request, "url": url},
                    body,
                    externalId=f"{kind}:{row['ContentID']}"
                    if row.get("ContentID")
                    else None,
                    title=string(row.get("Title")),
                    author=row.get("AuthorName"),
                    kind="article" if kind == "article" else "discussion",
                    method="zhihu_openapi_search_content",
                    completeness="partial",
                    metadata={
                        "providerContentType": kind,
                        "updatedAt": date(row.get("EditTime")),
                        "originalIdentity": "provider_returned_content_url",
                        "bodyCoverage": "partial",
                        "repliesCoverage": "unknown",
                        "omittedUnidentifiedCommentExcerpts": len(
                            row.get("CommentInfoList") or []
                        ),
                        "limitations": [
                            "Official search may return an excerpt. EditTime is not publication time. Unidentified comment excerpts are not independent replies."
                        ],
                    },
                )
            )
    return {
        **collected(
            items,
            {
                "body": "partial",
                "replies": "unknown",
                "scope": "Official search content attributed only to each returned original URL; no substitute for requested detail",
            },
            warnings=[
                "Additional ranked results exist but no stable continuation was supplied"
            ]
            if data.get("HasMore")
            else [],
        ),
        "candidates": candidates,
    }
