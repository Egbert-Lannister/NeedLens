import { resolveCredentials, resolveGithubToken } from "@/lib/user-credentials";
import { htmlToMarkdown } from "@/lib/discovery/html-extract";
import type { ConnectorContext, ConnectorResult, DiscoveryCandidate, EvidenceInput } from "../types";
import { ConnectorError, jsonFetch, responseText, safeFetch } from "./transport";
import { contentLanguage } from "./language";
import { assertSafePublicHttpUrl } from "@/lib/discovery/url-safety";
import { sourceAcceptsUrl } from "./catalog";
import { assertGitHubCommentIdentity, assertGitHubIssueIdentity, githubCommentPage, githubPublicPage, githubPublicTarget, githubPublicVerification, githubSearchPage, publicGitHubSearchItems, verifyPublicGitHubRepository } from "./github-public";

export type DiscoverInput = { query: string; language: string; region?: string; limit?: number; cursor?: string; urls?: string[] };
export type ExtractInput = { url: string; language: string; region?: string; includeReplies?: boolean };
type Json = Record<string, unknown>;
const obj = (value: unknown): Json => value && typeof value === "object" && !Array.isArray(value) ? value as Json : {};
const arr = (value: unknown): Json[] => Array.isArray(value) ? value.map(obj) : [];
const str = (value: unknown) => typeof value === "string" ? value : "";
const num = (value: unknown) => typeof value === "number" ? value : undefined;
const limitOf = (input: DiscoverInput) => Math.max(1, Math.min(input.limit || 10, 30));
const result = (candidates: DiscoveryCandidate[], warnings: string[] = [], nextCursor?: string): ConnectorResult => {
  const safe = candidates.filter((item) => { try { const url = assertSafePublicHttpUrl(item.url); return !url.username && !url.password && sourceAcceptsUrl(item.sourceId, item.url); } catch { return false; } });
  return { status: safe.length ? "available" : "empty", candidates: safe, warnings: safe.length === candidates.length ? warnings : [...warnings, "Unsafe or mismatched candidate URLs were discarded before scheduling extraction."], nextCursor };
};

function candidate(sourceId: string, input: DiscoverInput, url: string, title: string, snippet?: string, method = "native_api"): DiscoveryCandidate {
  return { sourceId, url, title, snippet, language: input.language, region: input.region, discoveryMethod: method };
}

function evidence(sourceId: string, input: ExtractInput, text: string, extra: Partial<EvidenceInput> = {}): EvidenceInput {
  const language = contentLanguage(text, input.language);
  return { sourceId, url: input.url, canonicalUrl: input.url, text, kind: "discussion", retrievedAt: new Date().toISOString(), language: language.language, market: input.region, method: "native_api", completeness: "full", ...extra, metadata: { languageVerified: language.verified, languageDetection: language.method, marketVerified: false, ...extra.metadata } };
}

async function githubHeaders(context: ConnectorContext) {
  const token = resolveGithubToken(await resolveCredentials(context.userId));
  return { Accept: "application/vnd.github+json", "User-Agent": "Need2Code-Research", ...(token ? { Authorization: `Bearer ${token}` } : {}) };
}

