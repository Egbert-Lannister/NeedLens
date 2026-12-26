"""The real research template and assets, with saved snapshots served locally.

No model or source requests are made. These tests cover the boundary between an
HTMX progress replacement and the persistent, user-controlled graph viewport.
"""

import copy
import mimetypes
import os
from pathlib import Path
from types import SimpleNamespace
from urllib.parse import urlparse

import pytest
from django.template.loader import render_to_string
from django.test import RequestFactory
from playwright.sync_api import expect, sync_playwright

pytestmark = pytest.mark.browser


def graph_snapshot(evidence_count=4, agent_count=1, *, revision=1):
    nodes = [
        {
            "id": "idea",
            "kind": "idea",
            "label": "Research an independent creator's workflow",
            "status": "succeeded",
            "detail": "Saved objective",
        },
        {
            "id": "search",
            "kind": "retrieval",
            "label": "Find relevant discussions",
            "status": "running",
            "detail": "Collecting responses",
        },
    ]
    edges = [{"id": "idea-search", "from": "idea", "to": "search"}]
    for index in range(evidence_count):
        node_id = f"evidence-{index}"
        nodes.append(
            {
                "id": node_id,
                "kind": "evidence",
                "label": f"Observed response {index}",
                "source": f"Independent source {index}",
                "snippet": f"Distinct saved evidence {index}",
                "output": f"Distinct saved evidence {index}",
                "status": "succeeded",
                "url": f"https://example.invalid/source/{index}",
            }
        )
        edges.append({"id": f"search-{node_id}", "from": "search", "to": node_id})
    for index in range(agent_count):
        node_id = f"agent-{index}"
        nodes.append(
            {
                "id": node_id,
                "kind": "agent",
                "label": f"Recorded analysis step {index + 1}",
                "status": "running" if index == agent_count - 1 else "succeeded",
                "detail": "Actual task state",
                "attempt": 1,
            }
        )
        parents = (
            [f"agent-{index - 1}"]
            if index
            else [f"evidence-{i}" for i in range(evidence_count)]
        )
        for parent in parents:
            edges.append(
                {
                    "id": f"{parent}-{node_id}",
                    "from": parent,
                    "to": node_id,
                    "relation": "data",
                }
            )
    return {
        "runId": "local-canvas-test",
        "revision": revision,
        "updatedAt": f"2026-11-06T12:{evidence_count:02d}:{agent_count:02d}.000Z",
        "status": "running",
        "completed": False,
        "nodes": nodes,
        "edges": edges,
        "result": None,
    }


def render_research(snapshot, *, partial=False, advance=False):
    request = RequestFactory().get("/projects/project/research/local-canvas-test")
    request.session = {"language": "en"}
    request.user = SimpleNamespace(is_authenticated=False)
    context = {
        "run": {
            "id": "local-canvas-test",
            "objective": "Research an independent creator's workflow",
            "status": "running" if advance else "paused",
            "current_stage": "analysis",
            "engine_version": 3,
            "updated_at": "2026-11-06T12:00:00.000Z",
            # POSTs are intercepted by the local route fixture, never a model.
            "research": {"revision": 1, "executionSupported": advance},
        },
        "project_id": "project",
        "run_id": "local-canvas-test",
        "canvas_snapshot": snapshot,
        "execution": {"mode": "foreground"},
        "operation_key": "local-only-test",
    }
    return render_to_string(
        "research/progress.html" if partial else "research/run.html",
        context,
        request=request,
    )


@pytest.fixture
def canvas_browser():
    with sync_playwright() as playwright:
        channel = (
            "msedge"
            if os.name == "nt"
            and Path(
                r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe"
            ).exists()
            else None
        )
        browser = playwright.chromium.launch(headless=True, channel=channel)
        try:
            yield browser
        finally:
            browser.close()


def mount(page, initial, *, advance=False):
    import need2code

    static = Path(need2code.__file__).resolve().parent / "core" / "static"
    state = {"snapshot": copy.deepcopy(initial), "requests": []}

    def respond(route):
        request = route.request
        path = urlparse(request.url).path
        if path.startswith("/static/"):
            asset = static / path.removeprefix("/static/")
            assert asset.is_file(), f"Missing application asset: {asset}"
            route.fulfill(
                path=asset,
                content_type=mimetypes.guess_type(str(asset))[0]
                or "application/octet-stream",
            )
        else:
            partial = request.headers.get("hx-request") == "true"
            if partial:
                state["requests"].append(request.method)
            route.fulfill(
                content_type="text/html",
                body=render_research(
                    state["snapshot"], partial=partial, advance=advance and not partial
                ),
            )

    page.route("http://canvas.test/**", respond)
    page.goto("http://canvas.test/projects/project/research/local-canvas-test")
    expect(page.locator(".ie-node")).to_have_count(len(initial["nodes"]))
    return state


