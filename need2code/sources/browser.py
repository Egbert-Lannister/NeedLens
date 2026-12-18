"""Bounded Python Playwright service for explicit login and visible-DOM collection.

Only the foreground research request requests a collection batch. The service
keeps at most two isolated browser contexts, and persists encrypted cookies in
the application's database. It never reads hidden application/API state.
"""

import json
import queue
import sys
import threading
import time
from concurrent.futures import Future, ThreadPoolExecutor
from concurrent.futures import TimeoutError as FutureTimeout
from datetime import UTC, datetime
from pathlib import Path
from typing import Any
from urllib.parse import urlsplit

from cryptography.exceptions import InvalidTag
from django.db import close_old_connections, transaction
from playwright.sync_api import Error as PlaywrightError
from playwright.sync_api import sync_playwright

from need2code.compat import iso_milliseconds
from need2code.core.models import ResearchMemoryOperation
from need2code.credentials import decrypt_secret, encrypt_secret
from need2code.research.identity import bound_hash, stringify

from .catalog import accepts_url, matches_resource
from .deep import collected, evidence
from .transport import PublicHttp, SourceError

PROBES = {
    "zhihu": (
        "https://www.zhihu.com/",
        ".AppHeader-profile, button.AppHeader-profileEntry",
        ".SignFlow, .SignContainer-content",
    ),
    "xiaohongshu": (
        "https://www.xiaohongshu.com/explore",
        ".side-bar a[href*='/user/profile/'], .user.side-bar-component",
        ".login-container, .login-modal",
    ),
    "twitter": (
        "https://x.com/home",
        "[data-testid='SideNav_AccountSwitcher_Button']",
        "[data-testid='loginButton']",
    ),
    "linkedin": (
        "https://www.linkedin.com/feed/",
        ".global-nav__me",
        "form.login__form, #username",
    ),
    "bilibili": (
        "https://www.bilibili.com/",
        ".header-avatar-wrap",
        ".header-login-entry",
    ),
    "weibo": ("https://weibo.com/", "[class*='Nav_avatar']", "[class*='LoginForm']"),
    "douban": ("https://www.douban.com/", ".nav-user-account", ".account-form"),
    "tieba": ("https://tieba.baidu.com/", ".u_username", ".u_login"),
}
ASSETS = {
    "zhihu": ("zhimg.com",),
    "xiaohongshu": ("xhscdn.com", "xiaohongshu.com", "xhslink.com"),
    "twitter": ("twimg.com",),
    "linkedin": ("licdn.com",),
    "bilibili": ("hdslb.com", "bilivideo.com"),
    "weibo": ("sinaimg.cn",),
    "douban": ("doubanio.com",),
    "tieba": ("bdstatic.com",),
}


def visible(locator):
    return any(
        locator.nth(index).is_visible() for index in range(min(locator.count(), 30))
    )


def text(locator, maximum=100000):
    for index in range(min(locator.count(), 30)):
        item = locator.nth(index)
        if item.is_visible():
            value = item.inner_text(timeout=3000)
            if len(value.encode("utf-16-le", "surrogatepass")) > maximum * 2:
                raise SourceError("blocked", "Visible browser content limit exceeded")
            return value.strip()
    return ""


def saved_state(owner, source):
    row = ResearchMemoryOperation.objects.filter(
        userId=owner, scope="browser-session:python-v1", key=source
    ).first()
    if not row:
        return None
    try:
        value = json.loads(decrypt_secret(row.result))
        if (
            row.requestHash != bound_hash([owner, source])
            or value["owner"] != owner
            or value["source"] != source
        ):
            raise ValueError()
        return value["storage"]
    except (ValueError, TypeError, KeyError, InvalidTag):
        raise SourceError(
            "needs_configuration", "Browser session decryption or owner binding failed"
        ) from None


