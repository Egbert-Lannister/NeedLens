"""Real browser status/body boundaries with local synthetic responses only."""

import json
import os
import threading
from datetime import UTC, datetime, timedelta
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import pytest
from playwright.sync_api import expect, sync_playwright

import need2code

pytestmark = pytest.mark.browser
STATIC = Path(need2code.__file__).resolve().parent / "core" / "static"
CLOCK_START = datetime(2026, 11, 6, 12, tzinfo=UTC)


def progress(version="v1", access="a1", *, forms=True, advance=False, wake=""):
    form = (
        (
            '<details id="experiment-details"><summary>Experiment</summary>'
            '<form method="post"><input name="action" value="saveExperiment" type="hidden">'
            '<input name="experiment_id" value="one" type="hidden">'
            '<input name="experiment_version" value="1" type="hidden">'
            f'<input name="revision" value="{version}" type="hidden">'
            '<input name="updated_at" value="original-time" type="hidden">'
            '<input name="operation_key" value="original-key" type="hidden">'
            '<textarea name="audience">Saved audience</textarea>'
            '<input type="checkbox" name="thresholds_confirmed" value="yes" checked>'
            "<button>Save experiment</button></form></details>"
        )
        if forms
        else ""
    )
    return (
        '<section id="research-progress" data-status-url="/status" '
        f'data-content-version="{version}" data-access-version="{access}" '
        f'data-worker-active="true" data-research-wake-at="{wake}">'
        '<div id="research-canvas-data" hidden>{"nodes":["private"]}</div>'
        "<h2 data-run-status-title>Initial status</h2>"
        "<p data-run-status-message>Initial message</p>"
        "<span data-run-status-action>Initial action</span><details hidden><summary>Diagnostics</summary><span data-run-status-diagnostic></span></details>"
        '<p data-worker-health data-health-online="Worker online" data-health-offline="Worker offline" data-health-degraded="Worker recovering">Worker offline</p>'
        '<button data-research-refresh hx-get="/research" hx-target="#research-progress" hx-swap="outerHTML">Refresh</button>'
        '<div id="large-body">Saved private evidence</div>'
        + form
        + '<details id="lazy-report" data-research-content-url="/report"><summary>Report</summary>'
        "<div data-research-content></div></details>"
        + (
            '<form data-advance-form hidden method="post"><input name="action" value="advance"></form>'
            if advance
            else ""
        )
        + "</section>"
    )


@pytest.fixture
def browser_page():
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
        page = browser.new_page()
        page.add_init_script("""
            window.testHidden = false;
            Object.defineProperty(document, 'hidden', {get: () => window.testHidden});
            window.clearedCanvas = false;
            document.addEventListener('research:updated', () => {
              if (!document.getElementById('research-canvas-data')) window.clearedCanvas = true;
            });
        """)
        page.clock.install(time=CLOCK_START)
        try:
            yield page
        finally:
            browser.close()


