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
import { extractFromHtml } from "../html-extract";

/**
 * Indie Hackers posts/products — relatively stable HTML; still keep user-triggered only.
 */
export async function importIndieHackers(
  detected: Extract<DetectedSiteUrl, { site: "indiehackers" }>
): Promise<SiteAdapterImport> {
  const page = await fetchHtmlPage(detected.url, {
    referer: "https://www.indiehackers.com/",
  });

  if (looksBlocked(page.html, page.status) || page.status >= 400) {
    throw new Error(
      `Indie Hackers fetch failed (${page.status}). Retry later as a single-link fallback.`
    );
  }

  const title =
    extractTitle(page.html) ||
    detected.slug ||
    "Indie Hackers";
  const desc = extractMetaContent(page.html, "og:description");
  const texts: string[] = [];
  if (desc) texts.push(desc);

  const next = extractNextData(page.html);
  if (next) {
    const found: { key: string; text: string }[] = [];
    collectStringsByKeys(
      next,
      new Set(["body", "content", "title", "description", "text", "comment"]),
      found
    );
    for (const item of found) texts.push(item.text);
  }

  // Generic main-content extraction as a second pass
  try {
    const { content } = extractFromHtml(page.html);
    if (content.length >= 80) texts.push(content.slice(0, 6000));
  } catch {
    // ignore
  }

  const unique = uniqueTexts(texts, 25);
  if (unique.length === 0) {
    throw new Error("Indie Hackers page loaded but no usable article/comment text was found.");
  }

  const comments: SiteAdapterComment[] = unique.map((content, index) => ({
    content,
    author: null,
    url: detected.url,
    publishedAt: null,
    rating: null,
    metadata: {
      kind: index === 0 ? "indiehackers_primary" : "indiehackers_snippet",
      slug: detected.slug,
      ih_kind: detected.kind,
      via: "html_fallback",
      index,
      risk: "experimental_low_medium",
    },
  }));

  return {
    site: "indiehackers",
    sourceType: "community",
    sourceName: `Indie Hackers · ${title}`.slice(0, 120),
    description: "Low-frequency Indie Hackers HTML fallback (user-triggered)",
    title,
    canonicalUrl: detected.url,
    comments,
  };
}
