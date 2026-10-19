/** Opt-in public integration observations, NOT research-quality acceptance. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadEnvConfig } from "@next/env";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { collectDeepPage, getDeepSourceReadiness, DEEP_SOURCE_IDS, type DeepSourceStatus } from "./index";
import { probeSafeUrl } from "../connectors/probe-summary";

const enabled = process.env.RESEARCH_DEEP_SOURCE_PROBE === "1";
if (enabled) loadEnvConfig(process.cwd());
const chosen = new Set((process.env.RESEARCH_PROBE_SOURCES || "").split(",").filter(Boolean));
const rows: Array<Record<string, unknown>> = [];
let readiness: DeepSourceStatus[] = [];
const fixtures: Record<string, string> = {
  github: "https://github.com/microsoft/TypeScript/issues/9998",
  stackoverflow: "https://stackoverflow.com/questions/2307283/what-does-olog-n-mean-exactly",
  hackernews: "https://news.ycombinator.com/item?id=43378239",
  v2ex: "https://www.v2ex.com/t/1106847",
  appstore: "https://apps.apple.com/us/app/notion-notes-tasks-ai/id1232780281",
  googleplay: "https://play.google.com/store/apps/details?id=notion.id",
};
const owner = process.env.RESEARCH_PROBE_USER_ID || "source-probe";
describe.skipIf(!enabled)("live v0.7 source depth observations", () => {
  beforeAll(async () => { readiness = await getDeepSourceReadiness({ userId: owner }); }, 90_000);
  for (const source of DEEP_SOURCE_IDS.filter(id => !chosen.size || chosen.has(id))) it.concurrent(source, async () => {
    const started = Date.now(); const language = ["zhihu", "xiaohongshu", "v2ex"].includes(source) ? "zh" : "en";
    const context = { userId: owner, signal: AbortSignal.timeout(90_000) };
    const input = { kind: "discover" as const, query: language === "zh" ? "笔记软件" : "Notion", language };
    const discover = await collectDeepPage(source, input, context);
    const discoverNext = discover.continuation ? await collectDeepPage(source, input, context, discover.continuation) : null;
    const candidate = discover.candidates?.find(item => source === "zhihu" ? /\/(?:question|answer|p)\/\d+/.test(item.url) : source === "xiaohongshu" ? /\/(?:explore|discovery\/item)\/[a-f0-9]{24}/.test(item.url) || item.url.includes("xhslink.com/") : source === "reddit" ? item.url.includes("/comments/") : true);
    const url = fixtures[source] || candidate?.url;
    const pages: Array<Record<string, unknown>> = []; let cursor: unknown; const bodyIds = new Set<string>(); const replyIds = new Set<string>();
    if (url) for (let page = 0; page < 4 && !context.signal.aborted; page++) {
      const result = await collectDeepPage(source, { kind: "extract", url, language, region: ["appstore", "googleplay"].includes(source) ? "us" : undefined }, context, cursor);
      for (const item of result.evidence || []) (item.parentId || item.kind === "review" ? replyIds : bodyIds).add(item.externalId || item.url);
      pages.push({ page: page + 1, status: result.status, evidence: result.evidence?.length || 0, body: result.evidence?.filter(item => !item.parentId && item.kind !== "review").length || 0, replies: result.evidence?.filter(item => item.parentId || item.kind === "review").length || 0, methods: [...new Set(result.evidence?.map(item => item.method))], stableIds: result.evidence?.every(item => Boolean(item.externalId)) ?? null, parentIds: result.evidence?.filter(item => item.parentId).map(item => item.parentId).slice(0, 3), coverage: result.coverage, continuationAvailable: Boolean(result.continuation), changes: result.changes?.length || 0, reason: result.error, warnings: result.warnings });
      cursor = result.continuation; if (!cursor || result.retryAfterMs) break; // Respect provider backoff; probe does not sleep/auto retry.
    }
    rows.push({ sourceId: source, checkedAt: new Date(started).toISOString(), readiness: readiness.find(item => item.sourceId === source), discover: { status: discover.status, candidates: discover.candidates?.length || 0, method: [...new Set(discover.candidates?.map(item => item.discoveryMethod))], reason: discover.error, coverage: discover.coverage, secondPage: discoverNext ? { status: discoverNext.status, candidates: discoverNext.candidates?.length || 0, reason: discoverNext.error } : null }, url: probeSafeUrl(url), fixtureScope: Boolean(fixtures[source]) ? "Fixed public connector fixture, not selected evidence for a business research run" : "Actual discovered content URL when available", pages, uniqueBodies: bodyIds.size, uniqueReplies: replyIds.size, remainingUncollected: Boolean(cursor), targetAccess: !url ? "not_attempted" : pages.some(page => Number(page.evidence) > 0) ? "material_returned" : "unverified_or_failed", sessionLifecycle: "not_manually_verified", elapsedMs: Date.now() - started });
    expect(discover.status).toBeTruthy(); // Observability only: unavailable does NOT pass capability acceptance.
  }, 120_000);
  afterAll(async () => {
    const directory = resolve("docs/source-probes-v07"); await mkdir(directory, { recursive: true });
    const prior = chosen.size ? await readFile(resolve(directory, "latest.json"), "utf8").then(value => JSON.parse(value).sources as Array<Record<string, unknown>>).catch(() => []) : [];
    const combined = [...prior.filter(row => !chosen.has(String(row.sourceId))), ...rows];
    const report = { checkedAt: new Date().toISOString(), searchProvider: process.env.WEB_SEARCH_PROVIDER || "auto", note: "Actual public requests; at most 2 search pages and 4 body/reply batches per source (probe bound, not product run limit). Each source has its own actual checkedAt; filtered reruns preserve prior observations with their original dates. Restricted/empty/unattempted operations are not capabilities passed. No model/research conclusions were generated. Stable IDs/parents checked structurally, not full semantic quality. Raw content, cookies, keys and opaque cursors are not saved. Manual login/expiry/recovery needs user participation and is not claimed verified.", sources: combined.sort((a, b) => String(a.sourceId).localeCompare(String(b.sourceId))) };
    await writeFile(resolve(directory, "latest.json"), JSON.stringify(report, null, 2) + "\n");
    console.log("DEEP_PROBE_SAVED docs/source-probes-v07/latest.json", rows.map(row => ({ source: row.sourceId, target: row.targetAccess, replies: row.uniqueReplies })));
  });
});