def mount(page, *, advance=False, wake="", submitted=False, base="http://polling.test"):
    state = {
        "requests": [],
        "body": progress(advance=advance, wake=wake),
        "pending": [],
        "hold_body": False,
        "status_code": 200,
        "report": "Saved report v1",
        "stale_report_once": False,
        "revoke_next_content": False,
        "abort_status": False,
        "redirect_request": None,
        "payload": {
            "content_version": "v1",
            "access_version": "a1",
            "poll_ms": 2000,
            "status": {
                "code": "running",
                "title": "Worker running",
                "message": "Saved status",
                "action_label": "Review",
                "attention": False,
                "diagnostic": None,
            },
            "worker": {
                "availability": "online",
                "active_workers": 1,
                "busy_workers": 1,
                "degraded_workers": 0,
            },
            "refresh_at": wake or None,
        },
    }
    if submitted:
        state["body"] = state["body"].replace(
            'id="research-progress"',
            'id="research-progress" data-submitted-action="saveExperiment" data-submitted-experiment-id="one"',
        )

    def respond(route):
        request = route.request
        path = request.url.removeprefix(base)
        if path == "/research.js":
            route.fulfill(path=STATIC / "research.js", content_type="text/javascript")
        elif path == "/htmx.js":
            route.fulfill(
                path=STATIC / "vendor" / "htmx-2.0.11.min.js",
                content_type="text/javascript",
            )
        elif path == "/status":
            state["requests"].append("status")
            if state["abort_status"]:
                route.abort("failed")
                return
            route.fulfill(
                status=state["status_code"],
                content_type="application/json",
                body=json.dumps(state["payload"]),
            )
        elif path.startswith("/login"):
            state["requests"].append("login")
            route.fulfill(content_type="text/html", body="<h1>Sign in</h1>")
        elif path in ("/report", "/evidence"):
            state["requests"].append("report")
            if state["redirect_request"] == "lazy":
                route.fulfill(status=302, headers={"Location": "/login?next=/research"})
                return
            if state["revoke_next_content"]:
                state["revoke_next_content"] = False
                state["abort_status"] = True
                route.fulfill(
                    status=409,
                    headers={"X-Research-Access-Version": "a2"},
                    body="RESEARCH_CONTENT_CHANGED",
                )
                return
            assert (
                request.headers["x-research-content-version"]
                == state["payload"]["content_version"]
            )
            if state["stale_report_once"]:
                state["stale_report_once"] = False
                state["payload"]["content_version"] = "v2"
                state["body"] = progress("v2")
                state["report"] = "Current report after conflict"
                route.fulfill(status=409, body="RESEARCH_CONTENT_CHANGED")
                return
            route.fulfill(
                content_type="text/html",
                headers={
                    "X-Research-Content-Version": state["payload"]["content_version"],
                    "X-Research-Access-Version": state["payload"]["access_version"],
                },
                body=f"<div data-research-content>{state['report']}</div>",
            )
        elif request.headers.get("hx-request") == "true":
            state["requests"].append(request.method)
            if state["redirect_request"] == request.method:
                route.fulfill(status=302, headers={"Location": "/login?next=/research"})
                return
            if state["hold_body"]:
                state["pending"].append(route)
            else:
                route.fulfill(content_type="text/html", body=state["body"])
        else:
            route.fulfill(
                content_type="text/html",
                body='<!doctype html><script defer src="/htmx.js"></script><script defer src="/research.js"></script>'
                + state["body"],
            )

    page.route(base + "/**", respond)
    page.goto(base + "/research")
    return state


def tick(page, ms=2100):
    page.clock.run_for(ms)
    # Let routed fetch continuations finish independently of the test clock.
    page.wait_for_timeout(30)


def wait_for_manual_advance(page, state):
    # Refresh involves a status GET and a body GET before the 500 ms POST
    # timer can start. Advancing a virtual second in one jump can outrun both
    # real browser network callbacks on a loaded host.
    for _ in range(10):
        tick(page, 200)
        if "POST" in state["requests"]:
            return
    pytest.fail(f"Manual refresh did not resume progress: {state['requests']}")


def dirty(page):
    page.locator("#experiment-details").evaluate("node => node.open = true")
    field = page.locator('[name="audience"]')
    field.fill("Unsaved <notes> " * 200)
    page.locator('[name="thresholds_confirmed"]').uncheck()
    field.focus()
    field.evaluate("node => node.setSelectionRange(3, 9)")
    return field


def test_long_advance_observes_commits_without_a_second_post(browser_page):
    page = browser_page
    state = mount(page, advance=True)
    state["hold_body"] = True
    tick(page, 300)
    tick(page, 800)
    assert state["requests"].count("POST") == 1
    post = state["pending"].pop()
    state["hold_body"] = False
    state["payload"]["content_version"] = "v2"
    state["body"] = progress("v2", advance=True)
    tick(page, 1700)
    expect(page.locator("#research-progress")).to_have_attribute(
        "data-content-version", "v2"
    )
    tick(page, 3500)
    assert state["requests"].count("POST") == 1
    assert state["requests"].count("GET") == 1
    state["payload"]["content_version"] = "v3"
    post.fulfill(content_type="text/html", body=progress("v3"))
    tick(page, 2100)
    expect(page.locator("#research-progress")).to_have_attribute(
        "data-content-version", "v3"
    )
    assert state["requests"].count("POST") == 1


def test_revoked_access_while_advancing_rejects_late_post_body(browser_page):
    page = browser_page
    state = mount(page, advance=True)
    state["hold_body"] = True
    tick(page, 300)
    tick(page, 800)
    post = state["pending"].pop()
    state["status_code"] = 403
    tick(page, 1800)
    expect(page.locator("#research-canvas-data")).to_have_count(0)
    post.fulfill(content_type="text/html", body=progress("v2", advance=True))
    tick(page, 3200)
    expect(page.locator("#large-body")).to_have_count(0)
    expect(page.locator("#research-canvas-data")).to_have_count(0)
    assert state["requests"].count("POST") == 1


