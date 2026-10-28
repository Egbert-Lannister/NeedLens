import { beforeEach, describe, expect, it, vi } from "vitest";
import { planResearch, planSchema } from "./planner";
import { planSchema as v3PlanSchema } from "./v3/planning";
import { stablePlanningModelInput } from "./v3/planning-input";
import { researchJson } from "./model";
import type { ResearchPlan, UsageRecord } from "./types";
import type { DecisionFrame } from "./decision-contract";

vi.mock("./model", () => ({ researchJson: vi.fn() }));
const frame: DecisionFrame = {
  protocol: "decision-frame-v1", question: "是否值得先核对真实设计项目？", stage: "explore",
  scope: "小型设计团队的修改、版本确认与交付过程", investmentLimit: "先做项目核对；开发投入尚未约定",
  options: [{ id: "observe", label: "核对真实项目", action: "user_validation" }, { id: "hold", label: "暂缓", action: "hold" }],
};
const plan: ResearchPlan = {
  objective: "研究设计师处理客户修改意见", targetUsers: "小型设计团队", markets: [{ language: "zh", priority: 1 }],
  hypotheses: [{ id: "h", question: "公开材料描述了哪些具体困难和已有办法？", importance: "core", requiresDirectFeedback: false }],
  sourceIds: ["web"], tasks: [{ id: "t", sourceId: "web", kind: "discover", query: "设计 修改意见 版本", language: "zh", hypothesisIds: ["h"], rationale: "核对具体项目自述" }], assumptions: [],
};
const usage: UsageRecord = { purpose: "synthetic", model: "synthetic", inputTokens: 0, outputTokens: 0, totalTokens: 0, durationMs: 0, estimatedCostUsd: null, status: "success", createdAt: "2026-10-25T00:00:00.000Z" };
const input = { userId: "synthetic", project: { title: "设计修改", ideaDescription: plan.objective }, objective: plan.objective, answers: {}, markets: plan.markets, sourceIds: plan.sourceIds };
const respond = (p: ResearchPlan) => vi.mocked(researchJson).mockResolvedValueOnce({ data: { questions: [], plan: p }, usage });
beforeEach(() => vi.resetAllMocks());

describe("explicit decision plan contract", () => {
  it("preserves historical plans without silently adding a decision frame", async () => {
    expect(planSchema.parse(plan)).not.toHaveProperty("decisionFrame");
    expect(v3PlanSchema.parse(plan)).not.toHaveProperty("decisionFrame");
    respond(plan);
    expect((await planResearch(input)).plan).not.toHaveProperty("decisionFrame");
    expect(vi.mocked(researchJson).mock.calls[0][2]).not.toContain("DECISION FRAME:");
  });
  it("persists the proposed frame through both planner contracts and stable recovery input", async () => {
    const current = { ...plan, decisionFrame: frame };
    expect(planSchema.parse(current).decisionFrame).toEqual(frame);
    expect(v3PlanSchema.parse(current).decisionFrame).toEqual(frame);
    const enabled = { ...input, decisionBriefEnabled: true };
    expect(stablePlanningModelInput(enabled).decisionBriefEnabled).toBe(true);
    respond(current);
    expect((await planResearch(enabled)).plan?.decisionFrame).toEqual(frame);
    expect(vi.mocked(researchJson).mock.calls[0][2]).toContain("DECISION FRAME:");
  });
  it("requires a real proposed frame for opted-in runs instead of fabricating one on the server", async () => {
    respond(plan); respond(plan);
    await expect(planResearch({ ...input, decisionBriefEnabled: true })).rejects.toThrow("decisionFrame");
    expect(researchJson).toHaveBeenCalledTimes(2);
  });
  it("rejects duplicate choices and unspecified action kinds before plan approval", () => {
    expect(() => v3PlanSchema.parse({ ...plan, decisionFrame: { ...frame, options: [frame.options[0], frame.options[0]] } })).toThrow();
    expect(() => planSchema.parse({ ...plan, decisionFrame: { ...frame, options: [{ ...frame.options[0], action: "auto_build_and_publish" }, frame.options[1]] } })).toThrow();
  });
});
