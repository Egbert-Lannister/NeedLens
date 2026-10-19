import { describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ json: vi.fn(), fetch: vi.fn() }));
vi.mock("@/lib/user-credentials", () => ({ resolveCredentials: vi.fn(async () => ({})), resolveGithubToken: vi.fn(() => undefined) }));
vi.mock("../connectors/transport", async original => ({ ...await original<typeof import("../connectors/transport")>(), jsonFetch: mocks.json, safeFetch: mocks.fetch, responseText: async (r: Response) => r.text() }));
import { github } from "../deep-connectors/public-discussions";
import { checkpoint } from "../deep-connectors/common";
import { buildCollectionDisclosure } from "./collection-disclosure";
import type { ResearchPlan } from "../types";

describe("collection disclosure with actual deep-connector outputs (mock transport only)", () => {
  it("retains real body/reply/status transitions rather than treating returned bodies as complete threads", async () => {
    const plan: ResearchPlan = { objective: "Question", targetUsers: "Users", markets: [{ language: "en", priority: 1 }], hypotheses: [{ id: "h", question: "Need?", importance: "core", requiresDirectFeedback: false }], sourceIds: ["github"], tasks: [], assumptions: [] };
    const input = { kind: "extract" as const, language: "en", url: "https://github.com/a/b/issues/1" }, owner = { userId: "fixture" };
    const api = "https://api.github.com/repos/a/b";
    const repository = () => new Response(JSON.stringify({ id: 77, full_name: "a/b", private: false, visibility: "public", url: api, html_url: "https://github.com/a/b" }));
    const issue = (comments: number) => new Response(JSON.stringify({ id: 1, body: "A concrete user issue description", comments, html_url: input.url, repository_url: api, url: `${api}/issues/1` }));
    mocks.fetch.mockResolvedValueOnce(repository()).mockResolvedValueOnce(issue(1));
    const body = await github(input, owner, checkpoint("github", input, owner.userId));
    mocks.fetch.mockResolvedValueOnce(repository()).mockResolvedValueOnce(new Response(JSON.stringify([{ id: 2, body: "Reply", html_url: input.url + "#issuecomment-2", issue_url: `${api}/issues/1` }])));
    const replies = await github(input, owner, body.continuation!);
    mocks.fetch.mockResolvedValueOnce(repository()).mockResolvedValueOnce(issue(0));
    const noReplies = await github(input, owner, checkpoint("github", input, owner.userId));
    const tasks = [body, replies, noReplies].map((result, i) => ({ id: `t${i}`, spec: JSON.stringify({ ...input, sourceId: "github", hypothesisIds: ["h"] }), status: "completed", attempts: 1, result: JSON.stringify(result) }));
    const disclosure = buildCollectionDisclosure({ plan, evidence: [], tasks });
    expect(disclosure.tasks.map(t => [t.resultStatus, t.body, t.replies])).toEqual([
      ["partial", "complete", "partial"], ["available", "complete", "complete_for_requested_scope"], ["available", "complete", "none_confirmed"],
    ]);
    expect(mocks.json).not.toHaveBeenCalled();
    expect(mocks.fetch.mock.calls.map(call => call[0])).toEqual([
      api, `${api}/issues/1`, api, `${api}/issues/1/comments?per_page=50&page=1`, api, `${api}/issues/1`,
    ]);
    expect(mocks.fetch.mock.calls.every(call => call[3]?.redirects === "reject")).toBe(true);
  });
});