def refresh(page, state, snapshot):
    state["snapshot"] = copy.deepcopy(snapshot)
    with page.expect_response(
        lambda response: response.request.headers.get("hx-request") == "true"
    ):
        page.locator("[data-research-refresh]").click()
    expect(page.locator(".ie-node")).to_have_count(
        len(snapshot["nodes"]) if snapshot else 0
    )


def camera(page):
    return page.locator("#idea-live-engine").evaluate(
        "root => JSON.parse(root.dataset.camera)"
    )


def audit_geometry(page):
    return page.locator("#idea-live-engine").evaluate(
        """root => {
          const cards = [...root.querySelectorAll('.ie-node')].map(n => ({
            id:n.dataset.id, x:Number(n.dataset.worldX), y:Number(n.dataset.worldY),
            w:n.offsetWidth, h:n.offsetHeight,
            shadow:n.dataset.kind === 'evidence'
          }));
          const overlaps = [];
          cards.forEach((a,i) => cards.slice(i+1).forEach(b => {
            if (a.x < b.x+b.w && a.x+a.w > b.x &&
                a.y < b.y+b.h && a.y+a.h > b.y) overlaps.push([a.id,b.id]);
          }));
          const paths = [...root.querySelectorAll('.ie-link')];
          const empty = paths.filter(p => !p.getAttribute('d')).map(p => p.dataset.edge);
          const intersections = [];
          for (const path of paths) {
            if (!path.getAttribute('d')) continue;
            const length = path.getTotalLength();
            const start = path.getPointAtLength(0), end = path.getPointAtLength(length);
            for (const card of cards) {
              // A port's own shadow may extend a few pixels over its stub.
              if ([start,end].some(p => Math.abs(p.x-(card.x+card.w/2))<1 &&
                  (Math.abs(p.y-card.y)<1 || Math.abs(p.y-(card.y+card.h))<1))) continue;
              for (let at=1; at<length; at+=3) {
                const p = path.getPointAtLength(at);
                if (p.x>card.x+.5 && p.x<card.x+card.w+(card.shadow?6:0)-.5 &&
                    p.y>card.y+.5 && p.y<card.y+card.h+(card.shadow?7:0)-.5) {
                  intersections.push([path.dataset.edge,card.id]); break;
                }
              }
            }
          }
          return {overlaps,empty,intersections,paths:paths.length};
        }"""
    )


def test_imported_evidence_precedes_analysis_without_a_fake_search(canvas_browser):
    page = canvas_browser.new_page(reduced_motion="reduce")
    snapshot = graph_snapshot(evidence_count=2, agent_count=3)
    snapshot["edges"] = [edge for edge in snapshot["edges"] if edge["from"] != "search"]
    mount(page, snapshot)
    assert page.evaluate("""() => {
        const first = document.querySelector('[data-id="agent-0"]').getBoundingClientRect();
        return [...document.querySelectorAll('.ie-node[data-kind="evidence"]')]
            .every(n => n.getBoundingClientRect().bottom < first.top);
    }""")
    expect(page.locator(".ie-link")).to_have_count(len(snapshot["edges"]))
    page.close()


def test_status_only_changes_pause_and_restore_running_nodes(canvas_browser):
    page = canvas_browser.new_page()
    mount(page, graph_snapshot(evidence_count=1))
    page.evaluate("""() => {
        const progress = document.querySelector('#research-progress');
        const title = document.createElement('h3');
        title.dataset.runStatusTitle = '';
        progress.append(title);
        window.localStatus = (code, text) => {
          progress.dataset.statusCode = code;
          title.textContent = text;
          document.dispatchEvent(new Event('research:status'));
        };
        window.localStatus('offline', 'Waiting for a worker');
    }""")
    expect(page.locator("[data-active-count]")).to_have_text("0")
    expect(page.locator("[data-run-label]")).to_have_text("Waiting for a worker")
    expect(page.locator('.ie-node[data-status="queued"]')).to_have_count(2)
    page.evaluate("window.localStatus('running','Research in progress')")
    expect(page.locator("[data-active-count]")).to_have_text("2")
    expect(page.locator('.ie-node[data-status="running"]')).to_have_count(2)
    expect(page.locator("[data-run-label]")).to_have_text("Research in progress")
    page.close()


