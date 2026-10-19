import { withCredentialUser } from "@/lib/credential-context";
import { discoverSource, extractSource, getSourceReadiness } from "../connectors";
import { sourceAcceptsUrl, matchesRequestedResource, sourceCatalog } from "../connectors/catalog";
import { ConnectorError, failure, jsonFetch } from "../connectors/transport";
import type { ConnectorContext, EvidenceInput } from "../types";
import type { DeepInput, DeepCheckpoint, DeepCollectionResult, DeepSourceStatus } from "./types";
import { checkpoint, obj, str, UNKNOWN } from "./common";
import { github, hackernews, stackexchange, v2ex } from "./public-discussions";
import { isZhihuOpenApiConfigured } from "@/lib/discovery/zhihu-openapi";
import { appstore, googleplay, reddit, redditCredentials } from "./stores-reddit";

export type { DeepInput, DeepCheckpoint, DeepCoverage, DeepCollectionResult, DeepSourceStatus, SourceChange } from "./types";
export const DEEP_SOURCE_IDS = ["zhihu", "xiaohongshu", "reddit", "appstore", "googleplay", "github", "v2ex", "stackoverflow", "hackernews"] as const;
/** v3 declarations do not alter the retained v1/v2 adapter registry. */
export function deepSourceCatalog() {
  return sourceCatalog().map(source => {
    if (!(DEEP_SOURCE_IDS as readonly string[]).includes(source.id)) return source;
    const limitations: Record<string, string[]> = {
      github: ["Body and REST issue comments are paginated; PR review threads are a different capability. Search API windows and quotas remain platform-limited."],
      stackoverflow: ["Question/answer/comment pages use native APIs and real parent IDs. Deleted/private posts are unavailable; provider backoff must be respected."],
      hackernews: ["Algolia discovery and Firebase reply-tree batches. Deleted/dead bodies are not recovered; a story title/link is not user feedback."],
      v2ex: ["Site-restricted search; public/v2 API topic replies. Reply mentions are not guessed parent-child links."],
      appstore: ["Public storefront review RSS only; follows actual JSON/Atom next links. Empty feed is unknown, not proof of no reviews; this is not owner App Store Connect data."],
      googleplay: ["Public competitor scraper pages preserve the actual token, language and storefront. Developer replies are separate from user reviews; this is not Android Publisher owner data."],
      reddit: ["OAuth detail/comments require declared approved Data API access and a successful API probe. Without it only site-search discovery is attempted; browser cookies are not API authorization."],
      zhihu: ["Official search preserves ContentText under each returned original URL, labeled partial; it does not replace another target's extraction. Full-page/reply collection uses exact-URL visible DOM with manual login. Stable comment IDs required; no private API signatures or challenge bypass."],
      xiaohongshu: ["Site search plus original-note visible DOM batches using manual login. Missing share parameters never select another note; end of scrolling is not proof of complete comments."],
    };
    return { ...source, replies: ["zhihu", "xiaohongshu", "googleplay", "reddit"].includes(source.id) ? "partial" as const : "native" as const, extractKinds: ["zhihu", "xiaohongshu"].includes(source.id) ? ["article", "discussion", "user_statement"] as typeof source.extractKinds : source.extractKinds, limitations: limitations[source.id] };
  });
}

