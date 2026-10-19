import { beforeEach, describe, expect, it, vi } from "vitest";
import { researchJson } from "./model";
import { DEFAULT_MARKETS, INITIAL_PLAN_TASK_LIMIT, PLATFORM_QUERY_GUIDANCE, planResearch, planSchema, researchTaskKey, validateExtractionUrls, validateResearchTasks, validateTaskReadiness } from "./planner";
import type { ResearchPlan, ResearchTaskSpec, UsageRecord } from "./types";

vi.mock("./model", () => ({ researchJson: vi.fn() }));
const usage: UsageRecord = { purpose: "test", model: "test", inputTokens: 1, outputTokens: 2, totalTokens: 3, durationMs: 1, estimatedCostUsd: null, status: "success", createdAt: "2026-09-27T00:00:00Z" };
const task: ResearchTaskSpec = { id: "t1", kind: "discover", sourceId: "github", query: "maintainer issue triage", language: "en", hypothesisIds: ["h1"], rationale: "Find original maintainer workflows" };
const plan: ResearchPlan = { objective: "What slows down issue triage?", targetUsers: "maintainers", markets: DEFAULT_MARKETS, hypotheses: [{ id: "h1", question: "Is manual triage a recurring problem?", importance: "core", requiresDirectFeedback: true }], sourceIds: ["github"], tasks: [task], assumptions: [] };
const input = { userId: "u1", project: { title: "Triage", ideaDescription: "Understand issue triage" }, objective: plan.objective, answers: {}, markets: [], sourceIds: ["github", "reddit"] };
const respond = (data: unknown) => vi.mocked(researchJson).mockResolvedValueOnce({ data, usage });
beforeEach(() => vi.resetAllMocks());

