import { afterEach, describe, expect, it, vi } from "vitest";
vi.mock("./transport", async (original) => ({ ...await original<typeof import("./transport")>(), jsonFetch: vi.fn(), safeFetch: vi.fn() }));
vi.mock("@/lib/user-credentials", () => ({ resolveCredentials: vi.fn(async () => ({ user: null, env: {} })), resolveGithubToken: () => undefined }));
import { jsonFetch, safeFetch } from "./transport";
import { nativeDiscover, nativeExtract } from "./native";
import { connectorRepliesStatus } from "./probe-summary";
import { sourceCatalog } from "./catalog";

afterEach(() => { vi.resetAllMocks(); vi.unstubAllEnvs(); });
describe("native evidence truthfulness", () => {
  it("reads caller-supplied RSS feeds and schedules only safe article candidates", async () => {
    vi.mocked(safeFetch).mockResolvedValueOnce(new Response('<rss><channel><item><title>Article</title><link>https://example.org/article</link><description>Publisher summary</description></item><item><title>Local</title><link>http://127.0.0.1/private</link><description>Unsafe</description></item></channel></rss>'));
    const result = await nativeDiscover("rss", { query: "", urls: ["https://example.org/feed.xml"], language: "en" }, { userId: "fixture" });
    expect(safeFetch).toHaveBeenCalledWith("https://example.org/feed.xml", { userId: "fixture" });
    expect(result?.candidates).toEqual([expect.objectContaining({ url: "https://example.org/article", discoveryMethod: "rss_feed" })]);
    expect(result?.warnings.join(" ")).toContain("Unsafe");
  });
  it("scopes Discourse discovery to the concrete supplied forum, not another default", async () => {
    vi.stubEnv("DISCOURSE_BASE_URL", "https://other.example.org");
    vi.mocked(jsonFetch).mockResolvedValueOnce({ topics: [{ id: 42, title: "Workflow discussion" }] });
    const result = await nativeDiscover("discourse", { query: "workflow", urls: ["https://forum.example.org/t/123"], language: "en" }, { userId: "fixture" });
    expect(jsonFetch).toHaveBeenCalledWith("https://forum.example.org/search.json?q=workflow&page=1", { userId: "fixture" });
    expect(result?.candidates?.[0].url).toBe("https://forum.example.org/t/42");
  });
  it("groups HN replies under the root thread while preserving exact comment URLs", async () => {
    vi.mocked(jsonFetch).mockResolvedValueOnce({ id: 100, title: "Story", kids: [101], descendants: 1 }).mockResolvedValueOnce({ id: 101, parent: 100, text: "<p>An actual comment</p>", by: "person", time: 1 });
    const result = await nativeExtract("hackernews", { url: "https://news.ycombinator.com/item?id=100", language: "en", includeReplies: true }, { userId: "fixture" });
    expect(result?.evidence).toHaveLength(1);
    expect(result?.evidence?.[0]).toMatchObject({ url: "https://news.ycombinator.com/item?id=101", canonicalUrl: "https://news.ycombinator.com/item?id=100", parentId: "100", text: "An actual comment" });
  });
  it("does not count a GitHub issue body as a retrieved reply", async () => {
    vi.mocked(safeFetch).mockResolvedValueOnce(new Response(JSON.stringify({ id: 99, full_name: "org/repo", private: false, visibility: "public" }))).mockResolvedValueOnce(new Response(JSON.stringify({ id: 1, body: "Issue body", title: "An issue", comments: 0, html_url: "https://github.com/org/repo/issues/1", repository_url: "https://api.github.com/repos/org/repo", url: "https://api.github.com/repos/org/repo/issues/1" })));
    const result = await nativeExtract("github", { url: "https://github.com/org/repo/issues/1", language: "en" }, { userId: "fixture" });
    expect(result?.status).toBe("available");
    expect(connectorRepliesStatus(sourceCatalog().find((s) => s.id === "github")!, result!)).toBe("unverified");
  });
  it("returns empty when a V2EX response contains no usable topic/replies", async () => {
    vi.stubEnv("V2EX_TOKEN", "");
    vi.mocked(jsonFetch).mockResolvedValueOnce([{ id: 123, title: "Removed", content: "", replies: 0 }]);
    expect(await nativeExtract("v2ex", { url: "https://www.v2ex.com/t/123", language: "zh" }, { userId: "fixture" })).toMatchObject({ status: "empty", evidence: [] });
  });
  it("does not promote an empty Discourse topic response to success", async () => {
    vi.mocked(jsonFetch).mockResolvedValueOnce({ id: 123, post_stream: { posts: [] }, posts_count: 0 });
    expect(await nativeExtract("discourse", { url: "https://forum.example.org/t/123", language: "en" }, { userId: "fixture" })).toMatchObject({ status: "empty", evidence: [] });
  });
});
