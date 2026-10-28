import { withCredentialUser } from "@/lib/credential-context";
import { searchWeb } from "@/lib/discovery/web-search-provider";
import { fetchSiteAdapterPayload } from "@/lib/discovery/site-adapters";
import type { SiteAdapterImport } from "@/lib/discovery/site-adapters/types";
import { withAdapterSignal } from "@/lib/discovery/site-adapters/request-context";
import { extractFromHtml } from "@/lib/discovery/html-extract";
import { extractWithPython } from "@/lib/discovery/python-extract";
import { looksBlocked } from "@/lib/discovery/site-adapters/scrape-fallback";
import { isZhihuOpenApiConfigured, searchZhihuOpenApi } from "@/lib/discovery/zhihu-openapi";
import type { ConnectorContext, ConnectorResult, EvidenceInput, SourceStatus } from "../types";
import { matchesRequestedResource, sourceAcceptsUrl, sourceCatalog } from "./catalog";
import { nativeDiscover, nativeExtract, type DiscoverInput, type ExtractInput } from "./native";
import { ConnectorError, failure, responseText, safeFetch } from "./transport";
import { contentLanguage } from "./language";
import { zhihuOfficialMaterials } from "./zhihu-official";

export { sourceCatalog } from "./catalog";
export type { ConnectorContext, ConnectorResult, SourceDefinition, SourceStatus } from "../types";

const legacyStructured = new Set(["stackoverflow", "reddit", "producthunt", "appstore", "googleplay", "hackernews", "zhihu"]);
const reviewKinds = new Set(["appstore_review", "googleplay_review"]);
const discussionKinds = new Set(["stackoverflow_question", "stackoverflow_answer", "reddit_post", "reddit_comment", "hackernews_story", "hackernews_comment", "producthunt_comment", "zhihu_answer"]);

/** Preserve provenance while conservatively downgrading HTML/metadata to non-feedback. */
export function normalizeLegacyPayload(payload: SiteAdapterImport, input: ExtractInput): EvidenceInput[] {
  return payload.comments.filter((c) => c.content.trim()).map((comment) => {
    const kind = String(comment.metadata.kind || "");
    const structured = reviewKinds.has(kind) || discussionKinds.has(kind);
    const product = kind === "producthunt_post" || kind === "googleplay_app_meta" || /^(g2|capterra|chromestore)_/.test(kind);
    const canonicalUrl = payload.canonicalUrl;
    const rating = reviewKinds.has(kind) ? comment.rating : undefined;
    const rawVotes = comment.metadata.votes ?? comment.metadata.score ?? (discussionKinds.has(kind) || kind === "producthunt_post" ? comment.rating : undefined);
    const externalId = comment.metadata.comment_id ?? comment.metadata.answer_id ?? comment.metadata.review_id ?? comment.metadata.resource_id ?? comment.metadata.story_id ?? comment.metadata.post_id;
    const language = contentLanguage(comment.content, String(comment.metadata.lang || input.language));
    return {
      sourceId: payload.site, url: comment.url || canonicalUrl, canonicalUrl,
      externalId: externalId == null ? undefined : String(externalId), title: payload.title,
      text: comment.content, kind: reviewKinds.has(kind) ? "review" : discussionKinds.has(kind) ? "discussion" : product ? "product_description" : "search_snippet",
      author: comment.author, publishedAt: comment.publishedAt?.toISOString() || null,
      retrievedAt: new Date().toISOString(), language: language.language,
      market: String(comment.metadata.country || input.region || "") || undefined,
      method: String(comment.metadata.via || "legacy_native_adapter"), completeness: structured ? "partial" : "snippet",
      parentId: comment.metadata.parent_id == null ? undefined : String(comment.metadata.parent_id),
      rating, votes: typeof rawVotes === "number" ? rawVotes : undefined,
      metadata: { ...comment.metadata, adapterKind: kind, languageVerified: language.verified, languageDetection: language.method, marketVerified: ["appstore", "googleplay"].includes(payload.site) && Boolean(comment.metadata.country) },
    };
  });
}

function validateContext(context: ConnectorContext) {
  if (!context.userId) throw new ConnectorError("access_denied", "An owning user is required");
  context.signal?.throwIfAborted();
}

