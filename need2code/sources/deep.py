"""One native source page/batch. The caller owns the durable checkpoint commit."""

import copy
import os
import re
import time
from collections.abc import Callable
from datetime import UTC, datetime
from urllib.parse import parse_qs, quote, urlencode, urlsplit

from need2code.compat import iso_milliseconds, utf16_length, utf16_slice
from need2code.core.http import ApiError
from need2code.parsers.document import extract_document
from need2code.research.identity import bound_hash, stringify

from .catalog import accepts_url, source_catalog
from .transport import PageSizeExceeded, PublicHttp, SourceError


def checkpoint(source_id, owner, request, saved=None):
    identity = [
        source_id,
        owner,
        *[
            request.get(key)
            for key in ("kind", "url", "query", "urls", "language", "region")
        ],
    ]
    options = {
        key: request[key] for key in ("limit", "includeComments") if key in request
    }
    if options:
        identity.append({"githubOptions": options})
    digest = bound_hash(identity)
    if saved is None:
        return {
            "v": 1,
            "binding": digest,
            "phase": "replies" if request["kind"] == "replies" else "body",
            "page": 1,
        }
    if (
        not isinstance(saved, dict)
        or saved.get("v") != 1
        or saved.get("binding") != digest
        or not isinstance(saved.get("phase"), str)
        or utf16_length(stringify(saved)) > 1_000_000
    ):
        raise SourceError(
            "access_denied", "Invalid or mismatched collection checkpoint"
        )
    if "page" in saved and (
        type(saved["page"]) is not int or not 1 <= saved["page"] < 2**53
    ):
        raise SourceError("failed", "Invalid page checkpoint")
    return copy.deepcopy(saved)


def string(value):
    return value if isinstance(value, str) else ""


def identifier(value):
    return (
        str(value)
        if isinstance(value, (str, int)) and not isinstance(value, bool)
        else ""
    )


def rows(value):
    return (
        [item if isinstance(item, dict) else {} for item in value]
        if isinstance(value, list)
        else []
    )


def date(value):
    if isinstance(value, (int, float)) and not isinstance(value, bool) and value > 0:
        try:
            return iso_milliseconds(datetime.fromtimestamp(value, UTC))
        except (ValueError, OverflowError, OSError):
            return None
    return string(value) or None


def html(value):
    value = string(value)
    return extract_document(value)["content"] if value else ""


def evidence(source_id, request, body, **extra):
    result = {
        "sourceId": source_id,
        "url": request.get("url", ""),
        "text": body,
        "kind": "discussion",
        "retrievedAt": iso_milliseconds(datetime.now(UTC)),
        "language": request["language"],
        "method": "public_native_api:python-document-v1",
        "completeness": "full",
        **extra,
    }
    if "url" in request:
        result.setdefault("canonicalUrl", request["url"])
    if "region" in request:
        result["market"] = request["region"]
    result["metadata"] = {
        "languageVerified": False,
        "languageDetection": "request_hint_unverified",
        "marketVerified": False,
        **extra.get("metadata", {}),
    }
    return {key: value for key, value in result.items() if value is not None}


def collected(items, coverage, continuation=None, warnings=None):
    useful = [item for item in items if item["text"].strip()]
    status = (
        "empty"
        if not useful
        else "partial"
        if continuation
        or coverage["replies"] == "partial"
        or coverage["body"] == "partial"
        else "available"
    )
    result = {
        "status": status,
        "evidence": useful,
        "coverage": coverage,
        "warnings": warnings or [],
    }
    if continuation is not None:
        result["continuation"] = continuation
    return result


