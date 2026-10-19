import type { ConnectorContext } from "../types";
import type { DeepInput, DeepCheckpoint, DeepCollectionResult, SourceChange } from "./types";
import { ConnectorError, jsonFetch, safeFetch, responseText } from "../connectors/transport";
import { arr, obj, str, text, date, id, ids, evidence, collected, scopedNext, type Json } from "./common";

export function redditCredentials() {
  const token = process.env.REDDIT_ACCESS_TOKEN?.trim();
  const agent = process.env.REDDIT_USER_AGENT?.trim();
  // This is an explicit operator declaration, followed by a real OAuth probe.
  // Browser cookies and a public-page response are never API qualification.
  if (process.env.REDDIT_API_ACCESS_APPROVED !== "true") throw new ConnectorError("access_denied", "Reddit Data API access qualification must be confirmed before API use");
  if (!token || !agent) throw new ConnectorError("needs_configuration", "Configure REDDIT_ACCESS_TOKEN and REDDIT_USER_AGENT for the approved Reddit API application");
  return { Authorization: `Bearer ${token}`, "User-Agent": agent };
}
export async function reddit(input: DeepInput, context: ConnectorContext, cp: DeepCheckpoint): Promise<DeepCollectionResult> {
  const headers = redditCredentials();
  if (input.kind === "discover") {
    const params = new URLSearchParams({ q: input.query || "", sort: "relevance", limit: "50", raw_json: "1", type: "link" });
    if (cp.next) params.set("after", cp.next);
    const data = obj(await jsonFetch<Json>(`https://oauth.reddit.com/search?${params}`, context, headers)); const listing = obj(data.data);
    const candidates = arr(listing.children).map(entry => obj(entry.data)).filter(row => str(row.permalink).startsWith("/")).map(row => ({ sourceId: "reddit", url: `https://www.reddit.com${row.permalink}`, title: str(row.title), snippet: str(row.selftext).slice(0, 500), language: input.language, region: input.region, discoveryMethod: "reddit_approved_oauth_api" }));
    const next = str(listing.after);
    return { status: candidates.length ? "available" : "empty", candidates, continuation: next && next !== cp.next ? { ...cp, next } : undefined, coverage: { body: "unknown", replies: "unknown", scope: "Reddit OAuth search listing; ranking and result-window limits apply" }, warnings: next === cp.next && next ? ["Repeated listing cursor; stopped without claiming exhaustive search."] : [] };
  }
  const post = new URL(input.url!).pathname.match(/\/comments\/([a-z0-9]+)/i)?.[1];
  if (!post) throw new ConnectorError("unsupported", "Use a Reddit comments/thread URL");
  let entries: Json[] = [];
  if (!cp.pending?.length) {
    const listing = await jsonFetch<unknown[]>(`https://oauth.reddit.com/comments/${post}?limit=100&depth=10&raw_json=1&sort=old`, context, headers);
    entries = (Array.isArray(listing) ? listing : []).flatMap(part => arr(obj(obj(part).data).children));
  } else {
    const params = new URLSearchParams({ link_id: `t3_${post}`, children: cp.pending.slice(0, 20).join(","), api_type: "json", raw_json: "1", sort: "old" });
    const response = await jsonFetch<Json>(`https://oauth.reddit.com/api/morechildren?${params}`, context, headers);
    if (arr(obj(response.json).errors).length) throw new ConnectorError("failed", "Reddit rejected the comment continuation request");
    entries = arr(obj(obj(response.json).data).things);
  }
  const remaining = cp.pending?.slice(20) || []; const seen = new Set(cp.seen || []); const items = []; const changes: SourceChange[] = [];
  let incomplete = cp.exhausted || false;
  const queue = [...entries];
  while (queue.length) {
    const entry = queue.shift()!; const row = obj(entry.data); const kind = str(entry.kind);
    if (kind === "more") {
      const children = ids(row.children);
      if (!children.length && Number(row.count) > 0) incomplete = true;
      for (const child of children) if (!seen.has(`t1_${child}`) && !remaining.includes(child)) remaining.push(child);
      continue;
    }
    if (!["t1", "t3"].includes(kind)) continue;
    const fullId = str(row.name) || `${kind}_${id(row.id)}`;
    queue.push(...arr(obj(obj(row.replies).data).children));
    if (seen.has(fullId)) continue;
    seen.add(fullId); const body = str(kind === "t3" ? row.selftext : row.body);
    if (["[deleted]", "[removed]"].includes(body)) { changes.push({ externalId: fullId, deleted: true, observedAt: new Date().toISOString() }); continue; }
    if (body) items.push(evidence("reddit", input, body, { externalId: fullId, parentId: kind === "t1" ? str(row.parent_id) : undefined, title: str(row.title), author: str(row.author), url: str(row.permalink).startsWith("/") ? `https://www.reddit.com${row.permalink}` : input.url!, publishedAt: date(row.created_utc), votes: typeof row.score === "number" ? row.score : undefined, method: "approved_reddit_oauth_api", metadata: { updatedAt: typeof row.edited === "number" ? date(row.edited) : undefined, contentRemoved: Boolean(row.removed_by_category) } }));
  }
  // If an API "more" node fails to yield any of its IDs, it remains unavailable,
  // not falsely complete. Do not loop the same inaccessible children forever.
  if (cp.pending?.length && cp.pending.slice(0, 20).some(child => !seen.has(`t1_${child}`))) incomplete = true;
  const count = (cp.count || 0) + items.filter(item => item.parentId).length;
  return { ...collected(items, { body: "complete", replies: remaining.length || incomplete ? "partial" : count ? "complete_for_requested_scope" : "none_confirmed", scope: "Approved OAuth-visible post/comment tree; moderation-hidden and unavailable branches excluded", ...(incomplete ? { reason: "Some comment branches were unavailable from the authorized API" } : {}) }, remaining.length ? { ...cp, phase: "replies", pending: remaining, seen: [...seen], count, exhausted: incomplete } : undefined), changes };
}

