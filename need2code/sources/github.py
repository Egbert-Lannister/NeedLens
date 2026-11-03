"""GitHub public research, verified afresh for every response/page."""

import re
from datetime import UTC, datetime
from urllib.parse import parse_qs, urlencode, urlsplit

from need2code.compat import iso_milliseconds

from .deep import collected, evidence, identifier, rows, string
from .transport import SourceError


def denied():
    return SourceError(
        "access_denied",
        "GitHub public repository or response identity could not be verified",
    )


def exact(raw, host):
    if (
        not isinstance(raw, str)
        or not raw.startswith(f"https://{host}/")
        or re.search(r"[^\x21-\x7e]|\\", raw)
    ):
        raise denied()
    url = urlsplit(raw)
    if (
        url.netloc != host
        or url.fragment
        or "%" in url.path
        or any(p in (".", "..") for p in url.path.split("/"))
    ):
        raise denied()
    return url


def target(raw):
    url = exact(raw, "github.com")
    match = re.fullmatch(
        r"/([A-Za-z0-9][A-Za-z0-9-]{0,99})/([A-Za-z0-9_.-]{1,100})(?:/issues/([1-9][0-9]*))?/?",
        url.path,
    )
    if not match or url.query or match[2] in (".", ".."):
        raise denied()
    owner, repo, issue = match.groups()
    return {
        "api": f"https://api.github.com/repos/{owner}/{repo}",
        "web": f"https://github.com/{owner}/{repo}",
        "name": f"{owner}/{repo}",
        "issue": issue,
    }


def page(client, url, headers):
    exact(url, "api.github.com")
    response = client.response(
        url, headers=headers, accepts=lambda next_url: next_url == url
    )
    links = re.findall(r'<([^>]+)>;\s*rel="next"', response.headers.get("link", ""))
    if len(links) > 1:
        raise denied()
    return response.json(), links[0] if links else None


def numeric(value):
    return type(value) is int and 0 < value < 2**53


def verify(client, scope, headers):
    data, _ = page(client, scope["api"], headers)
    if (
        data.get("private") is not False
        or data.get("visibility") != "public"
        or not numeric(data.get("id"))
        or string(data.get("full_name")).lower() != scope["name"].lower()
        or ("url" in data and string(data["url"]).lower() != scope["api"].lower())
        or (
            "html_url" in data
            and string(data["html_url"]).lower() != scope["web"].lower()
        )
    ):
        raise denied()
    return data, {
        "policy": "github-public-research-v1",
        "repositoryId": str(data["id"]),
        "repository": data["full_name"],
        "apiUrl": scope["api"],
        "private": False,
        "visibility": "public",
        "verifiedAt": iso_milliseconds(datetime.now(UTC)),
        "method": "official_repository_api",
        "scope": "Public status observed for this request; not permanent authorization",
    }


def issue_identity(row, scope):
    issue = scope["issue"]
    if (
        not issue
        or row.get("pull_request")
        or not numeric(row.get("id"))
        or string(row.get("html_url")).lower()
        != f"{scope['web']}/issues/{issue}".lower()
        or string(row.get("url")).lower() != f"{scope['api']}/issues/{issue}".lower()
        or string(row.get("repository_url")).lower() != scope["api"].lower()
    ):
        raise denied()


def next_page(raw, paths, params):
    url = exact(raw, "api.github.com")
    query = parse_qs(url.query, keep_blank_values=True)
    if (
        url.path.lower() not in [p.lower() for p in paths]
        or set(query) != {*params, "page"}
        or any(query.get(key) != [value] for key, value in params.items())
        or len(query["page"]) != 1
        or not re.fullmatch("[1-9][0-9]*", query["page"][0])
    ):
        raise denied()
    return raw


