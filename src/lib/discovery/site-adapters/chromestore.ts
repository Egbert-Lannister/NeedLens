import type { DetectedSiteUrl, SiteAdapterComment, SiteAdapterImport } from "./types";
import {
  collectStringsByKeys,
  extractMetaContent,
  extractNextData,
  extractTitle,
  looksBlocked,
  uniqueTexts,
} from "./scrape-fallback";
import { fetchHtmlSmart } from "./fetch-html-smart";
import { browserScrapeConfigured } from "@/lib/discovery/browser-sidecar";

function parseStoreReviews(html: string): string[] {
  const out: string[] = [];
  const patterns = [
    /"comment"\s*:\s*"((?:\\.|[^"\\])*)"/gi,
    /"review"\s*:\s*"((?:\\.|[^"\\])*)"/gi,
    /aria-label=["'][^"']*review[^"']*["'][^>]*>([\s\S]*?)<\//gi,
    /class=["'][^"']*review[^"']*["'][^>]*>([\s\S]*?)<\//gi,
  ];
  for (const re of patterns) {
    let m: RegExpExecArray | null;
    while ((m = re.exec(html)) && out.length < 40) {
      const text = m[1]
        .replace(/\\n/g, "\n")
        .replace(/\\"/g, '"')
        .replace(/\\u[\dA-Fa-f]{4}/g, (u) => {
          try {
            return String.fromCharCode(Number.parseInt(u.slice(2), 16));
          } catch {
            return " ";
          }
        })
        .replace(/<[^>]+>/g, " ")
        .replace(/\s+/g, " ")
        .trim();
      if (text.length >= 20) out.push(text);
    }
  }
  return out;
}

/** Chrome Web Store — fetch, then Playwright sidecar when network/bot wall. */
export async function importChromeStore(
  detected: Extract<DetectedSiteUrl, { site: "chromestore" }>
): Promise<SiteAdapterImport> {
  const detailUrl =
    detected.url.includes("chromewebstore.google.com") ||
    detected.url.includes("chrome.google.com/webstore")
      ? detected.url
      : `https://chromewebstore.google.com/detail/${detected.extensionId}`;

  let page;
  try {
    page = await fetchHtmlSmart(detailUrl, {
      referer: "https://chromewebstore.google.com/",
      waitMs: 3000,
    });
  } catch (error) {
    throw new Error(
      `Chrome Web Store fetch failed: ${
        error instanceof Error ? error.message : String(error)
      }. ` +
        (browserScrapeConfigured()
          ? "Check BROWSER_PROXY / sidecar logs."
          : "Start sidecars/browser-scrape and set BROWSER_SIDECAR_URL.")
    );
  }

  if (looksBlocked(page.html, page.status) || page.status >= 400) {
    throw new Error(
      `Chrome Web Store blocked (${page.status}, via=${page.via}).`
    );
  }

  const title =
    extractTitle(page.html) ||
    extractMetaContent(page.html, "og:title") ||
    `Chrome extension ${detected.extensionId}`;
  const desc =
    extractMetaContent(page.html, "og:description") ||
    extractMetaContent(page.html, "description");

  const texts = parseStoreReviews(page.html);
  if (desc) texts.unshift(desc);

  const next = extractNextData(page.html);
  if (next) {
    const found: { key: string; text: string }[] = [];
    collectStringsByKeys(
      next,
      new Set(["comment", "review", "description", "summary", "title"]),
      found
    );
    for (const item of found) texts.push(item.text);
  }

  const unique = uniqueTexts(texts, 40);
  if (unique.length === 0) {
    throw new Error(
      `Chrome Web Store page had no parseable text (via=${page.via}).`
    );
  }

  const comments: SiteAdapterComment[] = unique.map((content, index) => ({
    content,
    author: null,
    url: detailUrl,
    publishedAt: null,
    rating: null,
    metadata: {
      kind: index === 0 ? "chromestore_primary" : "chromestore_review",
      extension_id: detected.extensionId,
      via: page.via === "browser" ? "browser_sidecar" : "html_fallback",
      index,
      risk: "experimental_medium",
    },
  }));

  return {
    site: "chromestore",
    sourceType: "competitor_review",
    sourceName: `Chrome Web Store · ${title}`.slice(0, 120),
    description: `Chrome Web Store import via ${page.via}`,
    title,
    canonicalUrl: detailUrl,
    comments,
  };
}