export function sidecarUrl(path: string): URL {
  const token = process.env.BROWSER_SIDECAR_TOKEN;
  if (!process.env.BROWSER_SIDECAR_URL || !token || token.length < 24) throw new ConnectorError("needs_configuration", "Configure the local browser sidecar and a matching token of at least 24 characters");
  const base = new URL(process.env.BROWSER_SIDECAR_URL);
  if (base.protocol !== "http:" || !["127.0.0.1", "localhost", "[::1]"].includes(base.hostname) || base.username || base.password) throw new ConnectorError("needs_configuration", "Browser sidecar must be an authenticated HTTP loopback service");
  return new URL(path, base);
}
async function browser(sourceId: string, input: DeepInput, context: ConnectorContext, cp: DeepCheckpoint): Promise<DeepCollectionResult> {
  const url = sidecarUrl("/collect");
  const response = await fetch(url, { method: "POST", headers: { Authorization: `Bearer ${process.env.BROWSER_SIDECAR_TOKEN}`, "Content-Type": "application/json" }, body: JSON.stringify({ userId: context.userId, sourceId, url: input.url, kind: input.kind, cursor: cp.next ? JSON.parse(cp.next) : undefined }), signal: context.signal ? AbortSignal.any([context.signal, AbortSignal.timeout(40_000)]) : AbortSignal.timeout(40_000) });
  const data = obj(await response.json());
  if (!response.ok || !data.ok) throw new ConnectorError(response.status === 401 ? "needs_configuration" : "blocked", "Browser source operation failed; check manual login and access status");
  if (data.url && !matchesRequestedResource(sourceId, input.url!, str(data.url))) throw new ConnectorError("blocked", "Browser returned a different requested content identity");
  const items = (Array.isArray(data.evidence) ? data.evidence : []) as EvidenceInput[];
  const safe = items.filter(item => item.sourceId === sourceId && item.text && typeof item.text === "string" && sourceAcceptsUrl(sourceId, item.url)).map(item => ({ ...item, language: item.language || input.language, market: input.region, metadata: { ...item.metadata, marketVerified: false, languageVerified: false, requiresPrivateAuthorization: true, accessScope: "local_session_public_visibility_unverified" } }));
  const coverage = obj(data.coverage);
  return { status: ["partial", "empty", "blocked", "needs_login", "access_denied"].includes(str(data.status)) ? data.status as DeepCollectionResult["status"] : "partial", evidence: safe, continuation: data.continuation ? { ...cp, phase: "replies", next: JSON.stringify(data.continuation) } : undefined, coverage: { body: ["complete", "partial", "unavailable", "unknown"].includes(str(coverage.body)) ? coverage.body as DeepCollectionResult["coverage"]["body"] : "unknown", replies: ["none_confirmed", "unavailable", "partial", "complete_for_requested_scope", "unknown"].includes(str(coverage.replies)) ? coverage.replies as DeepCollectionResult["coverage"]["replies"] : "unknown", scope: str(coverage.scope) || "Visible browser content only", reason: str(coverage.reason) || undefined }, warnings: ["Only visible DOM content with stable identifiers is imported. Hidden API state, login barriers and verification challenges are not bypassed."] };
}

/** One page or bounded batch. Durable checkpoint commit belongs to the leased controller. */
export async function collectDeepPage(sourceId: string, input: DeepInput, context: ConnectorContext, previous?: unknown): Promise<DeepCollectionResult> {
  return withCredentialUser(context.userId, async () => {
    try {
      if (!context.userId) throw new ConnectorError("access_denied", "Project owner context is required");
      context.signal?.throwIfAborted();
      if (input.kind !== "discover" && (!input.url || !sourceAcceptsUrl(sourceId, input.url))) throw new ConnectorError("unsupported", "A matching source URL is required");
      const cp = checkpoint(sourceId, input, context.userId, previous);
      if (sourceId === "github") return await github(input, context, cp);
      if (sourceId === "stackoverflow") return await stackexchange(input, context, cp);
      if (sourceId === "hackernews") return await hackernews(input, context, cp);
      if (sourceId === "reddit") {
        if (input.kind === "discover") {
          try { redditCredentials(); } catch {
            const result = await discoverSource(sourceId, { query: input.query || "", language: input.language, region: input.region, limit: 30, cursor: cp.next }, context);
            const { nextCursor, ...visible } = result;
            const seen = cp.seen || []; const next = nextCursor && nextCursor !== cp.next && !seen.includes(nextCursor) ? nextCursor : undefined;
            return { ...visible, continuation: next ? { ...cp, next, seen: [...seen, ...(cp.next ? [cp.next] : [])] } : undefined, coverage: { body: "unknown", replies: "unavailable", scope: "Site-restricted web discovery only; Reddit API access is not verified" }, warnings: [...result.warnings, "Search results do not grant permission to read Reddit comments. Configure approved API access or import authorized material.", ...(nextCursor && !next ? ["Provider discovery cursor repeated; remaining coverage is unknown."] : [])] };
          }
        }
        return await reddit(input, context, cp);
      }
      if (input.kind === "discover") {
        const result = await discoverSource(sourceId, { query: input.query || "", language: input.language, region: input.region, urls: input.urls, limit: 30, cursor: cp.next }, context);
        const { nextCursor, ...visible } = result;
        const seen = cp.seen || []; const next = nextCursor && nextCursor !== cp.next && !seen.includes(nextCursor) ? nextCursor : undefined;
        const officialBodies = sourceId === "zhihu" && result.evidence?.some(item => item.method === "zhihu_openapi_search_content");
        return { ...visible, continuation: next ? { ...cp, next, seen: [...seen, ...(cp.next ? [cp.next] : [])] } : undefined, coverage: { body: officialBodies ? "partial" : "unknown", replies: "unknown", scope: officialBodies ? "Official search returned partial original content under its own source identity; browser completion and identifiable replies remain separate" : result.candidates?.some(candidate => candidate.discoveryMethod.startsWith("site_search")) ? "One site-search result window; no native paging cursor available" : "Connector discovery result window; unexposed pages are not claimed complete" }, warnings: [...visible.warnings, ...(nextCursor && !next ? ["Provider discovery cursor repeated; remaining coverage is unknown."] : [])] };
      }
      if (sourceId === "v2ex") return await v2ex(input, context, cp);
      if (sourceId === "appstore") return await appstore(input, context, cp);
      if (sourceId === "googleplay") return await googleplay(input, context, cp);
      if (["zhihu", "xiaohongshu"].includes(sourceId)) return await browser(sourceId, input, context, cp);
      const result = await extractSource(sourceId, { url: input.url!, language: input.language, region: input.region, includeReplies: true }, context);
      const visible = { ...result }; delete visible.nextCursor;
      return { ...visible, coverage: { body: result.evidence?.length ? "partial" : "unknown", replies: result.evidence?.some(item => item.parentId || item.kind === "review") ? "partial" : "unknown", scope: "Existing bounded connector; deep traversal is not implemented for this source" } };
    } catch (error) { return { ...failure(error), coverage: { ...UNKNOWN, body: "unavailable", replies: "unavailable", reason: "Access or collection failure is not evidence that demand or comments are absent" } }; }
  });
}

