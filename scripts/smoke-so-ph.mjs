/**
 * Smoke-test Stack Overflow + Product Hunt using .env keys.
 * Usage: node scripts/smoke-so-ph.mjs
 */
import { readFileSync, existsSync } from "fs";
import path from "path";

function loadDotEnv() {
  const envPath = path.join(process.cwd(), ".env");
  if (!existsSync(envPath)) return;
  for (const line of readFileSync(envPath, "utf8").split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const i = trimmed.indexOf("=");
    if (i <= 0) continue;
    const key = trimmed.slice(0, i).trim();
    let val = trimmed.slice(i + 1).trim();
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1);
    }
    if (!process.env[key]) process.env[key] = val;
  }
}

loadDotEnv();

async function fetchWithTimeout(url, init = {}, ms = 45000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ms);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function testStackOverflow() {
  try {
    const key = process.env.STACKEXCHANGE_KEY?.trim();
    const q = key ? `&key=${encodeURIComponent(key)}` : "";
    const url = `https://api.stackexchange.com/2.3/questions/11227809?site=stackoverflow&filter=withbody${q}`;
    const res = await fetchWithTimeout(url, {
      headers: {
        Accept: "application/json",
        "User-Agent": "Need2CodeSmoke/0.4",
      },
    });
    const data = await res.json();
    return {
      ok: res.ok && Boolean(data.items?.[0]?.title),
      status: res.status,
      title: data.items?.[0]?.title ?? null,
      quota_remaining: data.quota_remaining ?? null,
      error: data.error_message ?? null,
      key_present: Boolean(key),
    };
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : String(error),
      key_present: Boolean(process.env.STACKEXCHANGE_KEY?.trim()),
    };
  }
}

async function testProductHunt() {
  const token =
    process.env.PRODUCTHUNT_TOKEN?.trim() ||
    process.env.PRODUCTHUNT_API_TOKEN?.trim() ||
    process.env.PRODUCT_HUNT_TOKEN?.trim();
  if (!token) {
    return { ok: false, error: "PRODUCTHUNT_TOKEN missing in .env" };
  }
  try {
    const res = await fetchWithTimeout(
      "https://api.producthunt.com/v2/api/graphql",
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
          Accept: "application/json",
          "User-Agent": "Need2CodeSmoke/0.4",
        },
        body: JSON.stringify({
          query: `query($slug:String!){ post(slug:$slug){ id name tagline votesCount comments(first:5){ edges{ node{ id body } } } } }`,
          variables: { slug: "cursor" },
        }),
      },
      60000
    );
    const text = await res.text();
    let data;
    try {
      data = JSON.parse(text);
    } catch {
      return { ok: false, status: res.status, error: text.slice(0, 240) };
    }
    const post = data?.data?.post;
    return {
      ok: res.ok && Boolean(post?.id),
      status: res.status,
      name: post?.name ?? null,
      comments: post?.comments?.edges?.length ?? 0,
      errors: data?.errors?.map((e) => e.message) ?? null,
      key_present: true,
    };
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : String(error),
      key_present: true,
    };
  }
}

const so = await testStackOverflow();
const ph = await testProductHunt();
console.log(
  JSON.stringify(
    {
      env: {
        STACKEXCHANGE_KEY: so.key_present ? "set" : "missing",
        PRODUCTHUNT_TOKEN: ph.key_present ? "set" : "missing",
      },
      stackoverflow: so,
      producthunt: ph,
    },
    null,
    2
  )
);
process.exit(so.ok && ph.ok ? 0 : 1);
