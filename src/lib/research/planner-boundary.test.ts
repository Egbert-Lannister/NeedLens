/** Deterministic protocol fixtures; no real model, credentials, network or research acceptance. */
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ResearchPlan } from "./types";

const fixture = vi.hoisted(() => ({ request: vi.fn() }));
vi.mock("@/lib/ai/provider", () => ({ getAiClient: async () => ({
  client: { chat: { completions: { create: fixture.request } } },
  model: "fixture-model", label: "fixture-model",
}) }));
vi.mock("@/lib/db", () => ({ prisma: {} }));
import { planResearch } from "./planner";

const plan: ResearchPlan = {
  objective: "Why do small teams change API tools?", targetUsers: "Small-team maintainers",
  markets: [{ language: "en", priority: 1 }],
  hypotheses: [{ id: "h1", question: "Which workflow costs drive migration?", importance: "core", requiresDirectFeedback: false }],
  sourceIds: ["github"], tasks: [], assumptions: [],
};
const input = { userId: "fixture-owner", project: { title: "Migration", ideaDescription: plan.objective }, objective: plan.objective, answers: {}, markets: plan.markets, sourceIds: plan.sourceIds };
const response = (count: number) => ({
  choices: [{ finish_reason: "stop", message: { content: JSON.stringify({ questions: [], plan: {
    ...plan,
    tasks: Array.from({ length: count }, (_, i) => ({ id: `t${i}`, kind: "discover", sourceId: "github", query: `workflow migration ${i}`, language: "en", hypothesisIds: ["h1"], rationale: "Read original migration experience" })),
  } }) } }], usage: { prompt_tokens: 20, completion_tokens: 50, total_tokens: 70 },
});
beforeEach(() => fixture.request.mockReset());

describe("initial planning task-count repair boundary", () => {
  it("repairs stop/schema too_big once with the exact server-owned limit available", async () => {
    fixture.request.mockResolvedValueOnce(response(9)).mockResolvedValueOnce(response(4));
    const result = await planResearch(input);
    expect(result.plan?.tasks).toHaveLength(4);
    expect(result.plan?.objective).toBe(input.objective);
    expect(fixture.request).toHaveBeenCalledTimes(2);
    const request = fixture.request.mock.calls[1][0];
    expect(request.messages[0].content).toContain("plan.tasks contains at most 8 tasks");
    const repair = JSON.parse(request.messages[1].content);
    expect(repair.originalInput.planningLimits).toMatchObject({ maxInitialTasks: 8 });
    expect(repair.validation).toMatchObject({ finishReason: "stop", failureKind: "schema", issues: [{ code: "too_big", path: ["plan", "tasks"] }] });
    expect(repair.validation).not.toHaveProperty("message");
    expect(repair.originalInput.markets).toEqual(plan.markets);
    expect(result.usage).toHaveLength(1);
    expect(result.usage[0].totalTokens).toBe(140);
  });

  it("does not add outer requests, relax the schema or accept a sliced plan after a second oversize", async () => {
    fixture.request.mockResolvedValue(response(9));
    await expect(planResearch(input)).rejects.toMatchObject({
      code: "INVALID_MODEL_OUTPUT",
      diagnostics: { attempts: [
        { finishReason: "stop", failureKind: "schema", issues: [{ code: "too_big", path: ["plan", "tasks"] }] },
        { finishReason: "stop", failureKind: "schema", issues: [{ code: "too_big", path: ["plan", "tasks"] }] },
      ] },
    });
    expect(fixture.request).toHaveBeenCalledTimes(2);
  });
});