def collect(client, request, cp):
    headers = {
        "Accept": "application/vnd.github+json",
        **(
            {"Authorization": f"Bearer {client.github_token}"}
            if client.github_token
            else {}
        ),
    }
    if request["kind"] == "discover":
        query = (
            re.sub(
                r"\b(?:is|visibility):(?:private|internal|public)\b",
                "",
                request.get("query", ""),
                flags=re.IGNORECASE,
            ).strip()
            + " is:issue is:public"
        )
        params = {"q": query.strip(), "per_page": "30"}
        url = (
            next_page(cp["next"], ["/search/issues"], params)
            if cp.get("next")
            else "https://api.github.com/search/issues?"
            + urlencode({**params, "page": "1"})
        )
        data, candidate = page(client, url, headers)
        candidates, rejected, verified = [], 0, set()
        for row in rows(data.get("items"))[:30]:
            try:
                scope = target(row.get("html_url"))
                issue_identity(row, scope)
                if scope["api"].lower() not in verified:
                    verify(client, scope, headers)
                    verified.add(scope["api"].lower())
                candidates.append(
                    {
                        "sourceId": "github",
                        "url": row["html_url"],
                        "title": string(row.get("title")),
                        "snippet": string(row.get("body"))[:500],
                        "language": request["language"],
                        "discoveryMethod": "github_search_api",
                    }
                )
            except SourceError as exc:
                if exc.status != "access_denied":
                    raise
                rejected += 1
        if candidate:
            next_page(candidate, ["/search/issues"], params)
        seen = [*cp.get("seen", []), url]
        following = candidate if candidate not in seen else None
        warnings = (
            [
                f"{rejected} candidates withheld because public identity could not be verified"
            ]
            if rejected
            else []
        ) + (
            ["Search window was incomplete or repeated"]
            if data.get("incomplete_results") or candidate and not following
            else []
        )
        return {
            "status": "partial"
            if candidates and rejected
            else "access_denied"
            if rejected
            else "available"
            if candidates
            else "empty",
            "candidates": candidates,
            "coverage": {
                "body": "unknown",
                "replies": "unknown",
                "scope": "Public repository identity verified; capped GitHub search window",
            },
            "warnings": warnings,
            **(
                {"continuation": {**cp, "next": following, "seen": seen}}
                if following
                else {}
            ),
        }
    scope = target(request["url"])
    repository, verification = verify(client, scope, headers)
    issue = scope["issue"]
    if not issue and cp["phase"] in (
        "repository_issues",
        "repository_comments",
        "replies",
    ):
        return repository_page(
            client,
            request,
            {
                **cp,
                "phase": "repository_issues"
                if cp["phase"] == "replies"
                else cp["phase"],
            },
            scope,
            repository,
            verification,
            headers,
        )
    if cp["phase"] == "body":
        data = (
            page(client, f"{scope['api']}/issues/{issue}", headers)[0]
            if issue
            else repository
        )
        if issue:
            issue_identity(data, scope)
        root = f"{'issue' if issue else 'repository'}:{identifier(data['id'])}"
        item = evidence(
            "github",
            request,
            string(data.get("body" if issue else "description")),
            externalId=root,
            title=string(data.get("title" if issue else "full_name")),
            kind="discussion" if issue else "product_description",
            author=data.get("user", {}).get("login"),
            publishedAt=data.get("created_at"),
            metadata={
                "updatedAt": data.get("updated_at"),
                "publicRepositoryVerification": verification,
            },
        )
        replies = bool(issue and data.get("comments", 0) > 0)
        return collected(
            [item],
            {
                "body": "complete",
                "replies": "partial"
                if replies
                else "none_confirmed"
                if issue
                else "partial",
                "scope": "Issue body and REST comments only; excludes PR review threads",
            },
            {**cp, "phase": "replies", "rootId": root}
            if replies
            else {**cp, "phase": "repository_issues", "rootId": root}
            if not issue
            else None,
        )
    if not issue:
        raise SourceError("unsupported", "Repository description has no comment thread")
    return comments_page(client, request, cp, scope, repository, verification, headers)


def comments_page(client, request, cp, scope, repository, verification, headers):
    issue = scope["issue"]
    paths = [
        f"/repos/{scope['name']}/issues/{issue}/comments",
        f"/repositories/{repository['id']}/issues/{issue}/comments",
    ]
    url = (
        next_page(cp["next"], paths, {"per_page": "50"})
        if cp.get("next")
        else "https://api.github.com" + paths[0] + "?per_page=50&page=1"
    )
    data, candidate = page(client, url, headers)
    if not isinstance(data, list) or len(data) > 50:
        raise SourceError("failed", "Malformed GitHub comment page")
    items = []
    for row in rows(data):
        key = row.get("id")
        if (
            not numeric(key)
            or string(row.get("issue_url")).lower()
            != f"{scope['api']}/issues/{issue}".lower()
            or string(row.get("html_url")).lower()
            != f"{scope['web']}/issues/{issue}#issuecomment-{key}".lower()
        ):
            raise denied()
        items.append(
            evidence(
                "github",
                request,
                string(row.get("body")),
                externalId=f"comment:{key}",
                parentId=cp.get("rootId"),
                url=row["html_url"],
                author=row.get("user", {}).get("login"),
                publishedAt=row.get("created_at"),
                metadata={
                    "kind": "github_issue_comment",
                    "updatedAt": row.get("updated_at"),
                    "publicRepositoryVerification": verification,
                },
            )
        )
    if candidate:
        next_page(candidate, paths, {"per_page": "50"})
    seen = [*cp.get("seen", []), url]
    following = candidate if candidate not in seen else None
    return collected(
        items,
        {
            "body": "unknown",
            "replies": "partial" if candidate else "complete_for_requested_scope",
            "scope": "Public issue REST comments; no PR review threads",
        },
        {**cp, "next": following, "seen": seen} if following else None,
        ["Repeated comment cursor; stopped"] if candidate and not following else [],
    )