export async function nativeDiscover(sourceId: string, input: DiscoverInput, context: ConnectorContext): Promise<ConnectorResult | null> {
  const limit = limitOf(input);
  const page = Math.max(1, Math.min(Number(input.cursor) || 1, 20));
  if (sourceId === "github") {
    const headers = await githubHeaders(context);
    const data = obj((await githubPublicPage(githubSearchPage(input.query, limit, page), context, headers)).data);
    const allowed = await publicGitHubSearchItems(data.items, context, headers);
    const hits = allowed.items.map((item) => candidate(sourceId, input, str(item.html_url), str(item.title), str(item.body).slice(0, 500)));
    const output = result(hits, allowed.rejected ? [`${allowed.rejected} search items were withheld because public repository identity could not be verified.`] : [], arr(data.items).length === limit ? String(page + 1) : undefined);
    return allowed.rejected ? { ...output, status: hits.length ? "partial" : "access_denied" } : output;
  }
  if (sourceId === "stackoverflow") {
    const key = process.env.STACKEXCHANGE_KEY?.trim();
    const data = await jsonFetch<Json>(`https://api.stackexchange.com/2.3/search/advanced?site=stackoverflow&sort=relevance&order=desc&q=${encodeURIComponent(input.query)}&pagesize=${limit}&page=${page}${key ? `&key=${encodeURIComponent(key)}` : ""}`, context);
    if (data.error_message) throw new ConnectorError("failed", "Stack Exchange rejected the search request");
    if (data.backoff) throw new ConnectorError("rate_limited", "Stack Exchange requested backoff", Number(data.backoff) * 1000);
    return result(arr(data.items).map((item) => candidate(sourceId, input, str(item.link), str(item.title))), [], data.has_more ? String(page + 1) : undefined);
  }
  if (sourceId === "hackernews") {
    const data = await jsonFetch<Json>(`https://hn.algolia.com/api/v1/search?query=${encodeURIComponent(input.query)}&tags=story&hitsPerPage=${limit}&page=${page - 1}`, context);
    return result(arr(data.hits).map((item) => candidate(sourceId, input, `https://news.ycombinator.com/item?id=${str(item.objectID)}`, str(item.title), str(item.story_text), "algolia_hn_search")), [], page < Number(data.nbPages) ? String(page + 1) : undefined);
  }
  if (sourceId === "appstore") {
    const country = /^[a-z]{2}$/i.test(input.region || "") ? input.region!.toLowerCase() : "us";
    const data = await jsonFetch<Json>(`https://itunes.apple.com/search?term=${encodeURIComponent(input.query)}&entity=software&country=${country}&limit=${limit}`, context);
    return result(arr(data.results).map((item) => candidate(sourceId, input, str(item.trackViewUrl), str(item.trackName), str(item.description).slice(0, 500))), [`App Store storefront: ${country}; query language is a search hint, not a content-language guarantee.`]);
  }
  if (sourceId === "youtube") {
    const key = process.env.YOUTUBE_API_KEY?.trim();
    if (!key) throw new ConnectorError("needs_configuration", "YOUTUBE_API_KEY is required for YouTube native discovery and comments");
    const params = new URLSearchParams({ part: "snippet", type: "video", q: input.query, relevanceLanguage: input.language, maxResults: String(limit), key });
    if (input.cursor) params.set("pageToken", input.cursor);
    if (/^[a-z]{2}$/i.test(input.region || "")) params.set("regionCode", input.region!.toUpperCase());
    const data = await jsonFetch<Json>(`https://www.googleapis.com/youtube/v3/search?${params}`, context);
    return result(arr(data.items).map((item) => { const snippet = obj(item.snippet); return candidate(sourceId, input, `https://www.youtube.com/watch?v=${str(obj(item.id).videoId)}`, str(snippet.title), str(snippet.description)); }), [], str(data.nextPageToken) || undefined);
  }
  if (sourceId === "discourse") {
    if (input.urls && input.urls.length !== 1) throw new ConnectorError("needs_configuration", "Supply exactly one public Discourse forum URL per discovery request");
    const base = input.urls?.[0] || process.env.DISCOURSE_BASE_URL;
    if (!base) throw new ConnectorError("needs_configuration", "Supply a public Discourse forum URL in urls or DISCOURSE_BASE_URL");
    const target = assertSafePublicHttpUrl(base);
    if (target.username || target.password) throw new ConnectorError("access_denied", "Credentials in forum URLs are not allowed");
    const origin = target.origin;
    const data = await jsonFetch<Json>(`${origin}/search.json?q=${encodeURIComponent(input.query)}&page=${page}`, context);
    return result(arr(data.topics).slice(0, limit).map((item) => candidate(sourceId, input, `${origin}/t/${item.id}`, str(item.title))), ["Search is scoped to the supplied Discourse instance."], obj(data.grouped_search_result).more_full_page_results ? String(page + 1) : undefined);
  }
  if (sourceId === "rss") {
    if (!input.urls?.length) throw new ConnectorError("needs_configuration", "Supply RSS/Atom feed URLs in urls");
    const candidates: DiscoveryCandidate[] = [];
    for (const url of input.urls.slice(0, 3)) {
      const xml = await responseText(await safeFetch(url, context));
      for (const entry of parseFeed(xml, url)) {
        const terms = input.query.toLowerCase().split(/\s+/).filter(Boolean);
        if (!terms.length || terms.some((term) => `${entry.title} ${entry.text}`.toLowerCase().includes(term))) candidates.push(candidate(sourceId, input, entry.url, entry.title, entry.text.slice(0, 500), "rss_feed"));
      }
    }
    return result(candidates.slice(0, limit), ["Feed entries and summaries are articles, not direct customer feedback."]);
  }
  return null;
}

