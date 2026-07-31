import type { DetectedSiteUrl, SiteAdapterComment, SiteAdapterImport } from "./types";

/**
 * Experimental X/Twitter importer.
 * Unauthenticated scraping is largely dead (twint/snscrape).
 * This adapter only runs when TWITTER_AUTH_TOKEN + TWITTER_CT0 are set
 * (browser cookies from an logged-in session). Still may fail due to
 * GraphQL churn / geo blocks — failures must stay explicit.
 */
export async function importTwitter(
  detected: Extract<DetectedSiteUrl, { site: "twitter" }>
): Promise<SiteAdapterImport> {
  const authToken = process.env.TWITTER_AUTH_TOKEN?.trim();
  const ct0 = process.env.TWITTER_CT0?.trim();

  // 1) Try syndication (no cookies). Often geo/IP blocked, but worth attempting.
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
        const comments: SiteAdapterComment[] = [
          {
            content: tweet.text.slice(0, 6000),
            author: tweet.user?.screen_name || tweet.user?.name || null,
            url: detected.url,
            publishedAt: tweet.created_at ? new Date(tweet.created_at) : null,
            rating:
              typeof tweet.favorite_count === "number"
                ? tweet.favorite_count
                : null,
            metadata: {
              kind: "twitter_tweet",
              tweet_id: detected.tweetId,
              via: "syndication",
            },
          },
        ];
        return {
          site: "twitter",
          sourceType: "twitter",
          sourceName: `X · ${detected.tweetId}`,
          description: "Experimental import via Twitter syndication endpoint",
          title: `Tweet ${detected.tweetId}`,
          canonicalUrl: detected.url,
          comments,
        };
      }
    }
  } catch {
    // fall through
  }

  if (!authToken || !ct0) {
    throw new Error(
      "Twitter/X syndication failed and no TWITTER_AUTH_TOKEN/TWITTER_CT0 cookies are set. " +
        "Unauthenticated scrapers (twint/snscrape) are broken; try twscrape/Scweet sidecar or skip X for free-trial defaults."
    );
  }

  // 2) Cookie-authenticated HTML fallback (often still blocked).
  const pageRes = await fetch(detected.url, {
    headers: {
      Accept: "text/html",
      "User-Agent":
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
      Cookie: `auth_token=${authToken}; ct0=${ct0}`,
      "x-csrf-token": ct0,
    },
    redirect: "follow",
  });
  const html = await pageRes.text();
  if (!pageRes.ok || /login|Log in|Something went wrong|rate limit/i.test(html)) {
    throw new Error(
      `Twitter/X fetch failed (${pageRes.status}). Cookies may be invalid, or the host is blocked. ` +
        `Recommended experiment: Python sidecar with https://github.com/vladkens/twscrape`
    );
  }

  throw new Error(
    "Twitter/X HTML parse is not implemented for the current layout; use twscrape sidecar or official API."
  );
}