def persist(owner, source, storage):
    encoded = stringify({"owner": owner, "source": source, "storage": storage})
    if len(encoded.encode()) > 1_000_000:
        raise SourceError("blocked", "Browser session storage exceeds its limit")
    try:
        encrypted = encrypt_secret(encoded)
    except ValueError:
        raise SourceError(
            "needs_configuration",
            "CREDENTIALS_ENCRYPTION_KEY is required to save a browser session",
        ) from None
    with transaction.atomic():
        ResearchMemoryOperation.objects.update_or_create(
            userId=owner,
            scope="browser-session:python-v1",
            key=source,
            defaults={"requestHash": bound_hash([owner, source]), "result": encrypted},
        )


def _launch_browser(chromium, headless):
    def launch(channel):
        return chromium.launch(
            headless=headless,
            chromium_sandbox=True,
            channel=channel,
            args=[
                "--disable-background-networking",
                "--disable-quic",
                "--force-webrtc-ip-handling-policy=disable_non_proxied_udp",
                "--disable-features=Prerender2,SpeculationRulesPrefetch,PreconnectToSearch",
            ],
        )

    if (
        sys.platform == "win32"
        and Path(
            r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe"
        ).is_file()
    ):
        return launch("msedge")
    try:
        return launch(None)
    except PlaywrightError as exc:
        # Ubuntu AppArmor can deny user namespaces to the bundled browser
        # while allowing Chrome at its standard system path.
        if (
            sys.platform == "linux"
            and (
                "Chromium sandboxing failed!" in exc.message
                or "No usable sandbox!" in exc.message
            )
            and Path("/opt/google/chrome/chrome").is_file()
        ):
            return launch("chrome")
        raise