def repository_page(client, request, cp, scope, repository, verification, headers):
    """A public issue window or one saved issue's comment page, never a background loop."""
    if cp["phase"] == "repository_comments":
        queue = cp.get("issueQueue")
        if (
            not isinstance(queue, list)
            or not queue
            or len(queue) > 30
            or any(
                not isinstance(item, dict)
                or not numeric(item.get("number"))
                or not numeric(item.get("id"))
                for item in queue
            )
        ):
            raise SourceError("failed", "Invalid repository issue queue")
        current = queue[0]
        issue_scope = {**scope, "issue": str(current["number"])}
        comment_cp = {**cp, "phase": "replies", "rootId": f"issue:{current['id']}"}
        comment_cp.pop("next", None)
        if cp.get("commentNext"):
            comment_cp["next"] = cp["commentNext"]
        comment_cp["seen"] = cp.get("commentSeen", [])
        result = comments_page(
            client, request, comment_cp, issue_scope, repository, verification, headers
        )
        following = result.pop("continuation", None)
        next_cp = {**cp}
        if following:
            next_cp.update(commentNext=following["next"], commentSeen=following["seen"])
            result["continuation"] = next_cp
        else:
            next_cp.pop("commentNext", None)
            next_cp.pop("commentSeen", None)
            if len(queue) > 1:
                next_cp["issueQueue"] = queue[1:]
                result["continuation"] = next_cp
            elif cp.get("repositoryNext"):
                next_cp.update(phase="repository_issues", next=cp["repositoryNext"])
                next_cp.pop("issueQueue", None)
                next_cp.pop("repositoryNext", None)
                result["continuation"] = next_cp
        result["coverage"]["scope"] = (
            "One public repository issue's REST comments; excludes PR review threads and deleted content"
        )
        if result.get("continuation"):
            result["coverage"]["replies"] = "partial"
            if result.get("evidence"):
                result["status"] = "partial"
        return result
    limit = request.get("limit", 100)
    count = cp.get("issuesRead", 0)
    include_comments = request.get("includeComments", True)
    if (
        type(limit) is not int
        or not 1 <= limit <= 100
        or type(count) is not int
        or not 0 <= count < limit
        or type(include_comments) is not bool
    ):
        raise SourceError("failed", "Invalid repository collection budget")
    params = {
        "state": "all",
        "sort": "updated",
        "direction": "desc",
        "per_page": str(min(limit, 30)),
    }
    paths = [
        f"/repos/{scope['name']}/issues",
        f"/repositories/{repository['id']}/issues",
    ]
    url = (
        next_page(cp["next"], paths, params)
        if cp.get("next")
        else "https://api.github.com"
        + paths[0]
        + "?"
        + urlencode({**params, "page": "1"})
    )
    data, candidate = page(client, url, headers)
    if not isinstance(data, list) or len(data) > 30:
        raise SourceError("failed", "Malformed GitHub repository issue page")
    items: list[dict] = []
    queue = []
    for row in rows(data):
        if row.get("pull_request"):
            continue
        if count + len(items) >= limit:
            break
        if not numeric(row.get("number")):
            raise denied()
        issue_scope = {**scope, "issue": str(row["number"])}
        issue_identity(row, issue_scope)
        items.append(
            evidence(
                "github",
                request,
                string(row.get("body")),
                externalId=f"issue:{row['id']}",
                title=string(row.get("title")),
                url=row["html_url"],
                kind="discussion",
                author=row.get("user", {}).get("login"),
                publishedAt=row.get("created_at"),
                metadata={
                    "kind": "github_issue",
                    "updatedAt": row.get("updated_at"),
                    "publicRepositoryVerification": verification,
                },
            )
        )
        if type(row.get("comments")) is not int or row["comments"] < 0:
            raise SourceError("failed", "Malformed GitHub issue comment count")
        if row["comments"] and include_comments:
            queue.append({"id": row["id"], "number": row["number"]})
    if candidate:
        next_page(candidate, paths, params)
    seen = [*cp.get("seen", []), url]
    budget_reached = count + len(items) >= limit
    next_url = candidate if candidate not in seen and not budget_reached else None
    continuation = None
    if queue:
        continuation = {
            **cp,
            "phase": "repository_comments",
            "issueQueue": queue,
            "repositoryNext": next_url,
            "seen": seen,
            "issuesRead": count + len(items),
        }
        continuation.pop("next", None)
    elif next_url:
        continuation = {
            **cp,
            "phase": "repository_issues",
            "next": next_url,
            "seen": seen,
            "issuesRead": count + len(items),
        }
    return collected(
        items,
        {
            "body": "complete",
            "replies": "partial"
            if continuation or candidate or not include_comments
            else "complete_for_requested_scope",
            "scope": "Public repository issues ordered by update; excludes PRs, deleted content and changes after this window",
        },
        continuation,
        (
            ["Requested repository issue limit reached; additional issues may exist"]
            if budget_reached
            else ["Repeated repository cursor; stopped"]
            if candidate and not next_url
            else []
        )
        + (
            ["Comment collection was explicitly disabled"]
            if not include_comments
            else []
        ),
    )
