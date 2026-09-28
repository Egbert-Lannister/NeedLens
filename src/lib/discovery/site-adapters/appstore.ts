import type { DetectedSiteUrl, SiteAdapterComment, SiteAdapterImport } from "./types";
import { adapterFetch } from "./request-context";

type ItunesReviewEntry = {
  id?: { label?: string };
  author?: { name?: { label?: string } };
  title?: { label?: string };
  content?: { label?: string };
  "im:rating"?: { label?: string };
  updated?: { label?: string };
  link?: { attributes?: { href?: string } };
};

type ItunesRss = {
  feed?: {
    entry?: ItunesReviewEntry | ItunesReviewEntry[];
  };
};

function asArray<T>(value: T | T[] | undefined): T[] {
  if (!value) return [];
  return Array.isArray(value) ? value : [value];
}

export async function importAppStore(
  detected: Extract<DetectedSiteUrl, { site: "appstore" }>
): Promise<SiteAdapterImport> {
  const country = detected.country || "us";
  const rssUrl = `https://itunes.apple.com/${country}/rss/customerreviews/id=${detected.appId}/sortBy=mostRecent/json`;

  const res = await adapterFetch(rssUrl, {
    headers: {
      Accept: "application/json",
      "User-Agent": "Need2CodeBot/0.4 (+https://github.com/Egbert-Lannister/NeedLens)",
    },
  });
  if (!res.ok) {
    throw new Error(`App Store RSS failed (${res.status}) for app ${detected.appId}`);
  }

  const data = (await res.json()) as ItunesRss;
  const entries = asArray(data.feed?.entry);
  // First entry is often app metadata; reviews have im:rating
  const reviewEntries = entries.filter((e) => e["im:rating"]?.label);

  const comments: SiteAdapterComment[] = reviewEntries.slice(0, 50).map((entry) => {
    const rating = Number(entry["im:rating"]?.label ?? NaN);
    const title = entry.title?.label?.trim() ?? "";
    const body = entry.content?.label?.trim() ?? "";
    const reviewId = entry.id?.label ?? null;
    return {
      content: `${title ? `**${title}**\n\n` : ""}${body}`.slice(0, 6000),
      author: entry.author?.name?.label ?? null,
      url:
        entry.link?.attributes?.href ??
        `https://apps.apple.com/${country}/app/id${detected.appId}`,
      publishedAt: entry.updated?.label ? new Date(entry.updated.label) : null,
      rating: Number.isFinite(rating) ? rating : null,
      metadata: {
        kind: "appstore_review",
        app_id: detected.appId,
        country,
        review_id: reviewId,
        rating: Number.isFinite(rating) ? rating : null,
      },
    };
  });

  if (comments.length === 0) {
    throw new Error(
      `App Store returned no reviews for id=${detected.appId} (country=${country})`
    );
  }

  const title = `App Store reviews · ${detected.appId}`;
  const canonicalUrl =
    detected.url ||
    `https://apps.apple.com/${country}/app/id${detected.appId}`;

  return {
    site: "appstore",
    sourceType: "appstore",
    sourceName: title.slice(0, 120),
    description: `Structured import from Apple App Store customer reviews RSS (${country})`,
    title,
    canonicalUrl,
    comments,
  };
}
