import type { DetectedSiteUrl, SiteAdapterComment, SiteAdapterImport } from "./types";

type PlayReview = {
  id?: string;
  userName?: string;
  score?: number;
  text?: string;
  date?: string;
  url?: string;
};

type GooglePlayScraperModule = {
  reviews: (opts: Record<string, unknown>) => Promise<{ data: PlayReview[] }>;
  sort: { NEWEST: unknown };
};

/**
 * Google Play reviews via `google-play-scraper` (unofficial public endpoints).
 */
export async function importGooglePlay(
  detected: Extract<DetectedSiteUrl, { site: "googleplay" }>
): Promise<SiteAdapterImport> {
  let gplay: GooglePlayScraperModule;
  try {
    const mod = (await import("google-play-scraper")) as
      | GooglePlayScraperModule
      | { default: GooglePlayScraperModule };
    gplay = "reviews" in mod ? mod : mod.default;
  } catch {
    throw new Error(
      "google-play-scraper is not installed. Run: npm install google-play-scraper"
    );
  }

  let data: PlayReview[] = [];
  try {
    const result = await gplay.reviews({
      appId: detected.packageId,
      sort: gplay.sort.NEWEST,
      num: 50,
      lang: detected.lang || "en",
      country: detected.country || "us",
    });
    data = Array.isArray(result?.data) ? result.data : [];
  } catch (error) {
    throw new Error(
      `Google Play scrape failed for ${detected.packageId}: ${
        error instanceof Error ? error.message : String(error)
      }`
    );
  }

  const comments: SiteAdapterComment[] = data.slice(0, 50).map((review) => ({
    content: String(review.text ?? "").trim().slice(0, 6000) || "(empty review body)",
    author: review.userName ?? null,
    url:
      review.url ??
      `https://play.google.com/store/apps/details?id=${detected.packageId}`,
    publishedAt: review.date ? new Date(review.date) : null,
    rating: typeof review.score === "number" ? review.score : null,
    metadata: {
      kind: "googleplay_review",
      package_id: detected.packageId,
      review_id: review.id ?? null,
      score: review.score ?? null,
    },
  }));

  if (comments.length === 0) {
    throw new Error(`Google Play returned no reviews for ${detected.packageId}`);
  }

  const title = `Google Play reviews · ${detected.packageId}`;
  const canonicalUrl =
    detected.url ||
    `https://play.google.com/store/apps/details?id=${detected.packageId}`;

  return {
    site: "googleplay",
    sourceType: "googleplay",
    sourceName: title.slice(0, 120),
    description: "Structured import via google-play-scraper (unofficial public endpoints)",
    title,
    canonicalUrl,
    comments,
  };
}
