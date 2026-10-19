import { beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ fetch: vi.fn(), read: vi.fn(), discard: vi.fn() }));
vi.mock("@/lib/user-credentials", () => ({ resolveCredentials: async () => ({}), resolveGithubToken: () => "fixture-public-api-token" }));
vi.mock("./transport", async original => ({ ...await original<typeof import("./transport")>(), safeFetch: mocks.fetch, responseText: mocks.read, discardResponse: mocks.discard }));
import { github } from "../deep-connectors/public-discussions";
import { nativeDiscover, nativeExtract } from "./native";
import { githubCommentPage, githubPublicPage, githubPublicTarget, githubSearchPage, verifyPublicGitHubRepository } from "./github-public";
import type { DeepCheckpoint } from "../deep-connectors/types";

const context = { userId: "fixture-owner" };
const web = "https://github.com/acme/public-repo", api = "https://api.github.com/repos/acme/public-repo";
const input = { kind: "extract" as const, url: `${web}/issues/1`, language: "en" };
const cp = (phase = "body", next?: string): DeepCheckpoint => ({ v: 1, binding: "fixture", phase, next });
const json = (data: unknown, headers?: Record<string, string>) => new Response(JSON.stringify(data), { headers });
const repo = (extra: Record<string, unknown> = {}) => ({ id: 77, full_name: "acme/public-repo", private: false, visibility: "public", url: api, html_url: web, ...extra });
const issue = (extra: Record<string, unknown> = {}) => ({ id: 101, number: 1, title: "Public issue", body: "Our team repeatedly triages duplicate bugs.", comments: 0, html_url: input.url, repository_url: api, url: `${api}/issues/1`, ...extra });
const comment = (extra: Record<string, unknown> = {}) => ({ id: 11, body: "Public reply", issue_url: `${api}/issues/1`, html_url: `${input.url}#issuecomment-11`, ...extra });

beforeEach(() => {
  vi.clearAllMocks(); mocks.fetch.mockReset(); mocks.read.mockImplementation((response: Response) => response.text());
  mocks.discard.mockImplementation((response: Response) => response.body?.cancel());
});

