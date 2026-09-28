import type { DiscoveredSourceRecord } from "./discovery-types";
import {
  resolveCredentials,
  resolveTavilyApiKey,
} from "@/lib/user-credentials";

export class TavilyConfigError extends Error {
  constructor(
    message = "Tavily API key is not configured. Add it in Settings."
  ) {
    super(message);
    this.name = "TavilyConfigError";
  }
}

export async function isTavilyConfigured() {
  const creds = await resolveCredentials();
  return Boolean(resolveTavilyApiKey(creds));
}

type TavilyResult = {
  title?: string;
  url?: string;
  content?: string;
  score?: number;
};

type TavilyResponse = {
  results?: TavilyResult[];
  error?: string;
};

function platformFromUrl(url: string): string {
  try {
    const hostname = new URL(url).hostname.replace(/^www\./, "");
    return hostname || "unknown";
  } catch {
    return "unknown";
  }
}

function heuristicSourceType(
  url: string,
  title: string
): DiscoveredSourceRecord["source_type"] {
  const text = `${url} ${title}`.toLowerCase();
  if (/github\.com\/[^/]+\/[^/]+\/issues/.test(url)) return "issue";
  if (/producthunt\.com|apps?\.apple\.com|play\.google\.com/.test(url)) {
    return "competitor";
  }
  if (/reddit\.com|v2ex|stackoverflow|discourse|forum|community/.test(text)) {
    return "discussion";
  }
  if (/review|reviews|rating/.test(text)) return "review_page";
  if (/pricing|landing|signup|get-started/.test(text)) return "landing_page";
  if (/blog|medium\.com|substack|news/.test(text)) return "article";
  return "search_result";
}

export async function searchTavily(
  keywords: string[],
  limit = 20,
  options?: { signal?: AbortSignal; language?: string; region?: string; includeDomains?: string[] }
): Promise<DiscoveredSourceRecord[]> {
  const creds = await resolveCredentials();
  const apiKey = resolveTavilyApiKey(creds);
  if (!apiKey) {
    throw new TavilyConfigError();
  }

  const uniqueKeywords = [
    ...new Set(keywords.map((k) => k.trim()).filter(Boolean)),
  ];
  if (uniqueKeywords.length === 0) {
    return [];
  }

  const perQueryLimit = Math.max(3, Math.ceil(limit / uniqueKeywords.length));
  const merged = new Map<string, DiscoveredSourceRecord>();

  for (const keyword of uniqueKeywords) {
    const res = await fetch("https://api.tavily.com/search", {
      signal: options?.signal ? AbortSignal.any([options.signal, AbortSignal.timeout(20_000)]) : AbortSignal.timeout(20_000),
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        api_key: apiKey,
        query: keyword,
        search_depth: "basic",
        include_answer: false,
        include_raw_content: false,
        max_results: perQueryLimit,
        ...(options?.includeDomains?.length ? { include_domains: options.includeDomains } : {}),
      }),
    });

    if (!res.ok) {
      const text = await res.text();
      throw new Error(
        `Tavily search failed (${res.status}): ${text.slice(0, 200)}`
      );
    }

    const data = (await res.json()) as TavilyResponse;
    if (data.error) {
      throw new Error(`Tavily error: ${data.error}`);
    }

    for (const item of data.results ?? []) {
      if (!item.url) continue;
      const title = String(item.title ?? item.url);
      const record: DiscoveredSourceRecord = {
        title,
        url: item.url,
        snippet: item.content ?? null,
        platform: platformFromUrl(item.url),
        source_type: heuristicSourceType(item.url, title),
        relevance_score: typeof item.score === "number" ? item.score : null,
      };
      const existing = merged.get(item.url);
      if (
        !existing ||
        (record.relevance_score ?? 0) > (existing.relevance_score ?? 0)
      ) {
        merged.set(item.url, record);
      }
    }
  }

  return [...merged.values()]
    .sort((a, b) => (b.relevance_score ?? 0) - (a.relevance_score ?? 0))
    .slice(0, limit);
}
