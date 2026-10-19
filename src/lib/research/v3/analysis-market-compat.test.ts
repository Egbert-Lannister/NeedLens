/** Synthetic model contract: never a real provider or research-quality result. */
import { beforeEach, expect, it, vi } from "vitest";
import type { EvidenceRecord, ResearchPlan } from "../types";
const mocks = vi.hoisted(() => ({ json: vi.fn() }));
vi.mock("../model", () => ({ researchJson: mocks.json }));
import { prepareAnalysisChunks, registerAnalysis, selectAnalysisBatch } from "./analysis-scope";
import { extractClaims } from "./claims";

const original = (market: string, verified = true): EvidenceRecord => ({
  id: "e1", sourceId: "github", url: "https://example.invalid/source", text: "I repeat this export manually.",
  language: "en", market, kind: "discussion", method: "fixture", completeness: "full",
  retrievedAt: "2026-10-04T00:00:00Z", hypothesisIds: [], contentHash: "fixture", independentKey: "source",
  metadata: { languageVerified: true, marketVerified: verified },
});
const planFor = (region: string, global = false): ResearchPlan => ({
  objective: "Understand the existing workflow", targetUsers: "Developers", sourceIds: ["github"],
  hypotheses: [{ id: "h1", question: "Is there recurring manual effort?", importance: "core", requiresDirectFeedback: false }],
  markets: [{ language: "en", region, priority: 1 }, ...(global ? [{ language: "en" as const, priority: 2 }] : [])],
  assumptions: [], tasks: [],
});
beforeEach(() => {
  mocks.json.mockReset();
  mocks.json.mockResolvedValue({ data: { claims: [{ hypothesisId: "h1", semanticKey: "manual-export", statement: "The author reports manual export.", stance: "support", passageRefs: ["p0"], limitations: [], relation: "new" }] } });
});

it.each([
  { region: "US", market: "ＵＳ", global: false },
  { region: "ＵＳ", market: "US", global: false },
  { region: "US", market: " ｕｓ ", global: true },
  { region: " ｕｓ ", market: "US", global: true },
])("keeps verified region equivalence through scheduling, extraction and completion: %j", async ({ region, market, global }) => {
  const record = original(market), plan = planFor(region, global);
  const input = { userId: "fixture", runId: "run", revision: 1, plan, evidence: [record], processedKeys: [] };
  const work = selectAnalysisBatch(input);
  expect(work).toHaveLength(1);
  expect(work[0].region).toBe(region);
  const scopedPlan = { ...plan, markets: [plan.markets[0]] };
  const claims = await extractClaims("fixture", scopedPlan, prepareAnalysisChunks(work), []);
  expect(mocks.json).toHaveBeenCalledOnce();
  expect(claims).toHaveLength(1);
  expect(claims[0].region).toBe(region);
  expect(claims[0].citations).toEqual([{ evidenceId: record.id, quote: record.text }]);
  const saved = registerAnalysis(record, work, claims);
  expect(saved.hypothesisIds).toEqual(["h1"]);
  expect(selectAnalysisBatch({ ...input, evidence: [saved], processedKeys: [work[0].key] })).toEqual([]);
  expect(record.hypothesisIds).toEqual([]);
});

it.each([{ market: "GB", verified: true }, { market: "ＵＳ", verified: false }])("does not grant regional scope to another or unverified market: %j", ({ market, verified }) => {
  expect(selectAnalysisBatch({ userId: "fixture", runId: "run", revision: 1, plan: planFor("US"), evidence: [original(market, verified)], processedKeys: [] })).toEqual([]);
  expect(mocks.json).not.toHaveBeenCalled();
});