export async function getSourceReadiness(context: ConnectorContext): Promise<SourceStatus[]> {
  validateContext(context);
  let browserReady = false;
  if (process.env.BROWSER_SIDECAR_URL && process.env.BROWSER_SIDECAR_TOKEN) {
    try {
      const endpoint = localSidecarUrl("/health");
      const res = await fetch(endpoint, { headers: { Authorization: `Bearer ${process.env.BROWSER_SIDECAR_TOKEN}` }, signal: AbortSignal.timeout(2000) });
      browserReady = res.ok && Boolean((await res.json()).ok);
    } catch { /* Readiness is explicit; do not claim reachability. */ }
  }
  return sourceCatalog().map((source) => {
    const base: SourceStatus = { sourceId: source.id, status: "available", discovery: "available", detail: "available", replies: "unsupported", verified: false, checkedAt: new Date().toISOString(), message: "Connector implemented; live source access has not been verified in this run." };
    if (source.replies && source.replies !== "unsupported") base.replies = "unverified";
    if (source.id === "zhihu" && isZhihuOpenApiConfigured()) return { ...base, status: "partial", discovery: "unverified", detail: "partial", replies: "unverified", message: "Official Zhihu search is configured and can return original content with its own URL. Credential validity still needs a real request; partial API content does not require the browser sidecar. Exact-page completion and identifiable replies remain separate, unverified capabilities." };
    if (source.id === "youtube" && !process.env.YOUTUBE_API_KEY) return { ...base, status: "needs_configuration", discovery: "needs_configuration", detail: "needs_configuration", replies: "needs_configuration", message: "Configure YOUTUBE_API_KEY for native discovery and comments." };
    if (source.id === "rss") return { ...base, status: "partial", discovery: "needs_configuration", message: "Supply actual public feed URLs in the discovery task's urls field; that input satisfies this configuration requirement. Feed entries are articles, not comments." };
    if (source.id === "discourse") return { ...base, status: "partial", discovery: process.env.DISCOURSE_BASE_URL?.trim() ? "unverified" : "needs_configuration", message: process.env.DISCOURSE_BASE_URL?.trim() ? "A default forum is configured but has not been tested. A task can explicitly scope discovery to its supplied public forum URL." : "Supply one actual public forum URL in the discovery task's urls field, or configure DISCOURSE_BASE_URL. A supplied URL satisfies this configuration requirement, not permission/login restrictions." };
    if (source.auth === "approval") return { ...base, status: "partial", detail: "unverified", replies: "unverified", message: "Access qualification has not been verified. Public discovery or a successful browser login does not establish Reddit Data API permission. Restricted responses remain failures; import user-provided material when necessary." };
    if (source.auth === "browser") return { ...base, status: "partial", detail: "unverified", message: browserReady ? "Local browser service reachable. Public-page access and login/session validity still require verification; login is not proof of platform API permission." : "Public HTML extraction can be attempted without login. The optional local browser fallback is not configured/reachable; no session has been verified." };
    if (["g2", "capterra", "chromestore", "indiehackers"].includes(source.id)) return { ...base, status: "partial", detail: "partial", message: "Public HTML only in this connector. Descriptions/snippets are not claimed as user reviews." };
    return base;
  });
}

export async function discoverSource(sourceId: string, input: DiscoverInput, context: ConnectorContext): Promise<ConnectorResult> {
  return withCredentialUser(context.userId, async () => {
    try {
      validateContext(context);
      const source = sourceCatalog().find((s) => s.id === sourceId);
      if (!source) return { status: "unsupported", warnings: [], error: "Unknown source" };
      if (sourceId === "zhihu" && isZhihuOpenApiConfigured()) {
        const { items, hasMore } = await searchZhihuOpenApi(input.query, Math.min(input.limit || 10, 10), { signal: context.signal });
        const result = zhihuOfficialMaterials(items, input);
        return { status: result.evidence.length ? "partial" : result.candidates.length ? "available" : "empty", ...result, warnings: [...result.warnings, ...(hasMore ? ["The API reported more search content but supplied no supported continuation cursor; remaining coverage is unknown."] : [])] };
      }
      const native = await nativeDiscover(sourceId, input, context);
      if (native) return native;
      if (!input.query.trim()) return { status: "empty", candidates: [], warnings: [] };
      const search = await searchWeb([input.query], Math.max(1, Math.min(input.limit || 10, 30)), { signal: context.signal, language: input.language, region: input.region, includeDomains: source.domains });
      context.signal?.throwIfAborted();
      const candidates = search.sources.filter((hit) => sourceAcceptsUrl(sourceId, hit.url)).map((hit) => ({ sourceId, url: hit.url, title: hit.title, snippet: hit.snippet || undefined, language: input.language, region: input.region, discoveryMethod: `site_search:${search.provider}` }));
      return { status: candidates.length ? "available" : "empty", candidates, warnings: ["Discovery uses site-restricted web search, not the platform's native search API. Snippets are not extracted comments."] };
    } catch (error) { return failure(error); }
  });
}

