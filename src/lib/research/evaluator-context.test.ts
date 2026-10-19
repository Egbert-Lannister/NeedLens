import { describe, expect, it, vi } from "vitest";
import { enforceEvidenceGuardrails, evaluationSchema, independentEvidenceCount, validateEvaluationReferences } from "./evaluator";
import { evaluationInformationKeys } from "./v3/information-gain";
import type { EvidenceRecord, ResearchEvaluation, ResearchPlan, SemanticReviewSummary } from "./types";
vi.mock("./model", () => ({ researchJson: vi.fn() }));

const plan: ResearchPlan = { objective: "Understand target audience", targetUsers: "Market vendors", markets: [{ language: "en", priority: 1 }], hypotheses: [{ id: "h1", question: "Do target users have this recurring pain?", importance: "core", requiresDirectFeedback: true }], sourceIds: ["web"], tasks: [], assumptions: [] };
const original: EvidenceRecord = { id: "background", sourceId: "web", url: "https://example.org/listing", text: "Our inventory application has forecasting features.", kind: "product_description", language: "en", method: "api", completeness: "full", retrievedAt: "2026-09-29T00:00:00.000Z", contentHash: "a", independentKey: "vendor", hypothesisIds: ["h1"] };
const audit = (): SemanticReviewSummary => ({ reviewer: "ai", protocolVersion: 1, totalCitationUnits: 1, reviewedCitationUnits: 1, pendingCitationUnits: 0, limitations: ["AI interpretation only"], audits: [{ hypothesisId: "h1", evidenceId: original.id, quote: original.text, originalStatement: "Market vendors need a forecasting product.", groundedStatement: "The vendor advertises a forecasting feature.", audienceFit: "uncertain", grounding: "qualified", role: "context", reason: "Vendor marketing does not establish target-user demand.", limitations: ["No direct customer feedback"], model: "fixture-model", reviewedAt: "2026-09-29T00:00:00.000Z" }] });
const evaluation = (): ResearchEvaluation => ({ hypotheses: [{ hypothesisId: "h1", status: "insufficient", supportingEvidenceIds: [], opposingEvidenceIds: [], citations: [], contextCitations: [{ evidenceId: original.id, quote: original.text }], rationale: "Background only", gaps: ["Target-user behavior remains unknown"] }], sufficiency: "insufficient", opportunity: "uncertain", summary: "No relevant user validation", marketFindings: [{ language: "en", evidenceIds: [original.id], summary: "An English vendor listing exists; audience demand remains unknown" }], conflicts: [], unknowns: [], nextActions: ["Interview target users"], needsUserEvidence: true, suggestedTasks: [] });

describe("background and AI audit reference contracts", () => {
  it("allows exact linked background in a market summary without promoting it to coverage, support or progress", () => {
    const value = evaluation(); value.sufficiency = "sufficient"; value.hypotheses[0].status = "supported";
    expect(() => validateEvaluationReferences(value, plan, [original])).not.toThrow();
    const guarded = enforceEvidenceGuardrails(value, plan, [original]);
    expect(guarded.hypotheses[0].status).toBe("insufficient");
    expect(guarded.hypotheses[0].citations).toEqual([]);
    expect(guarded.sufficiency).not.toBe("sufficient");
    expect(guarded.unknowns.join(" ")).toContain("Market coverage is incomplete");
    expect(evaluationInformationKeys(guarded, [{ id: "gap", hypothesisId: "h1", kind: "audience", language: "en", question: "Who?", expectedInformation: "Target audience", status: "answered" }], [original])).toEqual([]);
  });
  it("retains the classic requirement for verdict originals and rejects background as payment proof", () => {
    const value = evaluation(); value.hypotheses[0].supportingEvidenceIds = [original.id];
    expect(() => validateEvaluationReferences(value, plan, [original])).toThrow("original-text citation");
    expect(() => enforceEvidenceGuardrails(evaluation(), plan, [original], [original.id])).toThrow("Payment claim lacks cited evidence");
  });
  it("rejects background with invented IDs, misattributed hypotheses, absent or empty original text", () => {
    for (const [citation, evidence, message] of [
      [{ evidenceId: "invented", quote: original.text }, original, "Unknown background"],
      [{ evidenceId: original.id, quote: original.text }, { ...original, hypothesisIds: ["other"] }, "not linked"],
      [{ evidenceId: original.id, quote: "Invented customer quote" }, original, "original evidence"],
      [{ evidenceId: original.id, quote: " " }, original, "contract"],
    ] as const) {
      const value = evaluation(); value.hypotheses[0].contextCitations = [citation];
      expect(() => validateEvaluationReferences(value, plan, [evidence as EvidenceRecord])).toThrow(message);
    }
  });
  it("validates every audit's raw original, identity and counters without treating its role as evidence", () => {
    const value = evaluation(); value.semanticReviewSummary = audit();
    expect(() => validateEvaluationReferences(value, plan, [original])).not.toThrow();
    expect(enforceEvidenceGuardrails(value, plan, [original]).hypotheses[0].supportingEvidenceIds).toEqual([]);
    const mutations: Array<(s: SemanticReviewSummary) => void> = [
      s => { s.audits[0].quote = " " + original.text + " "; },
      s => { s.audits[0].evidenceId = "invented"; },
      s => { s.audits[0].hypothesisId = "other"; },
      s => { s.reviewedCitationUnits = 2; },
      s => { s.pendingCitationUnits = 1; },
      s => { s.audits[0].reviewedAt = "yesterday"; },
    ];
    for (const mutate of mutations) { const summary = audit(); mutate(summary); expect(() => validateEvaluationReferences({ ...value, semanticReviewSummary: summary }, plan, [original])).toThrow(); }
  });
  it("does not accept audit-only references as background market citations", () => {
    const value = evaluation(); value.semanticReviewSummary = audit(); value.hypotheses[0].contextCitations = [];
    expect(() => validateEvaluationReferences(value, plan, [original])).toThrow("original-text citation");
  });
  it("keeps historical v1/v2 evaluations without the optional new fields valid", () => {
    const value = evaluation(); delete value.hypotheses[0].contextCitations; value.marketFindings = [];
    expect(evaluationSchema.parse(value)).not.toHaveProperty("semanticReviewSummary");
    expect(() => validateEvaluationReferences(value, plan, [])).not.toThrow();
  });
  it("groups same official product across locale pages even when old caller-provided keys differ", () => {
    const en = { ...original, id: "en", sourceId: "appstore", url: "https://apps.apple.com/us/app/inventory/id123456", independentKey: "old-us", contentHash: "en" };
    const zh = { ...en, id: "zh", language: "zh", url: "https://apps.apple.com/cn/app/inventory/id123456", independentKey: "old-cn", contentHash: "zh", text: "同商品中文版介绍" };
    expect(independentEvidenceCount([en, zh])).toBe(1);
    expect(independentEvidenceCount([en, { ...zh, url: "https://apps.apple.com/cn/app/other/id999999" }])).toBe(2);
    expect(independentEvidenceCount([{ ...en, kind: "review" }, { ...zh, kind: "review" }])).toBe(2);
    expect(independentEvidenceCount([en, { ...zh, sourceId: "googleplay", url: "https://play.google.com/store/apps/details?id=org.inventory" }])).toBe(2);
  });
});
