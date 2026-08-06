/**
 * Quick live probe: browser sidecar + hard sites + XHS sidecar.
 * Loads repo-root .env; never prints secrets.
 */
import { readFileSync, existsSync } from "fs";
import { resolve, dirname } from "path";
import { fileURLToPath } from "url";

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
    ) {
      v = v.slice(1, -1);
    }
    if (process.env[k] === undefined) process.env[k] = v;
  }
}

loadEnv();

async function health(url) {
  try {
    const r = await fetch(url, { signal: AbortSignal.timeout(5000) });
    return await r.json();
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

async function browserFetch(url, referer) {
  const base = process.env.BROWSER_SIDECAR_URL?.replace(/\/$/, "");
  if (!base) return { ok: false, error: "BROWSER_SIDECAR_URL unset" };
  const r = await fetch(`${base}/fetch`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ url, referer, waitMs: 3500 }),
    signal: AbortSignal.timeout(90_000),
  });
  const j = await r.json();
  const html = j.html || "";
  const sample =
    html
      .replace(/<script[\s\S]*?<\/script>/gi, " ")
      .replace(/<[^>]+>/g, " ")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 120) || "";
  return {
    ok: Boolean(j.ok && j.status < 400 && html.length > 5000),
    status: j.status,
    title: j.title,
    htmlLen: html.length,
    softOk: Boolean(j.ok && html.length > 800),
    sample,
    error: j.error,
  };
}

async function xhsExtract(url) {
  const base = process.env.XHS_SIDECAR_URL?.replace(/\/$/, "");
  if (!base) return { ok: false, error: "XHS_SIDECAR_URL unset" };
  const r = await fetch(`${base}/extract`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ url }),
    signal: AbortSignal.timeout(90_000),
  });
  const j = await r.json();
  return {
    ok: Boolean(j.ok && j.texts?.length),
    via: j.via,
    texts: j.texts?.length ?? 0,
    title: j.title,
    error: j.error,
  };
}

async function playProbe() {
  // reuse existing matrix if available after dynamic import of adapters is heavy;
  // lightweight Google Play via health of proxy only
  const proxy =
    process.env.GOOGLE_PLAY_PROXY ||
    process.env.BROWSER_PROXY ||
    process.env.HTTPS_PROXY ||
    "";
  return { proxySet: Boolean(proxy) };
}

const targets = [
  {
    id: "g2",
    url: "https://www.g2.com/products/notion/reviews",
    referer: "https://www.g2.com/",
  },
  {
    id: "capterra",
    url: "https://www.capterra.com/p/140681/Notion/reviews/",
    referer: "https://www.capterra.com/",
  },
  {
    id: "chromestore",
    url: "https://chromewebstore.google.com/detail/ublock-origin/cjpalhdlnbpafiamejdnhcphjbkeiagm",
    referer: "https://chromewebstore.google.com/",
  },
];

const out = {
  at: new Date().toISOString(),
  env: {
    browserSidecar: Boolean(process.env.BROWSER_SIDECAR_URL),
    xhsSidecar: Boolean(process.env.XHS_SIDECAR_URL),
    proxy: Boolean(
      process.env.BROWSER_PROXY || process.env.GOOGLE_PLAY_PROXY
    ),
    xhsCookie: Boolean(
      process.env.XHS_COOKIE || process.env.XIAOHONGSHU_COOKIE
    ),
    xhsExtractCmd: Boolean(process.env.XHS_EXTRACT_CMD),
    zhihuCookie: Boolean(process.env.ZHIHU_COOKIE),
  },
  health: {},
  sites: {},
};

out.health.browser = await health(
  `${(process.env.BROWSER_SIDECAR_URL || "http://127.0.0.1:8765").replace(/\/$/, "")}/health`
);
out.health.xhs = await health(
  `${(process.env.XHS_SIDECAR_URL || "http://127.0.0.1:8766").replace(/\/$/, "")}/health`
);
out.play = await playProbe();

for (const t of targets) {
  process.stdout.write(`probe ${t.id}...\n`);
  try {
    out.sites[t.id] = await browserFetch(t.url, t.referer);
  } catch (e) {
    out.sites[t.id] = {
      ok: false,
      error: e instanceof Error ? e.message : String(e),
    };
  }
}

process.stdout.write("probe xhs...\n");
try {
  out.sites.xiaohongshu = await xhsExtract(
    "https://www.xiaohongshu.com/explore/64f1a0b0000000001e01f5c8"
  );
} catch (e) {
  out.sites.xiaohongshu = {
    ok: false,
    error: e instanceof Error ? e.message : String(e),
  };
}

console.log(JSON.stringify(out, null, 2));
