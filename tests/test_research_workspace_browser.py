"""Local browser verification of the new versioned evidence side panel."""

import json
import os
from pathlib import Path
from types import SimpleNamespace

import pytest
from django.template.loader import render_to_string
from django.test import RequestFactory
from playwright.sync_api import expect, sync_playwright

import need2code
from need2code.research import canvas, workspace_view

pytestmark = pytest.mark.browser


@pytest.fixture
def workspace_browser():
    with sync_playwright() as playwright:
        edge = Path(r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe")
        browser = playwright.chromium.launch(
            headless=True,
            channel="msedge" if os.name == "nt" and edge.exists() else None,
        )
        yield browser
        browser.close()


def mount(page):
    assets = Path(need2code.__file__).parent / "core" / "static"
    state = {"access": "a1", "version": "v1"}
    button = (
        '<button data-workspace-url="/content/evidence/e1">Inspect original</button>'
    )
    html = (
        '<html><head><link rel="stylesheet" href="/static/research-workspace.css"></head><body>'
        f'<div id="research-question-view">{button}</div>'
        '<section id="research-progress" data-content-version="v1" data-access-version="a1">'
        f'<template id="research-workspace-data">{button}</template></section>'
        '<aside id="research-evidence-drawer" class="rw-drawer" hidden tabindex="-1">'
        "<button data-workspace-close>Close</button><div data-workspace-panel></div></aside>"
        '<script src="/static/research-workspace.js"></script></body></html>'
    )

    def serve(route):
        path = route.request.url.split("workspace.test", 1)[-1]
        if path.startswith("/static/"):
            route.fulfill(
                path=assets / path.rsplit("/", 1)[-1],
                content_type="application/javascript"
                if path.endswith(".js")
                else "text/css",
            )
        elif path.startswith("/content/"):
            assert route.request.headers["x-research-content-version"] == "v1"
            route.fulfill(
                body="<div data-research-content><pre>Authorized original passage</pre></div>",
                content_type="text/html",
                headers={
                    "X-Research-Content-Version": state["version"],
                    "X-Research-Access-Version": state["access"],
                },
            )
        else:
            route.fulfill(body=html, content_type="text/html")

    page.route("http://workspace.test/**", serve)
    page.goto("http://workspace.test/")
    return state


def test_evidence_drawer_clears_on_revision_and_revocation(workspace_browser):
    page = workspace_browser.new_page(viewport={"width": 1100, "height": 850})
    state = mount(page)
    page.locator("[data-workspace-url]").first.click()
    expect(page.locator("[data-workspace-panel]")).to_contain_text(
        "Authorized original passage"
    )
    page.evaluate("document.dispatchEvent(new Event('research:updated'))")
    expect(page.locator("#research-evidence-drawer")).to_be_hidden()
    expect(page.locator("[data-workspace-panel]")).to_have_text("")
    state["access"] = "revoked"
    page.locator("[data-workspace-url]").first.click()
    expect(page.locator("#research-question-view")).to_contain_text(
        "Material access changed"
    )
    expect(page.locator("#research-question-view")).not_to_contain_text(
        "Inspect original"
    )
    expect(page.locator("[data-workspace-panel]")).to_have_text("")
    assert page.evaluate("sessionStorage.length") == 0
    page.close()


def test_drawer_rejects_stale_body_and_fits_mobile(workspace_browser):
    page = workspace_browser.new_page(viewport={"width": 390, "height": 844})
    state = mount(page)
    state["version"] = "v2"
    page.locator("[data-workspace-url]").first.click()
    expect(page.locator("[data-workspace-panel]")).to_contain_text("Records changed")
    expect(page.locator("[data-workspace-panel]")).not_to_contain_text(
        "Authorized original passage"
    )
    assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
    page.keyboard.press("Escape")
    expect(page.locator("#research-evidence-drawer")).to_be_hidden()
    page.close()


def test_actual_question_template_preserves_market_differences_and_mobile_layout(
    workspace_browser,
):
    request = RequestFactory().get("/projects/p/research/r")
    request.session = {"language": "en"}
    request.user = SimpleNamespace(is_authenticated=False)
    run = {
        "id": "r",
        "objective": "Do independent creators need a better research workflow?",
        "status": "completed",
        "current_stage": "completed",
        "engine_version": 3,
        "research": {
            "revision": 1,
            "plan": {
                "objective": "Investigate the need",
                "hypotheses": [
                    {
                        "id": "h1",
                        "question": "Which recurring research problems remain unresolved for independent creators?",
                        "importance": "core",
                    }
                ],
            },
            "evidence": [
                {
                    "id": "e1",
                    "sourceId": "original",
                    "title": "Original interview",
                    "kind": "interview",
                    "text": "A saved interview passage.",
                    "hypothesisIds": ["h1"],
                }
            ],
        },
    }
    insight = {
        "conclusions": [
            {
                "hypothesisId": "h1",
                "language": "en",
                "region": "US",
                "status": "sufficient",
                "rationale": "The reviewed interviews cover this question.",
                "sources": [],
            },
            {
                "hypothesisId": "h1",
                "language": "zh",
                "region": "CN",
                "status": "insufficient",
                "rationale": "Direct observations from this market are still missing.",
                "sources": [],
            },
        ]
    }
    html = render_to_string(
        "research/run.html",
        {
            "run": run,
            "project_id": "p",
            "run_id": "r",
            "workspace": workspace_view.build(run, insight),
            "canvas_snapshot": canvas.build_canvas_snapshot(run, "en"),
            "lazy_bodies": True,
            "operation_key": "local-screenshot",
        },
        request=request,
    )
    assets = Path(need2code.__file__).parent / "core" / "static"

    def serve(route):
        if "/static/" in route.request.url:
            path = route.request.url.split("/static/", 1)[1].split("?", 1)[0]
            asset = assets / path
            if asset.is_file():
                route.fulfill(
                    path=asset,
                    content_type="text/css"
                    if path.endswith(".css")
                    else "application/javascript",
                )
            else:
                route.abort()
        elif route.request.url.startswith("http://workspace.test/"):
            route.fulfill(body=html, content_type="text/html")
        else:
            route.abort()

    page = workspace_browser.new_page(viewport={"width": 1440, "height": 1100})
    page.route("**/*", serve)
    page.goto("http://workspace.test/projects/p/research/r")
    expect(page.locator("#research-questions-title")).to_have_text(
        "Questions and findings"
    )
    expect(page.locator(".rw-scope")).to_have_count(2)
    assert (
        page.locator("#research-question-view").bounding_box()["y"]
        < page.locator("#idea-live-engine").bounding_box()["y"]
    )
    output = Path(".tmp")
    output.mkdir(exist_ok=True)
    page.screenshot(
        path=str(output / "research-questions-desktop.png"),
        full_page=True,
        animations="disabled",
    )
    page.set_viewport_size({"width": 390, "height": 844})
    assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
    page.screenshot(
        path=str(output / "research-questions-mobile.png"),
        full_page=True,
        animations="disabled",
    )
    page.close()


def test_embedding_probe_never_runs_automatically_or_retries_unknown_with_new_key(
    workspace_browser,
):
    page = workspace_browser.new_page()
    calls = []
    script = (
        Path(need2code.__file__).parent / "core" / "static" / "settings-embedding.js"
    )

    def serve(route):
        if route.request.url.endswith(".js"):
            route.fulfill(path=script, content_type="application/javascript")
        elif route.request.url.endswith("/api/settings/embedding-probe"):
            calls.append(json.loads(route.request.post_data))
            assert route.request.headers["x-csrftoken"] == "synthetic-csrf"
            route.fulfill(
                json={
                    "probe": {
                        "status": "unknown",
                        "dimensions": None,
                        "usage": None,
                        "duration_ms": 20,
                        "estimated_cost_usd": None,
                        "replayed": len(calls) > 1,
                    }
                }
            )
        else:
            route.fulfill(
                body='<input type="hidden" name="csrfmiddlewaretoken" value="synthetic-csrf"><button data-embedding-probe>Test saved configuration</button><div data-embedding-probe-result></div><script src="/static/settings-embedding.js"></script>',
                content_type="text/html",
            )

    page.route("http://settings.test/**", serve)
    page.goto("http://settings.test/")
    assert calls == []
    page.locator("[data-embedding-probe]").click()
    expect(page.locator("[data-embedding-probe-result]")).to_contain_text(
        "Outcome unknown"
    )
    assert len(calls) == 1
    expect(page.locator("[data-embedding-probe]")).to_contain_text(
        "Check saved test result"
    )
    page.locator("[data-embedding-probe]").click()
    expect(page.locator("[data-embedding-probe-result]")).to_contain_text(
        "Replayed saved result"
    )
    assert len(calls) == 2 and calls[0] == calls[1]
    expect(page.locator("[data-embedding-probe-result]")).to_contain_text(
        "Unknown, not zero"
    )
    page.close()