export function parseFeed(xml: string, base: string): Array<{url: string; title: string; text: string; date?: string}> {
  if (/<!DOCTYPE|<!ENTITY/i.test(xml)) throw new ConnectorError("unsupported", "Feed DTD/entities are unsupported");
  const entries = [...xml.matchAll(/<(item|entry)\b[^>]*>([\s\S]*?)<\/\1>/gi)].slice(0, 100);
  const field = (entry: string, tag: string) => (entry.match(new RegExp(`<${tag}\\b[^>]*>([\\s\\S]*?)<\\/${tag}>`, "i"))?.[1] || "").replace(/^<!\[CDATA\[|\]\]>$/g, "").trim();
  return entries.flatMap(([, , entry]) => {
    const link = field(entry, "link") || entry.match(/<link\b[^>]*href=["']([^"']+)["']/i)?.[1] || "";
    try {
      const url = new URL(link.replace(/&amp;/g, "&"), base);
      if (!/^https?:$/.test(url.protocol) || !link) return [];
      return [{ url: url.href, title: htmlToMarkdown(field(entry, "title")), text: htmlToMarkdown(field(entry, "content:encoded") || field(entry, "content") || field(entry, "description") || field(entry, "summary")), date: field(entry, "pubDate") || field(entry, "published") || undefined }];
    } catch { return []; }
  });
}

