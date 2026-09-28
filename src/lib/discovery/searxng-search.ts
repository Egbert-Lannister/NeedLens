import type { DiscoveredSourceRecord } from "./discovery-types";

type SearxResult = {
  title?: string;
  url?: string;
  content?: string;
  score?: number;
  engine?: string;
};

type SearxResponse = {
  results?: SearxResult[];
};

function platformFromUrl(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "") || "unknown";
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

export function searxngBaseUrl() {
  return process.env.SEARXNG_URL?.trim().replace(/\/$/, "") || null;
}

export function isSearxngConfigured() {
  return Boolean(searxngBaseUrl());
}

export async function searchSearxng(
  query: string,
  limit = 10,
  options?: { signal?: AbortSignal; language?: string; region?: string }
): Promise<DiscoveredSourceRecord[]> {
  const base = searxngBaseUrl();
  if (!base) {
    throw new Error("SEARXNG_URL is not configured");
  }
  const q = query.trim();
  if (!q) return [];

  const url = new URL(`${base}/search`);
  url.searchParams.set("q", q);
  url.searchParams.set("format", "json");
  url.searchParams.set("categories", "general");
  if (options?.language) url.searchParams.set("language", options.language);

  const res = await fetch(url.toString(), {
    signal: options?.signal ? AbortSignal.any([options.signal, AbortSignal.timeout(20_000)]) : AbortSignal.timeout(20_000),
    headers: {
      Accept: "application/json",
      "User-Agent": "Need2CodeBot/0.4",
    },
  });

  if (!res.ok) {
    const text = await res.text();
    throw new Error(
      `SearXNG search failed (${res.status}): ${text.slice(0, 200)}`
    );
  }

  const data = (await res.json()) as SearxResponse;
  const out: DiscoveredSourceRecord[] = [];
  const seen = new Set<string>();

  for (const item of data.results ?? []) {
    if (!item.url || seen.has(item.url)) continue;
    const title = String(item.title ?? item.url).trim();
    if (!title) continue;
    seen.add(item.url);
    out.push({
      title,
      url: item.url,
      snippet: item.content ? String(item.content) : null,
      platform: platformFromUrl(item.url),
      source_type: heuristicSourceType(item.url, title),
      relevance_score:
        typeof item.score === "number"
          ? Math.min(1, Math.max(0, item.score))
          : Math.max(0.35, 1 - out.length * 0.03),
    });
    if (out.length >= limit) break;
  }

  return out;
}
