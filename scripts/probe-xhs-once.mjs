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

const cookie = process.env.XHS_COOKIE || process.env.XIAOHONGSHU_COOKIE || "";
const url =
  process.argv[2] ||
  "https://www.xiaohongshu.com/explore/64f1f0a5000000001e02c0a1";

console.log(
  JSON.stringify(
    {
      hasCookie: Boolean(cookie),
      cookieLen: cookie.length,
      hasWebSession: /web_session=/.test(cookie),
      hasA1: /(^|;\s*)a1=/.test(cookie),
      extractCmd: Boolean(process.env.XHS_EXTRACT_CMD),
      sidecar: process.env.XHS_SIDECAR_URL || "http://127.0.0.1:8766",
      proxy: Boolean(
        process.env.BROWSER_PROXY ||
          process.env.XHS_PROXY ||
          process.env.GOOGLE_PLAY_PROXY
      ),
      url,
    },
    null,
    2
  )
);

const base = (process.env.XHS_SIDECAR_URL || "http://127.0.0.1:8766").replace(
  /\/$/,
  ""
);

async function main() {
  let health;
  try {
    health = await (await fetch(`${base}/health`)).json();
  } catch (e) {
    console.log(
      JSON.stringify({
        ok: false,
        stage: "health",
        error: e instanceof Error ? e.message : String(e),
      })
    );
    process.exit(2);
  }
  console.log("health", JSON.stringify(health));

  const r = await fetch(`${base}/extract`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ url }),
    signal: AbortSignal.timeout(120_000),
  });
  const j = await r.json();
  const texts = Array.isArray(j.texts) ? j.texts : [];
  console.log(
    JSON.stringify(
      {
        httpStatus: r.status,
        ok: Boolean(j.ok && texts.length),
        via: j.via,
        title: (j.title || "").slice(0, 80),
        texts: texts.length,
        samples: texts.slice(0, 3).map((t) => String(t).slice(0, 120)),
        error: j.error ? String(j.error).slice(0, 300) : null,
      },
      null,
      2
    )
  );
  process.exit(j.ok && texts.length ? 0 : 1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
