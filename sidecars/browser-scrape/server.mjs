/** Local-only, token-authenticated browser helper. No scheduler or arbitrary shell. */
import { createServer } from "node:http";
import { createHash, timingSafeEqual } from "node:crypto";
import { mkdir, rm, stat } from "node:fs/promises";
import { dirname, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { safeTarget } from "../public-target.mjs";
import { chromium } from "playwright";
import { loadRootEnv } from "../load-root-env.mjs";
import { SESSION_PROBES, sessionVerdict, sessionProbeFailure, assertContentIdentity } from "./dom-policy.mjs";
import { configuredCookieStatus, reuseConfiguredCookie } from "./configured-cookie.mjs";
import { collectionScrollGeometry, collectionScrollContinuation, waitForCollectionScroll } from "./scroll-policy.mjs";

loadRootEnv({ includeLocal: true });
const PORT = Number(process.env.BROWSER_SIDECAR_PORT || process.env.PORT || 8765);
const TOKEN = process.env.BROWSER_SIDECAR_TOKEN || "";
if (TOKEN.length < 24) throw new Error("Set BROWSER_SIDECAR_TOKEN to a random token of at least 24 characters before starting.");
const PROFILE_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), ".profiles");
const PROXY = process.env.BROWSER_PROXY || "";
const SOURCES = {
  twitter: ["x.com", "twitter.com"], linkedin: ["linkedin.com"], zhihu: ["zhihu.com"],
  xiaohongshu: ["xiaohongshu.com", "xhslink.com"], bilibili: ["bilibili.com", "b23.tv"],
  weibo: ["weibo.com", "weibo.cn"], douban: ["douban.com"], tieba: ["tieba.baidu.com"],
  juejin: ["juejin.cn"], csdn: ["csdn.net"], wechat: ["mp.weixin.qq.com"],
  g2: ["g2.com"], capterra: ["capterra.com"], chromestore: ["chromewebstore.google.com", "chrome.google.com"],
  indiehackers: ["indiehackers.com"], producthunt: ["producthunt.com"], reddit: ["reddit.com"],
};
const sessions = new Map();
const locks = new Set();
const domainMatch = (host, domains) => domains.some((domain) => host === domain || host.endsWith(`.${domain}`));

