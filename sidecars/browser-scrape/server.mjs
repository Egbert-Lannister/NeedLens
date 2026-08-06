/**
 * Playwright browser scrape sidecar for Need2Code.
 *
 *   cd sidecars/browser-scrape
 *   npm install
 *   BROWSER_PROXY=http://127.0.0.1:7890 npm start
 *
 * POST /fetch  { url, cookie?, referer?, waitMs?, proxy? }
 * GET  /health
 */
import { createServer } from "http";
import { chromium } from "playwright";
import { loadRootEnv } from "../load-root-env.mjs";

loadRootEnv();

const PORT = Number(process.env.PORT || 8765);
const DEFAULT_PROXY =
  process.env.BROWSER_PROXY ||
  process.env.HTTPS_PROXY ||
  process.env.GOOGLE_PLAY_PROXY ||
  "";

async function fetchPage(body) {
  const url = String(body.url || "").trim();
  if (!url) throw new Error("url required");
  const proxy = String(body.proxy || DEFAULT_PROXY || "").trim();
  const waitMs = Number(body.waitMs ?? 2500);
  const cookie = String(body.cookie || "").trim();
  const referer = String(body.referer || "").trim();

  const browser = await chromium.launch({
    headless: true,
    proxy: proxy ? { server: proxy } : undefined,
  });
  try {
    const context = await browser.newContext({
      userAgent:
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36",
      locale: "en-US",
    });
    const headers = {};
    if (cookie) headers.Cookie = cookie;
    if (referer) headers.Referer = referer;
    if (Object.keys(headers).length) await context.setExtraHTTPHeaders(headers);

    const page = await context.newPage();
    const response = await page.goto(url, {
      waitUntil: "domcontentloaded",
      timeout: 60_000,
    });
    if (waitMs > 0) await page.waitForTimeout(waitMs);
    const html = await page.content();
    const title = await page.title();
    return {
      ok: true,
      url: page.url(),
      status: response?.status() ?? 200,
      title,
      html,
      proxy: Boolean(proxy),
    };
  } finally {
    await browser.close();
  }
}

const server = createServer(async (req, res) => {
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  try {
    if (req.method === "GET" && req.url === "/health") {
      res.end(JSON.stringify({ ok: true, service: "browser-scrape", proxy: Boolean(DEFAULT_PROXY) }));
      return;
    }
    if (req.method === "POST" && req.url === "/fetch") {
      const chunks = [];
      for await (const c of req) chunks.push(c);
      const body = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
      const result = await fetchPage(body);
      res.statusCode = 200;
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
    `[browser-scrape] http://127.0.0.1:${PORT}  proxy=${DEFAULT_PROXY || "(none)"}`
  );
});
