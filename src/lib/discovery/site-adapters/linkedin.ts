import type { DetectedSiteUrl, SiteAdapterComment, SiteAdapterImport } from "./types";

/**
 * Experimental LinkedIn importer.
 * Public pages usually require login; many GitHub "no cookie" repos are Apify wrappers.
 * We attempt a fetch and fail loudly when blocked — do not treat LinkedIn as a free default source.
 */
export async function importLinkedIn(
  detected: Extract<DetectedSiteUrl, { site: "linkedin" }>
): Promise<SiteAdapterImport> {
  const cookie = process.env.LINKEDIN_COOKIE?.trim();
  const headers: Record<string, string> = {
    Accept: "text/html,application/xhtml+xml",
    "User-Agent":
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
    "Accept-Language": "en-US,en;q=0.9",
  };
  if (cookie) {
    headers.Cookie = cookie;
  }

  const res = await fetch(detected.url, {
    headers,
    redirect: "follow",
  });
  const html = await res.text();

  const blocked =
    !res.ok ||
    /authwall|sign in|join linkedin|challenge|captcha|cf-browser-verification/i.test(
      html
    );

  if (blocked) {
    throw new Error(
      `LinkedIn blocked automated fetch (${res.status}${cookie ? ", cookie set" : ", no LINKEDIN_COOKIE"}). ` +
        "Not suitable as a free-trial default. Prefer manual paste/CSV import, or a paid Apify actor for experiments."
    );
  }

  // Best-effort: og:description / title from public share cards
  const title =
    html.match(/property="og:title"\s+content="([^"]+)"/i)?.[1] ||
    html.match(/<title>([^<]+)<\/title>/i)?.[1]?.trim() ||
    "LinkedIn post";
  const description =
    html.match(/property="og:description"\s+content="([^"]+)"/i)?.[1] || "";

  if (!description || description.length < 20) {
    throw new Error(
      "LinkedIn page loaded but no usable public description was found (likely JS-only content)."
    );
  }

  const comments: SiteAdapterComment[] = [
    {
      content: `# ${title}\n\n${description}`.slice(0, 6000),
      author: null,
      url: detected.url,
      publishedAt: null,
      rating: null,
      metadata: {
        kind: "linkedin_post",
        via: "og_tags",
        path: detected.pathHint ?? null,
      },
    },
  ];

  return {
    site: "linkedin",
    sourceType: "linkedin",
    sourceName: `LinkedIn · ${title}`.slice(0, 120),
    description: "Experimental LinkedIn import from public OG tags (comments usually unavailable)",
    title,
    canonicalUrl: detected.url,
    comments,
  };
}
