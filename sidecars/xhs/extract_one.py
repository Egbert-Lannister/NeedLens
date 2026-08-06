#!/usr/bin/env python3
"""
Need2Code XHS extract bridge (stdin/stdout protocol for XHS_EXTRACT_CMD).

stdin:  {"url":"https://www.xiaohongshu.com/explore/<noteId>?xsec_token=..."}
stdout: {"ok":true,"title":"...","texts":["笔记正文","评论1",...]}

Uses ReaJason/xhs (same client MediaCrawler docs reference). Optional:
  MEDIACRAWLER_ROOT — if set and contains a working checkout, try that first
                      (detail mode); otherwise fall through to xhs + cookie.

Env:
  XHS_COOKIE / XIAOHONGSHU_COOKIE  — required for xhs client
  BROWSER_PROXY / XHS_PROXY / HTTPS_PROXY / GOOGLE_PLAY_PROXY
"""
from __future__ import annotations

import contextlib
import io
import json
import os
import re
import sys
import traceback
from typing import Any
from urllib.parse import parse_qs, urlparse


@contextlib.contextmanager
def silence_stdout():
    """xhs.core.request() prints JSON to stdout and breaks our protocol."""
    old = sys.stdout
    sys.stdout = io.StringIO()
    try:
        yield
    finally:
        sys.stdout = old


def log(msg: str) -> None:
    print(msg, file=sys.stderr, flush=True)


def read_input() -> dict[str, Any]:
    raw = sys.stdin.read().strip()
    if not raw:
        # also allow: python extract_one.py <url>
        if len(sys.argv) > 1:
            return {"url": sys.argv[1]}
        raise ValueError("stdin empty; expected JSON {\"url\":\"...\"}")
    return json.loads(raw)


def parse_note(url: str) -> tuple[str, str, str]:
    """Return (note_id, xsec_token, xsec_source)."""
    u = urlparse(url.strip())
    path = u.path or ""
    m = re.search(r"/(?:explore|discovery/item|item)/([a-f0-9]{24})", path, re.I)
    if not m:
        m = re.search(r"/([a-f0-9]{24})(?:\?|$)", path, re.I)
    if not m:
        raise ValueError(f"cannot parse note id from url: {url}")
    note_id = m.group(1)
    q = parse_qs(u.query)
    token = (q.get("xsec_token") or [""])[0]
    source = (q.get("xsec_source") or ["pc_feed"])[0]
    return note_id, token, source


def resolve_proxy() -> str:
    if (os.environ.get("XHS_DIRECT") or "").strip() == "1":
        return ""
    for key in (
        "XHS_PROXY",
        "BROWSER_PROXY",
        "GOOGLE_PLAY_PROXY",
        "HTTPS_PROXY",
        "HTTP_PROXY",
        "ALL_PROXY",
    ):
        v = (os.environ.get(key) or "").strip()
        if v:
            return v
    return ""


def resolve_cookie() -> str:
    return (
        (os.environ.get("XHS_COOKIE") or "").strip()
        or (os.environ.get("XIAOHONGSHU_COOKIE") or "").strip()
    )


def uniq_texts(items: list[str], limit: int = 30) -> list[str]:
    seen: set[str] = set()
    out: list[str] = []
    for raw in items:
        t = re.sub(r"\s+", " ", str(raw or "")).strip()
        if len(t) < 8:
            continue
        key = t[:120].lower()
        if key in seen:
            continue
        seen.add(key)
        out.append(t[:6000])
        if len(out) >= limit:
            break
    return out


def extract_from_note_obj(note: Any) -> tuple[str, list[str]]:
    texts: list[str] = []
    title = ""

    if isinstance(note, str):
        return "", uniq_texts([note])

    if not isinstance(note, dict):
        return "", []

    title = str(
        note.get("title")
        or note.get("display_title")
        or note.get("name")
        or ""
    ).strip()
    desc = str(note.get("desc") or note.get("content") or "").strip()
    if title:
        texts.append(title)
    if desc:
        texts.append(desc)

    # nested note card shapes
    for key in ("note_card", "note", "data"):
        nested = note.get(key)
        if isinstance(nested, dict):
            t2, texts2 = extract_from_note_obj(nested)
            if t2 and not title:
                title = t2
            texts.extend(texts2)

    interact = note.get("interact_info") or {}
    if isinstance(interact, dict):
        for k in ("liked_count", "comment_count", "share_count", "collected_count"):
            # skip counts
            pass

    return title, texts


