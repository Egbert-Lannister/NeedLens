"""Real template/assets in headless Chromium; saved synthetic responses only."""

import json
import mimetypes
import os
from pathlib import Path
from urllib.parse import urlsplit

import pytest
from playwright.sync_api import expect, sync_playwright

pytest_plugins = ["test_artifact_reader"]

pytestmark = [pytest.mark.browser, pytest.mark.django_db]
MARKDOWN = (
    "# Evidence review · 研究记录\n\n"
    "A saved **finding** with *context* and \x60inline code\x60.\n\n"
    "- First observation\n  - Supporting detail\n- Second observation\n\n"
    "> Keep the original source in context.\n\n"
    "| Source | Observation | Status | Region | Notes | Reference |\n"
    "| --- | --- | --- | --- | --- | --- |\n"
    "| Synthetic | 中文内容 / English | Saved | Local | "
    "A deliberately long table cell to check horizontal scrolling | sample |\n\n"
    "~~~python\n" + "print('synthetic only')  # " * 15 + "\n~~~\n\n"
    "<script>window.readerAttack = true</script>\n\n"
    "![hidden tracker](https://tracking.invalid/pixel.png)\n\n"
    "[bad link](javascript:alert(1))\n\n[safe link](https://example.invalid/reference)\n"
)
PROMPT = "\r\n  # 精确 Prompt\r\n\tKeep tabs and trailing spaces  \r\n</script>\r\n"


@pytest.mark.parametrize("language,width", [("en", 1280), ("zh", 390)])
def test_reader_layout_copy_download_and_untrusted_content(
    saved, tmp_path, language, width
):
    import need2code

    session = saved.client.session
    session["language"] = language
    session.save()
    saved.snapshot.artifacts = json.dumps(
        {"report": MARKDOWN, "prompt": PROMPT}, ensure_ascii=False
    )
    saved.snapshot.save(update_fields=["artifacts"])
    base = "http://127.0.0.1:18744"
    # Exercise real HTTP view authorization and headers before mounting responses.
    responses = {
        saved.url + suffix: saved.client.get(saved.url + suffix)
        for suffix in ("", "/report", "/prompt", "/report/download", "/prompt/download")
    }
    assert all(response.status_code == 200 for response in responses.values())
    static = Path(need2code.__file__).resolve().parent / "core" / "static"
    requests = []

    def respond(route):
        url = urlsplit(route.request.url)
        requests.append(route.request.url)
        assert url.netloc == "127.0.0.1:18744", "No remote resources may be loaded"
        if url.path.startswith("/static/"):
            asset = static / url.path.removeprefix("/static/")
            assert asset.is_file()
            route.fulfill(path=asset, content_type=mimetypes.guess_type(asset)[0])
        else:
            response = responses[url.path]
            route.fulfill(
                status=response.status_code,
                headers=dict(response.items()),
                body=response.content,
            )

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
            context = browser.new_context(viewport={"width": width, "height": 960})
            page = context.new_page()
            errors = []
            page.on("pageerror", lambda error: errors.append(str(error)))
            page.route("**/*", respond)
            page.add_init_script(
                "Object.defineProperty(navigator, 'clipboard', {value: {"
                "writeText: async text => { window.copiedOriginal = text; }}});"
            )
            page.goto(base + saved.url)
            expect(page.locator(".artifact-prose h2")).to_have_text(
                "Evidence review · 研究记录"
            )
            expect(page.locator(".artifact-prose ul")).to_have_count(2)
            expect(page.locator(".artifact-table table")).to_be_visible()
            assert (
                page.locator(
                    ".artifact-prose img, .artifact-prose script, .artifact-prose svg"
                ).count()
                == 0
            )
            assert page.locator('.artifact-prose a[href^="javascript:"]').count() == 0
            assert page.evaluate("window.readerAttack") is None
            assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
            assert page.locator(".artifact-code pre").evaluate(
                "el => el.scrollWidth > el.clientWidth"
            )
            if width < 600:
                assert page.locator(".artifact-table").evaluate(
                    "el => el.scrollWidth > el.clientWidth"
                )
            screenshot_dir = Path(
                os.environ.get("NEED2CODE_READER_SCREENSHOTS", str(tmp_path))
            )
            screenshot_dir.mkdir(parents=True, exist_ok=True)
            page.screenshot(
                path=str(screenshot_dir / f"reader-{language}-{width}.png"),
                full_page=True,
            )
            page.locator("[data-copy-artifact]").click()
            assert page.evaluate("window.copiedOriginal") == MARKDOWN
            with page.expect_download() as download:
                page.locator(".artifact-download").click()
            downloaded = download.value
            assert downloaded.suggested_filename == "need2code-r7-report.md"
            assert Path(downloaded.path()).read_bytes() == MARKDOWN.encode()
            page.locator(".artifact-tabs a", has_text="Prompt").click()
            expect(page.locator(".artifact-raw")).to_be_visible()
            page.locator("[data-copy-artifact]").click()
            assert page.evaluate("window.copiedOriginal") == PROMPT
            with page.expect_download() as download:
                page.locator(".artifact-download").click()
            assert Path(download.value.path()).read_bytes() == PROMPT.encode()
            page.evaluate(
                "() => {navigator.clipboard.writeText = async () => {throw Error('denied');};}"
            )
            page.locator("[data-copy-artifact]").click()
            expect(page.locator(".artifact-copy-status")).not_to_be_empty()
            expect(page.locator(".artifact-raw")).to_be_focused()
            before = len(requests)
            page.evaluate(
                "window.dispatchEvent(new PageTransitionEvent('pageshow', {persisted:true}))"
            )
            page.wait_for_load_state()
            expect(page.locator(".artifact-raw")).to_be_visible()
            assert len(requests) > before
            assert not errors
            assert all(url.startswith(base) for url in requests)
        finally:
            browser.close()