class NativeCollector:
    def __init__(
        self,
        *,
        http=None,
        cancelled=lambda: False,
        timeout=40,
        v2ex_token=None,
        stackexchange_key=None,
        reddit_access_approved=False,
        reddit_token=None,
        reddit_user_agent=None,
        github_token=None,
        tavily_key=None,
        firecrawl_key=None,
        youtube_key=None,
    ):
        self.http = http or PublicHttp(timeout=min(timeout, 30))
        # Local-only policy and receipt. Neither field comes from a source.
        self.page_guard: Callable[[str], bool] | None = None
        self.size_failure: PageSizeExceeded | None = None
        self.cancelled = cancelled
        self.deadline = time.monotonic() + timeout
        self.v2ex_token = v2ex_token
        self.stackexchange_key = stackexchange_key
        self.reddit_access_approved = reddit_access_approved
        self.reddit_token = reddit_token
        self.reddit_user_agent = reddit_user_agent
        self.github_token = github_token
        self.tavily_key, self.firecrawl_key = tavily_key, firecrawl_key
        self.youtube_key = youtube_key or os.environ.get("YOUTUBE_API_KEY")

    def json(self, url, headers=None):
        return self.response(url, headers=headers).json()

    def response(self, url, headers=None, *, accepts=None, content=None):
        if self.cancelled():
            raise SourceError("cancelled", "Collection cancelled")
        if time.monotonic() >= self.deadline:
            raise SourceError("failed", "Collection batch deadline exceeded")
        expected = urlsplit(url)
        send = self.http.get if content is None else self.http.post
        if self.page_guard is not None:
            guard, scope = self.page_guard, accepts
            if content is not None or scope is None:
                raise SourceError("blocked", "Page policy requires direct public GET")

            def permitted(target):
                return scope(target) and guard(target)

            accepts = permitted
        response = send(
            url,
            **({"content": content} if content is not None else {}),
            headers=headers,
            cancelled=self.cancelled,
            deadline=self.deadline,
            accepts=accepts
            or (
                lambda target: (
                    urlsplit(target).scheme == expected.scheme
                    and urlsplit(target).netloc == expected.netloc
                )
            ),
        )
        if response.status in (401, 403):
            raise SourceError("access_denied", "Source access was denied")
        if response.status == 429:
            raise SourceError(
                "rate_limited", "Source rate limit reached; checkpoint unchanged"
            )
        if not 200 <= response.status < 300:
            raise SourceError("failed", f"Source returned HTTP {response.status}")
        if time.monotonic() >= self.deadline:
            raise SourceError("failed", "Collection batch deadline exceeded")
        return response

    def hackernews(self, request, cp):
        if request["kind"] == "discover":
            page = cp.get("page", 1)
            data = self.json(
                f"https://hn.algolia.com/api/v1/search?query={quote(request.get('query', ''), safe='')}&tags=story&hitsPerPage=30&page={page - 1}"
            )
            candidates = [
                {
                    "sourceId": "hackernews",
                    "url": f"https://news.ycombinator.com/item?id={identifier(row.get('objectID'))}",
                    "title": string(row.get("title")),
                    "snippet": html(row.get("story_text")),
                    "language": request["language"],
                    "discoveryMethod": "algolia_hn_search",
                    **({"region": request["region"]} if "region" in request else {}),
                }
                for row in rows(data.get("hits"))
            ]
            result = {
                "status": "available" if candidates else "empty",
                "candidates": candidates,
                "coverage": {
                    "body": "unknown",
                    "replies": "unknown",
                    "scope": "Algolia returned search window",
                },
                "warnings": [],
            }
            if page < data.get("nbPages", 0):
                result["continuation"] = {**cp, "page": page + 1}
            return result
        root = parse_qs(urlsplit(request["url"]).query).get("id", [""])[0]
        if not re.fullmatch(r"[0-9]+", root):
            raise SourceError("unsupported", "Use an HN item URL")
        queue = cp.get("ids", [root])
        seen = cp.get("seen", [])
        if (
            not isinstance(queue, list)
            or not isinstance(seen, list)
            or any(
                not isinstance(key, str) or not re.fullmatch(r"[0-9]+", key)
                for key in queue + seen
            )
        ):
            raise SourceError("failed", "Invalid item-tree checkpoint")
        batch, rest = queue[:20], queue[20:]
        seen = list(dict.fromkeys(seen))
        items, changes = [], []
        for key in batch:
            row = self.json(f"https://hacker-news.firebaseio.com/v0/item/{key}.json")
            if key not in seen:
                seen.append(key)
            if not row or row.get("dead") or row.get("deleted"):
                changes.append(
                    {
                        "externalId": key,
                        "deleted": True,
                        "observedAt": iso_milliseconds(datetime.now(UTC)),
                    }
                )
                continue
            if identifier(row.get("id")) != key:
                raise SourceError("failed", "HN returned a mismatched item identity")
            for child in row.get("kids", []):
                child = identifier(child)
                if (
                    child
                    and child not in seen
                    and child not in batch
                    and child not in rest
                ):
                    rest.append(child)
            if string(row.get("text")):
                items.append(
                    evidence(
                        "hackernews",
                        request,
                        html(row["text"]),
                        externalId=key,
                        parentId=identifier(row["parent"])
                        if row.get("parent")
                        else None,
                        title=string(row.get("title")),
                        url=f"https://news.ycombinator.com/item?id={key}",
                        author=string(row.get("by")),
                        publishedAt=date(row.get("time")),
                        votes=row.get("score"),
                    )
                )
        count = cp.get("count", 0) + sum(bool(item.get("parentId")) for item in items)
        unavailable = root in batch and any(
            item["externalId"] == root and item["deleted"] for item in changes
        )
        return {
            **collected(
                items,
                {
                    "body": "unavailable" if unavailable else "complete",
                    "replies": "unknown"
                    if unavailable
                    else "partial"
                    if rest
                    else "complete_for_requested_scope"
                    if count
                    else "none_confirmed",
                    "scope": "Reachable Firebase item tree; deleted/dead item bodies are not recovered",
                },
                {**cp, "phase": "replies", "ids": rest, "seen": seen, "count": count}
                if rest
                else None,
            ),
            "changes": changes,
        }

    def reddit(self, request, cp):
        if self.reddit_access_approved is not True:
            raise SourceError(
                "access_denied",
                "Reddit Data API access qualification must be confirmed before API use",
            )
        if not self.reddit_token or not self.reddit_user_agent:
            raise SourceError(
                "needs_configuration",
                "Configure an approved Reddit API application's token and user agent",
            )
        headers = {
            "Authorization": f"Bearer {self.reddit_token}",
            "User-Agent": self.reddit_user_agent,
        }
        if request["kind"] == "discover":
            params = {
                "q": request.get("query", ""),
                "sort": "relevance",
                "limit": "50",
                "raw_json": "1",
                "type": "link",
            }
            if cp.get("next"):
                params["after"] = cp["next"]
            listing = self.json(
                "https://oauth.reddit.com/search?" + urlencode(params), headers
            )["data"]
            candidates = []
            for entry in rows(listing.get("children")):
                row = entry.get("data", {})
                permalink = string(row.get("permalink"))
                if not permalink.startswith("/") or permalink.startswith("//"):
                    continue
                candidates.append(
                    {
                        "sourceId": "reddit",
                        "url": "https://www.reddit.com" + permalink,
                        "title": string(row.get("title")),
                        "snippet": utf16_slice(string(row.get("selftext")), 0, 500),
                        "language": request["language"],
                        "discoveryMethod": "reddit_approved_oauth_api",
                        **(
                            {"region": request["region"]} if "region" in request else {}
                        ),
                    }
                )
            next_cursor = string(listing.get("after"))
            return {
                "status": "available" if candidates else "empty",
                "candidates": candidates,
                **(
                    {"continuation": {**cp, "next": next_cursor}}
                    if next_cursor and next_cursor != cp.get("next")
                    else {}
                ),
                "coverage": {
                    "body": "unknown",
                    "replies": "unknown",
                    "scope": "Reddit OAuth search listing; ranking and result-window limits apply",
                },
                "warnings": [
                    "Repeated listing cursor; stopped without claiming exhaustive search."
                ]
                if next_cursor and next_cursor == cp.get("next")
                else [],
            }
        match = re.search(
            r"/comments/([a-z0-9]+)", urlsplit(request["url"]).path, re.IGNORECASE
        )
        if not match:
            raise SourceError("unsupported", "Use a Reddit comments/thread URL")
        post = match[1].lower()
        pending, previous = cp.get("pending", []), cp.get("seen", [])
        if not isinstance(pending, list) or any(
            not isinstance(key, str)
            or not re.fullmatch(r"[a-z0-9]+", key, re.IGNORECASE)
            for key in pending
        ):
            raise SourceError("failed", "Invalid Reddit pending-comment checkpoint")
        if not isinstance(previous, list) or any(
            not isinstance(key, str)
            or not re.fullmatch(r"t[13]_[a-z0-9]+", key, re.IGNORECASE)
            for key in previous
        ):
            raise SourceError("failed", "Invalid Reddit seen-comment checkpoint")
        if type(cp.get("count", 0)) is not int or cp.get("count", 0) < 0:
            raise SourceError("failed", "Invalid Reddit count checkpoint")
        if pending:
            params = {
                "link_id": "t3_" + post,
                "children": ",".join(pending[:20]),
                "api_type": "json",
                "raw_json": "1",
                "sort": "old",
            }
            response = self.json(
                "https://oauth.reddit.com/api/morechildren?" + urlencode(params),
                headers,
            )
            payload = response["json"]
            if payload.get("errors"):
                raise SourceError(
                    "failed", "Reddit rejected the comment continuation request"
                )
            queue = rows(payload["data"]["things"])
        else:
            response = self.json(
                f"https://oauth.reddit.com/comments/{post}?limit=100&depth=10&raw_json=1&sort=old",
                headers,
            )
            if not isinstance(response, list) or not response:
                raise SourceError("failed", "Reddit thread response is not a listing")
            queue = [
                entry
                for part in rows(response)
                for entry in rows(part.get("data", {}).get("children"))
            ]
        remaining, seen = pending[20:], list(dict.fromkeys(previous))
        seen_set = set(seen)
        items, changes = [], []
        incomplete = cp.get("exhausted", False)
        index = 0
        while index < len(queue):
            if (
                len(queue) > 10000
                or time.monotonic() >= self.deadline
                or self.cancelled()
            ):
                raise SourceError(
                    "failed", "Reddit tree exceeds the controlled collection batch"
                )
            entry = queue[index]
            index += 1
            row, kind = entry.get("data", {}), entry.get("kind")
            if kind == "more":
                children = row.get("children", [])
                if not isinstance(children, list) or any(
                    not isinstance(child, str)
                    or not re.fullmatch(r"[a-z0-9]+", child, re.IGNORECASE)
                    for child in children
                ):
                    raise SourceError("failed", "Invalid Reddit continuation IDs")
                if not children and row.get("count", 0) > 0:
                    incomplete = True
                for child in children:
                    if child in pending[:20] and f"t1_{child}" not in seen_set:
                        incomplete = True
                        continue
                    if f"t1_{child}" not in seen_set and child not in remaining:
                        remaining.append(child)
                continue
            if kind not in ("t1", "t3"):
                continue
            full_id = string(row.get("name")) or f"{kind}_{identifier(row.get('id'))}"
            if not re.fullmatch(rf"{kind}_[a-z0-9]+", full_id, re.IGNORECASE):
                raise SourceError("failed", "Invalid Reddit post/comment identity")
            if (
                kind == "t3"
                and full_id != "t3_" + post
                or kind == "t1"
                and row.get("link_id") not in (None, "t3_" + post)
            ):
                raise SourceError(
                    "blocked", "Reddit response changed the requested thread"
                )
            if kind == "t1":
                parent = string(row.get("parent_id"))
                if not re.fullmatch(r"t[13]_[a-z0-9]+", parent, re.IGNORECASE) or (
                    parent.startswith("t3_") and parent != "t3_" + post
                ):
                    raise SourceError(
                        "blocked", "Reddit comment has no valid in-thread parent"
                    )
            replies = row.get("replies")
            if isinstance(replies, dict):
                queue.extend(rows(replies.get("data", {}).get("children")))
            if full_id in seen_set:
                continue
            seen_set.add(full_id)
            seen.append(full_id)
            body = string(row.get("selftext") if kind == "t3" else row.get("body"))
            if body in ("[deleted]", "[removed]"):
                changes.append(
                    {
                        "externalId": full_id,
                        "deleted": True,
                        "observedAt": iso_milliseconds(datetime.now(UTC)),
                    }
                )
                continue
            permalink = string(row.get("permalink"))
            if body:
                items.append(
                    evidence(
                        "reddit",
                        request,
                        body,
                        externalId=full_id,
                        parentId=string(row.get("parent_id")) if kind == "t1" else None,
                        title=string(row.get("title")),
                        author=string(row.get("author")),
                        url="https://www.reddit.com" + permalink
                        if permalink.startswith("/") and not permalink.startswith("//")
                        else request["url"],
                        publishedAt=date(row.get("created_utc")),
                        votes=row.get("score")
                        if type(row.get("score")) in (int, float)
                        else None,
                        method="approved_reddit_oauth_api",
                        metadata={
                            "contentRemoved": bool(row.get("removed_by_category")),
                            **(
                                {"updatedAt": date(row["edited"])}
                                if type(row.get("edited")) in (int, float)
                                else {}
                            ),
                        },
                    )
                )
        if pending and any("t1_" + child not in seen_set for child in pending[:20]):
            incomplete = True
        count = cp.get("count", 0) + sum(bool(item.get("parentId")) for item in items)
        return {
            **collected(
                items,
                {
                    "body": "complete",
                    "replies": "partial"
                    if remaining or incomplete
                    else "complete_for_requested_scope"
                    if count
                    else "none_confirmed",
                    "scope": "Approved OAuth-visible post/comment tree; moderation-hidden and unavailable branches excluded",
                    **(
                        {
                            "reason": "Some comment branches were unavailable from the authorized API"
                        }
                        if incomplete
                        else {}
                    ),
                },
                {
                    **cp,
                    "phase": "replies",
                    "pending": remaining,
                    "seen": seen,
                    "count": count,
                    "exhausted": incomplete,
                }
                if remaining
                else None,
            ),
            "changes": changes,
        }

    def v2ex(self, request, cp):
        if request["kind"] == "discover":
            raise SourceError(
                "needs_configuration",
                "V2EX discovery requires a configured site-search provider",
            )
        url = urlsplit(request["url"])
        match = re.match(r"^/t/([0-9]+)", url.path)
        if not match:
            raise SourceError("unsupported", "Use a V2EX topic URL")
        root = match[1]
        token = self.v2ex_token
        headers = {"Authorization": "Bearer " + token} if token else None
        if cp["phase"] == "body":
            raw = self.json(
                f"https://www.v2ex.com/api/v2/topics/{root}"
                if token
                else f"https://www.v2ex.com/api/topics/show.json?id={root}",
                headers,
            )
            row = raw.get("result", {}) if token else next(iter(rows(raw)), {})
            if not row.get("id"):
                return collected(
                    [],
                    {
                        "body": "unavailable",
                        "replies": "unknown",
                        "scope": "Topic not returned",
                    },
                )
            if identifier(row["id"]) != root:
                raise SourceError("failed", "V2EX returned a mismatched topic")
            total = row.get("replies") or 0
            return collected(
                [
                    evidence(
                        "v2ex",
                        request,
                        string(row.get("content")) or html(row.get("content_rendered")),
                        externalId=f"topic:{root}",
                        author=string((row.get("member") or {}).get("username")),
                        title=string(row.get("title")),
                        publishedAt=date(row.get("created")),
                        metadata={
                            "rawExternalId": root,
                            "updatedAt": date(row.get("last_modified")),
                        },
                    )
                ],
                {
                    "body": "complete",
                    "replies": "partial" if total else "none_confirmed",
                    "scope": "V2EX visible topic/reply pages; flat replies preserve topic parent only",
                },
                {**cp, "phase": "replies", "page": 1, "total": total, "count": 0}
                if total
                else None,
            )
        if cp["phase"] != "replies":
            raise SourceError("failed", "Invalid V2EX checkpoint phase")
        page = cp.get("page", 1)
        raw = self.json(
            f"https://www.v2ex.com/api/v2/topics/{root}/replies?p={page}"
            if token
            else f"https://www.v2ex.com/api/replies/show.json?topic_id={root}&page={page}",
            headers,
        )
        seen = cp.get("seen", [])
        records = [
            row
            for row in rows(raw.get("result") if token else raw)
            if identifier(row.get("id")) not in seen
        ]
        count = cp.get("count", 0) + len(records)
        more = bool(records) and ("total" not in cp or count < cp["total"])
        incomplete = "total" in cp and count < cp["total"]
        next_cp = (
            {
                **cp,
                "page": page + 1,
                "count": count,
                "seen": list(
                    dict.fromkeys(
                        [*seen, *[identifier(row.get("id")) for row in records]]
                    )
                ),
            }
            if more
            else None
        )
        coverage = {
            "body": "complete",
            "replies": "partial"
            if more or incomplete
            else "complete_for_requested_scope"
            if count
            else "none_confirmed",
            "scope": "Returned V2EX reply pages; mentions are not structural parent links",
        }
        if incomplete and not more:
            coverage["reason"] = (
                "Reply count exceeds visible pages; remaining replies inaccessible or changed"
            )
        return collected(
            [
                evidence(
                    "v2ex",
                    request,
                    string(row.get("content")) or html(row.get("content_rendered")),
                    externalId=f"reply:{identifier(row.get('id'))}",
                    parentId=f"topic:{root}",
                    url=f"{url.scheme}://{url.netloc}/t/{root}#reply{identifier(row.get('id'))}",
                    author=string((row.get("member") or {}).get("username")),
                    publishedAt=date(row.get("created")),
                    metadata={
                        "rawExternalId": identifier(row.get("id")),
                        "updatedAt": date(row.get("last_modified")),
                        "replyRelation": "topic_parent_only",
                    },
                )
                for row in records
            ],
            coverage,
            next_cp,
        )

    def stackexchange(self, request, cp):
        parsed = urlsplit(request["url"]) if request.get("url") else None
        host = (
            parsed.hostname.removeprefix("www.")
            if parsed and parsed.hostname
            else "stackoverflow.com"
        )
        if host not in (
            "stackoverflow.com",
            "superuser.com",
            "serverfault.com",
            "askubuntu.com",
        ) and not re.fullmatch(r"[a-z0-9-]+\.stackexchange\.com", host):
            raise SourceError(
                "unsupported", "Use a supported Stack Exchange question URL"
            )
        site = host.split(".")[0]
        page = cp.get("page", 1)
        common = f"site={site}&filter=withbody&pagesize=50&page={page}"
        if self.stackexchange_key:
            common += "&key=" + quote(self.stackexchange_key, safe="")
        match = re.search(r"/(?:questions|q)/([0-9]+)", parsed.path) if parsed else None
        root = match[1] if match else None
        phase = "question_comments" if cp["phase"] == "replies" else cp["phase"]
        if phase not in ("body", "question_comments", "answers", "answer_comments"):
            raise SourceError("failed", "Invalid Stack Exchange phase")
        if request["kind"] == "discover":
            path = f"/search/advanced?sort=relevance&q={quote(request.get('query', ''), safe='')}&{common}"
        elif not root:
            raise SourceError("unsupported", "Use a Stack Exchange question URL")
        elif phase == "body":
            path = f"/questions/{root}?{common}"
        elif phase == "question_comments":
            path = f"/questions/{root}/comments?{common}"
        elif phase == "answers":
            path = f"/questions/{root}/answers?sort=creation&{common}"
        else:
            keys = cp.get("ids")
            if (
                not isinstance(keys, list)
                or not keys
                or any(
                    not isinstance(key, str) or not re.fullmatch(r"[0-9]+", key)
                    for key in keys
                )
            ):
                raise SourceError("failed", "Invalid Stack Exchange answer checkpoint")
            path = f"/answers/{keys[0]}/comments?{common}"
        data = self.json("https://api.stackexchange.com/2.3" + path)
        if data.get("error_id"):
            raise SourceError("failed", "Stack Exchange API error")
        records = rows(data.get("items"))
        backoff = (
            {"retryAfterMs": data["backoff"] * 1000}
            if type(data.get("backoff")) in (int, float) and data["backoff"] >= 0
            else {}
        )
        if request["kind"] == "discover":
            result = {
                "status": "available" if records else "empty",
                "candidates": [
                    {
                        "sourceId": "stackoverflow",
                        "url": string(row.get("link")),
                        "title": html(row.get("title")),
                        "snippet": utf16_slice(html(row.get("body")), 0, 500),
                        "language": request["language"],
                        "discoveryMethod": "stackexchange_search_api",
                        **(
                            {"region": request["region"]} if "region" in request else {}
                        ),
                    }
                    for row in records
                ],
                "coverage": {
                    "body": "unknown",
                    "replies": "unknown",
                    "scope": f"Stack Exchange site={site} search",
                },
                "warnings": [],
                **backoff,
            }
            if data.get("has_more"):
                result["continuation"] = {**cp, "page": page + 1}
            return result
        ids = (
            list(
                dict.fromkeys(
                    [
                        *cp.get("ids", []),
                        *[
                            identifier(row.get("answer_id"))
                            for row in records
                            if row.get("answer_id")
                        ],
                    ]
                )
            )
            if phase == "answers"
            else cp.get("ids", [])
        )
        continuation = None
        if data.get("has_more"):
            continuation = {**cp, "phase": phase, "ids": ids, "page": page + 1}
        elif phase == "body" and records:
            continuation = {**cp, "phase": "question_comments", "page": 1}
        elif phase == "question_comments":
            continuation = {**cp, "phase": "answers", "page": 1}
        elif phase == "answers" and ids:
            continuation = {**cp, "phase": "answer_comments", "ids": ids, "page": 1}
        elif phase == "answer_comments" and len(ids) > 1:
            continuation = {**cp, "ids": ids[1:], "page": 1}
        items, changes = [], []
        if parsed is None:
            raise SourceError("unsupported", "A question URL is required")
        for row in records:
            kind = (
                "comment"
                if row.get("comment_id")
                else "answer"
                if row.get("answer_id")
                else "question"
            )
            key = identifier(
                row.get("comment_id") or row.get("answer_id") or row.get("question_id")
            )
            external = f"{site}:{kind}:{key}"
            suffix = (
                f"#comment{key}_{row.get('post_id') or root}"
                if kind == "comment"
                else f"#{key}"
                if kind == "answer"
                else ""
            )
            items.append(
                evidence(
                    "stackoverflow",
                    request,
                    html(row.get("body")),
                    externalId=external,
                    parentId=None
                    if phase == "body"
                    else f"{site}:answer:{ids[0]}"
                    if phase == "answer_comments"
                    else f"{site}:question:{root}",
                    url=string(row.get("link"))
                    or f"{parsed.scheme}://{parsed.netloc}/questions/{root}{suffix}",
                    title=html(row.get("title")),
                    author=string((row.get("owner") or {}).get("display_name")),
                    publishedAt=date(row.get("creation_date")),
                    votes=row.get("score"),
                    metadata={
                        "rawExternalId": key,
                        "updatedAt": date(
                            row.get("last_edit_date") or row.get("last_activity_date")
                        ),
                        "site": site,
                        "isAccepted": row.get("is_accepted"),
                        "adapterKind": "stackoverflow_comment"
                        if "comments" in phase
                        else "stackoverflow_answer"
                        if phase == "answers"
                        else "stackoverflow_question",
                    },
                )
            )
            changes.append(
                {
                    "externalId": external,
                    "updatedAt": date(row.get("last_edit_date")),
                    "observedAt": iso_milliseconds(datetime.now(UTC)),
                }
            )
        count = cp.get("count", 0) + (0 if phase == "body" else len(items))
        if continuation:
            continuation["count"] = count
        return {
            **collected(
                items,
                {
                    "body": "complete"
                    if records or cp["phase"] != "body"
                    else "unavailable",
                    "replies": "unknown"
                    if phase == "body" and not records
                    else "partial"
                    if continuation
                    else "complete_for_requested_scope"
                    if count
                    else "none_confirmed",
                    "scope": f"Question, answers and comments visible to Stack Exchange site={site}; deleted posts unavailable",
                },
                continuation,
            ),
            **backoff,
            "changes": changes,
        }


