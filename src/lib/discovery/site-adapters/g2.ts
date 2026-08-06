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

function parseReviewBlocks(html: string): string[] {
  const out: string[] = [];
  const patterns = [
    /itemprop=["']reviewBody["'][^>]*>([\s\S]*?)<\//gi,
    /data-test=["']review-comment["'][^>]*>([\s\S]*?)<\//gi,
    /class=["'][^"']*review-body[^"']*["'][^>]*>([\s\S]*?)<\//gi,
    /"reviewBody"\s*:\s*"((?:\\.|[^"\\])*)"/gi,
  ];
  for (const re of patterns) {
    let m: RegExpExecArray | null;
    while ((m = re.exec(html)) && out.length < 40) {
      const text = m[1]
        .replace(/\\n/g, "\n")
        .replace(/\\"/g, '"')
        .replace(/<[^>]+>/g, " ")
        .replace(/\s+/g, " ")
        .trim();
      if (text.length >= 30) out.push(text);
    }
  }
  return out;
}

/** G2 — plain fetch, then Playwright sidecar + proxy when blocked. */
export async function importG2(
  detected: Extract<DetectedSiteUrl, { site: "g2" }>
): Promise<SiteAdapterImport> {
  const page = await fetchHtmlSmart(detected.url, {
    referer: "https://www.g2.com/",
    waitMs: 3500,
  });

  if (looksBlocked(page.html, page.status) || page.status >= 400) {
    throw new Error(
      `G2 blocked (${page.status}, via=${page.via}). ` +
        (browserScrapeConfigured()
          ? "Browser sidecar still hit a wall — try residential proxy or manual paste."
          : "Start sidecars/browser-scrape with BROWSER_PROXY and set BROWSER_SIDECAR_URL.")
    );
  }

  const title = extractTitle(page.html) || detected.slug || "G2 product";
  const desc = extractMetaContent(page.html, "og:description");
  const texts = parseReviewBlocks(page.html);
  if (desc) texts.unshift(desc);

  const next = extractNextData(page.html);
  if (next) {
    const found: { key: string; text: string }[] = [];
    collectStringsByKeys(
      next,
      new Set(["reviewBody", "comment", "title", "love", "hate", "answers"]),
      found
    );
    for (const item of found) texts.push(item.text);
  }

  const unique = uniqueTexts(texts, 40);
  if (unique.length === 0) {
    throw new Error(
      `G2 page loaded (via=${page.via}) but no review text was parseable.`
    );
  }

  const comments: SiteAdapterComment[] = unique.map((content, index) => ({
    content,
    author: null,
    url: detected.url,
    publishedAt: null,
    rating: null,
    metadata: {
      kind: index === 0 ? "g2_primary" : "g2_review",
      slug: detected.slug,
      via: page.via === "browser" ? "browser_sidecar" : "html_fallback",
      index,
      risk: "experimental_medium_high",
    },
  }));

  return {
    site: "g2",
    sourceType: "competitor_review",
    sourceName: `G2 · ${title}`.slice(0, 120),
    description: `G2 import via ${page.via} (Playwright+proxy when needed)`,
    title,
    canonicalUrl: detected.url,
    comments,
  };
}