def test_progress_replacements_grow_graph_and_preserve_manual_view(canvas_browser):
    page = canvas_browser.new_page(viewport={"width": 1440, "height": 1100})
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    initial = graph_snapshot()
    state = mount(page, initial)
    page.locator("#idea-live-engine").evaluate("root => root.__retained = true")
    page.wait_for_timeout(900)
    original_camera = camera(page)

    expanded = graph_snapshot(evidence_count=7, agent_count=4)
    refresh(page, state, expanded)
    page.wait_for_timeout(1000)
    assert camera(page) != original_camera, "Follow mode should advance with tasks"
    expect(page.locator('[data-kind="evidence"]')).to_have_count(7)
    expect(page.locator('[data-kind="agent"]')).to_have_count(4)
    geometry = audit_geometry(page)
    assert geometry == {
        "overlaps": [],
        "empty": [],
        "intersections": [],
        "paths": len(expanded["edges"]),
    }

    page.locator("[data-zoom-in]").click()
    expect(page.locator("[data-follow]")).to_have_attribute("aria-pressed", "false")
    fixed_camera = camera(page)
    node = page.locator('[data-id="evidence-0"]')
    node.press("ArrowRight")
    position = node.evaluate("n => [n.dataset.worldX,n.dataset.worldY]")

    # A repeated poll neither duplicates nodes nor replaces the viewport.
    refresh(page, state, expanded)
    assert page.locator("#idea-live-engine").evaluate("root => root.__retained")
    assert node.evaluate("n => [n.dataset.worldX,n.dataset.worldY]") == position
    assert camera(page) == fixed_camera
    expect(page.locator(".ie-link")).to_have_count(len(expanded["edges"]))

    newer = graph_snapshot(evidence_count=8, agent_count=5)
    refresh(page, state, newer)
    page.wait_for_timeout(850)
    assert camera(page) == fixed_camera, "New data must not steal manual navigation"
    assert node.evaluate("n => [n.dataset.worldX,n.dataset.worldY]") == position
    assert state["requests"] == ["GET"] * 3

    # Navigation reloads restore only tab-local geometry, not source contents.
    page.reload()
    expect(page.locator(".ie-node")).to_have_count(len(newer["nodes"]))
    expect(page.locator("[data-follow]")).to_have_attribute("aria-pressed", "false")
    assert camera(page) == fixed_camera
    assert node.evaluate("n => [n.dataset.worldX,n.dataset.worldY]") == position
    assert "Distinct saved evidence" not in page.evaluate(
        "JSON.stringify(sessionStorage)"
    )
    assert not errors
    page.close()


