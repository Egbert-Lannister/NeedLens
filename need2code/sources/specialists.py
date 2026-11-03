"""Specialist originals; bounded review windows never imply full coverage."""

import json
import os
import re
from urllib.parse import urlsplit

from .catalog import accepts_url, matches_resource
from .deep import collected, evidence, html, identifier, rows, string
from .stores import decode
from .transport import SourceError

SOURCES = {"producthunt", "g2", "capterra", "chromestore"}


def from_html(source, request, raw):
    data = decode("specialist_reviews", raw, source=source)
    items = []
    if data["description"] and request["kind"] != "replies":
        items.append(
            evidence(
                source,
                request,
                data["description"],
                title=data["title"],
                kind="product_description",
                method="python_specialist_html",
                completeness="partial",
            )
        )
    for row in data["reviews"]:
        items.append(
            evidence(
                source,
                request,
                row["text"],
                title=data["title"],
                kind="discussion" if source == "producthunt" else "review",
                externalId=row.get("id"),
                author=row.get("author"),
                publishedAt=row.get("publishedAt")
                if isinstance(row.get("publishedAt"), str)
                else None,
                method="python_specialist_html",
                completeness="partial",
                metadata={
                    "extractionOrigin": row["origin"],
                    "originalIdentity": "source_record"
                    if row.get("id")
                    else "page_text_only",
                    "reviewerVerified": False,
                },
            )
        )
    if not items:
        raise SourceError(
            "unverified",
            "No recognizable original product or review records; absence is not verified",
        )
    return collected(
        items,
        {
            "body": "partial" if items else "unknown",
            "replies": "partial" if data["reviews"] else "unknown",
            "scope": "At most 40 structured or explicitly marked reviews from this HTML page; no inferred pagination, reviewer identity or completeness",
        },
        warnings=[]
        if items
        else [
            "No recognizable product description or review records; access and absence remain unverified"
        ],
    )


def collect(client, source, request, cp):
    if cp.get("page", 1) != 1:
        raise SourceError(
            "unsupported", "Specialist extraction supports one explicit bounded page"
        )
    if source == "producthunt":
        token = next(
            (
                os.environ[key].strip()
                for key in (
                    "PRODUCTHUNT_TOKEN",
                    "PRODUCTHUNT_API_TOKEN",
                    "PRODUCT_HUNT_TOKEN",
                )
                if os.environ.get(key, "").strip()
            ),
            None,
        )
        if token:
            return producthunt(client, request, token)
    url = request["url"]
    response = client.response(
        url,
        accepts=lambda target: (
            accepts_url(source, target) and matches_resource(source, url, target)
        ),
    )
    return from_html(source, request, response.body)


def producthunt(client, request, token):
    match = re.fullmatch(r"/posts/([a-zA-Z0-9-]+)/?", urlsplit(request["url"]).path)
    if not match:
        raise SourceError(
            "unsupported", "Product Hunt API requires a /posts/{slug} launch URL"
        )
    # Preserve the old adapter's documented first-40 API contract. This is not
    # presented as complete history or as a new pagination capability.
    query = "query PostBySlug($slug: String!) { post(slug: $slug) { id name tagline description url website votesCount comments(first: 40) { edges { node { id body createdAt votesCount user { name username } } } } } }"
    data = client.response(
        "https://api.producthunt.com/v2/api/graphql",
        content=json.dumps({"query": query, "variables": {"slug": match[1]}}).encode(),
        headers={
            "Authorization": f"Bearer {token}",
            "Content-Type": "application/json",
        },
    ).json()
    if data.get("errors"):
        raise SourceError(
            "failed", "Product Hunt GraphQL returned errors; no checkpoint committed"
        )
    post = (data.get("data") or {}).get("post")
    if not isinstance(post, dict) or not identifier(post.get("id")):
        raise SourceError("unverified", "Product Hunt returned no identifiable launch")
    if not isinstance(post.get("url"), str) or not matches_resource(
        "producthunt", request["url"], post["url"]
    ):
        raise SourceError(
            "failed", "Product Hunt returned a different original resource"
        )
    root, title = identifier(post["id"]), string(post.get("name"))
    items = []
    if request["kind"] != "replies":
        items.append(
            evidence(
                "producthunt",
                request,
                html(post.get("description") or post.get("tagline")),
                externalId=root,
                title=title,
                kind="product_description",
                method="producthunt_graphql",
                completeness="partial",
            )
        )
    edges = (post.get("comments") or {}).get("edges")
    if not isinstance(edges, list) or len(edges) > 40:
        raise SourceError("failed", "Invalid Product Hunt comment window")
    for edge in rows(edges):
        node = edge.get("node")
        if (
            not isinstance(node, dict)
            or not identifier(node.get("id"))
            or not isinstance(node.get("body"), str)
        ):
            raise SourceError("failed", "Invalid Product Hunt comment identity")
        user = node.get("user") or {}
        items.append(
            evidence(
                "producthunt",
                request,
                html(node["body"]),
                externalId=identifier(node["id"]),
                parentId=root,
                title=title,
                author=string(user.get("name") or user.get("username")),
                publishedAt=string(node.get("createdAt")),
                kind="discussion",
                method="producthunt_graphql",
                completeness="partial",
            )
        )
    return collected(
        items,
        {
            "body": "partial",
            "replies": "partial" if edges else "unknown",
            "scope": "First 40 API-visible launch comments only; nested replies and full historical coverage unverified",
        },
    )
