import type { DetectedSiteUrl, SiteAdapterComment, SiteAdapterImport } from "./types";
import { adapterFetch, adapterSignal } from "./request-context";

type PlayReview = {
  id?: string;
  userName?: string;
  score?: number;
  text?: string;
  date?: string;
  url?: string;
  thumbsUp?: number;
};

type LocalePair = { lang: string; country: string };

/** Exported for unit tests. */
export function buildGooglePlayLocaleAttempts(
  preferred: LocalePair
): LocalePair[] {
  const base = {
    lang: (preferred.lang || "en").toLowerCase(),
    country: (preferred.country || "us").toLowerCase(),
  };
  const fallbacks: LocalePair[] = [
    base,
    { lang: "en", country: "us" },
    { lang: "en", country: "sg" },
    { lang: "en", country: "gb" },
  ];
  const seen = new Set<string>();
  return fallbacks.filter((pair) => {
    const key = `${pair.lang}:${pair.country}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function resolveProxyUrl() {
  return (
    process.env.GOOGLE_PLAY_PROXY?.trim() ||
    process.env.HTTPS_PROXY?.trim() ||
    process.env.HTTP_PROXY?.trim() ||
    process.env.ALL_PROXY?.trim() ||
    ""
  );
}

async function buildRequestOptions() {
  // Keep defaults short: unreachable Google hosts otherwise stall for minutes.
  const timeoutMs = Number(process.env.GOOGLE_PLAY_TIMEOUT_MS || 12_000);
  const retries = Number(process.env.GOOGLE_PLAY_RETRIES || 1);
  const proxyUrl = resolveProxyUrl();

  let fetchImpl: typeof fetch | undefined = adapterFetch;
  if (proxyUrl) {
    try {
      const undici = await import("undici");
      const agent = new undici.ProxyAgent(proxyUrl);
      fetchImpl = ((input: RequestInfo | URL, init?: RequestInit) =>
        undici.fetch(input as Parameters<typeof undici.fetch>[0], {
          ...(init as object),
          signal: adapterSignal(init?.signal),
          dispatcher: agent,
        } as Parameters<typeof undici.fetch>[1])) as unknown as typeof fetch;
    } catch {
      throw new Error(
        "GOOGLE_PLAY_PROXY is set but undici ProxyAgent could not be created; verify proxy configuration"
      );
    }
  }

  return {
    timeoutMs: Number.isFinite(timeoutMs) ? timeoutMs : 12_000,
    retries: Number.isFinite(retries) ? Math.max(0, retries) : 1,
    fetchImpl,
  };
}

function withBudget<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error(`${label} timed out after ${ms}ms`)),
      ms
    );
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        clearTimeout(timer);
        reject(error);
      }
    );
  });
}

/**
 * Google Play reviews via `@mradex77/google-play-scraper`
 * (maintained TS rewrite of facundoolano/google-play-scraper).
 *
 * Network-sensitive: set GOOGLE_PLAY_PROXY / HTTPS_PROXY when the host
 * cannot reach play.google.com. Locale fallbacks: preferred → us → sg → gb.
 */
export async function importGooglePlay(
  detected: Extract<DetectedSiteUrl, { site: "googleplay" }>
): Promise<SiteAdapterImport> {
  type AppFn = (opts: Record<string, unknown>) => Promise<{
    title?: string;
    summary?: string;
    description?: string;
    score?: number;
    ratings?: number;
    reviews?: number;
  }>;
  type ReviewsFn = (opts: Record<string, unknown>) => Promise<{ data: PlayReview[] }>;

  let reviewsFn: ReviewsFn;
  let sortNewest: unknown;
  let appFn: AppFn | null = null;

  try {
    const mod = await import("@mradex77/google-play-scraper");
    reviewsFn = mod.reviews as unknown as ReviewsFn;
    sortNewest = mod.sort.NEWEST;
    appFn = mod.app as unknown as AppFn;
  } catch {
    throw new Error(
      "@mradex77/google-play-scraper is not installed. Run: npm install @mradex77/google-play-scraper"
    );
  }

  const requestOptions = await buildRequestOptions();
  const hasProxy = Boolean(resolveProxyUrl());
  const locales = buildGooglePlayLocaleAttempts({
    lang: detected.lang || "en",
    country: detected.country || "us",
  });
  // Without a proxy, don't burn minutes on many regional retries.
  const localeBudget = hasProxy ? locales : locales.slice(0, 2);
  const attemptBudgetMs = Math.max(
    8_000,
    (requestOptions.timeoutMs || 12_000) * ((requestOptions.retries || 0) + 1) + 2_000
  );

  const errors: string[] = [];
  let data: PlayReview[] = [];
  let usedLocale: LocalePair | null = null;

  for (const locale of localeBudget) {
    try {
      const result = await withBudget(
        reviewsFn({
          appId: detected.packageId,
          sort: sortNewest,
          num: 50,
          lang: locale.lang,
          country: locale.country,
          throttle: 2,
          requestOptions,
        }),
        attemptBudgetMs,
        `reviews ${locale.country}/${locale.lang}`
      );
      data = Array.isArray(result?.data) ? result.data : [];
      if (data.length > 0) {
        usedLocale = locale;
        break;
      }
      errors.push(`${locale.country}/${locale.lang}: empty reviews`);
    } catch (error) {
      errors.push(
        `${locale.country}/${locale.lang}: ${
          error instanceof Error ? error.message : String(error)
        }`
      );
    }
  }

  const canonicalUrl =
    detected.url ||
    `https://play.google.com/store/apps/details?id=${detected.packageId}`;

  if (data.length === 0 && appFn) {
    // Soft fallback: app metadata / description as a single demand signal.
    for (const locale of localeBudget.slice(0, 2)) {
      try {
        const details = await withBudget(
          appFn({
            appId: detected.packageId,
            lang: locale.lang,
            country: locale.country,
            requestOptions,
          }),
          attemptBudgetMs,
          `app ${locale.country}/${locale.lang}`
        );
        const body = [
          details.title ? `# ${details.title}` : null,
          details.summary,
          details.description,
          typeof details.score === "number" ? `Score: ${details.score}` : null,
          typeof details.reviews === "number"
            ? `Reviews count: ${details.reviews}`
            : null,
        ]
          .filter(Boolean)
          .join("\n\n")
          .trim();
        if (body.length >= 40) {
          return {
            site: "googleplay",
            sourceType: "googleplay",
            sourceName: `Google Play · ${details.title || detected.packageId}`.slice(
              0,
              120
            ),
            description:
              "Google Play metadata fallback (reviews unreachable; @mradex77/google-play-scraper)",
            title: details.title || `Google Play · ${detected.packageId}`,
            canonicalUrl,
            comments: [
              {
                content: body.slice(0, 6000),
                author: null,
                url: canonicalUrl,
                publishedAt: null,
                rating: null,
                metadata: {
                  kind: "googleplay_app_meta",
                  package_id: detected.packageId,
                  via: "app_details_fallback",
                  locale: `${locale.country}/${locale.lang}`,
                  country: locale.country,
                  lang: locale.lang,
                  proxy: Boolean(resolveProxyUrl()),
                  review_errors: errors.slice(0, 6).map((error) => /timed? ?out|abort/i.test(error) ? "request_timeout" : /403|forbidden/i.test(error) ? "access_denied" : /429|rate/i.test(error) ? "rate_limited" : "request_failed"),
                },
              },
            ],
          };
        }
      } catch (error) {
        errors.push(
          `app ${locale.country}/${locale.lang}: ${
            error instanceof Error ? error.message : String(error)
          }`
        );
      }
    }
  }

  if (data.length === 0) {
    const proxyHint = resolveProxyUrl()
      ? "Proxy was set but requests still failed."
      : "Set GOOGLE_PLAY_PROXY or HTTPS_PROXY if this host cannot reach play.google.com.";
    throw new Error(
      `Google Play scrape failed for ${detected.packageId}. ${proxyHint} Attempts: ${errors.join(" | ")}`
    );
  }

  const comments: SiteAdapterComment[] = data.filter((review) => String(review.text || "").trim()).slice(0, 50).map((review) => ({
    content: String(review.text ?? "").trim().slice(0, 6000),
    author: review.userName ?? null,
    url:
      review.url ??
      `https://play.google.com/store/apps/details?id=${detected.packageId}&reviewId=${review.id ?? ""}`,
    publishedAt: review.date ? new Date(review.date) : null,
    rating: typeof review.score === "number" ? review.score : null,
    metadata: {
      kind: "googleplay_review",
      package_id: detected.packageId,
      review_id: review.id ?? null,
      score: review.score ?? null,
      thumbs_up: review.thumbsUp ?? null,
      via: "@mradex77/google-play-scraper",
      locale: usedLocale
        ? `${usedLocale.country}/${usedLocale.lang}`
        : null,
      country: usedLocale?.country,
      lang: usedLocale?.lang,
      proxy: Boolean(resolveProxyUrl()),
    },
  }));

  const title = `Google Play reviews · ${detected.packageId}`;
  return {
    site: "googleplay",
    sourceType: "googleplay",
    sourceName: title.slice(0, 120),
    description:
      "Structured import via @mradex77/google-play-scraper (proxy/retry/locale fallback)",
    title,
    canonicalUrl,
    comments,
  };
}