class BrowserService:
    def __init__(self, *, headless=False, http_factory=PublicHttp):
        self.headless, self.http_factory = headless, http_factory
        self.jobs: queue.Queue[Any] = queue.Queue(maxsize=4)
        self.database = ThreadPoolExecutor(
            max_workers=1, thread_name_prefix="browser-database"
        )
        self.thread = threading.Thread(
            target=self._loop, name="need2code-browser", daemon=True
        )
        self.thread.start()

    def request(
        self,
        owner,
        source,
        action,
        *,
        request=None,
        checkpoint=None,
        cancelled=lambda: False,
    ):
        if (
            not owner
            or source not in PROBES
            or action not in ("status", "login", "logout", "collect")
        ):
            raise SourceError("unsupported", "Unsupported local browser operation")
        future: Future[Any] = Future()
        stopped = threading.Event()
        item = (future, stopped, owner, source, action, request, checkpoint, cancelled)
        try:
            self.jobs.put_nowait(item)
        except queue.Full:
            raise SourceError(
                "overloaded", "Local browser operation capacity exhausted"
            ) from None
        try:
            return future.result(timeout=45)
        except FutureTimeout:
            stopped.set()
            raise SourceError("failed", "Local browser operation timed out") from None

    def close(self):
        self.jobs.put(None, timeout=2)
        self.thread.join(10)
        self.database.shutdown(wait=True)

    def db(self, operation, *args):
        def perform():
            close_old_connections()
            try:
                return operation(*args)
            finally:
                close_old_connections()

        return self.database.submit(perform).result(timeout=10)

    def _loop(self):
        contexts: dict[tuple[str, str], dict[str, Any]] = {}
        with sync_playwright() as driver:
            browsers = {}
            try:
                while True:
                    try:
                        job = self.jobs.get(timeout=0.05)
                    except queue.Empty:
                        # Pump manually opened login windows; no research work is
                        # scheduled here and no source is scrolled or collected.
                        for idle_state in list(contexts.values()):
                            try:
                                idle_state["page"].wait_for_timeout(30)
                            except PlaywrightError:
                                pass
                        continue
                    if job is None:
                        break
                    future, stopped, owner, source, action, request, cp, cancelled = job
                    close_old_connections()
                    try:
                        if stopped.is_set() or self.db(cancelled):
                            raise SourceError(
                                "cancelled", "Browser operation cancelled"
                            )
                        key = (owner, source)
                        state: Any
                        if action == "logout":
                            state = contexts.pop(key, None)
                            if state:
                                state["context"].close()
                            self.db(
                                lambda owner=owner, source=source: (
                                    ResearchMemoryOperation.objects.filter(
                                        userId=owner,
                                        scope="browser-session:python-v1",
                                        key=source,
                                    ).delete()
                                )
                            )
                            value = self._status(source, None, "needs_login")
                        else:
                            state = contexts.get(key)
                            storage = (
                                self.db(saved_state, owner, source)
                                if state is None
                                else None
                            )
                            if state is None and action == "status":
                                value = self._status(
                                    source,
                                    None,
                                    "unverified" if storage else "needs_login",
                                    present=bool(storage),
                                )
                            elif state is None and action == "collect" and not storage:
                                raise SourceError(
                                    "needs_login",
                                    "Open and complete the source login before collection",
                                )
                            else:
                                if state is None:
                                    if len(contexts) >= 2:
                                        raise SourceError(
                                            "overloaded",
                                            "Close an existing source session; maximum two browser contexts",
                                        )
                                    # Validate the encryption key before opening a
                                    # login window or accepting any credentials.
                                    encrypt_secret("browser-session-key-check")
                                    headless = self.headless or action != "login"
                                    if headless not in browsers:
                                        try:
                                            browsers[headless] = _launch_browser(
                                                driver.chromium, headless
                                            )
                                        except PlaywrightError:
                                            raise SourceError(
                                                "unverified",
                                                "Sandboxed browser launch failed",
                                            ) from None
                                    browser = browsers[headless]
                                    context = browser.new_context(
                                        storage_state=storage,
                                        service_workers="block",
                                        accept_downloads=False,
                                    )
                                    state = {
                                        "context": context,
                                        "page": context.new_page(),
                                        "loginOpen": action == "login",
                                        "deadline": time.monotonic() + 40,
                                        "cancelled": lambda: False,
                                        "bytes": 0,
                                        "requests": 0,
                                    }
                                    context.route(
                                        "**/*",
                                        lambda route, _request, state=state, source=source: (
                                            self._route(route, state, source)
                                        ),
                                    )
                                    context.route_web_socket(
                                        "**/*", lambda route: route.close()
                                    )
                                    contexts[key] = state
                                state.update(
                                    deadline=time.monotonic() + 40,
                                    cancelled=lambda stopped=stopped, cancelled=cancelled: (
                                        stopped.is_set() or self.db(cancelled)
                                    ),
                                    bytes=0,
                                    requests=0,
                                )
                                page = state["page"]
                                if action == "login":
                                    state["loginOpen"] = True
                                    page.goto(
                                        PROBES[source][0],
                                        wait_until="domcontentloaded",
                                        timeout=30000,
                                    )
                                    value = self._status(
                                        source, state, self._probe(page, source)
                                    )
                                elif action == "status":
                                    value = self._status(
                                        source, state, self._probe(page, source)
                                    )
                                else:
                                    value = self._collect(page, source, request, cp)
                                self.db(
                                    persist,
                                    owner,
                                    source,
                                    state["context"].storage_state(),
                                )
                                # Human login may continue between API requests;
                                # it cannot inherit a research cancellation token.
                                state.update(
                                    cancelled=lambda: False,
                                    deadline=time.monotonic() + 1800,
                                )
                        future.set_result(value)
                    except SourceError as exc:
                        future.set_exception(exc)
                    except (PlaywrightError, ValueError, KeyError):
                        future.set_exception(
                            SourceError(
                                "unverified",
                                "Browser operation could not verify source access; login validity remains unknown",
                            )
                        )
                    except Exception as exc:  # noqa: BLE001 - resolve queued work without leaking browser/session data
                        future.set_exception(
                            SourceError(
                                "failed",
                                f"Local browser operation failed ({type(exc).__name__})",
                            )
                        )
                    finally:
                        close_old_connections()
            finally:
                for browser in browsers.values():
                    browser.close()

    def _route(self, route, state, source):
        request = route.request
        try:
            if state["cancelled"]() or time.monotonic() >= state["deadline"]:
                raise SourceError("cancelled", "Browser batch expired")
            host = urlsplit(request.url).hostname or ""
            allowed = accepts_url(source, request.url) or any(
                host == domain or host.endswith("." + domain)
                for domain in ASSETS.get(source, ())
            )
            if (
                not allowed
                or request.is_navigation_request()
                and request.frame == state["page"].main_frame
                and not accepts_url(source, request.url)
            ):
                raise SourceError("blocked", "Browser request left the selected source")
            state["requests"] += 1
            if state["requests"] > 150 or state["bytes"] > 20_000_000:
                raise SourceError(
                    "overloaded", "Browser batch network budget exhausted"
                )
            headers = {
                key: value
                for key, value in request.all_headers().items()
                if key.lower()
                not in ("host", "content-length", "accept-encoding", "connection")
            }
            response = self.http_factory(timeout=10).request(
                request.method,
                request.url,
                headers=headers,
                content=request.post_data_buffer,
                cancelled=state["cancelled"],
                deadline=state["deadline"],
                redirects="return",
            )
            state["bytes"] += len(response.body)
            headers = {
                key: value
                for key, value in response.headers.items()
                if key.lower()
                not in (
                    "content-length",
                    "content-encoding",
                    "transfer-encoding",
                    "connection",
                )
            }
            route.fulfill(status=response.status, headers=headers, body=response.body)
        except (SourceError, PlaywrightError):
            route.abort("blockedbyclient")

    @staticmethod
    def _status(source, state, session, present=False):
        return {
            "ok": True,
            "sourceId": source,
            "status": session,
            "service": "reachable",
            "session": session
            if session in ("authenticated", "needs_login")
            else "unverified",
            "qualification": "unverified",
            "target": "unverified",
            "checkedAt": iso_milliseconds(datetime.now(UTC)),
            "sessionPresent": bool(state) or present,
            "loginOpen": bool(state and state["loginOpen"]),
        }

    @staticmethod
    def _probe(page, source):
        if visible(
            page.locator(".captcha, .geetest_panel, [class*='verify'], #captcha")
        ):
            return "blocked"
        if visible(page.locator(PROBES[source][2])):
            return "needs_login"
        return (
            "authenticated"
            if visible(page.locator(PROBES[source][1]))
            else "unverified"
        )

    def _collect(self, page, source, request, cp):
        page.goto(request["url"], wait_until="domcontentloaded", timeout=25000)
        if not matches_resource(source, request["url"], page.url):
            raise SourceError(
                "blocked", "Browser navigated to a different original resource"
            )
        status = self._probe(page, source)
        if status in ("blocked", "needs_login"):
            raise SourceError(status, "Complete source login or verification manually")
        if source not in ("zhihu", "xiaohongshu"):
            if request["kind"] == "replies":
                raise SourceError(
                    "unsupported",
                    "No stable reply extraction contract for this browser source",
                )
            body = text(page.locator("article, main, [role='main']"))
            if not body:
                raise SourceError("unverified", "No visible original content was found")
            return collected(
                [
                    evidence(
                        source,
                        request,
                        body,
                        title=page.title(),
                        kind="article",
                        method="python_visible_dom",
                        completeness="partial",
                    )
                ],
                {
                    "body": "partial",
                    "replies": "unknown",
                    "scope": "Visible main text only; no inferred comment identity or direct feedback",
                },
            )
        if cp["phase"] == "body":
            selector = (
                "#detail-desc, .note-content .desc, .note-content .note-text"
                if source == "xiaohongshu"
                else ".AnswerItem .RichContent-inner"
                if "/answer/" in urlsplit(page.url).path
                else ".Post-RichText"
                if "/p/" in urlsplit(page.url).path
                else ".QuestionRichText, .QuestionHeader-title"
            )
            body = text(page.locator(selector))
            if not body:
                raise SourceError(
                    "unverified",
                    "No visible original body matched the requested resource",
                )
            root = urlsplit(page.url).path.rstrip("/").split("/")[-1]
            item = evidence(
                source,
                request,
                body,
                externalId=f"body:{root}",
                title=page.title(),
                method="python_visible_dom",
                completeness="partial",
                metadata={
                    "bodyCoverage": "partial",
                    "repliesCoverage": "unknown",
                    "originalIdentity": "visible_requested_resource",
                },
            )
            return collected(
                [item],
                {
                    "body": "partial",
                    "replies": "unknown",
                    "scope": "Visible original only; collapsed or unrendered text is not inferred",
                },
                {
                    **cp,
                    "phase": "replies",
                    "rootId": f"body:{root}",
                    "offset": 0,
                    "seen": [],
                },
            )
        offset = cp.get("offset", 0)
        if type(offset) is not int or not 0 <= offset <= 100000:
            raise SourceError("failed", "Invalid visible-DOM scroll checkpoint")
        container = page.locator(
            ".note-scroller, .comments-container"
            if source == "xiaohongshu"
            else ".Comments-container"
        ).first
        geometry = (
            container.evaluate(
                "(el, offset) => { el.scrollTo({top:offset,behavior:'instant'}); return {top:el.scrollTop,height:el.clientHeight,max:Math.max(0,el.scrollHeight-el.clientHeight)}; }",
                offset,
            )
            if container.count() and container.is_visible()
            else page.evaluate(
                "offset => { const el=document.scrollingElement; el.scrollTo({top:offset,behavior:'instant'}); return {top:el.scrollTop,height:el.clientHeight,max:Math.max(0,el.scrollHeight-el.clientHeight)}; }",
                offset,
            )
        )
        page.wait_for_timeout(250)
        if self._probe(page, source) in ("blocked", "needs_login"):
            raise SourceError("blocked", "Source gated the visible comment batch")
        comments = page.locator(
            ".comment-item[data-id], .comment-item[id]"
            if source == "xiaohongshu"
            else ".CommentItem[data-id], .CommentItem[id], .CommentItemV2[data-id]"
        )
        seen, items = list(cp.get("seen", [])), []
        for index in range(min(comments.count(), 50)):
            row = comments.nth(index)
            if not row.is_visible():
                continue
            key = row.get_attribute("data-id") or row.get_attribute("id")
            if not key or key in seen:
                continue
            body = text(
                row.locator(".content, .note-text, .CommentItem-content, .RichText"),
                maximum=10000,
            )
            if body:
                seen.append(key)
                items.append(
                    evidence(
                        source,
                        request,
                        body,
                        externalId="comment:" + key,
                        parentId=cp.get("rootId"),
                        author=text(
                            row.locator(".author, .name, .UserLink-link"), maximum=500
                        ),
                        method="python_visible_dom",
                        completeness="partial",
                        metadata={
                            "replyRelation": "visible_root_only",
                            "nativeVisibleId": key,
                        },
                    )
                )
        following = min(
            100000, int(geometry["top"] + max(300, geometry["height"] * 0.8))
        )
        more = following > offset and geometry["max"] > geometry["top"] and bool(items)
        return collected(
            items,
            {
                "body": "unknown",
                "replies": "partial",
                "scope": "Visible comments with stable DOM IDs; scroll end is not proof of complete comments",
            },
            {**cp, "offset": following, "seen": seen} if more else None,
            []
            if more
            else [
                "Visible batch stalled or reached the rendered window; remaining comments are unknown"
            ],
        )


_service, _lock = None, threading.Lock()


def service():
    global _service
    with _lock:
        if _service is None:
            _service = BrowserService()
        return _service