export async function appstore(input: DeepInput, context: ConnectorContext, cp: DeepCheckpoint): Promise<DeepCollectionResult> {
  const url = new URL(input.url!); const app = url.pathname.match(/id(\d+)/)?.[1];
  if (!app) throw new ConnectorError("unsupported", "Use an App Store app URL");
  const country = /^[a-z]{2}$/i.test(input.region || "") ? input.region!.toLowerCase() : url.pathname.match(/^\/([a-z]{2})\//i)?.[1] || "us";
  if (cp.phase === "body") {
    const data = await jsonFetch<Json>(`https://itunes.apple.com/lookup?id=${app}&country=${country}`, context);
    const row = arr(data.results)[0];
    const items = row ? [evidence("appstore", input, str(row.description), { externalId: `app:${app}:${country}`, kind: "product_description", title: str(row.trackName), author: str(row.sellerName), market: country, method: "itunes_public_lookup", metadata: { marketVerified: true, storefront: country, updatedAt: date(row.currentVersionReleaseDate) } })] : [];
    return collected(items, { body: row ? "complete" : "unavailable", replies: "unknown", scope: `Public competitor storefront ${country}; not App Store Connect owner data` }, { ...cp, phase: "replies", next: `https://itunes.apple.com/${country}/rss/customerreviews/id=${app}/sortBy=mostRecent/json` });
  }
  const valid = (u: URL) => u.hostname === "itunes.apple.com" && u.pathname.startsWith(`/${country}/rss/customerreviews/`) && u.pathname.includes(`id=${app}/`) && /\/(json|xml)$/.test(u.pathname);
  const target = scopedNext(cp.next, valid) || `https://itunes.apple.com/${country}/rss/customerreviews/id=${app}/sortBy=mostRecent/json`;
  let data: Json;
  if (new URL(target).pathname.endsWith("/xml")) {
    const raw = await responseText(await safeFetch(target, context));
    // Apple/CDN content negotiation can still return JSON at an Atom link.
    data = raw.trimStart().startsWith("{") ? obj(JSON.parse(raw)) : parseAppleReviewFeed(raw);
  } else data = await jsonFetch<Json>(target, context);
  if (!data.feed || typeof data.feed !== "object") throw new ConnectorError("blocked", "Apple returned no recognizable review feed; no empty-review inference was made");
  const feed = obj(data.feed);
  const entries = Array.isArray(feed.entry) ? arr(feed.entry) : feed.entry ? [obj(feed.entry)] : [];
  const rows = entries.filter(row => str(obj(row["im:rating"]).label));
  const links = Array.isArray(feed.link) ? arr(feed.link) : feed.link ? [obj(feed.link)] : [];
  const rawNext = str(obj(links.find(link => obj(link.attributes).rel === "next")?.attributes).href);
  const candidate = rawNext ? scopedNext(rawNext.replace(/^http:/, "https:"), valid) : undefined;
  const seen = [...(cp.seen || []), target]; const next = candidate && !seen.includes(candidate) ? candidate : undefined;
  const items = rows.map(row => evidence("appstore", input, [str(obj(row.title).label), str(obj(row.content).label)].filter(Boolean).join("\n\n"), { externalId: str(obj(row.id).label), parentId: `app:${app}:${country}`, kind: "review", author: str(obj(obj(row.author).name).label), publishedAt: date(obj(row.updated).label), rating: Number(obj(row["im:rating"]).label) || null, market: country, method: "apple_public_review_rss", metadata: { storefront: country, marketVerified: true, updatedAt: date(obj(row.updated).label), adapterKind: "appstore_review" } }));
  const count = (cp.count || 0) + items.length;
  return collected(items, { body: "unknown", replies: next || candidate ? "partial" : count ? "complete_for_requested_scope" : "unknown", scope: `Public RSS-visible customer reviews for storefront ${country}; not all historical reviews or developer responses`, ...(!next && !count ? { reason: "Empty public RSS does not prove the app has no reviews" } : {}) }, next ? { ...cp, next, count, seen } : undefined, candidate && !next ? ["RSS next link repeated; traversal stopped."] : []);
}

/** Apple JSON feeds can emit real `next` links to Atom XML. Follow the supplied
 * link exactly rather than inventing page numbers or representation URLs. */
export function parseAppleReviewFeed(xml: string): Json {
  if (/<!DOCTYPE|<!ENTITY/i.test(xml)) throw new ConnectorError("unsupported", "RSS DTD/entities are not supported");
  if (!/<feed\b/i.test(xml)) throw new ConnectorError("blocked", "Response is not an Apple Atom review feed");
  const decode = (value: string) => value.replace(/^<!\[CDATA\[|\]\]>$/g, "").replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">");
  const field = (body: string, tag: string) => decode(body.match(new RegExp(`<${tag}\\b[^>]*>([\\s\\S]*?)<\\/${tag}>`, "i"))?.[1]?.trim() || "");
  const entries = [...xml.matchAll(/<entry\b[^>]*>([\s\S]*?)<\/entry>/gi)].map(([, entry]) => ({ id: { label: field(entry, "id") }, title: { label: field(entry, "title") }, content: { label: text(field(entry, "content")) }, "im:rating": { label: field(entry, "im:rating") }, updated: { label: field(entry, "updated") }, author: { name: { label: field(field(entry, "author"), "name") } } }));
  const links = [...xml.matchAll(/<link\b([^>]*)\/?\s*>/gi)].map(([, attributes]) => ({ attributes: { rel: attributes.match(/\brel=["']([^"']*)["']/i)?.[1], href: decode(attributes.match(/\bhref=["']([^"']*)["']/i)?.[1] || "") } }));
  return { feed: { entry: entries, link: links } };
}

