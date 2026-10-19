import { beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ json: vi.fn(), fetch: vi.fn(), reviews: vi.fn(), app: vi.fn(), discover: vi.fn(), extract: vi.fn(), readiness: vi.fn() }));
vi.mock("@/lib/user-credentials", () => ({ resolveCredentials: vi.fn(async () => ({})), resolveGithubToken: vi.fn(() => undefined) }));
vi.mock("../connectors/transport", async importOriginal => ({ ...await importOriginal<typeof import("../connectors/transport")>(), jsonFetch: mocks.json, safeFetch: mocks.fetch, responseText: async (response: Response) => response.text() }));
vi.mock("../connectors", () => ({ discoverSource: mocks.discover, extractSource: mocks.extract, getSourceReadiness: mocks.readiness }));
vi.mock("@mradex77/google-play-scraper", () => ({ reviews: mocks.reviews, app: mocks.app, sort: { NEWEST: 2 } }));
import { collectDeepPage, getDeepSourceReadiness, sidecarUrl } from "./index";
import { checkpoint } from "./common";
import { parseAppleReviewFeed } from "./stores-reddit";
const context = { userId: "owner-a" };
const extract = (url: string) => ({ kind: "extract" as const, url, language: "en" });
const publicGithubRepo=()=>new Response(JSON.stringify({id:999,full_name:"a/b",private:false,visibility:"public"}));

