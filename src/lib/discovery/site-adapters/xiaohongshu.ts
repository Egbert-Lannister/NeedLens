import type { DetectedSiteUrl, SiteAdapterComment, SiteAdapterImport } from "./types";
import {
  collectStringsByKeys,
  extractAssignedJson,
  extractMetaContent,
  extractTitle,
  fetchHtmlPage,
  looksBlocked,
  uniqueTexts,
} from "./scrape-fallback";

/**
 * Low-frequency Xiaohongshu (RED) fallback.
 * Full MediaCrawler-style reverse-signing is intentionally NOT vendored here.
 * Single-note URL + optional XHS_COOKIE only; expect frequent breakage.
 */
export async function importXiaohongshu(
  detected: Extract<DetectedSiteUrl, { site: "xiaohongshu" }>
): Promise<SiteAdapterImport> {
  const cookie = process.env.XHS_COOKIE?.trim() || process.env.XIAOHONGSHU_COOKIE?.trim();
  const page = await fetchHtmlPage(detected.url, {
    cookie,
    referer: "https://www.xiaohongshu.com/",
    acceptLanguage: "zh-CN,zh;q=0.9,en;q=0.8",
  });

  if (looksBlocked(page.html, page.status) || page.status >= 400) {
    throw new Error(
      `Xiaohongshu blocked fetch (${page.status}${cookie ? ", cookie set" : ", no XHS_COOKIE"}). ` +
        "High risk / short-lived: use only as user-triggered single-note import. " +
        "Prefer manual paste, or an external sidecar such as NanmiCoder/MediaCrawler — do not schedule bulk crawls."
    );
  }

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
    const found: { key: string; text: string }[] = [];
    collectStringsByKeys(
      state,
      new Set(["desc", "title", "content", "name", "display_title", "text"]),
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
      "Xiaohongshu returned HTML without extractable note text (signature/login wall). " +
        "Set XHS_COOKIE from a logged-in browser session, or paste the note manually."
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
      "Experimental Xiaohongshu single-note fallback (cookie/signature fragile; not for bulk crawl)",
    title,
    canonicalUrl: detected.url,
    comments,
  };
}