def extract_comments(client: Any, note_id: str) -> list[str]:
    out: list[str] = []
    try:
        data = client.get_note_comments(note_id)
    except Exception as exc:  # noqa: BLE001
        log(f"get_note_comments failed: {exc}")
        return out

    comments = []
    if isinstance(data, dict):
        comments = data.get("comments") or data.get("data") or []
        if isinstance(comments, dict):
            comments = comments.get("comments") or comments.get("list") or []
    if not isinstance(comments, list):
        return out

    for c in comments[:40]:
        if isinstance(c, str):
            out.append(c)
        elif isinstance(c, dict):
            content = c.get("content") or c.get("text") or ""
            if content:
                out.append(str(content))
    return out


def _sign_compat(uri, data=None, a1="", web_session="", **_kwargs):
    """xhs.core passes web_session; help.sign does not accept it."""
    from xhs.help import sign  # type: ignore

    return sign(uri, data=data, a1=a1 or "")


def fetch_note_via_html(url: str, note_id: str) -> dict[str, Any] | None:
    """Parse explore HTML + __INITIAL_STATE__ with cookie (no JS sign)."""
    import requests

    cookie = resolve_cookie()
    if not cookie:
        return None
    proxy = resolve_proxy()
    proxies = {"http": proxy, "https": proxy} if proxy else None
    headers = {
        "User-Agent": (
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
            "(KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36"
        ),
        "Cookie": cookie,
        "Referer": "https://www.xiaohongshu.com/",
        "Accept-Language": "zh-CN,zh;q=0.9,en;q=0.8",
    }
    # Prefer full URL (may carry xsec_token); fall back to explore/{id}
    candidates = [url]
    if note_id and note_id not in url:
        candidates.append(f"https://www.xiaohongshu.com/explore/{note_id}")
    elif note_id:
        candidates.append(f"https://www.xiaohongshu.com/explore/{note_id}")

    last_err: Exception | None = None
    for candidate in candidates:
        try:
            res = requests.get(
                candidate, headers=headers, proxies=proxies, timeout=30
            )
            html = res.text or ""
            if res.status_code >= 400 and len(html) < 500:
                last_err = RuntimeError(f"HTTP {res.status_code}")
                continue

            texts: list[str] = []
            title = ""
            og_title = re.search(
                r'property=["\']og:title["\'][^>]+content=["\']([^"\']+)["\']',
                html,
                re.I,
            ) or re.search(
                r'content=["\']([^"\']+)["\'][^>]+property=["\']og:title["\']',
                html,
                re.I,
            )
            og_desc = re.search(
                r'property=["\']og:description["\'][^>]+content=["\']([^"\']+)["\']',
                html,
                re.I,
            ) or re.search(
                r'content=["\']([^"\']+)["\'][^>]+property=["\']og:description["\']',
                html,
                re.I,
            )
            if og_title:
                title = og_title.group(1).strip()
                texts.append(title)
            if og_desc:
                texts.append(og_desc.group(1).strip())

            # Regex-extract text fields even when full INITIAL_STATE JSON is invalid
            for pat in (
                r'"(?:display_title|title)"\s*:\s*"((?:\\.|[^"\\]){4,200})"',
                r'"desc"\s*:\s*"((?:\\.|[^"\\]){12,4000})"',
                r'"name"\s*:\s*"((?:\\.|[^"\\]){4,120})"',
            ):
                for hit in re.findall(pat, html):
                    try:
                        texts.append(json.loads(f'"{hit}"'))
                    except Exception:  # noqa: BLE001
                        texts.append(
                            hit.replace("\\n", "\n").replace('\\"', '"').strip()
                        )

            m = re.search(
                r"window\.__INITIAL_STATE__\s*=\s*(\{[\s\S]*?\})\s*(?:;</script>|;)",
                html,
            )
            if m:
                raw = (
                    m.group(1)
                    .replace("undefined", "null")
                    .replace("void 0", "null")
                )
                try:
                    state = json.loads(raw)
                    t2, texts2 = extract_from_note_obj(state)
                    if t2 and not title:
                        title = t2
                    texts.extend(texts2)
                except json.JSONDecodeError as exc:
                    last_err = exc
                    log(f"INITIAL_STATE JSON parse failed: {exc}")

            unique = uniq_texts(texts)
            if unique:
                return {
                    "ok": True,
                    "via": "xhs_html",
                    "title": title or unique[0][:80],
                    "texts": unique,
                    "note_id": note_id,
                }
        except Exception as exc:  # noqa: BLE001
            last_err = exc
            log(f"html fetch {candidate}: {exc}")

    if last_err:
        log(f"html path exhausted: {last_err}")
    return None


