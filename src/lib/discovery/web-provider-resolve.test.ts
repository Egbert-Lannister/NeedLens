import { afterEach, describe, expect, it, vi } from "vitest";

describe("web provider resolution", { timeout: 10_000 }, () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  it("defaults search to duckduckgo when SearXNG is unset", async () => {
    vi.stubEnv("WEB_SEARCH_PROVIDER", "auto");
    vi.stubEnv("SEARXNG_URL", "");
    const { resolveWebSearchProvider } = await import("./web-search-provider");
    await expect(resolveWebSearchProvider()).resolves.toBe("duckduckgo");
  });

  it("prefers searxng when SEARXNG_URL is set", async () => {
    vi.stubEnv("WEB_SEARCH_PROVIDER", "auto");
    vi.stubEnv("SEARXNG_URL", "http://localhost:8080");
    const { resolveWebSearchProvider } = await import("./web-search-provider");
    await expect(resolveWebSearchProvider()).resolves.toBe("searxng");
  });

  it("defaults scrape to builtin when Crawl4AI is unset", async () => {
    vi.stubEnv("WEB_SCRAPE_PROVIDER", "auto");
    vi.stubEnv("CRAWL4AI_URL", "");
    const { resolveWebScrapeProvider } = await import("./web-scrape-provider");
    await expect(resolveWebScrapeProvider()).resolves.toBe("builtin");
  });

  it("prefers crawl4ai when CRAWL4AI_URL is set", async () => {
    vi.stubEnv("WEB_SCRAPE_PROVIDER", "auto");
    vi.stubEnv("CRAWL4AI_URL", "http://localhost:11235");
    const { resolveWebScrapeProvider } = await import("./web-scrape-provider");
    await expect(resolveWebScrapeProvider()).resolves.toBe("crawl4ai");
  });
});
