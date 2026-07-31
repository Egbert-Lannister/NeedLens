import {
  resolveCredentials,
  resolveFirecrawlApiKey,
} from "@/lib/user-credentials";

export class FirecrawlConfigError extends Error {
  constructor(
    message = "Firecrawl API key is not configured. Add it in Settings."
  ) {
    super(message);
    this.name = "FirecrawlConfigError";
  }
}

export async function isFirecrawlConfigured() {
  const creds = await resolveCredentials();
  return Boolean(resolveFirecrawlApiKey(creds));
}

type FirecrawlScrapeResponse = {
  success?: boolean;
  error?: string;
  data?: {
    markdown?: string;
    content?: string;
    metadata?: {
      title?: string;
      sourceURL?: string;
      url?: string;
    };
  };
};

export type FirecrawlExtractResult = {
  title: string;
  url: string;
  content: string;
  format: "markdown" | "text";
};

export async function scrapeUrlWithFirecrawl(
  url: string
): Promise<FirecrawlExtractResult> {
  const creds = await resolveCredentials();
  const apiKey = resolveFirecrawlApiKey(creds);
  if (!apiKey) {
    throw new FirecrawlConfigError();
  }

  const res = await fetch("https://api.firecrawl.dev/v1/scrape", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      url,
      formats: ["markdown"],
      onlyMainContent: true,
    }),
  });

  if (!res.ok) {
    const text = await res.text();
    throw new Error(
      `Firecrawl scrape failed (${res.status}): ${text.slice(0, 240)}`
    );
  }

  const data = (await res.json()) as FirecrawlScrapeResponse;
  if (!data.success) {
    throw new Error(data.error ?? "Firecrawl scrape returned unsuccessful response");
  }

  const content = String(data.data?.markdown ?? data.data?.content ?? "").trim();
  if (!content) {
    throw new Error("Firecrawl returned empty page content");
  }

  return {
    title: String(data.data?.metadata?.title ?? url),
    url: String(
      data.data?.metadata?.sourceURL ?? data.data?.metadata?.url ?? url
    ),
    content: content.slice(0, 24000),
    format: "markdown",
  };
}