describe("research planner", () => {
  it("requests platform-adapted single-question queries and preserves authored challenge intent", async () => {
    const focused = { ...task, query: "triage automation reverted", intent: "challenge" as const, expectedInformation: "A maintainer's reason for reverting automation, including whether the replacement worked" };
    respond({ questions: [], plan: { ...plan, tasks: [focused] } });
    const result = await planResearch(input);
    expect(result.plan?.tasks).toEqual([focused]);
    const system = vi.mocked(researchJson).mock.calls[0][2];
    expect(system).toContain(PLATFORM_QUERY_GUIDANCE);
    expect(system).toContain("For native GitHub issue search");
    expect(system).toContain("Stack Exchange and Hacker News");
    expect(system).toContain("Counterevidence is a research intent, not a suffix");
    expect(system).toContain("language and region coverage remain independent");
    expect(system).toContain("not a desired number of pages");
  });

  it("does not rewrite approved or historical queries when validating task metadata", () => {
    const original = { ...task, query: "user supplied exact long phrase with every chosen qualifier", intent: "challenge" as const, expectedInformation: "Read the user's intentionally scoped query" };
    expect(validateResearchTasks([original], plan)).toEqual([original]);
    expect(validateResearchTasks([task], plan)).toEqual([task]);
    expect(() => validateResearchTasks([{ ...original, intent: "guaranteed_refutation" as never }], plan)).toThrow();
  });

  it("states the same exact first-batch limit in the prompt, safe repair input and schema", async () => {
    const tasks = Array.from({ length: INITIAL_PLAN_TASK_LIMIT }, (_, i) => ({ ...task, id: `task-${i}`, query: `triage workflow ${i}` }));
    respond({ questions: [], plan: { ...plan, tasks } });
    const result = await planResearch(input);
    expect(result.plan?.tasks).toHaveLength(8);
    const call = vi.mocked(researchJson).mock.calls[0];
    expect(call[2]).toContain("plan.tasks contains at most 8 tasks");
    expect(call[2]).toContain("not 8 per source, market or hypothesis");
    expect(call[2]).toContain("later gap-driven rounds");
    expect(call[2]).toContain("not a total research task, round, time or cost limit");
    expect(call[3]).toMatchObject({ planningLimits: { maxInitialTasks: 8, preferredInitialTaskRange: [2, 4] } });
    expect(() => planSchema.parse({ ...plan, tasks: [...tasks, { ...task, id: "ninth", query: "ninth research question" }] })).toThrow();
  });

  it("rejects nine tasks after one repair rather than silently slicing the proposed plan", async () => {
    const tasks = Array.from({ length: 9 }, (_, i) => ({ ...task, id: `task-${i}`, query: `triage workflow ${i}` }));
    const oversized = { questions: [], plan: { ...plan, tasks } };
    respond(oversized); respond(oversized);
    await expect(planResearch(input)).rejects.toThrow("at most 8 tasks");
    expect(researchJson).toHaveBeenCalledTimes(2);
    expect(oversized.plan.tasks).toHaveLength(9);
    expect(vi.mocked(researchJson).mock.calls[1][3]).toMatchObject({ repair: expect.stringContaining("at most 8 tasks"), planningLimits: { maxInitialTasks: 8 } });
  });

  it("uses bilingual defaults and a selective real model plan without inventing a product", async () => {
    respond({ questions: [], plan });
    const result = await planResearch(input);
    expect(result.plan?.markets).toEqual(DEFAULT_MARKETS);
    expect(result.plan?.tasks).toHaveLength(1);
    expect(result.usage).toEqual([usage]);
    expect(researchJson).toHaveBeenCalledWith("u1", "research_planning", expect.stringContaining("question may need an answer"), expect.objectContaining({ markets: DEFAULT_MARKETS }), expect.anything());
  });

  it("repairs an already answered clarification, including an unknown answer", async () => {
    respond({ questions: [{ id: "audience", question: "Who is the audience?" }], plan: null });
    respond({ questions: [], plan: { ...plan, assumptions: ["Audience provisionally assumed to be maintainers"] } });
    const result = await planResearch({ ...input, answers: { audience: "不知道，先研究" } });
    expect(result.questions).toEqual([]);
    expect(result.plan?.assumptions).toHaveLength(1);
    expect(researchJson).toHaveBeenCalledTimes(2);
    expect(vi.mocked(researchJson).mock.calls[1][3]).toMatchObject({ repair: expect.stringContaining("Do not repeat") });
  });

  it("rejects model attempts to expand approved sources even after repair", async () => {
    const expanded = { ...plan, sourceIds: ["private-database"] };
    respond({ questions: [], plan: expanded });
    respond({ questions: [], plan: expanded });
    await expect(planResearch(input)).rejects.toThrow("unavailable source");
  });

  it("preserves an explicitly prioritized regional market", async () => {
    const markets = [{ language: "zh" as const, region: "CN", priority: 5 }];
    respond({ questions: [], plan: { ...plan, markets, tasks: [{ ...task, language: "zh", region: "CN" }] } });
    expect((await planResearch({ ...input, markets })).plan?.markets).toEqual(markets);
  });

  it("propagates provider failures without mock planning results", async () => {
    vi.mocked(researchJson).mockRejectedValueOnce(new Error("MODEL_NOT_CONFIGURED"));
    await expect(planResearch(input)).rejects.toThrow("MODEL_NOT_CONFIGURED");
  });

  it("rejects a fabricated extraction URL instead of fetching a model-invented page", async () => {
    const invalid = { ...plan, tasks: [{ ...task, kind: "extract", url: "https://github.com/made-up/repo/issues/1" }] };
    respond({ questions: [], plan: invalid });
    respond({ questions: [], plan: invalid });
    await expect(planResearch(input)).rejects.toThrow("not supplied or discovered");
  });

  it("rejects duplicated market entries that would silently omit the other market", async () => {
    const invalid = { ...plan, markets: [DEFAULT_MARKETS[0], DEFAULT_MARKETS[0]] };
    respond({ questions: [], plan: invalid });
    respond({ questions: [], plan: invalid });
    await expect(planResearch(input)).rejects.toThrow("markets or priorities");
  });

  it("can finish planning without endless setup questions when every capability is explicitly unavailable", async () => {
    respond({ questions: [], plan: { ...plan, tasks: [], assumptions: ["Source access is not configured; current findings will remain unknown"] } });
    const result = await planResearch({ ...input, answers: { setup: "Unknown, continue using what is available" }, sourceStatuses: [{ sourceId: "github", status: "needs_configuration", discovery: "needs_configuration", detail: "needs_configuration", message: "Setup required" }] });
    expect(result.plan?.tasks).toEqual([]);
    expect(result.questions).toEqual([]);
    expect(vi.mocked(researchJson).mock.calls[0][3]).toMatchObject({ sourceStatuses: [{ sourceId: "github" }] });
  });
});