describe("GitHub public research boundary", () => {
  it("accepts legitimate dot-prefixed repository names without weakening owner or normalized-path checks", () => {
    expect(githubPublicTarget("https://github.com/KyaniteLabs/.github/issues/71")).toMatchObject({ owner: "KyaniteLabs", repository: ".github", issue: "71", api: "https://api.github.com/repos/KyaniteLabs/.github" });
    expect(() => githubPublicTarget("https://github.com/.owner/repo/issues/1")).toThrow();
    expect(() => githubPublicTarget("https://github.com/owner/../issues/1")).toThrow();
  });
  it.each([
    { private: true, visibility: "private" }, { private: false, visibility: "internal" },
    { private: undefined }, { visibility: undefined }, { private: "false" },
    { id: undefined }, { full_name: "different/repository" }, { url: `${api}-private` },
  ])("refuses unverified repository metadata before any research body: %j", async extra => {
    mocks.fetch.mockResolvedValueOnce(json(repo(extra)));
    await expect(github(input, context, cp())).rejects.toMatchObject({ status: "access_denied" });
    expect(mocks.fetch).toHaveBeenCalledTimes(1);
    expect(mocks.fetch.mock.calls[0][0]).toBe(api);
  });

  it("verifies public repo metadata before body and preserves official credentials without treating them as permission", async () => {
    mocks.fetch.mockResolvedValueOnce(json(repo())).mockResolvedValueOnce(json(issue()));
    const result = await github(input, context, cp());
    expect(result.evidence?.[0].text).toBe(issue().body);
    expect(result.evidence?.[0].metadata?.publicRepositoryVerification).toMatchObject({ policy: "github-public-research-v1", repositoryId: "77", private: false, visibility: "public", method: "official_repository_api" });
    expect(mocks.fetch.mock.calls.map(call => call[0])).toEqual([api, `${api}/issues/1`]);
    for (const call of mocks.fetch.mock.calls) {
      expect(call[2].headers.Authorization).toBe("Bearer fixture-public-api-token");
      expect(call[3]).toEqual({ redirects: "reject" });
    }
  });

  it.each(["deep", "native"])("uses public search and withholds private candidate titles/snippets in %s path", async path => {
    const hiddenWeb = "https://github.com/confidential/private-repo", hiddenApi = "https://api.github.com/repos/confidential/private-repo";
    const hidden = issue({ html_url: `${hiddenWeb}/issues/1`, repository_url: hiddenApi, url: `${hiddenApi}/issues/1`, title: "PRIVATE_TITLE", body: "PRIVATE_BODY" });
    mocks.fetch.mockResolvedValueOnce(json({ items: [issue(), hidden] })).mockResolvedValueOnce(json(repo())).mockResolvedValueOnce(json({ id: 88, full_name: "confidential/private-repo", private: true, visibility: "private" }));
    const request = { query: "repo:acme/public-repo 中文 is:private visibility:internal", language: "zh" };
    const result = path === "deep" ? await github({ ...request, kind: "discover" }, context, cp()) : await nativeDiscover("github", request, context);
    const query = new URL(mocks.fetch.mock.calls[0][0]).searchParams.get("q")!;
    expect(query).toContain("is:public"); expect(query).not.toMatch(/(?:is|visibility):(?:private|internal)/);
    expect(result?.candidates).toHaveLength(1); expect(result?.status).toBe("partial");
    expect(JSON.stringify(result)).not.toMatch(/PRIVATE_|confidential|private-repo/);
    expect(mocks.fetch).toHaveBeenCalledTimes(3);
  });

  it("does not cache public visibility across body and later comment advances", async () => {
    mocks.fetch.mockResolvedValueOnce(json(repo())).mockResolvedValueOnce(json(issue({ comments: 2 }))).mockResolvedValueOnce(json(repo({ private: true, visibility: "private" })));
    const body = await github(input, context, cp());
    expect(body.continuation).toBeTruthy();
    await expect(github(input, context, body.continuation as DeepCheckpoint)).rejects.toMatchObject({ status: "access_denied" });
    expect(mocks.fetch.mock.calls.map(call => call[0])).toEqual([api, `${api}/issues/1`, api]);
  });

  it("native path freshly checks again before replies and cannot swallow a new private state", async () => {
    mocks.fetch.mockResolvedValueOnce(json(repo())).mockResolvedValueOnce(json(issue({ comments: 2 }))).mockResolvedValueOnce(json(repo({ private: true, visibility: "private" })));
    await expect(nativeExtract("github", input, context)).rejects.toMatchObject({ status: "access_denied" });
    expect(mocks.fetch).toHaveBeenCalledTimes(3);
  });

  it.each(["deep", "native"])("rejects direct private repository metadata in %s path", async path => {
    mocks.fetch.mockResolvedValueOnce(json(repo({ private: true, visibility: "private", description: "PRIVATE_DESCRIPTION" })));
    const request = { ...input, url: web };
    await expect(path === "deep" ? github(request, context, cp()) : nativeExtract("github", request, context)).rejects.toMatchObject({ status: "access_denied" });
    expect(mocks.fetch).toHaveBeenCalledTimes(1);
  });

  it("native metadata keeps content-language verification together with the new audit record", async () => {
    mocks.fetch.mockResolvedValueOnce(json(repo())).mockResolvedValueOnce(json(issue()));
    const result = await nativeExtract("github", input, context);
    expect(result?.evidence?.[0].metadata).toMatchObject({ marketVerified: false, publicRepositoryVerification: { private: false } });
    expect(result?.evidence?.[0].metadata).toHaveProperty("languageVerified");
  });

  it.each([
    `${api}/issues/2/comments?page=2`, "https://api.github.com/repositories/78/issues/1/comments?page=2",
    "https://api.github.com/repos/private/secret/issues/1/comments?page=2", `${api}/issues/1/comments?page=2&access_token=bad`,
    `${api}/issues/1/comments?page=2&page=3`, `${api}/issues/1/comments?page=2&per_page=100`,
  ])("binds comment cursor to verified repo id and requested issue: %s", async next => {
    mocks.fetch.mockResolvedValueOnce(json(repo()));
    await expect(github(input, context, cp("replies", next))).rejects.toMatchObject({ status: "access_denied" });
    expect(mocks.fetch).toHaveBeenCalledTimes(1);
  });

  it("accepts only the verified numeric repo alias and matching comment identities", async () => {
    mocks.fetch.mockResolvedValueOnce(json(repo())).mockResolvedValueOnce(json([comment()]));
    const next = "https://api.github.com/repositories/77/issues/1/comments?page=2";
    const result = await github(input, context, cp("replies", next));
    expect(result.evidence?.[0].text).toBe("Public reply"); expect(mocks.fetch.mock.calls[1][0]).toBe(next);
  });

  it.each([
    { repository_url: "https://api.github.com/repos/other/private" },
    { html_url: "https://github.com/other/private/issues/1" }, { url: `${api}/issues/2` },
    { repository_url: undefined }, { pull_request: { url: "private" } },
  ])("refuses transferred or mismatched issue response without exposing body: %j", async extra => {
    mocks.fetch.mockResolvedValueOnce(json(repo())).mockResolvedValueOnce(json(issue({ body: "PRIVATE_BODY", ...extra })));
    await expect(github(input, context, cp())).rejects.toMatchObject({ status: "access_denied", message: expect.not.stringContaining("PRIVATE_BODY") });
  });

  it.each([{ issue_url: `${api}/issues/2` }, { html_url: `${web}/issues/2#issuecomment-11` }, { id: undefined }])("refuses comment identity mismatch: %j", async extra => {
    mocks.fetch.mockResolvedValueOnce(json(repo())).mockResolvedValueOnce(json([comment({ body: "PRIVATE_BODY", ...extra })]));
    await expect(github(input, context, cp("replies"))).rejects.toMatchObject({ status: "access_denied", message: expect.not.stringContaining("PRIVATE_BODY") });
  });

  it("rejects a search checkpoint that changes public query before any network request", async () => {
    const next = "https://api.github.com/search/issues?" + new URLSearchParams({ q: "is:private", per_page: "30", page: "2" });
    await expect(github({ kind: "discover", query: "bugs", language: "en" }, context, cp("discover", next))).rejects.toMatchObject({ status: "access_denied" });
    expect(mocks.fetch).not.toHaveBeenCalled();
  });

  it("refuses redirect and changed effective target before response body parsing", async () => {
    const redirect = new Response("PRIVATE_BODY", { status: 301, headers: { location: "https://api.github.com/repos/private/secret" } });
    mocks.fetch.mockResolvedValueOnce(redirect);
    await expect(githubPublicPage(api, context, {})).rejects.toMatchObject({ status: "access_denied" });
    expect(mocks.read).not.toHaveBeenCalled(); expect(mocks.discard).toHaveBeenCalledWith(redirect);
    const changed = json({ private: true, description: "PRIVATE_BODY" }); Object.defineProperty(changed, "url", { value: "https://api.github.com/repos/private/secret" });
    mocks.fetch.mockResolvedValueOnce(changed);
    await expect(githubPublicPage(api, context, {})).rejects.toMatchObject({ status: "access_denied" });
    expect(mocks.read).not.toHaveBeenCalled();
  });

  it("uses generic error messages for non-success and malformed JSON responses", async () => {
    mocks.fetch.mockResolvedValueOnce(new Response("PRIVATE_ERROR_BODY", { status: 403 }));
    await expect(githubPublicPage(api, context, {})).rejects.toMatchObject({ status: "access_denied", message: "GitHub public API request was not accepted" });
    expect(mocks.read).not.toHaveBeenCalled();
    mocks.fetch.mockResolvedValueOnce(new Response("PRIVATE_INVALID_JSON"));
    await expect(githubPublicPage(api, context, {})).rejects.toMatchObject({ status: "failed", message: "GitHub public API returned an undecodable response" });
  });

  it.each([`${input.url}#issuecomment-11`, `${web}/../secret/issues/1`, `${web}/issues/%31`, `${input.url}?token=bad`, "https://github.com.evil.example/a/b/issues/1", "https://github.com/a/b/issues/1\u200b"])("does not normalize unsafe original targets into authority: %s", url => {
    expect(() => githubPublicTarget(url)).toThrow();
  });

  it("checks later API errors and numeric alias against the freshly observed id", async () => {
    mocks.fetch.mockResolvedValueOnce(json(repo()));
    const verified = await verifyPublicGitHubRepository(githubPublicTarget(input.url), context, {});
    expect(() => githubCommentPage(verified, 50, "https://api.github.com/repositories/88/issues/1/comments?page=2")).toThrow();
    expect(() => githubSearchPage("bugs", 30, 1, githubSearchPage("different", 30, 2))).toThrow();
  });
});
