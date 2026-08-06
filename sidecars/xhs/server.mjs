/**
 * Xiaohongshu sidecar — kept OUT of the Next.js main process.
 *
 * Modes (first match wins):
 * 1) XHS_EXTRACT_CMD — shell out to your MediaCrawler / custom tool
 *    (stdin JSON {url} → stdout JSON {title,texts[]})
 * 2) Playwright + XHS_COOKIE (+ optional proxy) for single-note pages
 *
 *   cd sidecars/xhs
 *   npm install
 *   set XHS_COOKIE=...
 *   set BROWSER_PROXY=http://127.0.0.1:7890
 *   npm start
 *
 * POST /extract { url }
 * GET  /health
 */
import { createServer } from "http";
import { spawn } from "child_process";
import { chromium } from "playwright";
import { loadRootEnv } from "../load-root-env.mjs";

loadRootEnv();

const PORT = Number(process.env.PORT || 8766);
// Xiaohongshu is CN-facing; Clash overseas egress often hangs Playwright.
// Prefer XHS_PROXY; set XHS_DIRECT=1 to force no proxy (recommended default locally).
const PROXY =
  process.env.XHS_DIRECT === "1"
    ? ""
    : process.env.XHS_PROXY ||
      process.env.BROWSER_PROXY ||
      process.env.HTTPS_PROXY ||
      process.env.GOOGLE_PLAY_PROXY ||
      "";
const COOKIE =
  process.env.XHS_COOKIE || process.env.XIAOHONGSHU_COOKIE || "";
const EXTRACT_CMD = process.env.XHS_EXTRACT_CMD?.trim() || "";