def test_repeated_activity_folds_without_losing_originals_or_edges(canvas_browser):
    from need2code.research.canvas import build_canvas_snapshot

    original = "A delayed refund, then a delayed refund"
    data = {
        "revision": 1,
        "plan": {"hypotheses": [{"id": "q", "question": "What happened?"}]},
        "evidence": [{"id": "e1", "hypothesisIds": ["q"], "text": original}],
        "canvasSteps": [
            {
                "id": str(index),
                "sequence": index,
                "phase": "analysis",
                "hypothesisId": "q",
                "evidenceIds": ["e1"],
                "status": "completed",
            }
            for index in range(2)
        ],
        "evaluation": {
            "scopes": [
                {
                    "reviewAccepted": True,
                    "hypothesis": {"id": "q"},
                    "observations": [
                        {
                            "statement": "One refund crossed shifts",
                            "limitations": ["Small sample"],
                            "citation": {
                                "evidenceId": "e1",
                                "quote": "delayed refund",
                                "start": original.rindex("delayed refund"),
                            },
                        }
                    ],
                }
            ]
        },
    }
    run = {"id": "local-canvas-test", "status": "completed", "research": data}
    page = canvas_browser.new_page()
    state = mount(page, build_canvas_snapshot(run, "en"))
    expect(page.locator(".ie-activity-group")).to_have_count(1)
    expect(page.locator(".ie-activity-group .ie-event").first).to_be_hidden()
    page.locator(".ie-activity-group summary").click()
    expect(page.locator(".ie-activity-group .ie-event").first).to_be_visible()
    page.locator('[data-id="step:1"]').evaluate("node => node.click()")
    expect(page.locator("[data-inspect-finding]")).to_contain_text(
        "One refund crossed shifts"
    )
    expect(page.locator("[data-inspect-limits]")).to_contain_text("Small sample")
    expect(page.locator("[data-inspect-original]")).to_contain_text("A delayed refund")
    expect(page.locator("[data-inspect-original] button")).to_have_attribute(
        "data-workspace-url",
        "/projects/project/research/local-canvas-test/content/evidence/e1",
    )
    page.locator("#research-progress").evaluate(
        "node => Object.assign(node.dataset, {contentVersion:'v1', accessVersion:'a1'})"
    )
    page.route(
        "**/content/evidence/e1",
        lambda route: route.fulfill(
            content_type="text/html",
            body=f"<div data-research-content><pre>{original}</pre></div>",
            headers={
                "X-Research-Content-Version": "v1",
                "X-Research-Access-Version": "a1",
            },
        ),
    )
    page.locator("[data-inspect-original] button").click()
    mark = page.locator("[data-workspace-panel] mark")
    expect(mark).to_have_text("delayed refund")
    assert (
        mark.evaluate("node => node.previousSibling.textContent")
        == "A delayed refund, then a "
    )
    page.locator("[data-workspace-close]").click()
    data["contentBlock"] = "MEMORY_ACCESS_REVOKED"
    refresh(page, state, build_canvas_snapshot(run, "en"))
    expect(page.locator(".ie-inspector")).not_to_contain_text("refund")
    expect(page.locator("[data-inspect-original] button")).to_have_count(0)
    expect(mark).to_have_count(0)
    page.close()


def test_removed_content_and_new_revisions_do_not_leave_stale_nodes(canvas_browser):
    page = canvas_browser.new_page(viewport={"width": 1280, "height": 1000})
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    initial = graph_snapshot()
    malicious = '<img src=x onerror="window.__canvasInjected=1">'
    initial["nodes"][2].update(
        label=malicious,
        snippet="Sensitive source body slated for removal",
        output="Sensitive source body slated for removal",
        url="javascript:window.__canvasInjected=1",
    )
    state = mount(page, initial)
    page.locator('[data-id="evidence-0"]').evaluate("node => node.click()")
    expect(page.locator("[data-inspect-title]")).to_contain_text(malicious)
    expect(page.locator("[data-inspect-out]")).to_contain_text("Sensitive source body")
    expect(page.locator(".ie-node img")).to_have_count(0)
    assert page.evaluate("window.__canvasInjected") is None
    assert page.locator('#idea-live-engine a[href^="javascript:"]').count() == 0

    transient = copy.deepcopy(initial)
    transient["nodes"].append(
        {
            "id": "ephemeral-evidence",
            "kind": "evidence",
            "label": "Transient private evidence title",
            "status": "succeeded",
        }
    )
    transient["nodes"][2]["detail"] = "Updated private source status"
    transient["edges"].append(
        {"id": "ephemeral-link", "from": "search", "to": "ephemeral-evidence"}
    )
    refresh(page, state, transient)
    expect(page.locator("[data-events]")).to_contain_text(
        "Transient private evidence title"
    )
    expect(page.locator("[data-events]")).to_contain_text(malicious)

    redacted = copy.deepcopy(initial)
    redacted["nodes"][2] = {
        "id": "evidence-0",
        "kind": "evidence",
        "label": "Redacted entry",
        "status": "succeeded",
    }
    refresh(page, state, redacted)
    expect(page.locator('[data-id="evidence-0"]')).to_contain_text("Redacted entry")
    expect(page.locator("#idea-live-engine")).not_to_contain_text(
        "Sensitive source body"
    )
    expect(page.locator("#idea-live-engine")).not_to_contain_text(malicious)
    expect(page.locator("#idea-live-engine")).not_to_contain_text(
        "Transient private evidence title"
    )
    expect(page.locator("[data-events]")).not_to_contain_text(
        "Updated private source status"
    )
    expect(page.locator('[data-id="evidence-0"]')).not_to_contain_text(
        "Independent source 0"
    )
    expect(page.locator("[data-inspect-link]")).to_be_hidden()

    purged = {**initial, "nodes": initial["nodes"][:1], "edges": [], "status": "paused"}
    refresh(page, state, purged)
    expect(page.locator("#idea-live-engine")).not_to_contain_text(
        "Sensitive source body"
    )
    expect(page.locator("#idea-live-engine")).not_to_contain_text(malicious)
    expect(page.locator(".ie-link")).to_have_count(0)

    replanned = graph_snapshot(evidence_count=1, agent_count=0, revision=2)
    replanned["nodes"][2]["label"] = "New revision evidence"
    refresh(page, state, replanned)
    expect(page.locator('[data-id="evidence-0"]')).to_contain_text(
        "New revision evidence"
    )
    expect(page.locator('[data-kind="agent"]')).to_have_count(0)
    expect(page.locator(".ie-link")).to_have_count(len(replanned["edges"]))

    # An authorized read may now fail (for example after source access changes).
    # A null projection must remove already displayed content, not freeze it.
    refresh(page, state, None)
    expect(page.locator(".ie-link")).to_have_count(0)
    expect(page.locator("#idea-live-engine")).not_to_contain_text(
        "New revision evidence"
    )
    assert not errors
    page.close()


