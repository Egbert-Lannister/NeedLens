import type { DetectedSiteUrl, SiteAdapterComment, SiteAdapterImport } from "./types";
import { adapterFetch } from "./request-context";
import { credentialUserId } from "@/lib/credential-context";
import {
  collectStringsByKeys,
  extractAssignedJson,
  extractMetaContent,
  extractTitle,
  fetchHtmlPage,
  looksBlocked,
  uniqueTexts,
} from "./scrape-fallback";

async function extractViaXhsSidecar(url: string, userId: string) {
  const base = process.env.XHS_SIDECAR_URL?.trim();
  if (!base) return null;
  const local = new URL(base);
  if (local.protocol !== "http:" || !["127.0.0.1", "localhost", "[::1]"].includes(local.hostname) || local.username || local.password) throw new Error("XHS sidecar must be a local authenticated service");
  const endpoint = new URL("/extract", local).href;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 90_000);
  try {
    const res = await adapterFetch(endpoint, {
      method: "POST",
      redirect: "error",
      headers: { "Content-Type": "application/json", ...(process.env.XHS_SIDECAR_TOKEN || process.env.BROWSER_SIDECAR_TOKEN ? { Authorization: `Bearer ${process.env.XHS_SIDECAR_TOKEN || process.env.BROWSER_SIDECAR_TOKEN}` } : {}) },
      signal: controller.signal,
      body: JSON.stringify({ url, userId }),
    });
    const data = (await res.json()) as {
      ok?: boolean;
      title?: string;
      texts?: string[];
      via?: string;
      error?: string;
      url?: string;
      note_id?: string;
    };
    if (!res.ok || !data.ok || !data.texts?.length) {
      throw new Error(data.error || `XHS sidecar failed (${res.status})`);
    }
    const requestedId = url.match(/\/(?:explore|discovery\/item)\/([a-f0-9]{24})/i)?.[1];
    const returnedId = data.note_id || data.url?.match(/\/(?:explore|discovery\/item)\/([a-f0-9]{24})/i)?.[1];
    if (requestedId && returnedId !== requestedId) throw new Error("XHS sidecar did not verify the requested note identity");
    return data;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Xiaohongshu — prefer external sidecar (MediaCrawler wrapper / Playwright+cookie).
 * Do NOT vendor MediaCrawler into this Next.js repo.
 */
export async function importXiaohongshu(
  detected: Extract<DetectedSiteUrl, { site: "xiaohongshu" }>
): Promise<SiteAdapterImport> {
  let sidecarError: string | null = null;
  // Project access does not authorize using another account's machine-wide login.
  // Missing owner context is anonymous, including legacy probes and direct callers.
  const userId = credentialUserId();
  const owner = process.env.BROWSER_COOKIE_OWNER_ID?.trim();
  const credentialAllowed = Boolean(userId && owner && userId === owner);

  // 1) Sidecar first
  if (credentialAllowed && process.env.XHS_SIDECAR_URL?.trim()) {
    try {
      const data = await extractViaXhsSidecar(detected.url, userId!);
      if (data?.texts?.length) {
        const title =
          data.title ||
          `Xiaohongshu note ${detected.noteId}`;
        const comments: SiteAdapterComment[] = data.texts.map(
          (content, index) => ({
            content: content.slice(0, 6000),
            author: null,
            url: detected.url,
            publishedAt: null,
            rating: null,
            metadata: {
              kind: index === 0 ? "xhs_note" : "xhs_snippet",
              note_id: detected.noteId,
              via: data.via || "xhs_sidecar",
              index,
              risk: "experimental_high",
            },
          })
        );
        return {
          site: "xiaohongshu",
          sourceType: "xiaohongshu",
          sourceName: `Xiaohongshu · ${title}`.slice(0, 120),
          description: `Xiaohongshu import via sidecar (${data.via || "xhs"})`,
          title,
          canonicalUrl: detected.url,
          comments,
        };
      }
    } catch (error) {
      sidecarError = error instanceof Error ? error.message : String(error);
    }
  }

  // 2) Lightweight in-process HTML (often blocked)
  const target = new URL(detected.url);
  const credentialTarget = target.protocol === "https:" && (!target.port || target.port === "443") && !target.username && !target.password && (target.hostname === "xiaohongshu.com" || target.hostname.endsWith(".xiaohongshu.com"));
  const cookie = credentialAllowed && credentialTarget ? process.env.XHS_COOKIE?.trim() || process.env.XIAOHONGSHU_COOKIE?.trim() : undefined;
  const page = await fetchHtmlPage(detected.url, {
    cookie,
    // Cookie headers lack browser domain scoping. Never forward one across redirects.
    redirect: cookie ? "error" : "follow",
    referer: "https://www.xiaohongshu.com/",
    acceptLanguage: "zh-CN,zh;q=0.9,en;q=0.8",
  });

  if (looksBlocked(page.html, page.status) || page.status >= 400) {
    throw new Error(
      `Xiaohongshu blocked (${page.status}${cookie ? ", cookie set" : ", no XHS_COOKIE"}). ` +
        "Start sidecars/xhs (Playwright+cookie or XHS_EXTRACT_CMD→MediaCrawler) and set XHS_SIDECAR_URL. " +
        (sidecarError ? `Sidecar error: ${sidecarError}` : "")
    );
  }
  if (!new URL(page.url).pathname.includes(detected.noteId)) throw new Error("Xiaohongshu did not return the requested note identity");

  const title =
    extractTitle(page.html) ||
    extractMetaContent(page.html, "og:title") ||
    `Xiaohongshu note ${detected.noteId}`;
  const desc = extractMetaContent(page.html, "og:description");

  const texts: string[] = [];
  if (desc) texts.push(desc);

  const state =
    extractAssignedJson(page.html, "window.__INITIAL_STATE__") ||
    extractAssignedJson(page.html, "__INITIAL_STATE__");
  if (state) {
    const root = state as { note?: { noteDetailMap?: Record<string, unknown> } };
    const requestedNote = root.note?.noteDetailMap?.[detected.noteId];
    const found: { key: string; text: string }[] = [];
    collectStringsByKeys(
      requestedNote,
      new Set(["desc", "title", "content", "display_title", "text"]),
      found
    );
    for (const item of found) {
      const plain = item.text.replace(/\[.*?\]/g, " ").replace(/\s+/g, " ").trim();
      if (plain.length >= 12) texts.push(plain);
    }
  }

  const unique = uniqueTexts(texts, 20);
  if (unique.length === 0) {
    throw new Error(
      "Xiaohongshu returned HTML without extractable note text. " +
        "Use sidecars/xhs with XHS_COOKIE or MediaCrawler via XHS_EXTRACT_CMD."
    );
  }

  const comments: SiteAdapterComment[] = unique.map((content, index) => ({
    content,
    author: null,
    url: detected.url,
    publishedAt: null,
    rating: null,
    metadata: {
      kind: index === 0 ? "xhs_note" : "xhs_snippet",
      note_id: detected.noteId,
      via: "html_fallback",
      index,
      risk: "experimental_high",
    },
  }));

  return {
    site: "xiaohongshu",
    sourceType: "xiaohongshu",
    sourceName: `Xiaohongshu · ${title}`.slice(0, 120),
    description:
      "Xiaohongshu in-process HTML fallback (prefer XHS_SIDECAR_URL)",
    title,
    canonicalUrl: detected.url,
    comments,
  };
}