function authorized(req) {
  const actual = Buffer.from(String(req.headers.authorization || ""));
  const expected = Buffer.from(`Bearer ${TOKEN}`);
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

function identity(body) {
  const sourceId = String(body.sourceId || "");
  const userId = String(body.userId || "");
  if (!SOURCES[sourceId] || !userId || userId.length > 200) throw new Error("Known sourceId and userId required");
  const key = createHash("sha256").update(`${userId}\0${sourceId}`).digest("hex");
  const path = resolve(PROFILE_ROOT, key);
  if (!path.startsWith(PROFILE_ROOT + sep)) throw new Error("Invalid profile path");
  return { key, path, sourceId, userId };
}

async function launch(id, visible) {
  const existing = sessions.get(id.key);
  if (existing && (!visible || existing.visible)) return existing;
  if (existing) await existing.context.close();
  await mkdir(PROFILE_ROOT, { recursive: true, mode: 0o700 });
  const context = await chromium.launchPersistentContext(id.path, {
    headless: !visible, locale: "zh-CN", acceptDownloads: false,
    proxy: PROXY ? { server: PROXY } : undefined,
    permissions: [], serviceWorkers: "block",
  });
  await context.route("**/*", async (route) => {
    try { await safeTarget(route.request().url()); await route.continue(); }
    catch { await route.abort("blockedbyclient"); }
  });
  await context.routeWebSocket("**/*", (socket) => socket.close());
  const session = { context, visible, sourceId: id.sourceId, updatedAt: new Date().toISOString() };
  sessions.set(id.key, session);
  context.on("close", () => { if (sessions.get(id.key) === session) sessions.delete(id.key); });
  return session;
}

async function fetchPage(body) {
  const url = await safeTarget(String(body.url || ""));
  const sourceId = String(body.sourceId || "") || Object.keys(SOURCES).find((id) => domainMatch(url.hostname, SOURCES[id]));
  if (!sourceId || !domainMatch(url.hostname, SOURCES[sourceId] || [])) throw new Error("URL does not match an allowed source");
  // Legacy callers without an owner get an ephemeral, cookie-free browser.
  const id = body.userId ? identity({ ...body, sourceId }) : null;
  if (id && locks.has(id.key)) throw new Error("Session busy; retry later");
  if (id) locks.add(id.key);
  let browser;
  let page;
  try {
    const context = id ? (await launch(id, false)).context : await (browser = await chromium.launch({ headless: true })).newContext({ serviceWorkers: "block" });
    if (!id) {
      await context.route("**/*", async (route) => { try { await safeTarget(route.request().url()); await route.continue(); } catch { await route.abort(); } });
      await context.routeWebSocket("**/*", (socket) => socket.close());
    }
    page = await context.newPage();
    const response = await page.goto(url.href, { waitUntil: "domcontentloaded", timeout: 30_000 });
    await page.waitForTimeout(Math.max(0, Math.min(Number(body.waitMs) || 1000, 5000)));
    if (!domainMatch(new URL(page.url()).hostname, SOURCES[sourceId])) throw new Error("Navigation left the selected source");
    if (sourceId === "xiaohongshu") {
      const note = url.pathname.match(/\/(?:explore|discovery\/item)\/([a-f0-9]{24})/i)?.[1];
      if (note && !new URL(page.url()).pathname.includes(note)) throw new Error("Requested note was not retrieved; provide its original valid share link");
    }
    const html = await page.content();
    if (html.length > 3_000_000) throw new Error("Page exceeds 3 MB budget");
    return { ok: true, url: page.url(), status: response?.status() || 200, title: await page.title(), html, session: id ? "isolated_profile" : "ephemeral" };
  } finally {
    await page?.close().catch(() => {});
    await browser?.close().catch(() => {});
    if (id) locks.delete(id.key);
  }
}

async function probeSession(id, { lockHeld = false, context } = {}) {
  const active = sessions.get(id.key);
  const profilePresent = await stat(id.path).then(() => true).catch(() => false);
  const base = { ok: true, sourceId: id.sourceId, service: "reachable", qualification: "unverified", target: "unverified", profilePresent, sessionPresent: profilePresent, loginOpen: Boolean(active?.visible), checkedAt: new Date().toISOString(), ...configuredCookieStatus(id.sourceId, id.userId) };
  if (!profilePresent) return { ...base, status: "needs_login", session: "needs_login", message: "No isolated browser profile exists. Start manual login first." };
  const probe = SESSION_PROBES[id.sourceId];
  if (!probe) return { ...base, status: "unverified", session: "unverified", message: "No reliable authenticated DOM marker is registered for this source. Target access must be checked separately." };
  if (!lockHeld && locks.has(id.key)) return { ...base, status: "unverified", session: "unverified", message: "Session busy; retry the check after the active request completes." };
  if (!lockHeld) locks.add(id.key); let page;
  try {
    page = await (context || (await launch(id, false)).context).newPage();
    const response = await page.goto(probe.url, { waitUntil: "domcontentloaded", timeout: 25_000 });
    if (!domainMatch(new URL(page.url()).hostname, SOURCES[id.sourceId])) return { ...base, status: "unverified", session: "unverified", message: "Session probe left the selected source; authentication remains unverified." };
    if (response?.status() === 401) return { ...base, ...sessionVerdict({ anonymous: true }) };
    if (response && response.status() >= 400) return { ...base, status: "blocked", session: "unverified", message: "Platform session probe was denied. Authentication and API access remain unverified." };
    // Client-rendered account controls may appear after DOMContentLoaded. Wait for
    // the existing markers, not an invented login heuristic or a fixed early sample.
    await page.waitForFunction(({ authenticated, anonymous }) => {
      const visible = selector => [...document.querySelectorAll(selector)].some(element => element.getClientRects().length > 0 && getComputedStyle(element).visibility !== "hidden");
      return [...authenticated, ...anonymous].some(visible) || /安全验证|请完成验证|访问过于频繁|验证码|unusual traffic|verify you are human/i.test((document.body?.innerText || "").slice(0, 5000));
    }, probe, { timeout: 6000 }).catch(() => {});
    const markers = await page.evaluate(({ authenticated, anonymous }) => {
      const visible = selector => [...document.querySelectorAll(selector)].some(element => { const style = window.getComputedStyle(element); return element.getClientRects().length > 0 && style.visibility !== "hidden" && style.display !== "none"; });
      const bodyText = document.body?.innerText || "";
      return { authenticated: authenticated.some(visible), anonymous: anonymous.some(visible), challenge: /安全验证|请完成验证|访问过于频繁|验证码|unusual traffic|verify you are human/i.test(bodyText.slice(0, 5000)), bodyCharacters: bodyText.length, readyState: document.readyState };
    }, probe);
    return { ...base, ...sessionVerdict(markers), observation: { httpStatus: response?.status() || null, ...markers } };
  } catch (error) { return { ...base, ...sessionProbeFailure(error) }; }
  finally { await page?.close().catch(() => {}); if (!lockHeld) locks.delete(id.key); }
}

/** A single rendered DOM batch. No private API requests, signature generation or login automation. */
async function collectVisible(body) {
  const id = identity(body);
  if (!["zhihu", "xiaohongshu"].includes(id.sourceId)) throw new Error("Known deep browser source required");
  const requested = await safeTarget(String(body.url || ""));
  if (!domainMatch(requested.hostname, SOURCES[id.sourceId])) throw new Error("URL does not match an allowed source");
  if (locks.has(id.key)) throw new Error("Session busy; retry later");
  const cursor = body.cursor && typeof body.cursor === "object" ? body.cursor : {};
  const offset = Number(cursor.offset || 0);
  if (!Number.isFinite(offset) || offset < 0 || offset > 20_000_000) throw new Error("Invalid profile collection offset");
  locks.add(id.key); let page;
  try {
    page = await (await launch(id, false)).context.newPage();
    const response = await page.goto(requested.href, { waitUntil: "domcontentloaded", timeout: 25_000 });
    await page.waitForTimeout(750);
    assertContentIdentity(id.sourceId, requested.href, page.url());
    const gate = await page.evaluate(() => {
      const visible = selector => [...document.querySelectorAll(selector)].some(el => el.getClientRects().length > 0 && getComputedStyle(el).visibility !== "hidden");
      const text = document.body?.innerText || "";
      return { blocked: /安全验证|请完成验证|访问过于频繁|unusual traffic|verify you are human/i.test(text.slice(0, 5000)), login: [".SignFlow", ".login-container", ".login-modal"].some(visible) };
    });
    if (gate.blocked || gate.login) return { ok: true, status: gate.blocked ? "blocked" : "needs_login", evidence: [], coverage: { body: "unavailable", replies: "unavailable", scope: "Visible page only", reason: "A login/verification gate is visible; manual action required" }, url: page.url() };
    if (!response || response.status() >= 400) return { ok: true, status: "access_denied", evidence: [], coverage: { body: "unavailable", replies: "unavailable", scope: "Visible page request denied" }, url: page.url() };
    // Only platform-specific read/expand controls are allowed. Never submit, like,
    // follow, post, message, solve a challenge or invoke arbitrary script actions.
    const expand = id.sourceId === "zhihu" ? page.locator("button.ContentItem-more").filter({ hasText: /阅读全文|展开/ }) : page.locator(".show-more, .show-more-reply").filter({ hasText: /展开|更多回复/ });
    if (await expand.count() && await expand.first().isVisible()) await expand.first().click({ timeout: 2000 }).catch(() => {});
    if (id.sourceId === "zhihu" && body.kind === "replies") {
      const comments = page.locator(".ContentItem-actions button").filter({ hasText: /^\d*\s*条评论$|^添加评论$/ });
      if (await comments.count() && await comments.first().isVisible()) await comments.first().click({ timeout: 2000 }).catch(() => {});
    }
    const scrollReadiness = await waitForCollectionScroll(page, { source: id.sourceId, requestedOffset: offset });
    assertContentIdentity(id.sourceId, requested.href, page.url());
    if (["blocked", "needs_login"].includes(scrollReadiness.status)) return { ok: true, status: scrollReadiness.status, evidence: [], coverage: { body: "unavailable", replies: "unavailable", scope: "Rendered page gate", reason: "A login/verification gate appeared while waiting for the page; manual action required" }, url: page.url(), scrollGeometry: { readiness: scrollReadiness } };
    const scrollAttempt = await page.evaluate(collectionScrollGeometry, { source: id.sourceId, requestedOffset: offset, observeOnly: scrollReadiness.status !== "ready" });
    await page.waitForTimeout(400);
    const data = await page.evaluate(({ source, requestedUrl }) => {
      const visible = element => element && element.getClientRects().length > 0 && getComputedStyle(element).visibility !== "hidden";
      const clean = element => visible(element) ? (element.innerText || "").trim() : "";
      const now = new Date().toISOString(); const results = [];
      const rootUrl = location.href; const rootId = source === "xiaohongshu" ? location.pathname.match(/\/(?:explore|discovery\/item)\/([a-f0-9]{24})/i)?.[1] : location.pathname.match(/\/answer\/(\d+)/)?.[1] || location.pathname.match(/\/(?:p|question)\/(\d+)/)?.[1];
      const rootKind = source === "xiaohongshu" ? "note" : /\/answer\//.test(location.pathname) ? "answer" : /\/p\//.test(location.pathname) ? "article" : "question";
      const common = { sourceId: source, canonicalUrl: rootUrl, retrievedAt: now, language: "zh", method: "manual_session_visible_dom", completeness: "partial" };
      if (source === "xiaohongshu") {
        const content = document.querySelector("#detail-desc, .note-content .desc, .note-content .note-text");
        const body = clean(content);
        if (body && rootId) results.push({ ...common, externalId: `note:${rootId}`, url: rootUrl, text: body, kind: "user_statement", author: clean(document.querySelector(".note-detail-mask .author .name, .note-container .author .name")), metadata: { rawExternalId: rootId, visibleDom: true, languageVerified: false, marketVerified: false, requestedUrl } });
      } else {
        const expectedAnswer = new URL(requestedUrl).pathname.match(/\/answer\/(\d+)/)?.[1];
        const answers = [...document.querySelectorAll(".AnswerItem")];
        for (const answer of answers) {
          const link = answer.querySelector("a[href*='/answer/']")?.href;
          const answerId = link?.match(/\/answer\/(\d+)/)?.[1] || answer.getAttribute("data-aid") || (answers.length === 1 ? expectedAnswer : null);
          if (!answerId || expectedAnswer && answerId !== expectedAnswer) continue;
          const body = clean(answer.querySelector(".RichContent-inner"));
          if (body) results.push({ ...common, externalId: `answer:${answerId}`, url: link || rootUrl, text: body, kind: "discussion", author: clean(answer.querySelector(".AuthorInfo-name")), metadata: { rawExternalId: answerId, visibleDom: true, languageVerified: false, marketVerified: false, requestedUrl } });
        }
        if (!answers.length && /\/p\//.test(location.pathname)) {
          const body = clean(document.querySelector(".Post-RichText"));
          if (body) results.push({ ...common, externalId: `article:${rootId}`, url: rootUrl, text: body, kind: "article", metadata: { rawExternalId: rootId, visibleDom: true, languageVerified: false, marketVerified: false, requestedUrl } });
        }
      }
      let unidentified = 0;
      const comments = document.querySelectorAll(source === "xiaohongshu" ? ".comment-item, .parent-comment, .comment-item-sub" : ".CommentItem, [data-comment-id]");
      const seen = new Set();
      for (const comment of comments) {
        if (!visible(comment)) continue;
        const rawId = comment.getAttribute("data-comment-id") || comment.getAttribute("data-id") || comment.id?.match(/(?:comment[-_]?)([\w-]+)/i)?.[1];
        const body = clean(comment.querySelector(source === "xiaohongshu" ? ".content, .note-text" : ".CommentItem-content, .RichText"));
        if (!body) continue;
        if (!rawId) { unidentified++; continue; }
        if (seen.has(rawId)) continue; seen.add(rawId);
        const rawParent = comment.getAttribute("data-parent-id");
        const explicitParent = rawParent && rawParent !== "0" ? rawParent : undefined;
        const parentId = explicitParent ? `comment:${explicitParent}` : rootId ? `${rootKind}:${rootId}` : undefined;
        results.push({ ...common, externalId: `comment:${rawId}`, parentId, url: rootUrl, text: body, kind: "discussion", author: clean(comment.querySelector(source === "xiaohongshu" ? ".author, .name" : ".CommentItem-meta .UserLink-link")), publishedAt: comment.querySelector("time[datetime]")?.getAttribute("datetime") || null, metadata: { rawExternalId: rawId, rawParentId: explicitParent || rootId, visibleDom: true, languageVerified: false, marketVerified: false, adapterKind: `${source}_comment`, parentRelationship: explicitParent ? "explicit_platform_parent" : "content_root_only", displayedTime: clean(comment.querySelector("time, .date, .CommentItem-time")) } });
      }
      const noComments = [...document.querySelectorAll(".comments-container, .Comments-container")].some(el => visible(el) && /^(暂无评论|还没有评论|暂无回复|No comments yet)[。.!\s]*$/.test((el.innerText || "").trim()));
      return { results, unidentified, noComments, title: document.title };
    }, { source: id.sourceId, requestedUrl: requested.href });
    const scrollSettled = await page.evaluate(collectionScrollGeometry, { source: id.sourceId, requestedOffset: offset, observeOnly: true });
    const scrollDecision = collectionScrollContinuation(scrollAttempt, scrollSettled, scrollReadiness);
    const sourceHadReplies = data.results.some(item => item.parentId);
    return { ok: true, status: data.results.length ? "partial" : "empty", url: page.url(), evidence: data.results, continuation: scrollDecision.continuation, scrollGeometry: { readiness: scrollReadiness, attempted: scrollAttempt, settled: scrollSettled, decision: scrollDecision.reason }, coverage: { body: data.results.some(item => !item.parentId) ? "partial" : "unknown", replies: data.noComments ? "none_confirmed" : sourceHadReplies ? "partial" : "unknown", scope: "Rendered DOM, including offscreen rendered nodes; hidden, collapsed or virtualized content may remain", reason: [data.unidentified ? "Some rendered comments lacked stable platform IDs and were not imported." : null, scrollDecision.limitation].filter(Boolean).join(" ") } };
  } finally { await page?.close().catch(() => {}); locks.delete(id.key); }
}

async function bodyJson(req) {
  const chunks = []; let bytes = 0;
  for await (const chunk of req) {
    bytes += chunk.length;
    if (bytes > 65536) throw new Error("Request body too large");
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
}

const server = createServer(async (req, res) => {
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("X-Content-Type-Options", "nosniff");
  if (!authorized(req) || req.headers.origin) { res.statusCode = 401; res.end(JSON.stringify({ ok: false, error: "Unauthorized local sidecar request" })); return; }
  try {
    const endpoint = new URL(req.url || "/", `http://127.0.0.1:${PORT}`);
    let result;
    if (req.method === "GET" && endpoint.pathname === "/health") result = { ok: true, service: "browser-scrape", version: 3 };
    else if (req.method === "POST" && endpoint.pathname === "/fetch") result = await fetchPage(await bodyJson(req));
    else if (req.method === "POST" && endpoint.pathname === "/collect") result = await collectVisible(await bodyJson(req));
    else if (endpoint.pathname.startsWith("/session/")) {
      const body = req.method === "GET" ? Object.fromEntries(endpoint.searchParams) : await bodyJson(req);
      const id = identity(body);
      if (endpoint.pathname === "/session/status" && req.method === "GET") {
        result = await probeSession(id);
      } else if (endpoint.pathname === "/session/reuse_cookie" && req.method === "POST") {
        result = await reuseConfiguredCookie(id, body, { locks, launch, probe: probeSession });
      } else if (endpoint.pathname === "/session/login" && req.method === "POST") {
        if (locks.has(id.key)) throw new Error("Session busy; retry later");
        locks.add(id.key);
        try {
          const active = await launch(id, true);
          const page = active.context.pages()[0] || await active.context.newPage();
          await page.goto(`https://${SOURCES[id.sourceId][0]}/`, { waitUntil: "domcontentloaded", timeout: 30_000 }).catch(() => {});
        } finally { locks.delete(id.key); }
        result = { ok: true, sourceId: id.sourceId, status: "needs_login", loginOpen: true, message: "Complete login manually in the isolated browser. No cookies are exported." };
      } else if (endpoint.pathname === "/session/logout" && req.method === "POST") {
        if (locks.has(id.key)) throw new Error("Session busy; retry later");
        locks.add(id.key);
        try {
          await sessions.get(id.key)?.context.close();
          // identity() validates this absolute path under PROFILE_ROOT before removal.
          await rm(id.path, { recursive: true, force: true });
        } finally { locks.delete(id.key); }
        result = { ok: true, sourceId: id.sourceId, status: "needs_login", sessionPresent: false };
      } else { res.statusCode = 404; result = { ok: false, error: "Unknown session operation" }; }
    } else { res.statusCode = 404; result = { ok: false, error: "Not found" }; }
    res.end(JSON.stringify(result));
  } catch (error) {
    res.statusCode = 400;
    const message = error instanceof Error ? error.message : "Request failed";
    res.end(JSON.stringify({ ok: false, error: /^(Known|Public|Private|URL does|Session busy|Requested note|Request body|Invalid profile|Page exceeds|Navigation left|Configured Cookie|Explicit configured Cookie)/.test(message) ? message : "Browser operation failed; check local browser availability and source access" }));
  }
});
server.listen(PORT, "127.0.0.1", () => console.log(`[browser-scrape] listening on loopback port ${PORT}; token authentication required`));
for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, async () => { await Promise.all([...sessions.values()].map((session) => session.context.close())); server.close(); });
