import { readFileSync, writeFileSync } from "fs";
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
  )
    v = v.slice(1, -1);
  env[m[1]] = v;
}

const cookie = env.XHS_COOKIE || "";
const cookies = [];
for (const p of cookie.split(";")) {
  const t = p.trim();
  if (!t.includes("=")) continue;
  const i = t.indexOf("=");
  const name = t.slice(0, i);
  const value = t.slice(i + 1);
  for (const domain of [".xiaohongshu.com", "www.xiaohongshu.com"]) {
    cookies.push({ name, value, domain, path: "/" });
  }
}

const browser = await chromium.launch({
  headless: true,
  args: ["--disable-blink-features=AutomationControlled"],
});
const context = await browser.newContext({
  locale: "zh-CN",
  viewport: { width: 1365, height: 900 },
  userAgent:
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36",
});
await context.addInitScript(() => {
  Object.defineProperty(navigator, "webdriver", { get: () => undefined });
});
await context.addCookies(cookies);
const page = await context.newPage();
const url =
  process.argv[2] ||
  "https://www.xiaohongshu.com/explore/6a55f1ac0000000007023ac8";
await page.goto(url, { waitUntil: "commit", timeout: 60_000 });
await page.waitForTimeout(10000);
const html = await page.content();
writeFileSync("docs/artifacts/xhs-playwright-dump.html", html, "utf8");
const meta = {
  title: await page.title(),
  url: page.url(),
  htmlLen: html.length,
  bodyLen: await page.evaluate(() => document.body?.innerText?.length || 0),
  hasLogin: /登录/.test(html),
  hasCaptcha: /验证码|captcha/i.test(html),
  hasState: /__INITIAL_STATE__/.test(html),
  noteMapKeys: await page.evaluate(() =>
    Object.keys(window.__INITIAL_STATE__?.note?.noteDetailMap || {})
  ),
  cookieNames: cookies.map((c) => c.name).filter((n, i, a) => a.indexOf(n) === i),
};
console.log(JSON.stringify(meta, null, 2));
await browser.close();
