/**
 * Warm explore feed with cookie → pick a note URL (prefer xsec_token) → POST /extract
 */
import { readFileSync, existsSync } from "fs";
import { resolve, dirname } from "path";
import { fileURLToPath } from "url";
import { chromium } from "../sidecars/xhs/node_modules/playwright/index.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
function loadEnv() {
  const p = resolve(root, ".env");
  if (!existsSync(p)) return;
  for (const line of readFileSync(p, "utf8").split(/\r?\n/)) {
    const t = line.trim();
    if (!t || t.startsWith("#")) continue;
    const i = t.indexOf("=");
    if (i <= 0) continue;
    const k = t.slice(0, i).trim();
    let v = t.slice(i + 1).trim();
    if (
      (v.startsWith('"') && v.endsWith('"')) ||
      (v.startsWith("'") && v.endsWith("'"))
    )
      v = v.slice(1, -1);
    if (process.env[k] === undefined) process.env[k] = v;
  }
}
loadEnv();

const cookie = process.env.XHS_COOKIE || "";
const proxy =
  process.env.BROWSER_PROXY ||
  process.env.XHS_PROXY ||
  process.env.GOOGLE_PLAY_PROXY ||
  "http://127.0.0.1:7890";
const base = (process.env.XHS_SIDECAR_URL || "http://127.0.0.1:8766").replace(
  /\/$/,
  ""
);

function parseCookies(raw) {
  return String(raw)
    .split(";")
    .map((p) => p.trim())
    .filter((p) => p.includes("="))
    .map((p) => {
      const eq = p.indexOf("=");
      return {
        name: p.slice(0, eq).trim(),
        value: p.slice(eq + 1).trim(),
        domain: ".xiaohongshu.com",
        path: "/",
      };
    });
}

async function pickNoteUrl() {
  const browser = await chromium.launch({
    headless: true,
    proxy: proxy ? { server: proxy } : undefined,
  });
  try {
    const context = await browser.newContext({
      locale: "zh-CN",
      userAgent:
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36",
    });
    await context.addCookies(parseCookies(cookie));
    const page = await context.newPage();
    await page.goto("https://www.xiaohongshu.com/explore", {
      waitUntil: "domcontentloaded",
      timeout: 60_000,
    });
    await page.waitForTimeout(6000);
    const found = await page.evaluate(() => {
      const hrefs = [...document.querySelectorAll("a[href*='/explore/']")]
        .map((a) => a.href)
        .filter((h) => /\/explore\/[a-f0-9]{24}/i.test(h));
      const withToken = hrefs.find((h) => h.includes("xsec_token"));
      return withToken || hrefs[0] || null;
    });
    return found;
  } finally {
    await browser.close();
  }
}

let noteUrl = process.argv[2] || "";
if (!noteUrl) {
  try {
    noteUrl = await pickNoteUrl();
  } catch (e) {
    console.error(
      "pickNoteUrl failed:",
      e instanceof Error ? e.message : String(e)
    );
  }
}
noteUrl =
  noteUrl || "https://www.xiaohongshu.com/explore/6a55f1ac0000000007023ac8";

console.log(
  JSON.stringify(
    {
      hasCookie: Boolean(cookie),
      cookieLen: cookie.length,
      noteUrl,
      hasToken: /xsec_token=/.test(noteUrl),
    },
    null,
    2
  )
);

const r = await fetch(`${base}/extract`, {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ url: noteUrl }),
  signal: AbortSignal.timeout(180_000),
});
const j = await r.json();
const texts = j.texts || [];
console.log(
  JSON.stringify(
    {
      httpStatus: r.status,
      ok: Boolean(j.ok && texts.length),
      via: j.via,
      title: (j.title || "").slice(0, 80),
      texts: texts.length,
      samples: texts.slice(0, 3).map((t) => String(t).slice(0, 140)),
      error: j.error ? String(j.error).slice(0, 400) : null,
    },
    null,
    2
  )
);
process.exit(j.ok && texts.length ? 0 : 1);