def test_health_and_diagnostic_update_without_changing_body_or_input(browser_page):
    page = browser_page
    state = mount(page)
    field = dirty(page)
    page.locator("#large-body").evaluate("node => window.savedBody=node")
    tick(page)
    expect(page.locator("[data-worker-health]")).to_have_text("Worker online")
    state["payload"]["worker"]["availability"] = "degraded"
    state["payload"]["status"]["diagnostic"] = "WORKER_RETRY"
    tick(page)
    expect(page.locator("[data-worker-health]")).to_have_text("Worker recovering")
    diagnostic = page.locator("[data-run-status-diagnostic]")
    assert not diagnostic.locator("xpath=..").evaluate("node => node.hidden")
    state["payload"]["worker"]["availability"] = "offline"
    state["payload"]["status"]["diagnostic"] = None
    tick(page)
    expect(page.locator("[data-worker-health]")).to_have_text("Worker offline")
    assert diagnostic.locator("xpath=..").evaluate("node => node.hidden")
    expect(field).to_have_value("Unsaved <notes> " * 200)
    assert page.evaluate('window.savedBody === document.getElementById("large-body")')
    assert set(state["requests"]) == {"status"}


def test_unchanged_status_never_replaces_body_or_form(browser_page):
    page = browser_page
    state = mount(page)
    field = dirty(page)
    page.locator("#large-body").evaluate("node => window.savedBody = node")
    tick(page, 6500)
    expect(page.locator("[data-run-status-title]")).to_have_text("Worker running")
    assert len(state["requests"]) >= 2
    assert set(state["requests"]) == {"status"}
    assert page.evaluate("window.savedBody === document.getElementById('large-body')")
    expect(field).to_have_value("Unsaved <notes> " * 200)
    expect(page.locator('[name="thresholds_confirmed"]')).not_to_be_checked()


def test_changed_body_preserves_live_draft_focus_details_and_original_envelope(
    browser_page,
):
    page = browser_page
    state = mount(page)
    tick(page)
    state["payload"]["content_version"] = "v2"
    state["body"] = progress("v2")
    state["hold_body"] = True
    tick(page)
    assert state["pending"]
    field = dirty(page)  # Edit while the replacement request is in flight.
    page.locator("form:not([hidden])").evaluate("node => window.originalForm = node")
    state["pending"].pop().fulfill(content_type="text/html", body=state["body"])
    expect(page.locator("#research-progress")).to_have_attribute(
        "data-content-version", "v2"
    )
    assert page.evaluate(
        "window.originalForm === document.querySelector('form:not([hidden])')"
    )
    expect(field).to_have_value("Unsaved <notes> " * 200)
    expect(field).to_be_focused()
    assert field.evaluate("node => [node.selectionStart, node.selectionEnd]") == [3, 9]
    expect(page.locator('[name="revision"]')).to_have_value("v1")
    expect(page.locator('[name="operation_key"]')).to_have_value("original-key")
    expect(page.locator('[name="thresholds_confirmed"]')).not_to_be_checked()
    assert page.locator("#experiment-details").evaluate("node => node.open")


def test_disappearing_form_becomes_escaped_readonly_draft(browser_page):
    page = browser_page
    state = mount(page)
    dirty(page)
    state["payload"]["content_version"] = "v2"
    state["body"] = progress("v2", forms=False)
    tick(page)
    expect(page.locator("[data-research-client-draft]")).to_contain_text(
        "Unsaved <notes> " * 200
    )
    expect(page.locator("form")).to_have_count(0)
    expect(page.locator("[data-research-client-draft] notes")).to_have_count(0)


def test_access_change_clears_content_canvas_and_drafts_before_body_returns(
    browser_page,
):
    page = browser_page
    state = mount(page)
    dirty(page)
    tick(page)
    state["payload"].update(content_version="v2", access_version="a2")
    state["hold_body"] = True
    tick(page)
    assert state["pending"]
    expect(page.locator("#large-body")).to_have_count(0)
    expect(page.locator('[name="audience"]')).to_have_count(0)
    assert page.evaluate("window.clearedCanvas")
    state["pending"].pop().fulfill(content_type="text/html", body=progress("v2", "a2"))
    expect(page.locator('[name="audience"]')).to_have_value("Saved audience")
    expect(page.locator('[name="thresholds_confirmed"]')).to_be_checked()


@pytest.mark.parametrize("status", [401, 403, 404, 410])
def test_denied_status_clears_saved_content_and_stops(browser_page, status):
    page = browser_page
    state = mount(page)
    dirty(page)
    tick(page)
    state["status_code"] = status
    tick(page)
    expect(page.locator("#large-body")).to_have_count(0)
    expect(page.locator("#research-canvas-data")).to_have_count(0)
    assert page.evaluate("window.clearedCanvas")
    count = len(state["requests"])
    tick(page, 10000)
    assert len(state["requests"]) == count


