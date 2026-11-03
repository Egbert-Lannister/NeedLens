import json

import pytest
from test_store_github_sources import site as shared_site

site = shared_site


@pytest.mark.parametrize(
    "source,host,path",
    [
        ("g2", "www.g2.com", "/products/example/reviews"),
        ("capterra", "www.capterra.com", "/p/123/example/reviews/"),
        (
            "chromestore",
            "chromewebstore.google.com",
            "/detail/example/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa/reviews",
        ),
    ],
)
def test_review_originals_in_isolated_parser_and_redirect_binding(
    site, source, host, path
):
    routes, calls, collect = site
    page = """<html><title>Example</title><meta property="og:description" content="Marketing claims are not actual user feedback.">
    <div itemprop="reviewBody" data-review-id="visible">I use this for original notes.<br>It loses links 🔎.</div>
    <script type="application/ld+json">{"@type":"Review","@id":"json-review","reviewBody":"My own workflow still requires manual notes.","author":{"name":"Public alias"}}</script>
    <script id="__NEXT_DATA__">{"description":"Unrelated description must not become a review.","title":"Not a review","review":{"reviewBody":"My own workflow still requires manual notes."}}</script></html>"""
    routes[f"/{host}{path}"] = (page.encode(), {}, 200)
    request = {"kind": "extract", "url": f"https://{host}{path}", "language": "en"}
    result = collect(source, request)
    assert result["status"] == "partial"
    assert [item["kind"] for item in result["evidence"]] == [
        "product_description",
        "review",
        "review",
    ]
    assert (
        result["evidence"][1]["text"]
        == "I use this for original notes.\nIt loses links 🔎."
    )
    assert result["evidence"][2]["externalId"] == "json-review"
    assert result["evidence"][2]["metadata"]["reviewerVerified"] is False
    assert all(not item["metadata"]["languageVerified"] for item in result["evidence"])
    assert result["coverage"]["replies"] == "partial" and "continuation" not in result
    replies = collect(source, {**request, "kind": "replies"})
    assert all(item["kind"] == "review" for item in replies["evidence"])
    routes[f"/{host}{path}"] = (b"", {"Location": f"https://{host}/login"}, 302)
    assert collect(source, request)["status"] == "blocked"
    assert not any("/login" in call[1] for call in calls)
    routes[f"/{host}{path}"] = (
        b'<form id="challenge-form"><div itemprop="reviewBody">Not real content</div></form>',
        {},
        200,
    )
    assert collect(source, request)["status"] == "blocked"
    routes[f"/{host}{path}"] = (b"<main>Unrecognized layout</main>", {}, 200)
    assert collect(source, request)["status"] == "unverified"


def test_producthunt_api_html_identity_and_no_silent_api_fallback(site, monkeypatch):
    routes, calls, collect = site
    for key in ("PRODUCTHUNT_TOKEN", "PRODUCTHUNT_API_TOKEN", "PRODUCT_HUNT_TOKEN"):
        monkeypatch.delenv(key, raising=False)
    request = {
        "kind": "extract",
        "url": "https://www.producthunt.com/posts/example",
        "language": "en",
    }
    routes["/www.producthunt.com/posts/example"] = (
        b'<title>Example</title><meta name="description" content="Product description"><script id="__NEXT_DATA__">{"product":{"id":"p","body":"Not a comment"},"comments":[{"id":"c","body":"Our original links disappear when the project is shared.","user":{"name":"Alias"}}]}</script>',
        {},
        200,
    )
    result = collect("producthunt", request)
    assert len(result["evidence"]) == 2
    assert result["evidence"][1]["externalId"] == "c"
    monkeypatch.setenv("PRODUCTHUNT_TOKEN", "synthetic-secret")
    post = {
        "id": "p",
        "name": "Example",
        "description": "<p>Product introduction</p>",
        "url": request["url"],
        "comments": {
            "edges": [
                {
                    "node": {
                        "id": "c",
                        "body": "<p>My workflow needs original notes.</p>",
                        "user": {"name": "Alias"},
                    }
                }
            ]
        },
    }

    def response(body):
        payload = json.loads(body)
        assert (
            payload["variables"] == {"slug": "example"}
            and "first: 40" in payload["query"]
        )
        return {"data": {"post": post}}

    routes["/api.producthunt.com/v2/api/graphql"] = (response, {}, 200)
    result = collect("producthunt", request)
    assert result["evidence"][1]["parentId"] == "p" and result["status"] == "partial"
    assert "synthetic-secret" not in json.dumps(result)
    post["url"] = "https://www.producthunt.com/posts/another"
    assert collect("producthunt", request)["status"] == "failed"
    routes["/api.producthunt.com/v2/api/graphql"] = (
        {"errors": [{"message": "Synthetic denied"}]},
        {},
        200,
    )
    count = len(calls)
    assert collect("producthunt", request)["status"] == "failed"
    assert len(calls) == count + 1


def test_specialist_subprocess_enforces_nesting_bound(site):
    routes, _, collect = site
    routes["/www.g2.com/products/example/reviews"] = (
        b"<div>" * 300 + b"deep" + b"</div>" * 300,
        {},
        200,
    )
    result = collect(
        "g2",
        {
            "kind": "extract",
            "url": "https://www.g2.com/products/example/reviews",
            "language": "en",
        },
    )
    assert result["status"] == "blocked" and result["evidence"] == []
