/** Offline boundary tests: persisted originals, no network or real model acceptance. */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { readEvidence } from "../evidence";
import type { EvidenceInput, EvidenceRecord, ResearchEvaluation, ResearchPlan } from "../types";
import { evidenceChunks, mergeClaim, selectClaimBatch } from "./claims";
import { selectAnalysisBatch } from "./analysis-scope";
import { fixtureReviewedClaims } from "./semantic-review.fixtures";
import { semanticReviewSummary, semanticReviewUnits } from "./semantic-review";
import { EVALUATION_INPUT_POLICY, evaluateResearch } from "./evaluation";
import { researchJson } from "../model";

vi.mock("../model", async original => ({ ...await original<typeof import("../model")>(), researchJson: vi.fn() }));
const foreign = "RESTRICTED_FOREIGN_BODY: Revisión automática de las fichas del catálogo. Los fabricantes no son las únicas fuentes para los productos y sus datos. Hay que revisar las fichas con una fuente independiente.\nA collection of tools for the open source community and the developers who build them.";
const english = "I have used this application for a year and the sync feature does not work when I need it. The export still works, but our team needs to check the result manually.";
const plan: ResearchPlan = { objective: "Understand workflow friction", targetUsers: "Small teams", markets: [{ language: "en", priority: 1 }], hypotheses: ["h1", "h2"].map(id => ({ id, question: `Does ${id} describe a recurring workflow problem?`, importance: "core", requiresDirectFeedback: false })), sourceIds: ["github"], tasks: [], assumptions: [] };
function persisted(id: string, text: string, hypothesisId: string) {
  const input: EvidenceInput = { sourceId: "github", externalId: `original-${id}`, url: `https://example.org/${id}`, title: "Original material", text, kind: "discussion", retrievedAt: "2026-10-04T00:00:00Z", language: "en", method: "public_native_api", completeness: "full", metadata: { languageVerified: true, languageDetection: "content_word_heuristic", marketVerified: false } };
  return { id, data: JSON.stringify(input), contentHash: `hash-${id}`, independentKey: `source-${id}`, hypothesisIds: JSON.stringify([hypothesisId]) };
}
function oldRecord(row: ReturnType<typeof persisted>): EvidenceRecord {
  return { ...JSON.parse(row.data), id: row.id, contentHash: row.contentHash, independentKey: row.independentKey, hypothesisIds: JSON.parse(row.hypothesisIds) };
}
beforeEach(() => { vi.mocked(researchJson).mockReset(); });

