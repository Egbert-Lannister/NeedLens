/** Local-only, token-authenticated browser helper. No scheduler or arbitrary shell. */
import { createServer } from "node:http";
import { createHash, timingSafeEqual } from "node:crypto";
import { mkdir, rm, stat } from "node:fs/promises";
import { dirname, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { safeTarget } from "../public-target.mjs";
import { chromium } from "playwright";
import { loadRootEnv } from "../load-root-env.mjs";

loadRootEnv();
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
  return { key, path, sourceId };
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
    if (req.method === "GET" && endpoint.pathname === "/health") result = { ok: true, service: "browser-scrape", version: 2 };
    else if (req.method === "POST" && endpoint.pathname === "/fetch") result = await fetchPage(await bodyJson(req));
    else if (endpoint.pathname.startsWith("/session/")) {
      const body = req.method === "GET" ? Object.fromEntries(endpoint.searchParams) : await bodyJson(req);
      const id = identity(body);
      if (endpoint.pathname === "/session/status" && req.method === "GET") {
        const active = sessions.get(id.key);
        const profilePresent = await stat(id.path).then(() => true).catch(() => false);
        result = { ok: true, sourceId: id.sourceId, profilePresent, sessionPresent: profilePresent, loginOpen: Boolean(active?.visible), status: profilePresent ? "unverified" : "needs_login", message: "Profile presence is not proof of a valid login; verify through a source fetch." };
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
    res.end(JSON.stringify({ ok: false, error: /^(Known|Public|Private|URL does|Session busy|Requested note|Request body|Invalid profile|Page exceeds|Navigation left)/.test(message) ? message : "Browser operation failed; check local browser availability and source access" }));
  }
});
server.listen(PORT, "127.0.0.1", () => console.log(`[browser-scrape] listening on loopback port ${PORT}; token authentication required`));
for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, async () => { await Promise.all([...sessions.values()].map((session) => session.context.close())); server.close(); });