export async function nativeExtract(sourceId: string, input: ExtractInput, context: ConnectorContext): Promise<ConnectorResult | null> {
  const url = new URL(input.url);
  if (sourceId === "hackernews") {
    const id = url.searchParams.get("id");
    if (!id || !/^\d+$/.test(id)) throw new ConnectorError("unsupported", "Use a Hacker News item URL");
    const item = await jsonFetch<Json>(`https://hacker-news.firebaseio.com/v0/item/${id}.json`, context);
    if (!item || item.deleted || item.dead) return { status: "empty", evidence: [], warnings: [] };
    const rootText = htmlToMarkdown(str(item.text));
    const items = rootText ? [evidence(sourceId, input, rootText, { externalId: id, title: str(item.title), author: str(item.by), votes: num(item.score), publishedAt: num(item.time) ? new Date(Number(item.time) * 1000).toISOString() : undefined })] : [];
    const warnings: string[] = [];
    const childIds = Array.isArray(item.kids) ? item.kids.slice(0, 15) : [];
    if (input.includeReplies !== false) {
      for (const childId of childIds) {
        if (context.signal?.aborted) { warnings.push("Reply collection stopped at the request time budget."); break; }
        try {
          const comment = await jsonFetch<Json>(`https://hacker-news.firebaseio.com/v0/item/${Number(childId)}.json`, context);
          if (!comment || comment.deleted || comment.dead || !str(comment.text)) continue;
          items.push(evidence(sourceId, input, htmlToMarkdown(str(comment.text)), { externalId: String(comment.id), url: `https://news.ycombinator.com/item?id=${comment.id}`, canonicalUrl: input.url, parentId: String(comment.parent), author: str(comment.by), publishedAt: num(comment.time) ? new Date(Number(comment.time) * 1000).toISOString() : undefined }));
        } catch { warnings.push("Some comments could not be retrieved within the request budget."); break; }
      }
      if (Number(item.descendants) > items.length - (rootText ? 1 : 0)) warnings.push("Only up to 15 top-level comments were retrieved; nested replies are not claimed complete.");
    }
    if (!rootText) warnings.push("The story has no user-authored body; its link/title/score were not converted into demand evidence.");
    return { status: items.length ? "partial" : "empty", evidence: items, warnings };
  }
  if (sourceId === "github") {
    const target = githubPublicTarget(input.url);
    const { api, issue: issueId } = target;
    const headers = await githubHeaders(context);
    const repository = await verifyPublicGitHubRepository(target, context, headers);
    const data = issueId ? obj((await githubPublicPage(`${api}/issues/${issueId}`, context, headers)).data) : repository.metadata;
    if (issueId) assertGitHubIssueIdentity(data, target);
    const items = [evidence(sourceId, input, str(issueId ? data.body : data.description), { externalId: String(data.id), title: str(issueId ? data.title : data.full_name), kind: issueId ? "discussion" : "product_description", author: str(obj(data.user).login) || undefined, publishedAt: str(data.created_at) || undefined, metadata: { publicRepositoryVerification: githubPublicVerification(repository) } })].filter((item) => item.text);
    const warnings: string[] = [];
    if (issueId && input.includeReplies !== false && Number(data.comments) > 0) {
      try {
        const currentRepository = await verifyPublicGitHubRepository(target, context, headers);
        const comments = arr((await githubPublicPage(githubCommentPage(currentRepository, 30), context, headers)).data);
        comments.forEach(comment => assertGitHubCommentIdentity(comment, target));
        for (const comment of comments) items.push(evidence(sourceId, input, str(comment.body), { externalId: String(comment.id), url: str(comment.html_url), parentId: String(data.id), author: str(obj(comment.user).login), publishedAt: str(comment.created_at), metadata: { publicRepositoryVerification: githubPublicVerification(currentRepository) } }));
        if (Number(data.comments) > comments.length) warnings.push("Only the first 30 issue comments were retrieved.");
      } catch (error) { if (error instanceof ConnectorError && error.status === "access_denied") throw error; warnings.push("Issue body retrieved; comments unavailable."); }
    }
    return { status: items.length ? warnings.length ? "partial" : "available" : "empty", evidence: items, warnings };
  }
  if (sourceId === "v2ex") {
    const id = url.pathname.match(/^\/t\/(\d+)/)?.[1];
    if (!id) throw new ConnectorError("unsupported", "Use a V2EX topic URL");
    const token = process.env.V2EX_TOKEN?.trim();
    const headers = token ? { Authorization: `Bearer ${token}` } : undefined;
    const raw = await jsonFetch<unknown>(token ? `https://www.v2ex.com/api/v2/topics/${id}` : `https://www.v2ex.com/api/topics/show.json?id=${id}`, context, headers);
    const topic = token ? obj(obj(raw).result) : arr(raw)[0];
    if (!topic) return { status: "empty", evidence: [], warnings: [] };
    const items = [evidence(sourceId, input, str(topic.content) || htmlToMarkdown(str(topic.content_rendered)), { externalId: id, title: str(topic.title), author: str(obj(topic.member).username), publishedAt: num(topic.created) ? new Date(Number(topic.created) * 1000).toISOString() : undefined })];
    const warnings: string[] = [];
    if (input.includeReplies !== false && Number(topic.replies) > 0) {
      try {
        const replies = await jsonFetch<unknown>(token ? `https://www.v2ex.com/api/v2/topics/${id}/replies?p=1` : `https://www.v2ex.com/api/replies/show.json?topic_id=${id}&page=1`, context, headers);
        for (const reply of arr(token ? obj(replies).result : replies).slice(0, 30)) items.push(evidence(sourceId, input, str(reply.content) || htmlToMarkdown(str(reply.content_rendered)), { externalId: String(reply.id), parentId: id, url: `${url.origin}/t/${id}#reply${reply.id}`, author: str(obj(reply.member).username) }));
        if (Number(topic.replies) > items.length - 1) warnings.push("Reply retrieval was bounded to one page / 30 replies.");
      } catch { warnings.push("Topic retrieved; replies unavailable."); }
    }
    const usable = items.filter((item) => item.text.trim());
    return { status: usable.length ? warnings.length ? "partial" : "available" : "empty", evidence: usable, warnings };
  }
  if (sourceId === "discourse") {
    const id = url.pathname.match(/\/t\/(?:[^/]+\/)?(\d+)/)?.[1];
    if (!id) throw new ConnectorError("unsupported", "Use a Discourse topic URL");
    const data = await jsonFetch<Json>(`${url.origin}/t/${id}.json`, context);
    const posts = arr(obj(data.post_stream).posts);
    const selected = input.includeReplies === false ? posts.slice(0, 1) : posts.slice(0, 30);
    const items = selected.map((post) => evidence(sourceId, input, htmlToMarkdown(str(post.cooked)), { externalId: String(post.id), title: str(data.title), url: `${url.origin}/t/${id}/${post.post_number}`, author: str(post.username), parentId: Number(post.post_number) > 1 ? id : undefined, publishedAt: str(post.created_at) })).filter((item) => item.text.trim());
    const partial = input.includeReplies !== false && Number(data.posts_count) > items.length;
    return { status: items.length ? partial ? "partial" : "available" : "empty", evidence: items, warnings: partial ? ["Only posts returned in the first bounded topic response were retrieved."] : [] };
  }
  if (sourceId === "youtube") {
    const key = process.env.YOUTUBE_API_KEY?.trim();
    if (!key) throw new ConnectorError("needs_configuration", "YOUTUBE_API_KEY required");
    const id = url.hostname === "youtu.be" ? url.pathname.split("/")[1] : url.searchParams.get("v") || url.pathname.match(/\/(?:shorts|embed)\/([^/]+)/)?.[1];
    if (!id || !/^[\w-]{11}$/.test(id)) throw new ConnectorError("unsupported", "Use a YouTube video URL");
    const data = await jsonFetch<Json>(`https://www.googleapis.com/youtube/v3/videos?part=snippet&id=${id}&key=${encodeURIComponent(key)}`, context);
    const snippet = obj(arr(data.items)[0]?.snippet);
    const items = str(snippet.description) ? [evidence(sourceId, input, str(snippet.description), { externalId: id, title: str(snippet.title), kind: "product_description", author: str(snippet.channelTitle), publishedAt: str(snippet.publishedAt) })] : [];
    const warnings = ["Video descriptions are publisher content, not user feedback. No transcript was retrieved."];
    if (input.includeReplies !== false) {
      try {
        const threads = await jsonFetch<Json>(`https://www.googleapis.com/youtube/v3/commentThreads?part=snippet,replies&videoId=${id}&maxResults=30&textFormat=plainText&key=${encodeURIComponent(key)}`, context);
        for (const thread of arr(threads.items)) {
          const top = obj(obj(thread.snippet).topLevelComment);
          for (const comment of [top, ...arr(obj(thread.replies).comments)]) {
            const s = obj(comment.snippet);
            if (str(s.textDisplay)) items.push(evidence(sourceId, input, str(s.textDisplay), { externalId: str(comment.id), url: `https://www.youtube.com/watch?v=${id}&lc=${str(comment.id)}`, parentId: str(s.parentId) || id, author: str(s.authorDisplayName), publishedAt: str(s.publishedAt), votes: num(s.likeCount) }));
          }
        }
        warnings.push("Comments are bounded to one page; embedded replies may be incomplete.");
      } catch (error) { warnings.push(error instanceof ConnectorError ? `Comments unavailable: ${error.status}` : "Comments unavailable or disabled."); }
    }
    return { status: items.length ? "partial" : "empty", evidence: items, warnings };
  }
  return null;
}
