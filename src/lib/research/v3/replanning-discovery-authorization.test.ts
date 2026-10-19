/** Offline model-boundary regressions, not live source or semantic acceptance. */
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { EvidenceRecord, ResearchEvaluation, ResearchPlan, ResearchTaskSpec, UsageRecord } from "../types";
const model = vi.hoisted(() => ({ json: vi.fn() }));
vi.mock("../model", () => ({ researchJson: model.json }));
import { replanResearch } from "./evaluation";

const plan: ResearchPlan = {
  objective: "Understand issue triage", targetUsers: "Maintainers",
  hypotheses: [{ id: "h1", question: "What makes issue triage difficult?", importance: "core", requiresDirectFeedback: true }],
  markets: [{ language: "en", priority: 1 }, { language: "zh", priority: 1 }],
  sourceIds: ["github", "web"], tasks: [], assumptions: [],
};
const evaluation = { hypotheses: [], suggestedTasks: [] } as unknown as ResearchEvaluation;
const usage: UsageRecord = { purpose: "fixture", model: "fixture-only", inputTokens: 1, outputTokens: 1, totalTokens: 2, durationMs: 1, estimatedCostUsd: null, status: "success", createdAt: "2026-10-04T00:00:00.000Z" };
const url = (n: number) => `https://github.com/team${n % 2}/project/issues/${n}`;
function aggregate(): EvidenceRecord {
  return {
    id: "index", sourceId: "github", url: "https://github.com/archive/reports/issues/99", title: "Ecosystem daily digest 2026-10-04",
    text: "# Ecosystem daily digest 2026-10-04\n> Issues: 50 | PRs: 20 | Projects covered: 2 | Generated at: 2026-10-04\n"
      + Array.from({ length: 40 }, (_, i) => `- triage example ${url(i + 1)}`).join("\n"),
    kind: "discussion", language: "en", method: "public_native_api", completeness: "full", retrievedAt: "2026-10-04T00:00:00.000Z",
    independentKey: "index", contentHash: "index", hypothesisIds: ["h1"], metadata: { languageVerified: true },
  };
}
function task(target: string, override: Partial<ResearchTaskSpec> = {}): ResearchTaskSpec {
  return { id: "read-original", kind: "extract", sourceId: "github", url: target, language: "en", hypothesisIds: ["h1"],
    rationale: "Read the actual maintainer account before using the index's interpretation", intent: "challenge", expectedInformation: "Whether the original establishes a triage problem or alternative explanation", ...override };
}
function run(record: EvidenceRecord, next: ResearchTaskSpec) {
  model.json.mockResolvedValue({ data: { tasks: [next] }, usage });
  return replanResearch({ userId: "fixture-owner", plan, evaluation, evidence: [record], completedTaskKeys: [] });
}
beforeEach(() => model.json.mockReset());

describe("replanning only authorizes registered source/market discovery leads", () => {
  it("rejects a URL outside the current window despite its presence in saved aggregate text", async () => {
    await expect(run(aggregate(), task(url(40)))).rejects.toThrow();
    const context = model.json.mock.calls[0][3];
    expect(context.upstreamDiscovery.selected).toHaveLength(24);
    expect(context.upstreamDiscovery.selected.some((lead: { url: string }) => lead.url === url(40))).toBe(false);
  });

  it("does not repair an invisible-character URL into permission to fetch a different target", async () => {
    const record = aggregate();
    record.text += `\n- unverified malformed target https://github.com/team0/project/issues/4\u200b2`;
    await expect(run(record, task(url(42)))).rejects.toThrow();
  });

  it("rejects crossing an English lead into an independently approved Chinese market", async () => {
    await expect(run(aggregate(), task(url(1), { language: "zh" }))).rejects.toThrow();
    expect(model.json.mock.calls[0][3].upstreamDiscovery.selected[0]).toMatchObject({ sourceId: "github", language: "en" });
  });

  it("rejects relabeling a GitHub lead through an independently approved generic web source", async () => {
    await expect(run(aggregate(), task(url(1), { sourceId: "web" }))).rejects.toThrow();
  });

  it("accepts a registered lead with its source and market intact without rewriting the task", async () => {
    const next = task(url(1)), result = await run(aggregate(), next);
    expect(result.tasks).toHaveLength(1);
    expect(result.tasks[0]).toMatchObject(next);
    expect(model.json).toHaveBeenCalledTimes(1);
  });
});
