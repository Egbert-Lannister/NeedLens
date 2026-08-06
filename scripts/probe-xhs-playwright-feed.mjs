import { readFileSync } from "fs";
import { chromium } from "../sidecars/xhs/node_modules/playwright/index.mjs";

const env = {};
for (const line of readFileSync(".env", "utf8").split(/\r?\n/)) {
  if (!line || line.trim().startsWith("#")) continue;
  const m = line.match(/^([A-Za-z0-9_]+)=(.*)$/);
  if (!m) continue;
  let v = m[2].trim();
  if (
    (v.startsWith('"') && v.endsWith('"')) ||
    (v.startsWith("'") && v.endsWith("'"))
  ) {
    v = v.slice(1, -1);
  }
  env[m[1]] = v;
}

const cookie = env.XHS_COOKIE || "";
const cookies = cookie
  .split(";")
  .map((p) => p.trim())
  .filter((p) => p.includes("="))
  .map((p) => {
    const i = p.indexOf("=");
    return {
      name: p.slice(0, i),
      value: p.slice(i + 1),
      domain: ".xiaohongshu.com",
      path: "/",
    };
  });

const browser = await chromium.launch({ headless: true });
const context = await browser.newContext({
  locale: "zh-CN",
  userAgent:
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36",
});
await context.addCookies(cookies);
const page = await context.newPage();
await page.goto("https://www.xiaohongshu.com/explore", {
  waitUntil: "commit",
  timeout: 60_000,
});
await page.waitForTimeout(8000);

const info = await page.evaluate(() => {
  const hrefs = [...document.querySelectorAll("a[href*='/explore/']")]
    .map((a) => a.href)
    .filter((h) => /explore\/[a-f0-9]{24}/i.test(h));
  const withToken = hrefs.find((h) => h.includes("xsec_token"));
  return {
    hrefs: hrefs.slice(0, 5),
    withToken: withToken || null,
    sections: document.querySelectorAll("section").length,
    feeds: (window.__INITIAL_STATE__?.red?.feeds || []).length,
    title: document.title,
    bodyLen: document.body?.innerText?.length || 0,
    sample: (document.body?.innerText || "").slice(0, 240),
  };
});
console.log("FEED", JSON.stringify(info, null, 2));

const target = info.withToken || info.hrefs[0];
if (!target) {
  console.log("NO_NOTE_LINK");
  await browser.close();
  process.exit(2);
}

await page.goto(target, { waitUntil: "commit", timeout: 60_000 });
await page.waitForTimeout(8000);
const note = await page.evaluate(() => {
  const map = window.__INITIAL_STATE__?.note?.noteDetailMap || {};
  const keys = Object.keys(map);
  const texts = [];
  const walk = (v, d = 0) => {
    if (d > 12 || texts.length > 20) return;
    if (Array.isArray(v)) {
      v.forEach((x) => walk(x, d + 1));
      return;
    }
    if (!v || typeof v !== "object") return;
    for (const [k, val] of Object.entries(v)) {
      if (
        ["desc", "title", "display_title", "content"].includes(k) &&
        typeof val === "string" &&
        val.length > 4
      ) {
        texts.push(val.slice(0, 120));
      } else walk(val, d + 1);
    }
  };
  walk(map);
  walk(window.__INITIAL_STATE__);
  for (const sel of ["#detail-desc", ".note-text", '[class*="desc"]']) {
    document.querySelectorAll(sel).forEach((el) => {
      const t = (el.innerText || "").trim();
      if (t.length > 8) texts.push(t.slice(0, 120));
    });
  }
  return {
    url: location.href,
    keys,
    texts: [...new Set(texts)].slice(0, 8),
    title: document.title,
  };
});
console.log("NOTE", JSON.stringify(note, null, 2));
await browser.close();
process.exit(note.texts.length ? 0 : 1);
