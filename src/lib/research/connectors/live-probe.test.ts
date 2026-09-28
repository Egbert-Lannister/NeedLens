/** Opt-in network probe: RESEARCH_SOURCE_PROBE=1; no secret/raw-content output. */
import { afterAll, beforeAll, describe, it, expect } from "vitest";
import { loadEnvConfig } from "@next/env";
import { writeFile, mkdir } from "node:fs/promises";
import { resolve } from "node:path";
import { discoverSource, extractSource, sourceCatalog, getSourceReadiness } from "./index";
import type { SourceStatus } from "../types";
import { probeSafeUrl, summarizeReplies } from "./probe-summary";
import { isZhihuOpenApiConfigured } from "@/lib/discovery/zhihu-openapi";
import { resolveCredentials, resolveGithubToken, resolveTavilyApiKey } from "@/lib/user-credentials";

const enabled = process.env.RESEARCH_SOURCE_PROBE === "1";
if (enabled) loadEnvConfig(process.cwd());
const chosen = new Set((process.env.RESEARCH_PROBE_SOURCES || "").split(",").filter(Boolean));
const sources = sourceCatalog().filter((source) => !chosen.size || chosen.has(source.id));
const report: Array<Record<string, unknown>> = [];
let readiness: SourceStatus[] = [];
let keyPresence: Record<string, boolean | string> = {};

describe.skipIf(!enabled)("live research connector probe (bounded, user-triggered)", () => {
  beforeAll(async () => {
    const userId = process.env.RESEARCH_PROBE_USER_ID || "source-probe";
    readiness = await getSourceReadiness({ userId });
    const credentials = await resolveCredentials(userId);
    keyPresence = {
      github: Boolean(resolveGithubToken(credentials)), youtube: Boolean(process.env.YOUTUBE_API_KEY),
      stackoverflow: Boolean(process.env.STACKEXCHANGE_KEY), v2ex: Boolean(process.env.V2EX_TOKEN),
      zhihu: isZhihuOpenApiConfigured(),
      producthunt: Boolean(process.env.PRODUCTHUNT_TOKEN || process.env.PRODUCTHUNT_API_TOKEN || process.env.PRODUCT_HUNT_TOKEN),
      reddit: "Native Data API credential/qualification flow not implemented; public JSON is best effort only.",
      searchTavily: Boolean(resolveTavilyApiKey(credentials)),
      browserSidecarConfigured: Boolean(process.env.BROWSER_SIDECAR_URL && process.env.BROWSER_SIDECAR_TOKEN),
    };
  });
  for (const source of sources) it.concurrent(source.id, async () => {
    const started = Date.now();
    const context = { userId: process.env.RESEARCH_PROBE_USER_ID || "source-probe", signal: AbortSignal.timeout(40_000) };
    const chinese = ["zhihu", "xiaohongshu", "v2ex", "bilibili", "weibo", "douban", "tieba", "juejin", "csdn", "wechat"].includes(source.id);
    const language = chinese ? "zh" : "en";
    const query = source.id === "rss" ? "" : chinese ? "笔记软件" : "Notion";
    const urls = source.id === "rss" ? [process.env.RESEARCH_PROBE_RSS_URL || "https://hnrss.org/newest"] : source.id === "discourse" ? [process.env.DISCOURSE_BASE_URL || "https://meta.discourse.org"] : undefined;
    const discovery = await discoverSource(source.id, { query, language, limit: 2, urls }, context);
    const first = discovery.candidates?.[0];
    const detail = first && !context.signal.aborted ? await extractSource(source.id, { url: first.url, language, includeReplies: true }, context) : undefined;
    const kinds = [...new Set(detail?.evidence?.map((item) => item.kind) || [])];
    const replies = summarizeReplies(source, detail);
    const row = {
      sourceId: source.id, checkedAt: new Date(started).toISOString(), query, language,
      discoveryInputUrls: urls?.map(probeSafeUrl), candidateUrl: probeSafeUrl(first?.url),
      credentialPolicy: source.auth, credentialPresent: keyPresence[source.id] ?? (source.auth === "browser" ? keyPresence.browserSidecarConfigured : "not_required"), readiness: readiness.find((status) => status.sourceId === source.id),
      discoverMethod: [...new Set(discovery.candidates?.map((item) => item.discoveryMethod) || [])],
      declaredDiscovery: source.discover, discovery: discovery.status,
      detail: detail?.status || "not_attempted", detailMethods: [...new Set(detail?.evidence?.map((item) => item.method) || [])],
      replies: replies.status, replyEvidenceCount: replies.replyEvidenceCount, repliesVerified: replies.verified,
      candidates: discovery.candidates?.length || 0, evidence: detail?.evidence?.length || 0,
      evidenceKinds: kinds, warnings: [...discovery.warnings, ...(detail?.warnings || [])],
      reason: discovery.error || detail?.error || (!first ? "No discovered candidate; detail was not attempted." : undefined),
      durationMs: Date.now() - started,
    };
    report.push(row);
    console.log("SOURCE_PROBE", JSON.stringify(row));
    expect(discovery.status).toBeTruthy(); // Restricted access is an observation, not a test failure.
    if (detail?.evidence?.length) expect(detail.evidence.every((item) => item.sourceId === source.id && item.url && item.text && item.method)).toBe(true);
  }, 90_000);
  afterAll(async () => {
    const payload = { schemaVersion: 2, checkedAt: new Date().toISOString(), searchBackend: process.env.WEB_SEARCH_PROVIDER || "auto", searchApiKeyPresent: keyPresence.searchTavily, browserSidecarConfigured: keyPresence.browserSidecarConfigured, note: "One bounded discovery and at most one candidate extraction per source. This is not a whole-platform availability claim. Readiness/key presence is configuration inspection, not validated credentials/login. A discussion body alone never verifies replies. Unattempted/unverified operations do not pass. Sensitive share-link tokens are omitted from recorded URLs. RSS uses an empty query to probe feed parsing rather than keyword relevance.", sources: report.sort((a, b) => String(a.sourceId).localeCompare(String(b.sourceId))) };
    const directory = resolve(process.cwd(), "docs", "source-probes");
    await mkdir(directory, { recursive: true });
    const tag = process.env.RESEARCH_PROBE_TAG?.replace(/[^a-z0-9_-]/gi, "") || "latest";
    await writeFile(resolve(directory, `${tag}.json`), JSON.stringify(payload, null, 2) + "\n", "utf8");
    console.log("SOURCE_PROBE_REPORT_SAVED", `docs/source-probes/${tag}.json`);
  });
});