describe("historical language assertion read boundary", () => {
  it("downgrades only unsafe old language metadata without writing or changing original identity", () => {
    const bad = persisted("bad", foreign, "h1"), good = persisted("good", english, "h2"), rows = [bad, good], before = JSON.stringify(rows);
    const [changed, unchanged] = readEvidence(rows);
    expect(changed).toEqual({ ...oldRecord(bad), metadata: { ...oldRecord(bad).metadata, languageVerified: false, languageDetection: "legacy_word_heuristic_unverified_v2" } });
    expect(unchanged).toEqual(oldRecord(good));
    expect(JSON.stringify(unchanged)).toBe(JSON.stringify(oldRecord(good)));
    expect(JSON.stringify(rows)).toBe(before);
    expect(JSON.parse(bad.data).metadata.languageVerified).toBe(true); // Saved historical assertion remains audit-readable.
  });

  it("prevents downgraded prose from entering analysis or supplying cached semantic review units", () => {
    const rows = [persisted("bad", foreign, "h1"), persisted("good", english, "h2")], original = rows.map(oldRecord), evidence = readEvidence(rows);
    const claims = fixtureReviewedClaims({ plan, evidence: original, claims: original.map(record => mergeClaim(undefined, { hypothesisId: record.hypothesisIds[0], language: "en", semanticKey: record.id, statement: "The source describes a workflow problem", stance: "support", evidenceIds: [record.id], independentKeys: [record.independentKey], citations: [{ evidenceId: record.id, quote: record.text }], limitations: [], relation: "new" })) });
    expect(semanticReviewUnits({ plan, evidence: original, claims })).toHaveLength(2);
    const current = semanticReviewUnits({ plan, evidence, claims });
    expect(current).toHaveLength(1); expect(current[0].record.id).toBe("good"); expect(current[0].review).toBeDefined();
    // Chunking preserves original material; both execution selectors enforce eligibility.
    expect(selectClaimBatch(evidenceChunks(evidence), plan).map(chunk => chunk.evidenceId)).toEqual(["good"]);
    const work = selectAnalysisBatch({ userId: "owner", runId: "run", revision: 2, plan, evidence, processedKeys: [] });
    expect(work.every(item => item.chunk.evidenceId === "good")).toBe(true);
    const unaffectedInput = { userId: "owner", runId: "run", revision: 2, plan, processedKeys: [] };
    expect(selectAnalysisBatch({ ...unaffectedInput, evidence: [evidence[1]] }).map(item => item.key))
      .toEqual(selectAnalysisBatch({ ...unaffectedInput, evidence: [original[1]] }).map(item => item.key));
  });

  it.each([
    { dirty: ["h2"], active: ["h0", "h1"], frozen: [] },
    { dirty: ["h1"], active: ["h0"], frozen: ["h1"] },
  ])("invalidates the downgraded finding without invalidating safe frozen findings: $dirty", async ({ dirty, active, frozen }) => {
    const rows = [persisted("bad", foreign, "h1"), persisted("good", english, "h2")], original = rows.map(oldRecord), evidence = readEvidence(rows);
    const claims = fixtureReviewedClaims({ plan, evidence: original, claims: original.map(record => mergeClaim(undefined, { hypothesisId: record.hypothesisIds[0], language: "en", semanticKey: record.id, statement: "The source describes a workflow problem", stance: "support", evidenceIds: [record.id], independentKeys: [record.independentKey], citations: [{ evidenceId: record.id, quote: record.text }], limitations: [], relation: "new" })) });
    const previous: ResearchEvaluation = { hypotheses: original.map(record => ({ hypothesisId: record.hypothesisIds[0], status: "supported", supportingEvidenceIds: [record.id], opposingEvidenceIds: [], citations: [{ evidenceId: record.id, quote: record.text }], rationale: record.id === "bad" ? "UNSAFE_OLD_FROZEN_INTERPRETATION" : "Original English observation", gaps: [] })), sufficiency: "partial", opportunity: "uncertain", summary: "Previous finding", marketFindings: [{ language: "en", summary: "Previous market", evidenceIds: original.map(e => e.id) }], conflicts: [], unknowns: [], nextActions: [], needsUserEvidence: true, suggestedTasks: [], evaluationInputPolicy: EVALUATION_INPUT_POLICY, semanticReviewSummary: semanticReviewSummary({ plan, evidence: original, claims }) };
    const snapshot = JSON.stringify({ evidence: original, evaluation: previous });
    const reached = new Error("OFFLINE_MODEL_INPUT_REACHED");
    vi.mocked(researchJson).mockRejectedValue(reached);
    await expect(evaluateResearch({ userId: "owner", plan, evidence, claims, previous, dirtyHypothesisIds: dirty })).rejects.toBe(reached);
    expect(researchJson).toHaveBeenCalledOnce();
    const context = vi.mocked(researchJson).mock.calls[0][3] as { activeHypothesisRefs: string[]; frozenFindings: { hypothesisRef: string }[] };
    expect(context.activeHypothesisRefs).toEqual(active);
    expect(context.frozenFindings.map(finding => finding.hypothesisRef)).toEqual(frozen);
    expect(JSON.stringify(context)).not.toContain("RESTRICTED_FOREIGN_BODY");
    expect(JSON.stringify(context)).not.toContain("UNSAFE_OLD_FROZEN_INTERPRETATION");
    expect(JSON.stringify({ evidence: original, evaluation: previous })).toBe(snapshot);
  });
});