/** Configuration, service, session and API access are independent facts. */
export async function getDeepSourceReadiness(context: ConnectorContext): Promise<DeepSourceStatus[]> {
  const baseline = await getSourceReadiness(context);
  return Promise.all(baseline.map(async original => {
    const source: DeepSourceStatus = { ...original, service: "not_required", session: "not_required", qualification: "not_required", target: "unverified" };
    if (source.sourceId === "reddit") {
      try {
        await jsonFetch("https://oauth.reddit.com/r/redditdev/about?raw_json=1", context, redditCredentials());
        return { ...source, status: "available", discovery: "available", detail: "available", replies: "unverified", qualification: "verified", verified: true, message: "Operator declared approved API access and an authenticated read probe succeeded. Individual target/comment access remains unverified." };
      } catch (error) {
        const result = failure(error);
        return { ...source, status: "partial", discovery: "available", detail: result.status, replies: result.status, qualification: process.env.REDDIT_API_ACCESS_APPROVED === "true" ? "unverified" : "needs_configuration", verified: false, message: (result.error || "Reddit API access is not verified") + ". Site-restricted search may discover public links, but cannot verify comment access." };
      }
    }
    if (!["zhihu", "xiaohongshu"].includes(source.sourceId)) return source;
    try {
      const url = sidecarUrl("/session/status"); url.searchParams.set("sourceId", source.sourceId); url.searchParams.set("userId", context.userId);
      const response = await fetch(url, { headers: { Authorization: `Bearer ${process.env.BROWSER_SIDECAR_TOKEN}` }, signal: context.signal ? AbortSignal.any([context.signal, AbortSignal.timeout(30_000)]) : AbortSignal.timeout(30_000), cache: "no-store" });
      const data = obj(await response.json());
      if (!response.ok) throw new ConnectorError("needs_configuration", "Local browser session check failed");
      const verified = data.session === "authenticated";
      const status = data.status === "needs_login" ? "needs_login" : data.status === "blocked" ? "blocked" : verified ? "available" : "unverified";
      const officialZhihu = source.sourceId === "zhihu" && isZhihuOpenApiConfigured();
      return { ...source, status: "partial", detail: officialZhihu ? "partial" : status, replies: status, service: "reachable", session: verified ? "authenticated" : status === "needs_login" ? "needs_login" : "unverified", qualification: "unverified", verified: false, message: (officialZhihu ? "Official search is configured for partial original content independently of this browser session; API validity remains unverified by this check. " : "") + str(data.message) + " Discovery remains separate from authenticated page completion; browser login does not grant API rights." };
    } catch {
      const officialZhihu = source.sourceId === "zhihu" && isZhihuOpenApiConfigured();
      return { ...source, status: "partial", detail: officialZhihu ? "partial" : "needs_configuration", replies: "needs_configuration", service: "unavailable", session: "unverified", qualification: "unverified", verified: false, message: officialZhihu ? "Official Zhihu search is configured and may return partial original content without the browser. API access has not been tested by this readiness check. Exact-page completion and replies still need the local browser; no session was verified." : "Deep visible-page collection requires the local browser sidecar. Discovery can still use authorized search; no login was verified." };
    }
  }));
}