export async function googleplay(input: DeepInput, context: ConnectorContext, cp: DeepCheckpoint): Promise<DeepCollectionResult> {
  const url = new URL(input.url!); const app = url.searchParams.get("id");
  if (!app || !/^[\w.]+$/.test(app)) throw new ConnectorError("unsupported", "Use a Google Play app URL with id");
  const country = /^[a-z]{2}$/i.test(input.region || "") ? input.region!.toLowerCase() : url.searchParams.get("gl")?.toLowerCase() || "us";
  const language = input.language || url.searchParams.get("hl") || "en";
  const scraper = await import("@mradex77/google-play-scraper");
  const requestOptions = { retries: 0, timeoutMs: 20_000, signal: context.signal, fetchImpl: ((target: RequestInfo | URL, init?: RequestInit) => {
    const raw = typeof target === "string" ? target : target instanceof URL ? target.href : target.url;
    if (!/^https:\/\/(?:play|www)\.google\.com\//.test(raw)) throw new ConnectorError("access_denied", "Google Play scraper target left its public source domain");
    return safeFetch(raw, context, init).then(async response => new Response(await responseText(response), { status: response.status, headers: response.headers }));
  }) as typeof fetch };
  if (cp.phase === "body") {
    const data = await scraper.app({ appId: app, lang: language, country, requestOptions });
    return collected([evidence("googleplay", input, data.description || data.summary || "", { externalId: `app:${app}:${country}`, kind: "product_description", title: data.title, market: country, method: "public_googleplay_scraper", metadata: { marketVerified: true, lang: language, country, updatedAt: data.updated } })], { body: "complete", replies: "unknown", scope: `Public competitor listing ${country}/${language}; not Android Publisher owner API` }, { ...cp, phase: "replies" });
  }
  const data = await scraper.reviews({ appId: app, lang: language, country, sort: scraper.sort.NEWEST, num: 50, paginate: true, nextPaginationToken: cp.next, requestOptions });
  const items = data.data.flatMap(row => {
    const review = evidence("googleplay", input, row.text || "", { externalId: row.id, parentId: `app:${app}:${country}`, kind: "review", url: `${url.origin}${url.pathname}?id=${encodeURIComponent(app)}&reviewId=${encodeURIComponent(row.id)}&hl=${encodeURIComponent(language)}&gl=${country}`, author: row.userName, publishedAt: row.date, rating: row.score, votes: row.thumbsUp, market: country, method: "public_googleplay_scraper", metadata: { marketVerified: true, lang: language, country, adapterKind: "googleplay_review" } });
    return [review, ...(row.replyText ? [evidence("googleplay", input, row.replyText, { externalId: `${row.id}:developer`, parentId: row.id, url: review.url, author: "App developer", publishedAt: row.replyDate, market: country, method: "public_googleplay_scraper", metadata: { marketVerified: true, lang: language, country, speakerRole: "developer", updatedAt: row.replyDate } })] : [])];
  });
  const rawNext = data.nextPaginationToken; const next = rawNext && rawNext !== cp.next ? rawNext : undefined; const count = (cp.count || 0) + data.data.length;
  return collected(items, { body: "unknown", replies: next || rawNext === cp.next && Boolean(rawNext) ? "partial" : count ? "complete_for_requested_scope" : "unknown", scope: `Reviews exposed by public ${country}/${language} endpoint; no locale substitution`, ...(!count ? { reason: "An empty public review result does not prove no reviews exist" } : {}) }, next ? { ...cp, next, count } : undefined, rawNext === cp.next && rawNext ? ["Repeated review pagination token; stopped without claiming completeness."] : []);
}
