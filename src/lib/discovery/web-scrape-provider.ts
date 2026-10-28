import { scrapeUrlBuiltin } from "./builtin-scrape";
import { extractWithPython, pythonExtractionConfig } from "./python-extract";
import {
  isCrawl4aiConfigured,
  scrapeUrlWithCrawl4ai,
} from "./crawl4ai-provider";
import {
  FirecrawlConfigError,
  isFirecrawlConfigured,
  scrapeUrlWithFirecrawl,
} from "./firecrawl-provider";
import {
  resolveCredentials,
  resolveFirecrawlApiKey,
} from "@/lib/user-credentials";

export type WebScrapeProviderName = "builtin" | "crawl4ai" | "firecrawl" | "python";

export type WebScrapeResult = {
  title: string;
  url: string;
  content: string;
  format: "markdown" | "text";
  provider: WebScrapeProviderName;
};

export class WebScrapeConfigError extends Error {
  constructor(message = "Web scrape is not configured") {
    super(message);
    this.name = "WebScrapeConfigError";
  }
}

function envProvider(): string {
  return (process.env.WEB_SCRAPE_PROVIDER ?? "auto").trim().toLowerCase();
}

export async function resolveWebScrapeProvider(): Promise<WebScrapeProviderName> {
  const pref = envProvider();
  if (pref === "python") {
    try { pythonExtractionConfig(); }
    catch { throw new WebScrapeConfigError("Configure DOCUMENT_EXTRACT_URL and DOCUMENT_EXTRACT_TOKEN for Python extraction"); }
    return "python";
  }
  if (pref === "firecrawl") {
    const creds = await resolveCredentials();
    if (!resolveFirecrawlApiKey(creds)) {
      throw new WebScrapeConfigError(
        "WEB_SCRAPE_PROVIDER=firecrawl but no Firecrawl API key is configured"
      );
    }
    return "firecrawl";
  }
  if (pref === "crawl4ai") {
    if (!isCrawl4aiConfigured()) {
      throw new WebScrapeConfigError(
        "WEB_SCRAPE_PROVIDER=crawl4ai but CRAWL4AI_URL is not set"
      );
    }
    return "crawl4ai";
  }
  if (pref === "builtin" || pref === "native") {
    return "builtin";
  }
  // auto: prefer Crawl4AI if self-hosted, else free builtin HTML extract
  if (isCrawl4aiConfigured()) return "crawl4ai";
  return "builtin";
}

/** Builtin scrape always works; Crawl4AI/Firecrawl are optional upgrades. */
export async function isWebScrapeConfigured() {
  try {
    await resolveWebScrapeProvider();
    return true;
  } catch {
    return false;
  }
}

export async function scrapeUrl(url: string): Promise<WebScrapeResult> {
  const provider = await resolveWebScrapeProvider();
  if (provider === "python") return { ...await scrapeUrlBuiltin(url, extractWithPython), provider: "python" };

  if (provider === "firecrawl") {
    if (!(await isFirecrawlConfigured())) {
      throw new FirecrawlConfigError();
    }
    const result = await scrapeUrlWithFirecrawl(url);
    return { ...result, provider: "firecrawl" };
  }

  if (provider === "crawl4ai") {
    return scrapeUrlWithCrawl4ai(url);
  }

  return scrapeUrlBuiltin(url);
}
