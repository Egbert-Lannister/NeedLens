import type { DiscoveredSourceRecord } from "./discovery-types";
import { searchDuckDuckGo } from "./duckduckgo-search";
import { isSearxngConfigured, searchSearxng } from "./searxng-search";
import {
  isTavilyConfigured,
  searchTavily,
  TavilyConfigError,
} from "./tavily-provider";
import { resolveCredentials, resolveTavilyApiKey } from "@/lib/user-credentials";

export type WebSearchProviderName =
  | "duckduckgo"
  | "searxng"
  | "tavily";

export class WebSearchConfigError extends Error {
  constructor(message = "Web search is not configured") {
    super(message);
    this.name = "WebSearchConfigError";
  }
}

function envProvider(): string {
  return (process.env.WEB_SEARCH_PROVIDER ?? "auto").trim().toLowerCase();
}

/** Resolve which search backend will be used (no network). */
export async function resolveWebSearchProvider(): Promise<WebSearchProviderName> {
  const pref = envProvider();
  if (pref === "tavily") {
    const creds = await resolveCredentials();
    if (!resolveTavilyApiKey(creds)) {
      throw new WebSearchConfigError(
        "WEB_SEARCH_PROVIDER=tavily but no Tavily API key is configured"
      );
    }
    return "tavily";
  }
  if (pref === "searxng") {
    if (!isSearxngConfigured()) {
      throw new WebSearchConfigError(
        "WEB_SEARCH_PROVIDER=searxng but SEARXNG_URL is not set"
      );
    }
    return "searxng";
  }
  if (pref === "duckduckgo" || pref === "ddg") {
    return "duckduckgo";
  }
  // auto: prefer self-hosted SearXNG, else free DuckDuckGo HTML
  if (isSearxngConfigured()) return "searxng";
  return "duckduckgo";
}

/** Self-hosted / free search is always available (DuckDuckGo at minimum). */
export async function isWebSearchConfigured() {
  try {
    await resolveWebSearchProvider();
    return true;
  } catch {
    return false;
  }
}

export async function searchWeb(
  keywords: string[],
  limit = 20,
  options?: { signal?: AbortSignal; language?: string; region?: string; includeDomains?: string[] }
): Promise<{ sources: DiscoveredSourceRecord[]; provider: WebSearchProviderName }> {
  const provider = await resolveWebSearchProvider();
  const uniqueKeywords = [
    ...new Set(keywords.map((k) => k.trim()).filter(Boolean)),
  ];
  if (uniqueKeywords.length === 0) {
    return { sources: [], provider };
  }

  if (provider === "tavily") {
    if (!(await isTavilyConfigured())) {
      throw new TavilyConfigError();
    }
    const sources = await searchTavily(uniqueKeywords, limit, options);
    return { sources, provider };
  }

  const perQueryLimit = Math.max(3, Math.ceil(limit / uniqueKeywords.length));
  const merged = new Map<string, DiscoveredSourceRecord>();

  for (const keyword of uniqueKeywords) {
    const scopedKeyword = options?.includeDomains?.length ? `${keyword} site:${options.includeDomains[0]}` : keyword;
    const batch =
      provider === "searxng"
        ? await searchSearxng(scopedKeyword, perQueryLimit, options)
        : await searchDuckDuckGo(scopedKeyword, perQueryLimit, options);

    for (const record of batch) {
      const existing = merged.get(record.url);
      if (
        !existing ||
        (record.relevance_score ?? 0) > (existing.relevance_score ?? 0)
      ) {
        merged.set(record.url, record);
      }
    }
  }

  const sources = [...merged.values()]
    .sort((a, b) => (b.relevance_score ?? 0) - (a.relevance_score ?? 0))
    .slice(0, limit);

  return { sources, provider };
}