def collect_page(source_id, owner, request, saved=None, *, collector=None):
    from . import forums, github, specialists, stores, web, youtube

    if type(collector) is NativeCollector:
        collector.size_failure = None
    try:
        if not owner:
            raise SourceError("access_denied", "Project owner context is required")
        if source_id not in {item["id"] for item in source_catalog()}:
            raise SourceError("unsupported", "Unknown source")
        if (
            not isinstance(request, dict)
            or request.get("kind") not in ("discover", "extract", "replies")
            or request.get("language") not in ("zh", "en")
        ):
            raise SourceError("failed", "Invalid collection input")
        if request["kind"] != "discover" and request.get("urls"):
            urls = request["urls"]
            if (
                not isinstance(urls, list)
                or not 1 <= len(urls) <= 3
                or any(not accepts_url(source_id, url) for url in urls)
            ):
                raise SourceError(
                    "unsupported", "Supply up to three matching source URLs"
                )
            cp = checkpoint(source_id, owner, request, saved)
            index = cp.get("urlIndex", 0)
            if type(index) is not int or not 0 <= index < len(urls):
                raise SourceError("failed", "Invalid multi-URL checkpoint")
            single = {
                key: value
                for key, value in request.items()
                if key not in ("urls", "url")
            }
            single["url"] = urls[index]
            result = collect_page(
                source_id, owner, single, cp.get("inner"), collector=collector
            )
            if result["status"] not in ("available", "partial", "empty"):
                return result
            inner = result.pop("continuation", None)
            if inner or index + 1 < len(urls):
                result["continuation"] = {
                    **cp,
                    "phase": "urls",
                    "urlIndex": index if inner else index + 1,
                    "inner": inner,
                }
                if result.get("evidence"):
                    result["status"] = "partial"
            return result
        if request["kind"] != "discover" and not accepts_url(
            source_id, request.get("url", "")
        ):
            raise SourceError("unsupported", "A matching source URL is required")
        cp = checkpoint(source_id, owner, request, saved)
        collector = collector or NativeCollector()
        collector.owner_id = owner
        if type(collector) is NativeCollector and collector.page_guard is not None:
            # A remote scraper cannot enforce this run's per-hop restrictions.
            # A configuration switch must never turn them off.
            provider = os.environ.get("WEB_SCRAPE_PROVIDER", "auto").strip().lower()
            if (
                source_id != "web"
                or request["kind"] != "extract"
                or not collector.page_guard(request["url"])
                or not (
                    provider in ("builtin", "native", "python")
                    or provider in ("auto", "")
                    and not os.environ.get("CRAWL4AI_URL")
                )
            ):
                raise SourceError("blocked", "Cannot authorize the requested page")
        if (
            request["kind"] == "discover"
            and source_id == "zhihu"
            and (
                os.environ.get("ZHIHU_ACCESS_SECRET")
                or os.environ.get("ZHIHU_OPENAPI_SECRET")
            )
        ):
            handler = lambda req, saved: forums.zhihu_search(collector, req, saved)
        elif request["kind"] == "discover" and source_id not in (
            "github",
            "hackernews",
            "stackoverflow",
            "reddit",
            "youtube",
        ):
            handler = lambda req, saved: web.search(collector, source_id, req, saved)
        elif source_id == "rss":
            handler = lambda req, saved: web.feed(collector, req, saved)
        elif source_id in specialists.SOURCES:
            handler = lambda req, saved: specialists.collect(
                collector, source_id, req, saved
            )
        elif source_id == "discourse":
            handler = lambda req, saved: forums.discourse(collector, req, saved)
        elif (
            next((s for s in source_catalog() if s["id"] == source_id), {}).get("auth")
            == "browser"
        ):
            from .browser import service

            handler = lambda req, saved: service().request(
                owner,
                source_id,
                "collect",
                request=req,
                checkpoint=saved,
                cancelled=collector.cancelled,
            )
        else:
            handler = None
        handler = handler or {
            "hackernews": collector.hackernews,
            "stackoverflow": collector.stackexchange,
            "v2ex": collector.v2ex,
            "reddit": collector.reddit,
            "github": lambda req, saved: github.collect(collector, req, saved),
            "appstore": lambda req, saved: stores.appstore(collector, req, saved),
            "googleplay": lambda req, saved: stores.googleplay(collector, req, saved),
            "youtube": lambda req, saved: youtube.collect(collector, req, saved),
        }.get(source_id)
        if handler is None:
            handler = lambda req, saved: web.page(collector, source_id, req)
        result = handler(request, cp)
        if time.monotonic() >= collector.deadline or collector.cancelled():
            raise SourceError(
                "failed", "Collection stopped before checkpoint completion"
            )
        if utf16_length(stringify(result)) > 2_000_000:
            raise SourceError(
                "failed", "Collection result exceeds the batch size limit"
            )
        return result
    except ApiError as error:
        status = "overloaded" if error.status == 503 else "failed"
        return {
            "status": status,
            "error": str(error),
            "evidence": [],
            "warnings": [],
            "coverage": {
                "body": "unavailable",
                "replies": "unavailable",
                "scope": "Parsing failed; original checkpoint remains unchanged",
            },
        }
    except SourceError as error:
        if (
            type(error) is PageSizeExceeded
            and source_id == "web"
            and request.get("kind") == "extract"
            and not request.get("urls")
            and type(collector) is NativeCollector
            and type(collector.http) is PublicHttp
            and error.matches(request.get("url"))
        ):
            collector.size_failure = error
        return {
            "status": error.status,
            "error": str(error),
            "evidence": [],
            "warnings": [],
            "coverage": {
                "body": "unavailable",
                "replies": "unavailable",
                "scope": "Access or collection failure is not evidence of absence",
            },
        }
    except (ValueError, TypeError, KeyError, AttributeError, OverflowError):
        return {
            "status": "failed",
            "error": "Invalid source payload or checkpoint; no continuation was committed",
            "evidence": [],
            "warnings": [],
            "coverage": {
                "body": "unknown",
                "replies": "unknown",
                "scope": "Malformed source response",
            },
        }