function runExtractCmd(url) {
  return new Promise((resolve, reject) => {
    const child = spawn(EXTRACT_CMD, {
      shell: true,
      env: process.env,
      stdio: ["pipe", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (d) => (stdout += d));
    child.stderr.on("data", (d) => (stderr += d));
    child.on("error", reject);
    child.on("close", (code) => {
      let parsed = null;
      try {
        const line = stdout.trim().split(/\r?\n/).filter(Boolean).pop();
        if (line) parsed = JSON.parse(line);
      } catch {
        // fall through
      }
      if (code !== 0) {
        const hint =
          parsed?.error ||
          stderr.trim().split(/\r?\n/).filter(Boolean).pop() ||
          stderr.slice(0, 400);
        reject(new Error(`XHS_EXTRACT_CMD exited ${code}: ${hint}`));
        return;
      }
      if (!parsed) {
        reject(new Error(`XHS_EXTRACT_CMD returned non-JSON: ${stdout.slice(0, 300)}`));
        return;
      }
      if (parsed.ok === false) {
        reject(new Error(parsed.error || "XHS_EXTRACT_CMD returned ok=false"));
        return;
      }
      resolve(parsed);
    });
    child.stdin.write(JSON.stringify({ url }));
    child.stdin.end();
  });
}

function parseCookieHeader(raw, url) {
  const host = new URL(url).hostname;
  let cookieRaw = String(raw || "").trim();
  while (cookieRaw.startsWith('"') || cookieRaw.startsWith("'")) {
    cookieRaw = cookieRaw.slice(1);
  }
  while (cookieRaw.endsWith('"') || cookieRaw.endsWith("'")) {
    cookieRaw = cookieRaw.slice(0, -1);
  }
  const out = [];
  for (const part of cookieRaw.split(";")) {
    const t = part.trim();
    if (!t || !t.includes("=")) continue;
    const eq = t.indexOf("=");
    const name = t.slice(0, eq).trim().replace(/^["']+|["']+$/g, "");
    const value = t.slice(eq + 1).trim();
    if (!name) continue;
    out.push({
      name,
      value,
      domain: ".xiaohongshu.com",
      path: "/",
      url: `https://${host}/`,
    });
  }
  return out;
}

async function extractWithPlaywright(url) {
  if (!COOKIE) {
    throw new Error(
      "No XHS_COOKIE and no XHS_EXTRACT_CMD. " +
        "Set cookie from a logged-in browser, or point XHS_EXTRACT_CMD at a MediaCrawler wrapper."
    );
  }
  const browser = await chromium.launch({
    headless: true,
    proxy: PROXY ? { server: PROXY } : undefined,
  });
  try {
    const context = await browser.newContext({
      userAgent:
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36",
      locale: "zh-CN",
      extraHTTPHeaders: {
        Referer: "https://www.xiaohongshu.com/",
        "Accept-Language": "zh-CN,zh;q=0.9",
      },
    });
    try {
      await context.addCookies(parseCookieHeader(COOKIE, url));
    } catch {
      // fall back to header if cookie jar rejects some attrs
      await context.setExtraHTTPHeaders({
        Cookie: COOKIE,
        Referer: "https://www.xiaohongshu.com/",
        "Accept-Language": "zh-CN,zh;q=0.9",
      });
    }

    const page = await context.newPage();
    // XHS often never reaches networkidle/domcontentloaded (long-poll/ws). Use commit + settle.
    await page.goto("https://www.xiaohongshu.com/explore", {
      waitUntil: "commit",
      timeout: 60_000,
    });
    await page.waitForTimeout(5000);

    let targetUrl = url;
    // If caller passed a bare explore note without xsec_token, prefer a live feed link.
    if (!/xsec_token=/.test(url)) {
      const feedUrl = await page.evaluate(() => {
        const hrefs = [...document.querySelectorAll("a[href*='/explore/']")]
          .map((a) => a.href)
          .filter((h) => /explore\/[a-f0-9]{24}/i.test(h));
        return hrefs.find((h) => h.includes("xsec_token")) || hrefs[0] || null;
      });
      if (feedUrl) targetUrl = feedUrl;
    }

    const response = await page.goto(targetUrl, {
      waitUntil: "commit",
      timeout: 60_000,
    });
    await page.waitForTimeout(8000);

    const extracted = await page.evaluate(() => {
      const texts = [];
      const push = (v) => {
        if (typeof v === "string" && v.trim().length >= 8) texts.push(v.trim());
      };
      const walk = (v, depth = 0) => {
        if (depth > 12 || texts.length > 40) return;
        if (Array.isArray(v)) {
          for (const x of v) walk(x, depth + 1);
          return;
        }
        if (!v || typeof v !== "object") return;
        for (const [k, val] of Object.entries(v)) {
          if (
            ["desc", "title", "display_title", "content", "name", "text"].includes(k)
          ) {
            push(val);
          } else {
            walk(val, depth + 1);
          }
        }
      };
      walk(window.__INITIAL_STATE__ || {});
      // DOM fallbacks
      for (const sel of [
        "#detail-desc",
        ".note-text",
        ".desc",
        '[class*="note-text"]',
        '[class*="desc"]',
        "article",
      ]) {
        document.querySelectorAll(sel).forEach((el) => push(el.innerText || ""));
      }
      return {
        title: document.title || "",
        href: location.href,
        texts,
        noteMapKeys: Object.keys(
          window.__INITIAL_STATE__?.note?.noteDetailMap || {}
        ),
      };
    });

    const html = await page.content();
    const status = response?.status() ?? 200;
    const texts = [...(extracted.texts || [])];
    const og =
      html.match(/property=["']og:description["'][^>]+content=["']([^"']+)["']/i)?.[1] ||
      html.match(/content=["']([^"']+)["'][^>]+property=["']og:description["']/i)?.[1];
    if (og) texts.push(decode(og));
    for (const m of html.matchAll(/"(?:desc|display_title|title)"\s*:\s*"((?:\\.|[^"\\]){8,4000})"/g)) {
      try {
        texts.push(JSON.parse(`"${m[1]}"`));
      } catch {
        texts.push(m[1].replace(/\\n/g, "\n").replace(/\\"/g, '"'));
      }
    }

    const unique = uniq(texts);
    if (unique.length === 0) {
      throw new Error(
        `Xiaohongshu Playwright got status=${status} noteMap=${JSON.stringify(extracted.noteMapKeys || [])} but no note text. ` +
          "Cookie may be stale, or open a note URL that includes xsec_token from the share link."
      );
    }
    return {
      ok: true,
      via: "playwright_cookie",
      title: extracted.title || unique[0].slice(0, 80),
      url: extracted.href || url,
      texts: unique.slice(0, 20),
      proxy: Boolean(PROXY),
    };
  } finally {
    await browser.close();
  }
}

function decode(s) {
  return s
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'");
}

function collectStrings(value, out, depth = 0) {
  if (depth > 10 || out.length >= 40) return;
  if (Array.isArray(value)) {
    for (const v of value) collectStrings(v, out, depth + 1);
    return;
  }
  if (!value || typeof value !== "object") return;
  for (const [k, v] of Object.entries(value)) {
    if (
      ["desc", "title", "content", "name", "display_title", "text"].includes(k) &&
      typeof v === "string" &&
      v.trim().length >= 12
    ) {
      out.push(v.replace(/\[.*?\]/g, " ").replace(/\s+/g, " ").trim());
    } else {
      collectStrings(v, out, depth + 1);
    }
  }
}

function uniq(items) {
  const seen = new Set();
  const out = [];
  for (const raw of items) {
    const t = String(raw).replace(/\s+/g, " ").trim();
    if (t.length < 12) continue;
    const key = t.slice(0, 120).toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(t.slice(0, 6000));
  }
  return out;
}

async function extract(url) {
  let cmdError = null;
  if (EXTRACT_CMD) {
    try {
      const data = await runExtractCmd(url);
      const texts = Array.isArray(data.texts)
        ? data.texts
        : Array.isArray(data.comments)
          ? data.comments
              .map((c) => (typeof c === "string" ? c : c.content || ""))
              .filter(Boolean)
          : [];
      if (texts.length) {
        return {
          ok: true,
          via: data.via || "extract_cmd",
          title: data.title || texts[0].slice(0, 80),
          url,
          texts: texts.slice(0, 20),
          proxy: Boolean(PROXY),
        };
      }
      cmdError = "XHS_EXTRACT_CMD returned no texts";
    } catch (error) {
      cmdError = error instanceof Error ? error.message : String(error);
      console.error("[xhs-sidecar] extract_cmd failed:", cmdError);
    }
  }
  if (COOKIE) {
    try {
      return await extractWithPlaywright(url);
    } catch (error) {
      const pw = error instanceof Error ? error.message : String(error);
      throw new Error(
        [cmdError ? `extract_cmd: ${cmdError}` : null, `playwright: ${pw}`]
          .filter(Boolean)
          .join(" | ")
      );
    }
  }
  if (cmdError) throw new Error(cmdError);
  return extractWithPlaywright(url);
}

const server = createServer(async (req, res) => {
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  try {
    if (req.method === "GET" && req.url === "/health") {
      res.end(
        JSON.stringify({
          ok: true,
          service: "xhs-sidecar",
          modes: {
            extract_cmd: Boolean(EXTRACT_CMD),
            playwright_cookie: Boolean(COOKIE),
          },
          proxy: Boolean(PROXY),
        })
      );
      return;
    }
    if (req.method === "POST" && req.url === "/extract") {
      const chunks = [];
      for await (const c of req) chunks.push(c);
      const body = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
      const url = String(body.url || "").trim();
      if (!url) throw new Error("url required");
      const result = await extract(url);
      res.end(JSON.stringify(result));
      return;
    }
    res.statusCode = 404;
    res.end(JSON.stringify({ ok: false, error: "not found" }));
  } catch (error) {
    res.statusCode = 500;
    res.end(
      JSON.stringify({
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      })
    );
  }
});

server.listen(PORT, () => {
  console.log(
    `[xhs-sidecar] http://127.0.0.1:${PORT}  cookie=${Boolean(COOKIE)} cmd=${Boolean(EXTRACT_CMD)} proxy=${PROXY || "(none)"}`
  );
});
