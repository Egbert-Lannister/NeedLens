/**
 * Shared helpers for low-frequency, user-triggered HTML/JSON fallbacks.
 * These are NOT high-volume crawlers — adapters must fail loudly when blocked.
 */

import { assertSafePublicHttpUrl } from "@/lib/discovery/url-safety";
import { adapterFetch } from "./request-context";

export const BROWSER_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36";

export const BOT_UA =
  "Need2CodeBot/0.4 (+https://github.com/Egbert-Lannister/NeedLens; research validation; user-triggered)";

export type FetchedPage = {
  url: string;
  status: number;
  html: string;
  contentType: string;
};

export async function fetchHtmlPage(
  url: string,
  opts?: {
    cookie?: string;
    referer?: string;
    acceptLanguage?: string;
    timeoutMs?: number;
    userAgent?: string;
    redirect?: RequestRedirect;
  }
): Promise<FetchedPage> {
  assertSafePublicHttpUrl(url);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), opts?.timeoutMs ?? 20_000);
  try {
    const headers: Record<string, string> = {
      Accept: "text/html,application/xhtml+xml,application/json;q=0.9,*/*;q=0.8",
      "User-Agent": opts?.userAgent ?? BROWSER_UA,
      "Accept-Language": opts?.acceptLanguage ?? "en-US,en;q=0.9,zh-CN;q=0.8",
    };
    if (opts?.cookie) headers.Cookie = opts.cookie;
    if (opts?.referer) headers.Referer = opts.referer;

    const res = await adapterFetch(url, {
      method: "GET",
      redirect: opts?.redirect ?? "follow",
      signal: controller.signal,
      headers,
    });
    const html = await res.text();
    return {
      url: res.url || url,
      status: res.status,
      html,
      contentType: res.headers.get("content-type") ?? "",
    };
  } finally {
    clearTimeout(timer);
  }
}

export function decodeBasicEntities(input: string) {
  return input
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/\\u002F/g, "/")
    .replace(/\\"/g, '"');
}

export function extractMetaContent(html: string, property: string) {
  const re = new RegExp(
    `<meta[^>]+(?:property|name)=["']${property}["'][^>]+content=["']([^"']+)["']`,
    "i"
  );
  const alt = new RegExp(
    `<meta[^>]+content=["']([^"']+)["'][^>]+(?:property|name)=["']${property}["']`,
    "i"
  );
  const m = html.match(re) || html.match(alt);
  return m?.[1] ? decodeBasicEntities(m[1]).trim() : "";
}

export function extractTitle(html: string) {
  return (
    extractMetaContent(html, "og:title") ||
    extractMetaContent(html, "twitter:title") ||
    html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1]?.replace(/<[^>]+>/g, "").trim() ||
    ""
  );
}

export function looksBlocked(html: string, status: number) {
  if (status === 401 || status === 403 || status === 429) return true;
  // Avoid bare "captcha" — many SPA bundles mention it without being a wall.
  return /cf-browser-verification|attention required|access denied|请先登录|登录后才能|sign in to continue|verify you are human|challenge-platform|没有知识存在的荒原|g-recaptcha|hcaptcha-box/i.test(
    html
  );
}

/** Extract first JSON object/array assigned after a marker, balancing braces. */
export function extractAssignedJson(html: string, marker: string): unknown | null {
  const idx = html.indexOf(marker);
  if (idx < 0) return null;
  const start = html.indexOf("{", idx);
  const startArr = html.indexOf("[", idx);
  let i = start;
  if (start < 0 || (startArr >= 0 && startArr < start)) i = startArr;
  if (i < 0) return null;

  const open = html[i];
  const close = open === "{" ? "}" : "]";
  let depth = 0;
  let inStr = false;
  let escape = false;
  for (let p = i; p < html.length && p < i + 2_000_000; p++) {
    const ch = html[p];
    if (inStr) {
      if (escape) escape = false;
      else if (ch === "\\") escape = true;
      else if (ch === '"') inStr = false;
      continue;
    }
    if (ch === '"') {
      inStr = true;
      continue;
    }
    if (ch === open) depth += 1;
    else if (ch === close) {
      depth -= 1;
      if (depth === 0) {
        const slice = html.slice(i, p + 1);
        try {
          return JSON.parse(slice);
        } catch {
          try {
            return JSON.parse(decodeBasicEntities(slice));
          } catch {
            return null;
          }
        }
      }
    }
  }
  return null;
}

export function extractNextData(html: string): unknown | null {
  const m = html.match(
    /<script[^>]+id=["']__NEXT_DATA__["'][^>]*>([\s\S]*?)<\/script>/i
  );
  if (!m?.[1]) return null;
  try {
    return JSON.parse(m[1]);
  } catch {
    return null;
  }
}

export function collectStringsByKeys(
  value: unknown,
  keys: Set<string>,
  out: { key: string; text: string }[],
  depth = 0
) {
  if (depth > 12 || out.length >= 80) return;
  if (Array.isArray(value)) {
    for (const item of value) collectStringsByKeys(item, keys, out, depth + 1);
    return;
  }
  if (!value || typeof value !== "object") return;
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if (keys.has(k) && typeof v === "string") {
      const text = v.trim();
      if (text.length >= 20 && text.length <= 8000) {
        out.push({ key: k, text });
      }
    } else {
      collectStringsByKeys(v, keys, out, depth + 1);
    }
  }
}

export function uniqueTexts(items: string[], max = 40) {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of items) {
    const text = raw.replace(/\s+/g, " ").trim();
    if (text.length < 20) continue;
    const key = text.slice(0, 160).toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(text.slice(0, 6000));
    if (out.length >= max) break;
  }
  return out;
}
