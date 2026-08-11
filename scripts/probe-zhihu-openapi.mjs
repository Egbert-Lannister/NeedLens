/**
 * Live probe for official Zhihu OpenAPI zhihu_search.
 *
 *   node scripts/probe-zhihu-openapi.mjs "RAG 评测"
 */
import { readFileSync, existsSync } from "fs";

if (existsSync(".env")) {
  for (const line of readFileSync(".env", "utf8").split(/\r?\n/)) {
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

const secret =
  process.env.ZHIHU_ACCESS_SECRET?.trim() ||
  process.env.ZHIHU_OPENAPI_SECRET?.trim() ||
  "";
const query = (process.argv[2] || "需求验证 创业").trim();
const base = (
  process.env.ZHIHU_OPENAPI_BASE_URL || "https://developer.zhihu.com"
).replace(/\/$/, "");

console.log(
  JSON.stringify(
    {
      hasSecret: Boolean(secret),
      secretLen: secret.length,
      query,
      endpoint: `${base}/api/v1/content/zhihu_search`,
    },
    null,
    2
  )
);

if (!secret) {
  console.error(
    "Missing ZHIHU_ACCESS_SECRET. Create at https://developer.zhihu.com/personal"
  );
  process.exit(2);
}

const url = new URL(`${base}/api/v1/content/zhihu_search`);
url.searchParams.set("Query", query);
url.searchParams.set("Count", "5");

const res = await fetch(url, {
  headers: {
    Authorization: `Bearer ${secret}`,
    "X-Request-Timestamp": String(Math.floor(Date.now() / 1000)),
    Accept: "application/json",
    "Content-Type": "application/json",
  },
});
const body = await res.json();
const items = body?.Data?.Items || body?.data?.Items || [];
console.log(
  JSON.stringify(
    {
      httpStatus: res.status,
      code: body?.Code ?? body?.code,
      message: body?.Message || body?.message || null,
      items: items.length,
      samples: items.slice(0, 3).map((it) => ({
        title: (it.Title || "").slice(0, 80),
        type: it.ContentType,
        url: it.Url,
        text: (it.ContentText || "").slice(0, 100),
      })),
    },
    null,
    2
  )
);
process.exit(res.ok && (body?.Code === 0 || body?.code === 0) ? 0 : 1);