def test_source_wake_and_visibility_recheck_status_before_body_and_post(browser_page):
    page = browser_page
    state = mount(page, wake="2026-11-06T12:00:10Z")
    tick(page, 8000)
    assert "GET" not in state["requests"] and "POST" not in state["requests"]
    page.evaluate(
        "window.testHidden=true;document.dispatchEvent(new Event('visibilitychange'))"
    )
    before = len(state["requests"])
    tick(page, 5000)
    assert len(state["requests"]) == before
    state["body"] = progress(advance=True)
    page.evaluate(
        "window.testHidden=false;document.dispatchEvent(new Event('visibilitychange'))"
    )
    tick(page, 1000)
    expect(page.locator("[data-advance-form]")).to_have_count(1)
    tick(page, 800)
    assert state["requests"][before : before + 3] == ["status", "GET", "POST"]


def test_lazy_content_loads_on_open_and_reloads_after_version_change(browser_page):
    page = browser_page
    state = mount(page)
    tick(page)
    assert "report" not in state["requests"]
    page.locator("#lazy-report summary").click()
    expect(page.locator("#lazy-report [data-research-content]")).to_have_text(
        "Saved report v1"
    )
    tick(page, 4500)
    assert state["requests"].count("report") == 1
    state["report"] = "Saved report v2"
    state["payload"]["content_version"] = "v2"
    state["body"] = progress("v2")
    tick(page)
    expect(page.locator("#lazy-report [data-research-content]")).to_have_text(
        "Saved report v2"
    )
    assert state["requests"].count("report") == 2
    page.evaluate(
        "window.testHidden=true;document.dispatchEvent(new Event('visibilitychange'))"
    )
    count = len(state["requests"])
    tick(page, 10000)
    assert len(state["requests"]) == count


def test_submission_during_status_refresh_prevents_later_dispatch(browser_page):
    page = browser_page
    state = mount(page)
    tick(page)
    state["payload"]["content_version"] = "v2"
    state["hold_body"] = True
    tick(page)
    page.locator("form").evaluate(
        "node => node.dispatchEvent(new Event('submit',{bubbles:true,cancelable:true}))"
    )
    count = len(state["requests"])
    state["pending"].pop().fulfill(
        content_type="text/html", body=progress("v2", advance=True)
    )
    tick(page, 10000)
    assert len(state["requests"]) == count
    expect(page.locator("#research-progress")).to_have_attribute(
        "data-content-version", "v1"
    )


def test_server_rejected_draft_persists_and_never_auto_resumes(browser_page):
    page = browser_page
    state = mount(page, submitted=True)
    tick(page)
    state["payload"]["content_version"] = "v2"
    state["body"] = progress("v2", advance=True)
    tick(page, 5000)
    expect(page.locator("#research-progress")).to_have_attribute(
        "data-content-version", "v2"
    )
    expect(page.locator('[name="revision"]')).to_have_value("v1")
    assert "POST" not in state["requests"]
    assert state["requests"].count("status") >= 2
    page.get_by_role("button", name="Refresh", exact=True).click()
    wait_for_manual_advance(page, state)


def test_stale_lazy_response_refreshes_status_and_body_before_retry(browser_page):
    page = browser_page
    state = mount(page)
    tick(page)
    state["requests"].clear()
    state["stale_report_once"] = True
    page.locator("#lazy-report summary").click()
    tick(page, 1000)
    expect(page.locator("#lazy-report [data-research-content]")).to_have_text(
        "Current report after conflict"
    )
    assert state["requests"][:4] == ["report", "status", "GET", "report"]


def test_manual_refresh_waits_for_inflight_response_instead_of_being_lost(browser_page):
    page = browser_page
    state = mount(page, submitted=True)
    tick(page)
    state["payload"]["content_version"] = "v2"
    state["body"] = progress("v2", advance=True)
    state["hold_body"] = True
    tick(page)
    assert state["pending"]
    page.get_by_role("button", name="Refresh", exact=True).click()
    state["hold_body"] = False
    state["pending"].pop().fulfill(content_type="text/html", body=state["body"])
    wait_for_manual_advance(page, state)
    assert state["requests"].count("GET") >= 2