function localSidecarUrl(path: string): string {
  const base = new URL(process.env.BROWSER_SIDECAR_URL || "http://127.0.0.1:8765");
  if (!["127.0.0.1", "localhost", "[::1]"].includes(base.hostname) || base.protocol !== "http:") throw new ConnectorError("needs_configuration", "Browser sidecar must use a local HTTP loopback URL");
  return new URL(path, base).href;
}

async function publicPage(sourceId: string, input: ExtractInput, context: ConnectorContext): Promise<ConnectorResult> {
  let html = "";
  let actualUrl = input.url;
  let method = "public_html";
  let directError: unknown;
  try {
    const res = await safeFetch(input.url, context);
    html = await responseText(res);
    actualUrl = res.url || input.url;
    if (looksBlocked(html, res.status) || /扫码登录|登录后查看|安全验证|请完成验证/.test(html.slice(0, 15000))) throw new ConnectorError("blocked", "Public page returned a login or verification gate");
  } catch (error) { directError = error; }
  if (directError && process.env.BROWSER_SIDECAR_URL && process.env.BROWSER_SIDECAR_TOKEN) {
    const res = await fetch(localSidecarUrl("/fetch"), {
      method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${process.env.BROWSER_SIDECAR_TOKEN}` },
      body: JSON.stringify({ sourceId, userId: context.userId, url: input.url, waitMs: 1500 }),
      signal: context.signal ? AbortSignal.any([context.signal, AbortSignal.timeout(45_000)]) : AbortSignal.timeout(45_000),
    });
    const data = await res.json() as { ok?: boolean; url?: string; html?: string; status?: number; error?: string };
    if (!res.ok || !data.ok) throw new ConnectorError(res.status === 401 ? "needs_configuration" : "blocked", "Local browser could not retrieve this source; check login and access restrictions");
    html = data.html || ""; actualUrl = data.url || input.url; method = "local_browser_profile";
    if (looksBlocked(html, data.status || 200) || /扫码登录|登录后查看|安全验证|请完成验证/.test(html.slice(0, 15000))) throw new ConnectorError("needs_login", "Browser page remains behind login/verification");
  } else if (directError) throw directError;
  if (!matchesRequestedResource(sourceId, input.url, actualUrl)) throw new ConnectorError("blocked", "Page did not resolve to the requested source/content identity; no replacement content was imported");
  const usePython = process.env.WEB_SCRAPE_PROVIDER?.trim().toLowerCase() === "python";
  const extracted = usePython ? await extractWithPython(html, context.signal) : extractFromHtml(html);
  if (usePython) method += ":python:document-extract-v1";
  if (extracted.content.length < 80) return { status: "empty", warnings: ["The page contained no usable public text; comments were not inferred."], evidence: [] };
  const product = ["g2", "capterra", "chromestore"].includes(sourceId);
  const language = contentLanguage(extracted.content, input.language);
  return { status: "partial", evidence: [{ sourceId, url: actualUrl, canonicalUrl: actualUrl, title: extracted.title, text: extracted.content.slice(0, 16000), kind: product ? "product_description" : "article", retrievedAt: new Date().toISOString(), language: language.language, market: input.region, method, completeness: "partial", metadata: { requestedUrl: input.url, languageVerified: language.verified, languageDetection: language.method, marketVerified: false, includesVerifiedReplies: false } }], warnings: ["Public page text only. No structured comment/review completeness; language detection is heuristic and geography is unverified."] };
}

export async function extractSource(sourceId: string, input: ExtractInput, context: ConnectorContext): Promise<ConnectorResult> {
  return withCredentialUser(context.userId, async () => {
    try {
      validateContext(context);
      if (!sourceAcceptsUrl(sourceId, input.url)) return { status: "unsupported", warnings: [], error: "URL does not belong to the requested source" };
      const native = await nativeExtract(sourceId, input, context);
      if (native) return native;
      if (legacyStructured.has(sourceId)) {
        let payload: SiteAdapterImport | null;
        try { payload = await withAdapterSignal(context.signal, () => fetchSiteAdapterPayload(input.url)); }
        catch (error) {
          if (sourceId === "zhihu" && process.env.BROWSER_SIDECAR_URL && process.env.BROWSER_SIDECAR_TOKEN) return await publicPage(sourceId, input, context);
          throw error;
        }
        context.signal?.throwIfAborted();
        if (payload) {
          let items = normalizeLegacyPayload(payload, input);
          if (input.includeReplies === false) items = items.filter((item) => !/comment|answer/.test(String(item.metadata?.adapterKind))).slice(0, 1);
          return { status: items.length ? "partial" : "empty", evidence: items, warnings: ["Legacy adapter returns a bounded subset; full reply/thread coverage is not guaranteed. Snippets and descriptions are not user feedback."] };
        }
      }
      return await publicPage(sourceId, input, context);
    } catch (error) { return failure(error); }
  });
}
