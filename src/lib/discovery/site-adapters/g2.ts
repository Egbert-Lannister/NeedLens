import type { DetectedSiteUrl, SiteAdapterComment, SiteAdapterImport } from "./types";
import {
  collectStringsByKeys,
  extractMetaContent,
  extractNextData,
  extractTitle,
  fetchHtmlPage,
  looksBlocked,
  uniqueTexts,
} from "./scrape-fallback";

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

/**
 * G2 product/review pages — Cloudflare often blocks local free runs.
 * User-triggered single URL only; open-source scrapers usually need Apify/proxies.
 */
export async function importG2(
  detected: Extract<DetectedSiteUrl, { site: "g2" }>
): Promise<SiteAdapterImport> {
  const page = await fetchHtmlPage(detected.url, {
    referer: "https://www.g2.com/",
  });

  if (looksBlocked(page.html, page.status) || page.status >= 400) {
    throw new Error(
      `G2 blocked automated fetch (${page.status}). Commercial anti-bot is strict; ` +
        "local free scrapers usually need residential proxies or Apify. " +
        "Use manual paste/CSV for free-trial defaults, or retry later as a single-link fallback."
    );
  }

  const title =
    extractTitle(page.html) ||
    detected.slug ||
    "G2 product";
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
      "G2 page loaded but no review text was parseable (likely JS/Cloudflare shell)."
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
      via: "html_fallback",
      index,
      risk: "experimental_medium_high",
    },
  }));

  return {
    site: "g2",
    sourceType: "competitor_review",
    sourceName: `G2 · ${title}`.slice(0, 120),
    description: "Low-frequency G2 HTML fallback (often Cloudflare-blocked locally)",
    title,
    canonicalUrl: detected.url,
    comments,
  };
}
