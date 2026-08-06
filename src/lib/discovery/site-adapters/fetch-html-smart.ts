import {
  browserScrapeConfigured,
  fetchHtmlViaBrowser,
} from "@/lib/discovery/browser-sidecar";
import { fetchHtmlPage, looksBlocked, type FetchedPage } from "./scrape-fallback";

/**
 * Plain fetch first; if blocked and browser sidecar/in-process is configured, retry with Playwright.
 */
export async function fetchHtmlSmart(
  url: string,
  opts?: {
    cookie?: string;
    referer?: string;
    acceptLanguage?: string;
    waitMs?: number;
  }
): Promise<FetchedPage & { via: "fetch" | "browser" }> {
  let page: FetchedPage | null = null;
  let fetchError: string | null = null;

  try {
    page = await fetchHtmlPage(url, {
      cookie: opts?.cookie,
      referer: opts?.referer,
      acceptLanguage: opts?.acceptLanguage,
    });
  } catch (error) {
    fetchError = error instanceof Error ? error.message : String(error);
  }

  const blocked =
    !page ||
    looksBlocked(page.html, page.status) ||
    page.status >= 400;

  if (page && !blocked) {
    return { ...page, via: "fetch" };
  }

  if (!browserScrapeConfigured()) {
    if (page) return { ...page, via: "fetch" };
    throw new Error(fetchError || `Fetch failed for ${url}`);
  }

  const browser = await fetchHtmlViaBrowser(url, {
    cookie: opts?.cookie,
    referer: opts?.referer,
    waitMs: opts?.waitMs ?? 2500,
  });
  return {
    url: browser.url,
    status: browser.status,
    html: browser.html,
    contentType: "text/html",
    via: "browser",
  };
}
