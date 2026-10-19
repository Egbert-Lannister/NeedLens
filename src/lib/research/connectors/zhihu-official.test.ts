import { afterEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ configured: vi.fn(() => true), search: vi.fn(), web: vi.fn() }));
vi.mock("@/lib/discovery/zhihu-openapi", () => ({ isZhihuOpenApiConfigured: mocks.configured, searchZhihuOpenApi: mocks.search }));
vi.mock("@/lib/discovery/web-search-provider", () => ({ searchWeb: mocks.web }));
vi.mock("@/lib/user-credentials", () => ({ resolveCredentials: vi.fn(async () => ({})), resolveGithubToken: vi.fn(() => undefined) }));
import { zhihuOfficialMaterials } from "./zhihu-official";
import { discoverSource, getSourceReadiness } from "./index";
import { collectDeepPage, getDeepSourceReadiness } from "../deep-connectors";
import { isDiscoveryOnlyEvidence } from "../source-material-profile";
import { selectAnalysisBatch } from "../v3/analysis-scope";
import type { EvidenceRecord } from "../types";

const text = "收藏的文章越来越多，却很少真的回去复习。这是用户自己描述的体验，不能推断他已经付费。".repeat(25);
const item = () => ({ ContentType: "Answer", ContentID: "2", Url: "https://www.zhihu.com/question/1/answer/2", Title: "如何整理收藏？", ContentText: text, AuthorName: "公开回答者", VoteUpCount: 120, CommentCount: 9, EditTime: 1_760_000_000, CommentInfoList: [{ Content: "没有稳定评论 ID 的搜索片段" }] });
afterEach(() => { vi.clearAllMocks(); vi.unstubAllEnvs(); vi.unstubAllGlobals(); mocks.configured.mockReturnValue(true); });
describe("official Zhihu search is a native partial-content source", () => {
  it("preserves all returned body text, exact identity, attribution and edit time without fabricating reviews", () => {
    const result = zhihuOfficialMaterials([item()], { language: "en", region: "us" });
    expect(result.evidence).toHaveLength(1);
    const body = result.evidence[0];
    expect(body).toMatchObject({ text, kind: "discussion", method: "zhihu_openapi_search_content", completeness: "partial", externalId: "answer:2", language: "zh", author: "公开回答者", publishedAt: null, votes: 120 });
    expect(body.text.length).toBeGreaterThan(500);
    expect(body.market).toBeUndefined(); expect(body.rating).toBeUndefined(); expect(body.parentId).toBeUndefined();
    expect(body.metadata).toMatchObject({ marketVerified: false, languageVerified: true, repliesCoverage: "unknown", providerCommentCount: 9, omittedUnidentifiedCommentExcerpts: 1, updatedAt: new Date(1_760_000_000_000).toISOString() });
    expect(result.candidates[0].snippet).toBeUndefined();
    expect(result.warnings.join(" ")).toMatch(/not imported as independent replies/);
    expect(isDiscoveryOnlyEvidence(body as EvidenceRecord)).toBe(false);
  });
  it("keeps articles distinct from answers, unknown types as candidates, and no-comments unknown", () => {
    const article = { ...item(), ContentType: "Article", ContentID: "opaque-provider-id", Url: "https://zhuanlan.zhihu.com/p/7", CommentCount: 0, CommentInfoList: [] };
    const result = zhihuOfficialMaterials([article, { ...item(), ContentType: "Unknown" }, { ...item(), ContentText: "" }], { language: "zh" });
    expect(result.candidates).toHaveLength(3); expect(result.evidence).toHaveLength(1);
    expect(result.evidence[0]).toMatchObject({ kind: "article", externalId: "article:opaque-provider-id", metadata: expect.objectContaining({ repliesCoverage: "unknown" }) });
    expect(result.candidates[1].snippet).toHaveLength(500);
  });
  it("rejects credential-bearing, foreign, non-HTTPS and off-port URLs and refuses type/URL identity mismatch", () => {
    const invalid = ["https://zhihu.com.evil.example/question/1/answer/2", "https://user:password@www.zhihu.com/question/1/answer/2", "http://www.zhihu.com/question/1/answer/2", "https://www.zhihu.com:444/question/1/answer/2", "https://www.zhihu.com/\nquestion/1/answer/2", "https://www.zhihu.com/\\question/1/answer/2"];
    expect(zhihuOfficialMaterials(invalid.map(Url => ({ ...item(), Url })), { language: "zh" }).candidates).toEqual([]);
    const result = zhihuOfficialMaterials([{ ...item(), Url: "https://www.zhihu.com/question/1" }, { ...item(), Url: "https://zhuanlan.zhihu.com/answer/2" }], { language: "zh" });
    expect(result.evidence).toEqual([]);
  });
  it("passes cancellation into the official API, never substitutes a web search or a different extract target", async () => {
    mocks.search.mockResolvedValue({ items: [item()], hasMore: true });
    const signal = new AbortController().signal;
    const result = await discoverSource("zhihu", { query: "收藏 复习", language: "zh", limit: 30 }, { userId: "synthetic-owner", signal });
    expect(mocks.search).toHaveBeenCalledWith("收藏 复习", 10, { signal }); expect(mocks.web).not.toHaveBeenCalled();
    expect(result.status).toBe("partial"); expect(result.evidence?.[0].text).toBe(text);
    expect(result.nextCursor).toBeUndefined(); expect(result.warnings.join(" ")).toMatch(/no supported continuation cursor/);
  });
  it("v3 discovery persists API original content with partial-body/unknown-reply coverage without a browser", async () => {
    vi.stubEnv("BROWSER_SIDECAR_URL", ""); vi.stubEnv("BROWSER_SIDECAR_TOKEN", "");
    mocks.search.mockResolvedValue({ items: [item()], hasMore: false });
    const result = await collectDeepPage("zhihu", { kind: "discover", query: "收藏 复习", language: "zh" }, { userId: "synthetic-owner" });
    expect(result.evidence?.[0].text).toBe(text); expect(result.coverage).toMatchObject({ body: "partial", replies: "unknown" }); expect(result.continuation).toBeUndefined();
    const record = { ...result.evidence![0], id: "synthetic-original", independentKey: "zhihu:answer:2", contentHash: "synthetic-hash", hypothesisIds: ["h1"] };
    const works = selectAnalysisBatch({ userId: "synthetic-owner", runId: "synthetic-run", revision: 1, processedKeys: [], evidence: [record], plan: { objective: "Understand saved-content follow-up", targetUsers: "People saving articles", markets: [{ language: "zh", priority: 1 }], hypotheses: [{ id: "h1", question: "What difficulties are described?", importance: "core", requiresDirectFeedback: false }], sourceIds: ["zhihu"], tasks: [], assumptions: [] } });
    expect(works).toHaveLength(1); expect(works[0].chunk.text).toBe(text);
  });
  it("configuration/readiness no longer labels usable API content as a missing browser, and makes no success claim", async () => {
    vi.stubEnv("BROWSER_SIDECAR_URL", ""); vi.stubEnv("BROWSER_SIDECAR_TOKEN", ""); vi.stubEnv("REDDIT_API_ACCESS_APPROVED", "false");
    const basic = (await getSourceReadiness({ userId: "synthetic-owner" })).find(s => s.sourceId === "zhihu");
    expect(basic).toMatchObject({ detail: "partial", discovery: "unverified", verified: false });
    const deep = (await getDeepSourceReadiness({ userId: "synthetic-owner" })).find(s => s.sourceId === "zhihu");
    expect(deep).toMatchObject({ detail: "partial", service: "unavailable", session: "unverified", replies: "needs_configuration", verified: false });
    expect(deep?.message).toMatch(/without the browser/); expect(mocks.search).not.toHaveBeenCalled();
  });
  it.each(["needs_login", "blocked"])("a reachable browser in %s state does not erase the independent API content route", async browserStatus => {
    vi.stubEnv("BROWSER_SIDECAR_URL", "http://127.0.0.1:8765"); vi.stubEnv("BROWSER_SIDECAR_TOKEN", "synthetic-local-token-at-least-24"); vi.stubEnv("REDDIT_API_ACCESS_APPROVED", "false");
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ ok: true, status: browserStatus, session: browserStatus, message: "Synthetic browser status." }), { status: 200 })));
    const deep = (await getDeepSourceReadiness({ userId: "synthetic-owner" })).find(s => s.sourceId === "zhihu");
    expect(deep).toMatchObject({ detail: "partial", replies: browserStatus, service: "reachable", verified: false });
    expect(deep?.message).toMatch(/independently of this browser session/); expect(mocks.search).not.toHaveBeenCalled();
  });
});