def test_mobile_canvas_controls_and_snapshot_growth(canvas_browser):
    page = canvas_browser.new_page(
        viewport={"width": 390, "height": 844},
        is_mobile=True,
        has_touch=True,
        reduced_motion="reduce",
    )
    state = mount(page, graph_snapshot(evidence_count=2))
    page.locator("[data-fit]").click()
    before = camera(page)
    page.locator("[data-zoom-in]").click()
    assert camera(page)["k"] > before["k"]
    assert page.evaluate("document.documentElement.scrollWidth <= innerWidth + 1")
    box = page.locator(".ie-viewport").bounding_box()
    assert box and box["width"] <= 390 and box["height"] >= 300
    refresh(page, state, graph_snapshot(evidence_count=6, agent_count=2))
    expect(page.locator('[data-kind="evidence"]')).to_have_count(6)
    page.locator("[data-follow]").click()
    expect(page.locator("[data-follow]")).to_have_attribute("aria-pressed", "true")
    assert page.evaluate("document.documentElement.scrollWidth <= innerWidth + 1")
    page.close()


def test_result_summary_uses_saved_score_and_clears_removed_results(canvas_browser):
    page = canvas_browser.new_page(viewport={"width": 1280, "height": 1000})
    initial = graph_snapshot(evidence_count=2)
    state = mount(page, initial)
    panel = page.locator("[data-result-summary]")
    expect(panel).to_be_hidden()

    completed = copy.deepcopy(initial)
    completed.update(status="completed", completed=True)
    completed["result"] = {
        "title": "Saved assessment",
        "score": 0,
        "scoreLabel": "Recorded opportunity score",
        "rows": [["Demand", "Limited evidence", '<img src=x onerror="alert(1)">']],
    }
    refresh(page, state, completed)
    expect(panel).to_be_visible()
    expect(page.locator("[data-score]")).to_have_text("0")
    expect(page.locator("[data-score-label]")).to_have_text(
        "Recorded opportunity score"
    )
    expect(page.locator("[data-result-rows] tr")).to_have_count(1)
    expect(page.locator("[data-result-rows]")).to_contain_text(
        '<img src=x onerror="alert(1)">'
    )
    expect(page.locator("[data-result-rows] img")).to_have_count(0)

    unscored = copy.deepcopy(completed)
    unscored["result"]["score"] = None
    unscored["result"].pop("scoreLabel")
    refresh(page, state, unscored)
    expect(page.locator("[data-score]")).to_have_text("—")
    expect(page.locator("[data-score-label]")).to_have_text("No numeric score supplied")

    removed = {**unscored, "result": None}
    refresh(page, state, removed)
    expect(panel).to_be_hidden()
    expect(page.locator("[data-result-title]")).to_be_empty()
    expect(page.locator("[data-result-rows] tr")).to_have_count(0)
    expect(panel).not_to_contain_text("Limited evidence")
    page.close()


