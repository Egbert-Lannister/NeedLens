import { describe, expect, it, vi, afterEach } from "vitest";
vi.mock("@/lib/discovery/site-adapters", () => ({ fetchSiteAdapterPayload: vi.fn() }));
vi.mock("@/lib/discovery/web-search-provider", () => ({ searchWeb: vi.fn() }));
vi.mock("@/lib/discovery/zhihu-openapi", () => ({ isZhihuOpenApiConfigured: () => false, searchZhihuOpenApi: vi.fn() }));
vi.mock("@/lib/user-credentials", () => ({ resolveCredentials: vi.fn(async () => ({ user: null, env: {} })), resolveGithubToken: () => undefined }));

import { discoverSource, extractSource, normalizeLegacyPayload, sourceCatalog, getSourceReadiness } from "./index";
import { matchesRequestedResource, sourceAcceptsUrl } from "./catalog";
import { parseFeed } from "./native";
import { privateAddress } from "./transport";
import { searchWeb } from "@/lib/discovery/web-search-provider";
import type { SiteAdapterImport } from "@/lib/discovery/site-adapters/types";

afterEach(() => vi.unstubAllEnvs());
describe("unified source catalog and truthful evidence", () => {
  it("registers 15 original sources, 11 new sources, and generic public web", () => {
    const sources = sourceCatalog();
    expect(sources).toHaveLength(27);
    expect(new Set(sources.map((s) => s.id)).size).toBe(27);
    expect(sources.map((s) => s.id)).toEqual(expect.arrayContaining(["github", "youtube", "v2ex", "discourse", "rss", "bilibili", "weibo", "douban", "tieba", "juejin", "csdn", "wechat"]));
  });
  it("matches domain boundaries, never substring lookalikes", () => {
    expect(sourceAcceptsUrl("zhihu", "https://www.zhihu.com/question/123")).toBe(true);
    expect(sourceAcceptsUrl("zhihu", "https://zhihu.com.evil.example/question/123")).toBe(false);
    expect(sourceAcceptsUrl("github", "https://evilgithub.com/org/repo")).toBe(false);
    expect(sourceAcceptsUrl("rss", "file:///secret")).toBe(false);
  });
  it("preserves explicit answer/note identity across public-page redirects", () => {
    expect(matchesRequestedResource("zhihu", "https://www.zhihu.com/question/1/answer/2", "https://www.zhihu.com/question/1/answer/3")).toBe(false);
    expect(matchesRequestedResource("zhihu", "https://www.zhihu.com/question/1/answer/2", "https://www.zhihu.com/question/1")).toBe(false);
    expect(matchesRequestedResource("zhihu", "https://www.zhihu.com/question/1", "https://www.zhihu.com/question/1/answer/2")).toBe(true);
    expect(matchesRequestedResource("xiaohongshu", "https://www.xiaohongshu.com/explore/0123456789abcdef01234567", "https://www.xiaohongshu.com/explore/0123456789abcdef01234568")).toBe(false);
    expect(matchesRequestedResource("xiaohongshu", "https://xhslink.com/a/share", "https://www.xiaohongshu.com/explore/0123456789abcdef01234567")).toBe(true);
    expect(matchesRequestedResource("xiaohongshu", "https://xhslink.com/a/share", "https://www.xiaohongshu.com/explore")).toBe(false);
  });
  it("downgrades aggregated HTML records and does not turn votes into stars", () => {
    const payload: SiteAdapterImport = { site: "zhihu", sourceType: "zhihu", sourceName: "test", description: "fixture", title: "Question", canonicalUrl: "https://www.zhihu.com/question/1", comments: [
      { content: "A real user answer", author: "a", publishedAt: null, url: "https://www.zhihu.com/question/1/answer/2", rating: 512, metadata: { kind: "zhihu_answer", resource_id: "2" } },
      { content: "A page summary without verified authorship", author: null, publishedAt: null, url: null, rating: null, metadata: { kind: "zhihu_snippet", via: "html_fallback" } },
    ] };
    const evidence = normalizeLegacyPayload(payload, { url: payload.canonicalUrl, language: "zh" });
    expect(evidence[0]).toMatchObject({ kind: "discussion", votes: 512, externalId: "2" });
    expect(evidence[0].rating).toBeUndefined();
    expect(evidence[1]).toMatchObject({ kind: "search_snippet", completeness: "snippet" });
  });
  it("does not label store metadata as a user review", () => {
    const payload: SiteAdapterImport = { site: "googleplay", sourceType: "googleplay", sourceName: "store", description: "fixture", title: "App", canonicalUrl: "https://play.google.com/store/apps/details?id=app", comments: [{ content: "Publisher description", author: null, publishedAt: null, url: null, rating: 4.5, metadata: { kind: "googleplay_app_meta", country: "sg", lang: "en" } }] };
    expect(normalizeLegacyPayload(payload, { url: payload.canonicalUrl, language: "zh" })[0]).toMatchObject({ kind: "product_description", language: "en", market: "sg" });
  });
  it("reports missing YouTube setup without pretending comments are reachable", async () => {
    vi.stubEnv("YOUTUBE_API_KEY", "");
    const result = await discoverSource("youtube", { query: "test", language: "en" }, { userId: "fixture" });
    expect(result.status).toBe("needs_configuration");
    const statuses = await getSourceReadiness({ userId: "fixture" });
    expect(statuses.find((s) => s.sourceId === "youtube")).toMatchObject({ status: "needs_configuration", verified: false });
  });
  it("does not block public page extraction merely because optional browser login is unconfigured", async () => {
    vi.stubEnv("BROWSER_SIDECAR_URL", "");
    vi.stubEnv("BROWSER_SIDECAR_TOKEN", "");
    vi.stubEnv("DISCOURSE_BASE_URL", "https://forum.example.org");
    const statuses = await getSourceReadiness({ userId: "fixture" });
    expect(statuses.find(s => s.sourceId === "bilibili")).toMatchObject({ detail: "unverified", verified: false });
    expect(statuses.find(s => s.sourceId === "discourse")).toMatchObject({ discovery: "unverified", verified: false });
    expect(statuses.find(s => s.sourceId === "rss")).toMatchObject({ discovery: "needs_configuration" });
  });
  it("keeps search results as candidates and filters cross-source results", async () => {
    vi.mocked(searchWeb).mockResolvedValue({ provider: "duckduckgo", sources: [
      { url: "https://www.douban.com/group/topic/123", title: "Discussion", snippet: "A search excerpt", source_type: "discussion" },
      { url: "https://example.org/not-douban", title: "Wrong site", source_type: "article" },
    ] });
    const result = await discoverSource("douban", { query: "a problem", language: "zh" }, { userId: "fixture" });
    expect(result.candidates).toHaveLength(1);
    expect(result.candidates?.[0].discoveryMethod).toBe("site_search:duckduckgo");
    expect(result.evidence).toBeUndefined();
  });
  it("refuses extraction under the wrong source", async () => {
    const result = await extractSource("zhihu", { url: "https://www.xiaohongshu.com/explore/123", language: "zh" }, { userId: "fixture" });
    expect(result.status).toBe("unsupported");
  });
  it("parses feed articles without treating them as comments", () => {
    const feed = '<rss><channel><item><title>Hello</title><link>https://example.org/post</link><description><![CDATA[<p>Article summary</p>]]></description></item></channel></rss>';
    expect(parseFeed(feed, "https://example.org/feed")).toEqual([{ url: "https://example.org/post", title: "Hello", text: "Article summary", date: undefined }]);
    expect(() => parseFeed('<!DOCTYPE rss [<!ENTITY x SYSTEM "file:///etc/passwd">]><rss/>', "https://example.org")).toThrow(/DTD/);
  });
  it("blocks private, metadata and carrier-grade NAT addresses", () => {
    for (const ip of ["127.0.0.1", "0.0.0.0", "169.254.169.254", "10.0.0.1", "100.64.0.1", "192.168.1.1", "172.16.0.1", "::1"]) expect(privateAddress(ip)).toBe(true);
    expect(privateAddress("8.8.8.8")).toBe(false);
  });
});
