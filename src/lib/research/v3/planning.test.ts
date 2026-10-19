/** Offline planner protocol regressions, not model or source-quality acceptance. */
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ResearchPlan, ResearchTaskSpec } from "../types";

const mocks = vi.hoisted(() => ({ planner: vi.fn() }));
vi.mock("../planner", async original => ({ ...await original<typeof import("../planner")>(), planResearch: mocks.planner }));
import { gapKey, initialGaps, planResearch, planSchema } from "./planning";

const task = (index: number): ResearchTaskSpec => ({ id: `task-${index}`, kind: "discover", sourceId: "github", query: `workflow migration ${index}`, language: index % 2 ? "zh" : "en", hypothesisIds: ["h1", "h2"], rationale: "Read one specific migration experience" });
function plan(): ResearchPlan {
  return { objective: "Which workflow barriers matter?", targetUsers: "Small teams", markets: [{ language: "en", priority: 1 }, { language: "zh", priority: 1 }],
    hypotheses: ["h1", "h2"].map(id => ({ id, question: `${id} has an unresolved workflow barrier`, importance: "core", requiresDirectFeedback: false })),
    sourceIds: ["github"], tasks: [task(0), task(1)], assumptions: [] };
}
const run = (p: ResearchPlan) => planResearch({ userId: "fixture-owner", project: { title: "Workflow question", ideaDescription: p.objective }, objective: p.objective, answers: {}, markets: p.markets, sourceIds: p.sourceIds });
beforeEach(() => mocks.planner.mockReset());

describe("v3 focused task planning", () => {
  it("never expands an eight-task initial batch into mechanically generated challenge tasks", async () => {
    const p = plan(); p.tasks = Array.from({ length: 8 }, (_, index) => task(index));
    const originalQueries = p.tasks.map(t => t.query);
    mocks.planner.mockResolvedValue({ questions: [], plan: p, usage: [] });
    const result = await run(p);
    expect(result.plan?.tasks).toHaveLength(8);
    expect(result.plan?.tasks.map(t => t.query)).toEqual(originalQueries);
    expect(result.plan?.tasks.every(t => t.intent === "context" && t.expectedInformation === t.rationale)).toBe(true);
    expect(initialGaps(result.plan!).filter(g => g.kind === "counterevidence" && g.status === "open")).toHaveLength(4);
    for (const id of ["h1/en", "h1/zh", "h2/en", "h2/zh"]) expect(result.plan?.assumptions.join("\n")).toContain(id);
  });

  it("does not use a challenge in one region to conceal the other region's missing check", async () => {
    const p = plan(); p.markets = [{ language: "en", region: "US", priority: 2 }, { language: "en", region: "GB", priority: 1 }];
    p.tasks = [{ ...task(0), region: "US", intent: "challenge", expectedInformation: "Why the current workaround is sufficient" }];
    mocks.planner.mockResolvedValue({ questions: [], plan: p, usage: [] });
    const result = await run(p);
    expect(result.plan?.markets).toEqual(p.markets);
    expect(result.plan?.tasks[0].gapId).toBe(gapKey("h1", "counterevidence", "en", "US"));
    expect(result.plan?.assumptions[0]).toContain("h1/en/GB, h2/en/GB");
    expect(result.plan?.assumptions[0]).not.toContain("h1/en/US");
    expect(initialGaps(result.plan!).filter(g => g.kind === "counterevidence")).toHaveLength(4);
  });

  it("retains all prior assumptions at the schema limit while exposing deferred counterevidence", async () => {
    const p = plan(); p.assumptions = Array.from({ length: 20 }, (_, i) => `Original assumption ${i}`);
    mocks.planner.mockResolvedValue({ questions: [], plan: p, usage: [] });
    const result = await run(p);
    expect(result.plan?.assumptions).toHaveLength(20);
    for (let i = 0; i < 20; i++) expect(result.plan?.assumptions.join("\n")).toContain(`Original assumption ${i}`);
    expect(result.plan?.assumptions[19]).toContain("Counterevidence checks remain open");
    expect(() => planSchema.parse(result.plan)).not.toThrow();
  });

  it("preserves clarification without inventing tasks and tells planning to retain all market counterchecks", async () => {
    const questions = [{ id: "audience", question: "Which users should be studied?" }];
    mocks.planner.mockResolvedValue({ questions, plan: null, usage: [] });
    const result = await run(plan());
    expect(result).toEqual({ questions, plan: null, usage: [] });
    expect(mocks.planner.mock.calls[0][0].history[0].content).toContain("every approved language/region");
    expect(mocks.planner.mock.calls[0][0].history[0].content).toContain("defer remaining checks explicitly");
  });
});