def test_foreground_post_replaces_progress_without_remounting_canvas(canvas_browser):
    page = canvas_browser.new_page(viewport={"width": 1280, "height": 1000})
    # Keep the 500 ms auto-advance from racing the zoom and snapshot setup.
    page.clock.install(time="2026-11-06T11:59:00Z")
    page.clock.pause_at("2026-11-06T12:00:00Z")
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    initial = graph_snapshot(evidence_count=1)
    state = mount(page, initial, advance=True)
    expect(page.locator("[data-advance-form]")).to_have_count(1)
    page.locator("#idea-live-engine").evaluate("root => root.__retained = true")
    page.locator("[data-zoom-in]").click()
    fixed_camera = camera(page)
    next_snapshot = graph_snapshot(evidence_count=3, agent_count=2)
    state["snapshot"] = next_snapshot

    # Exercise research.js's own DOMParser/replaceWith path, not an HTMX GET.
    assert state["requests"] == []
    page.clock.run_for(650)
    expect(page.locator(".ie-node")).to_have_count(len(next_snapshot["nodes"]))
    expect(page.locator("[data-advance-form]")).to_have_count(0)
    assert state["requests"] == ["POST"]
    assert page.locator("#idea-live-engine").evaluate("root => root.__retained")
    assert camera(page) == fixed_camera
    page.clock.run_for(3000)
    assert state["requests"] == ["POST"], "Saved waiting state must stop auto-advance"
    assert not errors
    page.close()


def test_hidden_page_defers_follow_and_identical_snapshot_skips_routes(canvas_browser):
    page = canvas_browser.new_page(viewport={"width": 1280, "height": 1000})
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    initial = graph_snapshot(evidence_count=2, agent_count=1)
    state = mount(page, initial)
    page.wait_for_timeout(900)
    original_camera = camera(page)
    expect(page.locator("[data-follow]")).to_have_attribute("aria-pressed", "true")

    page.evaluate(
        """() => {
          window.__routeWrites = 0;
          const original = Element.prototype.setAttribute;
          Element.prototype.setAttribute = function(name, value) {
            if (name === 'd' && this.classList.contains('ie-link')) window.__routeWrites++;
            return original.call(this, name, value);
          };
          window.__testHidden = false;
          Object.defineProperty(document, 'hidden', {
            configurable: true, get: () => window.__testHidden
          });
        }"""
    )
    refresh(page, state, initial)
    assert page.evaluate("window.__routeWrites") == 0
    assert camera(page) == original_camera

    page.evaluate(
        "window.__testHidden = true; document.dispatchEvent(new Event('visibilitychange'))"
    )
    expanded = graph_snapshot(evidence_count=7, agent_count=4)
    refresh(page, state, expanded)
    page.wait_for_timeout(900)
    assert camera(page) == original_camera, "A hidden page must not move its camera"
    assert page.evaluate("window.__routeWrites") > 0

    page.evaluate(
        "window.__testHidden = false; document.dispatchEvent(new Event('visibilitychange'))"
    )
    page.wait_for_timeout(1000)
    assert camera(page) != original_camera, (
        "Returning to the page should follow the latest task"
    )
    expect(page.locator("[data-follow]")).to_have_attribute("aria-pressed", "true")
    expect(page.locator("#idea-live-engine")).to_have_attribute(
        "data-focus-node", "agent-3"
    )
    assert not errors
    page.close()


def test_connection_filter_distinguishes_delegation_and_preserves_saved_nodes(
    canvas_browser,
):
    page = canvas_browser.new_page(viewport={"width": 1280, "height": 1000})
    snapshot = graph_snapshot(evidence_count=1, agent_count=2)
    snapshot["edges"][-1]["relation"] = "delegation"
    snapshot["edges"].append(
        {
            "id": "execution-sequence",
            "from": "idea",
            "to": "agent-0",
            "relation": "sequence",
        }
    )
    state = mount(page, snapshot)
    controls = page.locator("[data-canvas-relation]")
    expect(page.locator(".ie-foot")).to_contain_text(
        "Dotted purple: question and task delegation"
    )
    expect(page.locator(".ie-link")).to_have_count(5)
    controls.select_option("delegation")
    expect(page.locator(".ie-link")).to_have_count(1)
    expect(page.locator(".ie-link")).to_have_attribute("data-relation", "delegation")
    assert (
        page.locator(".ie-link").evaluate("p => getComputedStyle(p).strokeDasharray")
        != "none"
    )
    expect(page.locator(".ie-node")).to_have_count(len(snapshot["nodes"]))
    refresh(page, state, snapshot)
    expect(controls).to_have_value("delegation")
    expect(page.locator(".ie-link")).to_have_count(1)
    controls.select_option("sequence")
    expect(page.locator(".ie-link")).to_have_count(1)
    expect(page.locator(".ie-link")).to_have_attribute("data-relation", "sequence")
    controls.select_option("data")
    expect(page.locator(".ie-link")).to_have_count(3)
    controls.select_option("")
    expect(page.locator(".ie-link")).to_have_count(5)
    page.close()