def try_xhs_client(url: str) -> dict[str, Any]:
    cookie = resolve_cookie()
    if not cookie:
        raise RuntimeError(
            "XHS_COOKIE not set. Paste logged-in browser Cookie into .env, "
            "or set MEDIACRAWLER_ROOT for QR-login MediaCrawler mode."
        )

    note_id, token, source = parse_note(url)
    _ = (token, source)

    # 1) Robust HTML parse (works without x-s sign)
    html_result = fetch_note_via_html(url, note_id)
    if html_result:
        return html_result

    from xhs import XhsClient  # type: ignore

    proxy = resolve_proxy()
    proxies = {"http": proxy, "https": proxy} if proxy else None
    client = XhsClient(
        cookie=cookie, proxies=proxies, timeout=30, sign=_sign_compat
    )

    note = None
    last_err: Exception | None = None

    try:
        with silence_stdout():
            note = client.get_note_by_id(note_id)
    except Exception as exc:  # noqa: BLE001
        last_err = exc
        log(f"get_note_by_id: {exc}")

    if not note:
        try:
            with silence_stdout():
                note = client.get_note_by_id_from_html(note_id)
        except Exception as exc:  # noqa: BLE001
            last_err = exc
            log(f"get_note_by_id_from_html: {exc}")

    if not note:
        raise RuntimeError(
            f"xhs client could not load note {note_id}: {last_err or 'empty'}"
        )

    title, texts = extract_from_note_obj(note)
    texts.extend(extract_comments(client, note_id))
    unique = uniq_texts(texts)
    if not unique:
        raise RuntimeError(f"note {note_id} loaded but no text fields found")

    return {
        "ok": True,
        "via": "xhs_python",
        "title": title or unique[0][:80],
        "texts": unique,
        "note_id": note_id,
    }


def try_mediacrawler(url: str) -> dict[str, Any] | None:
    """Optional: shell out to an already-cloned MediaCrawler (detail one note)."""
    root = (os.environ.get("MEDIACRAWLER_ROOT") or "").strip()
    if not root or not os.path.isdir(root):
        return None

    note_id, _, _ = parse_note(url)
    # Expect a user-provided helper inside MediaCrawler checkout:
    #   tools/need2code_xhs_one.py  OR  we only hint — avoid mutating their config.
    helper = os.path.join(root, "tools", "need2code_xhs_one.py")
    if not os.path.isfile(helper):
        log(
            f"MEDIACRAWLER_ROOT set but missing {helper}; "
            "skip MediaCrawler (use xhs cookie path)."
        )
        return None

    import subprocess

    env = os.environ.copy()
    env["XHS_NOTE_URL"] = url
    env["XHS_NOTE_ID"] = note_id
    proc = subprocess.run(
        [sys.executable, helper],
        cwd=root,
        env=env,
        capture_output=True,
        text=True,
        timeout=180,
        check=False,
    )
    if proc.returncode != 0:
        raise RuntimeError(
            f"MediaCrawler helper failed: {proc.stderr[-500:] or proc.stdout[-500:]}"
        )
    data = json.loads(proc.stdout.strip().splitlines()[-1])
    data["via"] = data.get("via") or "mediacrawler"
    data["ok"] = True
    return data


def main() -> int:
    try:
        payload = read_input()
        url = str(payload.get("url") or "").strip()
        if not url:
            raise ValueError("url required")

        result = try_mediacrawler(url)
        if result is None:
            result = try_xhs_client(url)

        sys.stdout.write(json.dumps(result, ensure_ascii=False))
        sys.stdout.write("\n")
        return 0
    except Exception as exc:  # noqa: BLE001
        log(traceback.format_exc())
        sys.stdout.write(
            json.dumps(
                {"ok": False, "error": str(exc), "texts": []},
                ensure_ascii=False,
            )
        )
        sys.stdout.write("\n")
        # non-zero so sidecar surfaces stderr; still printed JSON for debugging
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
