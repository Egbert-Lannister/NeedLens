import { assertSafePublicHttpUrl } from "./url-safety";

export type Crawl4aiScrapeResult = {
  title: string;
  url: string;
  content: string;
  format: "markdown" | "text";
  provider: "crawl4ai";
};

function crawl4aiBaseUrl() {
  return process.env.CRAWL4AI_URL?.trim().replace(/\/$/, "") || null;
}

export function isCrawl4aiConfigured() {
  return Boolean(crawl4aiBaseUrl());
}

type Crawl4aiResponse = {
  success?: boolean;
  results?: Array<{
    success?: boolean;
    url?: string;
    markdown?: string | { raw_markdown?: string; fit_markdown?: string };
    cleaned_html?: string;
    error_message?: string;
    metadata?: { title?: string };
  }>;
};

function markdownFromResult(item: NonNullable<Crawl4aiResponse["results"]>[number]) {
  if (typeof item.markdown === "string") return item.markdown.trim();
  if (item.markdown && typeof item.markdown === "object") {
    return String(
      item.markdown.fit_markdown ?? item.markdown.raw_markdown ?? ""
    ).trim();
  }
  return String(item.cleaned_html ?? "").trim();
}

/** Optional self-hosted Crawl4AI Docker API: POST {CRAWL4AI_URL}/crawl */
export async function scrapeUrlWithCrawl4ai(
  url: string
): Promise<Crawl4aiScrapeResult> {
  const base = crawl4aiBaseUrl();
  if (!base) {
    throw new Error("CRAWL4AI_URL is not configured");
  }
  assertSafePublicHttpUrl(url);

  const headers: Record<string, string> = {
    "Content-Type": "application/json",
  };
  const token = process.env.CRAWL4AI_API_TOKEN?.trim();
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  const res = await fetch(`${base}/crawl`, {
    method: "POST",
    headers,
    body: JSON.stringify({
      urls: [url],
      crawler_config: {
        type: "CrawlerRunConfig",
        params: {
          only_text: false,
          word_count_threshold: 10,
        },
      },
    }),
  });

  if (!res.ok) {
    const text = await res.text();
    throw new Error(
      `Crawl4AI scrape failed (${res.status}): ${text.slice(0, 240)}`
    );
  }

  const data = (await res.json()) as Crawl4aiResponse;
  const item = data.results?.[0];
  if (!item || item.success === false) {
    throw new Error(
      item?.error_message ?? "Crawl4AI returned no successful result"
    );
  }

  const content = markdownFromResult(item);
  if (!content) {
    throw new Error("Crawl4AI returned empty page content");
  }

  return {
    title: String(item.metadata?.title ?? url),
    url: String(item.url ?? url),
    content: content.slice(0, 24000),
    format: "markdown",
    provider: "crawl4ai",
  };
}
