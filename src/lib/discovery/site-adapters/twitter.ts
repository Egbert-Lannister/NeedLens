import type { DetectedSiteUrl, SiteAdapterComment, SiteAdapterImport } from "./types";
import { fetchHtmlPage, looksBlocked } from "./scrape-fallback";

/**
 * Experimental X/Twitter importer (low-frequency, user-triggered).
 * Order: syndication → fxtwitter/vxtwitter JSON mirrors → cookie HTML.
 * Official free tweet-read API is gone; open scrapers are short-lived.
 */
export async function importTwitter(
  detected: Extract<DetectedSiteUrl, { site: "twitter" }>
): Promise<SiteAdapterImport> {
  const authToken = process.env.TWITTER_AUTH_TOKEN?.trim();
  const ct0 = process.env.TWITTER_CT0?.trim();

  // 1) Syndication (no cookies). Often geo/IP blocked.
  const syndication = `https://cdn.syndication.twimg.com/tweet-result?id=${detected.tweetId}&lang=en&token=0`;
  try {
    const synRes = await fetch(syndication, {
      headers: {
        Accept: "application/json",
        "User-Agent":
          "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
      },
    });

    if (synRes.ok) {
      const tweet = (await synRes.json()) as {
        id_str?: string;
        text?: string;
        user?: { name?: string; screen_name?: string };
        created_at?: string;
        favorite_count?: number;
      };
      if (tweet?.text) {
        return buildTwitterImport(detected, {
          text: tweet.text,
          author: tweet.user?.screen_name || tweet.user?.name || null,
          publishedAt: tweet.created_at ? new Date(tweet.created_at) : null,
          rating:
            typeof tweet.favorite_count === "number" ? tweet.favorite_count : null,
          via: "syndication",
        });
      }
    }
  } catch {
    // fall through
  }

  // 2) Public mirror APIs used by community clients (also may break / rate-limit).
  for (const mirror of [
    `https://api.fxtwitter.com/status/${detected.tweetId}`,
    `https://api.vxtwitter.com/status/${detected.tweetId}`,
  ]) {
    try {
      const res = await fetch(mirror, {
        headers: {
          Accept: "application/json",
          "User-Agent":
            "Need2CodeBot/0.4 (+https://github.com/Egbert-Lannister/NeedLens)",
        },
      });
      if (!res.ok) continue;
      const data = (await res.json()) as {
        text?: string;
        tweet?: { text?: string; author?: { screen_name?: string }; likes?: number; created_at?: string };
        author?: { screen_name?: string; name?: string };
        user_screen_name?: string;
        likes?: number;
        created_at?: string;
        date?: string;
      };
      const text = data.text || data.tweet?.text;
      if (!text) continue;
      return buildTwitterImport(detected, {
        text,
        author:
          data.author?.screen_name ||
          data.user_screen_name ||
          data.tweet?.author?.screen_name ||
          data.author?.name ||
          null,
        publishedAt: data.created_at
          ? new Date(data.created_at)
          : data.date
            ? new Date(data.date)
            : data.tweet?.created_at
              ? new Date(data.tweet.created_at)
              : null,
        rating:
          typeof data.likes === "number"
            ? data.likes
            : typeof data.tweet?.likes === "number"
              ? data.tweet.likes
              : null,
        via: mirror.includes("fxtwitter") ? "fxtwitter" : "vxtwitter",
      });
    } catch {
      // try next mirror
    }
  }

  if (!authToken || !ct0) {
    throw new Error(
      "Twitter/X syndication + fxtwitter/vxtwitter mirrors failed, and no TWITTER_AUTH_TOKEN/TWITTER_CT0 cookies are set. " +
        "Treat X as a high-risk single-link fallback only (residential proxies / sidecars like twscrape). Do not bulk-poll."
    );
  }

  // 3) Cookie-authenticated HTML fallback (often still blocked).
  const page = await fetchHtmlPage(detected.url, {
    cookie: `auth_token=${authToken}; ct0=${ct0}`,
  });
  if (
    looksBlocked(page.html, page.status) ||
    /login|Log in|Something went wrong|rate limit/i.test(page.html)
  ) {
    throw new Error(
      `Twitter/X fetch failed (${page.status}). Cookies may be invalid, or the host is blocked. ` +
        `Recommended experiment: Python sidecar with https://github.com/vladkens/twscrape`
    );
  }

  throw new Error(
    "Twitter/X HTML parse is not implemented for the current layout; use twscrape sidecar or paid API."
  );
}

function buildTwitterImport(
  detected: Extract<DetectedSiteUrl, { site: "twitter" }>,
  tweet: {
    text: string;
    author: string | null;
    publishedAt: Date | null;
    rating: number | null;
    via: string;
  }
): SiteAdapterImport {
  const comments: SiteAdapterComment[] = [
    {
      content: tweet.text.slice(0, 6000),
      author: tweet.author,
      url: detected.url,
      publishedAt: tweet.publishedAt,
      rating: null,
      metadata: {
        votes: tweet.rating,
        kind: "twitter_tweet",
        tweet_id: detected.tweetId,
        via: tweet.via,
        risk: "experimental_high",
      },
    },
  ];
  return {
    site: "twitter",
    sourceType: "twitter",
    sourceName: `X · ${detected.tweetId}`,
    description: `Experimental X import via ${tweet.via} (low-frequency fallback)`,
    title: `Tweet ${detected.tweetId}`,
    canonicalUrl: detected.url,
    comments,
  };
}