describe("scoped task identity", () => {
  const feedTask: ResearchTaskSpec = { ...task, sourceId: "rss", query: undefined, urls: ["https://example.org/feed.xml"] };
  it("plans RSS discovery from a supplied feed without requiring a keyword or new configuration", async () => {
    const feedPlan = { ...plan, sourceIds: ["rss"], tasks: [feedTask] };
    respond({ questions: [], plan: feedPlan });
    const result = await planResearch({ ...input, sourceIds: ["rss"], answers: { feed: "https://example.org/feed.xml" }, sourceStatuses: [{ sourceId: "rss", status: "partial", discovery: "needs_configuration", detail: "available", message: "Supply a feed URL" }] });
    expect(result.plan?.tasks[0].urls).toEqual(feedTask.urls);
  });
  it("rejects invented/private discovery inputs and URLs on unsupported tool shapes", () => {
    const scope = { ...plan, sourceIds: ["rss", "discourse", "github"] };
    expect(() => validateResearchTasks([{ ...feedTask, urls: ["http://127.0.0.1/feed"] }], scope)).toThrow("private");
    expect(() => validateResearchTasks([{ ...feedTask, urls: ["https://user:password@example.org/feed"] }], scope)).toThrow("Credentials");
    expect(() => validateResearchTasks([{ ...feedTask, urls: undefined }], scope)).toThrow();
    expect(() => validateResearchTasks([{ ...task, urls: feedTask.urls }], scope)).toThrow("only for RSS or Discourse");
    expect(() => validateExtractionUrls([feedTask], { answers: {} })).toThrow("Discovery URL was not supplied");
    expect(() => validateExtractionUrls([feedTask], { answers: { feed: feedTask.urls![0] } })).not.toThrow();
  });
  it("includes feed/forum input in task idempotency without changing older keys", () => {
    expect(researchTaskKey(feedTask)).not.toBe(researchTaskKey({ ...feedTask, urls: ["https://other.example.org/feed"] }));
    expect(researchTaskKey({ ...feedTask, urls: ["https://a.example.org/feed?utm_source=x", "https://b.example.org/feed"] })).toBe(researchTaskKey({ ...feedTask, urls: ["https://b.example.org/feed", "https://a.example.org/feed"] }));
    expect(researchTaskKey({ ...task, sourceId: "discourse", urls: ["https://forum.example.org/t/123"] })).toBe(researchTaskKey({ ...task, sourceId: "discourse", urls: ["https://forum.example.org/"] }));
    expect(researchTaskKey(task)).toBe(JSON.stringify(["discover", "github", "en", "", "maintainer issue triage"]));
  });
  it("provided URLs satisfy missing input only, never permission/login/unsupported restrictions", () => {
    const status = { sourceId: "rss", status: "partial" as const, discovery: "needs_configuration" as const, message: "Feed input required" };
    expect(() => validateTaskReadiness([feedTask], [status])).not.toThrow();
    for (const discovery of ["access_denied", "needs_login", "unsupported"] as const) expect(() => validateTaskReadiness([feedTask], [{ ...status, discovery }])).toThrow("currently unavailable");
    expect(() => validateTaskReadiness([{ ...task, sourceId: "youtube", urls: feedTask.urls }], [{ ...status, sourceId: "youtube" }])).toThrow("currently unavailable");
  });
  it("checks the requested capability, not source-wide partial or unverified status", () => {
    const sourceStatuses = [{ sourceId: "github", status: "partial" as const, discovery: "available" as const, detail: "needs_login" as const, message: "Details need login" }];
    expect(() => validateTaskReadiness([task], sourceStatuses)).not.toThrow();
    expect(() => validateTaskReadiness([{ ...task, kind: "extract", url: "https://github.com/a/b/issues/1" }], sourceStatuses)).toThrow("currently unavailable");
    expect(() => validateTaskReadiness([task], [{ ...sourceStatuses[0], discovery: "unverified" }])).not.toThrow();
    expect(() => validateTaskReadiness([task], [{ ...sourceStatuses[0], discovery: "rate_limited" }])).not.toThrow();
  });
  it("applies hypothesis integrity checks to manually edited plans too", () => {
    expect(() => planSchema.parse({ ...plan, hypotheses: [plan.hypotheses[0], plan.hypotheses[0]] })).toThrow("Hypothesis IDs must be unique");
    expect(() => planSchema.parse({ ...plan, hypotheses: [{ ...plan.hypotheses[0], importance: "supporting" }] })).toThrow("core research hypothesis");
  });
  it("deduplicates query whitespace/case and URL tracking, independent of generated IDs", () => {
    expect(researchTaskKey(task)).toBe(researchTaskKey({ ...task, id: "new", query: "  Maintainer   ISSUE triage " }));
    const extract = { ...task, kind: "extract" as const, url: "https://example.com/review?utm_source=x#comments" };
    expect(researchTaskKey(extract)).toBe(researchTaskKey({ ...extract, url: "https://example.com/review" }));
    expect(validateResearchTasks([task, { ...task, id: "second" }], plan)).toHaveLength(1);
    expect(validateResearchTasks([task], plan, [researchTaskKey(task)])).toEqual([]);
  });

  it("rejects out-of-scope regions, sources and hypotheses", () => {
    expect(() => validateResearchTasks([{ ...task, region: "US" }], plan)).toThrow("market");
    expect(() => validateResearchTasks([{ ...task, sourceId: "reddit" }], plan)).toThrow("source");
    expect(() => validateResearchTasks([{ ...task, hypothesisIds: ["invented"] }], plan)).toThrow("hypothesis");
  });

  it("merges same-content tasks across hypotheses without losing evidence applicability", () => {
    const multi = { ...plan, hypotheses: [...plan.hypotheses, { ...plan.hypotheses[0], id: "h2", question: "Which alternatives do maintainers use?" }] };
    const original = structuredClone(task);
    const deduped = validateResearchTasks([task, { ...task, id: "another", hypothesisIds: ["h2"], rationale: "Read the same reports for competing workflows" }], multi);
    expect(deduped).toHaveLength(1);
    expect(deduped[0].hypothesisIds).toEqual(["h1", "h2"]);
    expect(deduped[0].rationale).toContain("competing workflows");
    expect(task).toEqual(original);
  });
});