beforeEach(() => { vi.clearAllMocks(); vi.unstubAllEnvs(); mocks.readiness.mockResolvedValue([]); });
describe("v3 deep connector provenance and one-page checkpoints", () => {
  it("binds checkpoints to owner, source, query and locale", () => {
    const input = extract("https://github.com/a/b/issues/1"); const cp = checkpoint("github", input, "a");
    expect(() => checkpoint("github", input, "b", cp)).toThrow(/mismatched/);
    expect(() => checkpoint("github", { ...input, region: "cn" }, "a", cp)).toThrow(/mismatched/);
  });
  it("commits GitHub body before one comment page and follows only Link next", async () => {
    mocks.fetch.mockResolvedValueOnce(publicGithubRepo()).mockResolvedValueOnce(new Response(JSON.stringify({ id: 9, body: "Pain point", comments: 52, updated_at: "2026-09-01T00:00:00Z",html_url:"https://github.com/a/b/issues/1",repository_url:"https://api.github.com/repos/a/b",url:"https://api.github.com/repos/a/b/issues/1" })));
    const input = extract("https://github.com/a/b/issues/1");
    const body = await collectDeepPage("github", input, context);
    expect(body.evidence).toHaveLength(1); expect(body.continuation).toBeTruthy(); expect(mocks.fetch).toHaveBeenCalledTimes(2);
    mocks.fetch.mockResolvedValueOnce(publicGithubRepo()).mockResolvedValueOnce(new Response(JSON.stringify([{ id: 12, body: "Reply", html_url: input.url + "#issuecomment-12",issue_url:"https://api.github.com/repos/a/b/issues/1", user: { login: "human" } }]), { headers: { link: '<https://api.github.com/repos/a/b/issues/1/comments?page=2&per_page=50>; rel="next"' } }));
    const replies = await collectDeepPage("github", input, context, body.continuation);
    expect(replies.evidence?.[0].parentId).toBe("issue:9"); expect(replies.evidence?.[0].metadata?.rawExternalId).toBe("12"); expect(replies.coverage.replies).toBe("partial"); expect(mocks.fetch).toHaveBeenCalledTimes(4);
  });
  it("refuses malicious GitHub continuation links and authenticated cross-source requests", async () => {
    mocks.fetch.mockResolvedValueOnce(publicGithubRepo()).mockResolvedValueOnce(new Response("[]", { headers: { link: '<https://attacker.example/comments>; rel="next"' } }));
    const result = await collectDeepPage("github", { ...extract("https://github.com/a/b/issues/1"), kind: "replies" }, context);
    expect(result.status).toBe("access_denied"); expect(result.coverage.replies).toBe("unavailable");
  });
  it("accepts the verified GitHub numeric repository Link alias for the same issue", async () => {
    mocks.fetch.mockResolvedValueOnce(publicGithubRepo()).mockResolvedValueOnce(new Response("[]", { headers: { link: '<https://api.github.com/repositories/999/issues/1/comments?page=2>; rel="next"' } }));
    const result = await collectDeepPage("github", { ...extract("https://github.com/a/b/issues/1"), kind: "replies" }, context);
    expect(result.continuation).toBeTruthy(); expect(result.status).not.toBe("access_denied");
  });
  it("walks nested HN children with real parents and tracks deletions", async () => {
    mocks.json.mockImplementation(async (url: string) => {
      if (url.endsWith("/1.json")) return { id: 1, text: "Root", kids: [2, 3] };
      if (url.endsWith("/2.json")) return { id: 2, text: "Nested", parent: 1, kids: [4] };
      if (url.endsWith("/3.json")) return { id: 3, deleted: true };
      return { id: 4, text: "Deep reply", parent: 2 };
    });
    const input = extract("https://news.ycombinator.com/item?id=1");
    const body = await collectDeepPage("hackernews", input, context);
    const page = await collectDeepPage("hackernews", input, context, body.continuation);
    expect(page.evidence?.[0].parentId).toBe("1"); expect(page.changes?.[0].deleted).toBe(true);
    const last = await collectDeepPage("hackernews", input, context, page.continuation);
    expect(last.evidence?.[0].parentId).toBe("2"); expect(last.evidence?.[0].canonicalUrl).toBe(input.url); expect(last.continuation).toBeUndefined(); expect(last.coverage.replies).toBe("complete_for_requested_scope");
  });
  it("does not count a deleted HN root as confirmed zero replies", async () => {
    mocks.json.mockResolvedValue({ id: 1, deleted: true });
    const result = await collectDeepPage("hackernews", extract("https://news.ycombinator.com/item?id=1"), context);
    expect(result.changes?.[0]).toMatchObject({ externalId: "1", deleted: true });
    expect(result.evidence).toHaveLength(0);
    expect(result.coverage.replies).toBe("unknown");
  });
  it("collects SE question, comments, answers and answer comments with preserved parents", async () => {
    mocks.json.mockImplementation(async (url: string) => url.includes("/answers/7/comments") ? { items: [{ comment_id: 8, body: "Answer comment" }] } : url.includes("/questions/1/answers") ? { items: [{ answer_id: 7, body: "Answer" }] } : url.includes("/comments") ? { items: [{ comment_id: 4, body: "Question comment" }], backoff: 2 } : { items: [{ question_id: 1, body: "Question" }] });
    const input = extract("https://superuser.com/questions/1/test");
    const root = await collectDeepPage("stackoverflow", input, context);
    const qcomment = await collectDeepPage("stackoverflow", input, context, root.continuation);
    const answers = await collectDeepPage("stackoverflow", input, context, qcomment.continuation);
    const acomment = await collectDeepPage("stackoverflow", input, context, answers.continuation);
    expect(qcomment.retryAfterMs).toBe(2000); expect(qcomment.evidence?.[0].parentId).toBe("superuser:question:1"); expect(acomment.evidence?.[0].parentId).toBe("superuser:answer:7"); expect(acomment.coverage.replies).toBe("complete_for_requested_scope");
    expect(root.evidence?.[0].externalId).toBe("superuser:question:1"); expect(qcomment.evidence?.[0].externalId).toBe("superuser:comment:4");
    expect(mocks.json.mock.calls.every(call => String(call[0]).includes("site=superuser"))).toBe(true);
  });
  it("keeps V2EX mentions as flat replies, not guessed nesting", async () => {
    mocks.json.mockResolvedValueOnce([{ id: 1, content: "Topic", replies: 2 }]).mockResolvedValueOnce([{ id: 20, content: "@other text", member: { username: "alice" } }]).mockResolvedValueOnce([]);
    const input = { ...extract("https://www.v2ex.com/t/1"), language: "zh" };
    const body = await collectDeepPage("v2ex", input, context); const first = await collectDeepPage("v2ex", input, context, body.continuation); const missing = await collectDeepPage("v2ex", input, context, first.continuation);
    expect(first.evidence?.[0].parentId).toBe("topic:1"); expect(first.evidence?.[0].externalId).toBe("reply:20"); expect(first.evidence?.[0].metadata?.replyRelation).toBe("topic_parent_only"); expect(missing.coverage.replies).toBe("partial"); expect(missing.continuation).toBeUndefined();
  });
  it("uses only actual App Store RSS next links and separates metadata from reviews", async () => {
    mocks.json.mockResolvedValueOnce({ results: [{ trackName: "App", description: "Publisher description" }] }).mockResolvedValueOnce({ feed: { entry: [{ id: { label: "review1" }, content: { label: "User review" }, "im:rating": { label: "2" } }], link: [{ attributes: { rel: "next", href: "https://itunes.apple.com/cn/rss/customerreviews/page=2/id=123/sortBy=mostRecent/json" } }] } });
    const input = { ...extract("https://apps.apple.com/cn/app/id123"), language: "zh", region: "cn" };
    const body = await collectDeepPage("appstore", input, context); const page = await collectDeepPage("appstore", input, context, body.continuation);
    expect(body.evidence?.[0].kind).toBe("product_description"); expect(page.evidence?.[0]).toMatchObject({ kind: "review", rating: 2, market: "cn" }); expect(page.continuation).toBeTruthy();
  });
  it("never invents an App Store next page and does not infer no reviews from empty RSS", async () => {
    mocks.json.mockResolvedValue({ feed: {} });
    const result = await collectDeepPage("appstore", { ...extract("https://apps.apple.com/us/app/id123"), kind: "replies" }, context);
    expect(result.continuation).toBeUndefined(); expect(result.coverage.replies).toBe("unknown");
  });
  it("follows Apple real XML next links and rejects XML entities", () => {
    const parsed = parseAppleReviewFeed('<feed><link rel="next" href="https://itunes.apple.com/us/rss/customerreviews/page=2/id=123/sortby=mostrecent/xml?a=1&amp;b=2"/><entry><id>11</id><title>Bad</title><content type="text">A &amp; B</content><im:rating>2</im:rating><author><name>User</name></author></entry></feed>');
    expect(parsed).toMatchObject({ feed: { entry: [expect.objectContaining({ id: { label: "11" }, content: { label: "A & B" } })], link: [expect.objectContaining({ attributes: expect.objectContaining({ href: expect.stringContaining("a=1&b=2") }) })] } });
    expect(() => parseAppleReviewFeed('<!DOCTYPE feed SYSTEM "file:///secret"><feed/>')).toThrow(/DTD/);
  });
  it("preserves Google Play locale and cursor plus developer response identity", async () => {
    mocks.reviews.mockResolvedValueOnce({ data: [{ id: "r1", userName: "reader", score: 2, text: "Review", date: "2026-01-01", replyText: "Developer reply", replyDate: "2026-01-02" }], nextPaginationToken: "opaque" }).mockResolvedValueOnce({ data: [], nextPaginationToken: null });
    const input = { ...extract("https://play.google.com/store/apps/details?id=app.test"), kind: "replies" as const, language: "zh", region: "cn" };
    const first = await collectDeepPage("googleplay", input, context); await collectDeepPage("googleplay", input, context, first.continuation);
    expect(first.evidence).toHaveLength(2); expect(first.evidence?.[1]).toMatchObject({ parentId: "r1", kind: "discussion", metadata: expect.objectContaining({ speakerRole: "developer" }) });
    expect(mocks.reviews.mock.calls[1][0]).toMatchObject({ lang: "zh", country: "cn", nextPaginationToken: "opaque", paginate: true });
  });
  it("Google Play failure never retries another region or language", async () => {
    mocks.reviews.mockRejectedValue(new Error("blocked"));
    const result = await collectDeepPage("googleplay", { ...extract("https://play.google.com/store/apps/details?id=app.test"), kind: "replies", region: "cn", language: "zh" }, context);
    expect(result.status).toBe("blocked"); expect(mocks.reviews).toHaveBeenCalledTimes(1);
  });
  it("requires Reddit API access declaration and credentials, never browser cookies", async () => {
    const result = await collectDeepPage("reddit", extract("https://www.reddit.com/r/test/comments/abc/x/"), context);
    expect(result.status).toBe("access_denied"); expect(mocks.json).not.toHaveBeenCalled();
  });
  it("continues Reddit morechildren using true full-name parent relationships", async () => {
    vi.stubEnv("REDDIT_API_ACCESS_APPROVED", "true"); vi.stubEnv("REDDIT_ACCESS_TOKEN", "test-token"); vi.stubEnv("REDDIT_USER_AGENT", "Need2Code test");
    mocks.json.mockResolvedValueOnce([{ data: { children: [{ kind: "t3", data: { name: "t3_abc", selftext: "Root" } }] } }, { data: { children: [{ kind: "more", data: { children: ["child"], count: 1 } }] } }]).mockResolvedValueOnce({ json: { data: { things: [{ kind: "t1", data: { name: "t1_child", body: "Reply", parent_id: "t3_abc" } }] } } });
    const input = extract("https://www.reddit.com/r/test/comments/abc/x/");
    const root = await collectDeepPage("reddit", input, context); const child = await collectDeepPage("reddit", input, context, root.continuation);
    expect(child.evidence?.[0].parentId).toBe("t3_abc"); expect(child.coverage.replies).toBe("complete_for_requested_scope"); expect(mocks.json.mock.calls[1][0]).toContain("morechildren");
  });
  it("source matching fails before network and metadata never grants login", async () => {
    const result = await collectDeepPage("github", extract("https://reddit.com/r/test"), context);
    expect(result.status).toBe("unsupported"); expect(mocks.json).not.toHaveBeenCalled();
    mocks.readiness.mockResolvedValue([{ sourceId: "zhihu", status: "partial" }]);
    const ready = await getDeepSourceReadiness(context);
    expect(ready[0]).toMatchObject({ service: "unavailable", session: "unverified", qualification: "unverified", target: "unverified", verified: false });
  });
  it("rejects sidecar non-loopback locations even with a token", () => {
    vi.stubEnv("BROWSER_SIDECAR_URL", "https://evil.example"); vi.stubEnv("BROWSER_SIDECAR_TOKEN", "123456789012345678901234567890");
    expect(() => sidecarUrl("/collect")).toThrow(/loopback/);
  });
  it.each(["youtube", "reddit"])("keeps %s fallback discovery tokens inside server checkpoints only", async (sourceId) => {
    vi.stubEnv("REDDIT_API_ACCESS_APPROVED", "false");
    mocks.discover.mockResolvedValueOnce({ status: "available", candidates: [], warnings: [], nextCursor: "raw-platform-token" }).mockResolvedValueOnce({ status: "empty", candidates: [], warnings: [] });
    const input = { kind: "discover" as const, query: "notes", language: "en" };
    const result = await collectDeepPage(sourceId, input, context);
    const { continuation, ...visible } = result;
    expect(JSON.stringify(visible)).not.toContain("raw-platform-token");
    await collectDeepPage(sourceId, input, context, continuation);
    expect(mocks.discover.mock.calls[1][1].cursor).toBe("raw-platform-token");
  });
});
