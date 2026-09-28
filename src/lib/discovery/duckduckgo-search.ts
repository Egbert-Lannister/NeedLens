import type { DiscoveredSourceRecord } from "./discovery-types";

const DDG_HTML = "https://html.duckduckgo.com/html/";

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

/** Unwrap DuckDuckGo redirect links (`/l/?uddg=...`). */
export function unwrapDuckDuckGoUrl(href: string): string | null {
  try {
    const absolute = new URL(href, "https://duckduckgo.com");
    const uddg = absolute.searchParams.get("uddg");
    if (uddg) return decodeURIComponent(uddg);
    if (absolute.protocol === "http:" || absolute.protocol === "https:") {
      if (absolute.hostname.includes("duckduckgo.com")) return null;
      return absolute.toString();
    }
  } catch {
    return null;
  }
  return null;
}

/** Parse DuckDuckGo HTML results page into discovery records. */
export function parseDuckDuckGoHtml(
  html: string,
  limit: number
): DiscoveredSourceRecord[] {
  const results: DiscoveredSourceRecord[] = [];
  const seen = new Set<string>();

  // Classic DDG HTML layout: result blocks with result__a + result__snippet
  const blockRe =
    /<div[^>]+class="[^"]*result\b[^"]*"[^>]*>([\s\S]*?)<\/div>\s*(?=<div[^>]+class="[^"]*result\b|<\/div>\s*<\/div>\s*<div id="[^"]*links)/gi;
  const blocks = html.match(blockRe) ?? [];

  const parseBlock = (block: string) => {
    const link = block.match(
      /<a[^>]+class="[^"]*result__a[^"]*"[^>]+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/i
    );
    if (!link) return;
    const url = unwrapDuckDuckGoUrl(link[1]);
    if (!url || seen.has(url)) return;
    const title = link[2].replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
    if (!title) return;
    const snippetMatch = block.match(
      /<(?:a|td)[^>]+class="[^"]*result__snippet[^"]*"[^>]*>([\s\S]*?)<\/(?:a|td)>/i
    );
    const snippet = snippetMatch
      ? snippetMatch[1].replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim()
      : null;
    seen.add(url);
    results.push({
      title,
      url,
      snippet,
      platform: platformFromUrl(url),
      source_type: heuristicSourceType(url, title),
      relevance_score: Math.max(0.35, 1 - results.length * 0.03),
    });
  };

  if (blocks.length > 0) {
    for (const block of blocks) {
      parseBlock(block);
      if (results.length >= limit) break;
    }
  } else {
    // Fallback: scan all result__a anchors
    const anchorRe =
      /<a[^>]+class="[^"]*result__a[^"]*"[^>]+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi;
    let match: RegExpExecArray | null;
    while ((match = anchorRe.exec(html)) && results.length < limit) {
      const url = unwrapDuckDuckGoUrl(match[1]);
      if (!url || seen.has(url)) continue;
      const title = match[2].replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
      if (!title) continue;
      seen.add(url);
      results.push({
        title,
        url,
        snippet: null,
        platform: platformFromUrl(url),
        source_type: heuristicSourceType(url, title),
        relevance_score: Math.max(0.35, 1 - results.length * 0.03),
      });
    }
  }

  return results.slice(0, limit);
}

export async function searchDuckDuckGo(
  query: string,
  limit = 10,
  options?: { signal?: AbortSignal; language?: string; region?: string }
): Promise<DiscoveredSourceRecord[]> {
  const q = query.trim();
  if (!q) return [];

  const region = /^[a-z]{2}$/i.test(options?.region || "") ? options!.region!.toLowerCase() : options?.language === "zh" ? "cn" : "us";
  const body = new URLSearchParams({ q, kl: `${region}-${options?.language === "zh" ? "zh" : "en"}` });
  const res = await fetch(DDG_HTML, {
    signal: options?.signal ? AbortSignal.any([options.signal, AbortSignal.timeout(20_000)]) : AbortSignal.timeout(20_000),
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      Accept: "text/html",
      "User-Agent":
        "Mozilla/5.0 (compatible; Need2CodeBot/0.4; +https://github.com/Egbert-Lannister/NeedLens)",
    },
    body,
  });

  if (!res.ok) {
    const text = await res.text();
    throw new Error(
      `DuckDuckGo search failed (${res.status}): ${text.slice(0, 200)}`
    );
  }

  const html = await res.text();
  const parsed = parseDuckDuckGoHtml(html, limit);
  if (parsed.length === 0) {
    throw new Error(
      "DuckDuckGo returned no parseable results (page layout may have changed or request was blocked)"
    );
  }
  return parsed;
}