def test_lazy_conflict_revocation_clears_old_content_even_when_status_disconnects(
    browser_page,
):
    page = browser_page
    state = mount(page)
    dirty(page)
    tick(page)
    page.locator("#lazy-report summary").click()
    expect(page.locator("#lazy-report [data-research-content]")).to_have_text(
        "Saved report v1"
    )
    page.locator("#research-progress").evaluate("""node => {
        const detail = document.createElement('details');
        detail.id = 'lazy-evidence';
        detail.dataset.researchContentUrl = '/evidence';
        detail.innerHTML = '<summary>Evidence</summary><div data-research-content></div>';
        node.append(detail);
    }""")
    state["revoke_next_content"] = True
    page.locator("#lazy-evidence summary").click()
    tick(page, 1000)
    expect(page.locator("#large-body")).to_have_count(0)
    expect(page.locator("#lazy-report")).to_have_count(0)
    expect(page.locator('[name="audience"]')).to_have_count(0)
    expect(page.locator("#research-canvas-data")).to_have_count(0)
    assert page.evaluate("window.clearedCanvas")
    expect(page.locator("[data-research-connection-error]")).to_have_count(1)


@pytest.mark.parametrize("kind", ["GET", "POST", "lazy"])
def test_login_redirect_clears_content_and_draft_after_successful_status(
    browser_page, login_server, kind
):
    page = browser_page
    base, state, login_requests, post_seen = login_server
    dirty(page)
    tick(page, 100)
    expect(page.locator("[data-run-status-title]")).to_have_text("Worker running")
    state["redirect_request"] = kind
    if kind == "lazy":
        page.locator("#lazy-report summary").click()
    else:
        state["payload"]["content_version"] = "v2"
        state["body"] = progress("v2", advance=kind == "POST")
    tick(page)
    if kind == "POST":
        # Chromium can stall a keepalive redirect under route interception.
        # Let the loopback server handle the POST and the real login redirect.
        expect(page.locator("#research-progress")).to_have_attribute(
            "data-content-version", "v2"
        )
        page.unroute(base + "/**")
        tick(page, 800)
        # Exercise the 1.2 s status check while the POST is still in flight.
        assert post_seen.wait(timeout=5)
        before = state["requests"].count("status")
        tick(page, 1500)
    expect(page.locator("#large-body")).to_have_count(0)
    expect(page.locator('[name="audience"]')).to_have_count(0)
    expect(page.locator("#research-canvas-data")).to_have_count(0)
    assert page.evaluate("window.clearedCanvas")
    assert login_requests or "login" in state["requests"]
    if kind == "POST":
        assert login_requests == ["POST /research", "GET /login?next=/research"]
        assert state["requests"].count("status") == before + 1
    count = len(state["requests"]) + len(login_requests)
    tick(page, 3000)
    assert len(state["requests"]) + len(login_requests) == count


@pytest.fixture
def login_server(browser_page, kind):
    if kind == "POST":
        # Keep real scheduling delays from advancing the next virtual timer.
        browser_page.clock.pause_at(CLOCK_START + timedelta(minutes=1))
    requests = []
    post_seen = threading.Event()
    status_sent = threading.Event()

    class LoginHandler(BaseHTTPRequestHandler):
        def do_POST(self):
            requests.append(f"POST {self.path}")
            self.rfile.read(int(self.headers["Content-Length"]))
            post_seen.set()
            if not status_sent.wait(timeout=10):
                self.send_error(504, "Expected a status check during the POST")
                return
            self.send_response(302)
            self.send_header("Location", "/login?next=/research")
            self.end_headers()

        def do_GET(self):
            # Edge can request the page icon after Playwright releases the route.
            if self.path == "/favicon.ico":
                self.send_response(204)
                self.end_headers()
                return
            if self.path == "/status":
                state["requests"].append("status")
                self.send_response(200)
                self.send_header("Content-Type", "application/json")
                self.end_headers()
                self.wfile.write(json.dumps(state["payload"]).encode())
                if post_seen.is_set():
                    status_sent.set()
                return
            requests.append(f"GET {self.path}")
            self.send_response(200)
            self.send_header("Content-Type", "text/html")
            self.end_headers()
            self.wfile.write(b"<h1>Sign in</h1>")

        def log_message(self, *args):
            pass

    server = ThreadingHTTPServer(("127.0.0.1", 0), LoginHandler)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    try:
        base = f"http://127.0.0.1:{server.server_port}"
        state = mount(browser_page, base=base)
        yield base, state, requests, post_seen
    finally:
        status_sent.set()
        server.shutdown()
        server.server_close()
        thread.join()
