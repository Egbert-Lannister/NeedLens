import { beforeEach, describe, expect, it, vi } from "vitest";
import { researchJson } from "./model";
import { enforceEvidenceGuardrails, evaluateResearch, independentEvidenceCount, replanResearch, validateEvaluationReferences } from "./evaluator";
import { researchTaskKey } from "./planner";
import type { EvidenceRecord, ResearchEvaluation, ResearchPlan, UsageRecord } from "./types";

vi.mock("./model", () => ({ researchJson: vi.fn() }));
const usage: UsageRecord = { purpose: "test", model: "test", inputTokens: 1, outputTokens: 2, totalTokens: 3, durationMs: 1, estimatedCostUsd: null, status: "success", createdAt: "2026-09-27T00:00:00Z" };
const plan: ResearchPlan = { objective: "Understand triage", targetUsers: "maintainers", markets: [{ language: "en", priority: 1 }], hypotheses: [{ id: "h1", question: "Is triage time-consuming?", importance: "core", requiresDirectFeedback: true }], sourceIds: ["github", "reddit"], tasks: [], assumptions: [] };
const makeEvidence = (id: string, changes: Partial<EvidenceRecord> = {}): EvidenceRecord => ({ id, sourceId: "github", url: `https://example.com/${id}`, text: "I spend two hours each day triaging issues.", kind: "user_statement", retrievedAt: "2026-09-27T00:00:00Z", language: "en", method: "api", completeness: "full", independentKey: id, contentHash: id, hypothesisIds: ["h1"], ...changes });
const records = [makeEvidence("e1"), makeEvidence("e2", { text: "Daily issue triage takes an hour of my time." })];
const finding = (): ResearchEvaluation => ({ hypotheses: [{ hypothesisId: "h1", status: "supported", supportingEvidenceIds: ["e1", "e2"], opposingEvidenceIds: [], rationale: "Two maintainers report a daily cost", gaps: [], citations: records.map((record) => ({ evidenceId: record.id, quote: record.text })) }], sufficiency: "sufficient", opportunity: "promising", summary: "Recurring triage cost", marketFindings: [{ language: "en", summary: "Recurring triage", evidenceIds: ["e1", "e2"] }], conflicts: [], unknowns: [], nextActions: [], needsUserEvidence: false, suggestedTasks: [] });
beforeEach(() => vi.resetAllMocks());

describe("evidence reference integrity", () => {
  it("rejects an invented evidence ID or a quotation absent from original text", () => {
    const badId = finding();
    badId.hypotheses[0].supportingEvidenceIds.push("invented");
    expect(() => validateEvaluationReferences(badId, plan, records)).toThrow("Unknown evidence");
    const badQuote = finding();
    badQuote.hypotheses[0].citations![0].quote = "I paid $100 for this product";
    expect(() => validateEvaluationReferences(badQuote, plan, records)).toThrow("original evidence");
  });

  it("requires a quote for every used ID and the approved hypothesis association", () => {
    const noQuote = finding();
    noQuote.hypotheses[0].citations = [];
    expect(() => validateEvaluationReferences(noQuote, plan, records)).toThrow("original-text citation");
    expect(() => validateEvaluationReferences(finding(), plan, [{ ...records[0], hypothesisIds: [] }, records[1]])).toThrow("not linked");
  });
});

describe("research evaluation guardrails", () => {
  it("counts upstream and identical-content clusters, not platform names", () => {
    expect(independentEvidenceCount([records[0], makeEvidence("r2", { sourceId: "reddit", independentKey: "e1" })])).toBe(1);
    expect(independentEvidenceCount([records[0], makeEvidence("r2", { sourceId: "reddit", contentHash: "e1" })])).toBe(1);
    expect(independentEvidenceCount(records)).toBe(2);
    const correlated = [records[0], { ...records[1], independentKey: "e1" }];
    expect(enforceEvidenceGuardrails(finding(), plan, correlated).sufficiency).toBe("partial");
  });

  it("does not turn empty evidence into a negative opportunity verdict", () => {
    const result = finding();
    result.hypotheses[0] = { ...result.hypotheses[0], status: "refuted", supportingEvidenceIds: [], opposingEvidenceIds: [], citations: [] };
    result.marketFindings = [];
    result.opportunity = "unpromising";
    const guarded = enforceEvidenceGuardrails(result, plan, []);
    expect(guarded.sufficiency).toBe("insufficient");
    expect(guarded.opportunity).toBe("uncertain");
    expect(guarded.hypotheses[0].status).toBe("insufficient");
    expect(guarded.unknowns.join(" ")).toContain("payment remains unknown");
  });

  it("does not substitute marketing snippets for required direct feedback", () => {
    const snippets = records.map((record) => ({ ...record, kind: "search_snippet" as const, completeness: "snippet" as const }));
    const guarded = enforceEvidenceGuardrails(finding(), plan, snippets);
    expect(guarded.needsUserEvidence).toBe(true);
    expect(guarded.hypotheses[0].status).toBe("insufficient");
    expect(guarded.sufficiency).toBe("partial");
    expect(guarded.opportunity).toBe("uncertain");
  });

  it("does not automatically treat arbitrary user-imported documents as direct feedback", () => {
    const manual = records.map((record) => ({ ...record, kind: "manual" as const }));
    expect(enforceEvidenceGuardrails(finding(), plan, manual).hypotheses[0].status).toBe("insufficient");
    expect(enforceEvidenceGuardrails(finding(), plan, manual.map((record) => ({ ...record, metadata: { directFeedbackVerified: true } }))).hypotheses[0].status).toBe("supported");
  });

  it("keeps missing requested-market coverage and payment evidence unknown", () => {
    const guarded = enforceEvidenceGuardrails(finding(), { ...plan, markets: [...plan.markets, { language: "zh", priority: 1 }] }, records);
    expect(guarded.sufficiency).toBe("partial");
    expect(guarded.unknowns.join(" ")).toContain("zh");
    expect(guarded.unknowns.join(" ")).toContain("payment remains unknown");
  });

  it("does not equate a cited public willingness-to-pay statement with verified purchases", () => {
    const publicClaims = [makeEvidence("e1", { text: "I would pay for an easier issue triage workflow." }), records[1]];
    const evaluation = finding();
    evaluation.hypotheses[0].citations = publicClaims.map((item) => ({ evidenceId: item.id, quote: item.text }));
    const guarded = enforceEvidenceGuardrails(evaluation, plan, publicClaims, ["e1"]);
    expect(guarded.unknowns.join(" ")).toContain("conversion remain unverified");
    expect(guarded.unknowns.join(" ")).toContain("self-reports");
  });

  it("does not equate a search locale with verified content-language coverage", () => {
    const unverified = records.map((record) => ({ ...record, metadata: { languageVerified: false } }));
    const guarded = enforceEvidenceGuardrails(finding(), plan, unverified);
    expect(guarded.sufficiency).toBe("partial");
    expect(guarded.unknowns.join(" ")).toContain("Market coverage is incomplete: en");
  });

  it("does not equate requested region metadata with verified geographic provenance", () => {
    const regionalPlan = { ...plan, markets: [{ language: "en" as const, priority: 1, region: "US" }] };
    const unverified = records.map((record) => ({ ...record, market: "US", metadata: { languageVerified: true, marketVerified: false } }));
    const guarded = enforceEvidenceGuardrails(finding(), regionalPlan, unverified);
    expect(guarded.sufficiency).toBe("partial");
    expect(guarded.unknowns.join(" ")).toContain("en / US");
  });

  it("returns real model evaluation with usage, preserving evidence quality checks", async () => {
    vi.mocked(researchJson).mockResolvedValueOnce({ data: { evaluation: finding(), paymentEvidenceIds: [] }, usage });
    const result = await evaluateResearch({ userId: "u1", plan, evidence: records });
    expect(result.evaluation.sufficiency).toBe("sufficient");
    expect(result.usage).toEqual([usage]);
    expect(researchJson).toHaveBeenCalledWith("u1", "research_evaluation", expect.any(String), expect.objectContaining({ independentUpstreamCount: 2 }), expect.anything());
  });

  it("discloses bounded-context omissions and does not claim corpus-wide sufficiency", async () => {
    const many = [...records, ...Array.from({ length: 60 }, (_, index) => makeEvidence(`new${index}`, { text: "Additional original discussion. ".repeat(1000) }))];
    vi.mocked(researchJson).mockResolvedValueOnce({ data: { evaluation: finding(), paymentEvidenceIds: [] }, usage });
    const result = await evaluateResearch({ userId: "u1", plan, evidence: many, previous: finding() });
    expect(result.evaluation.sufficiency).toBe("partial");
    expect(result.evaluation.unknowns.join(" ")).toContain("Bounded evidence review");
    const submitted = vi.mocked(researchJson).mock.calls[0][3] as { evidence: EvidenceRecord[]; contextWarning: string };
    expect(submitted.evidence.length).toBeLessThanOrEqual(48);
    expect(submitted.evidence.reduce((sum, record) => sum + record.text.length, 0)).toBeLessThanOrEqual(64_000);
    expect(submitted.contextWarning).toContain("not a comprehensive assessment");
    expect(many[2].text.length).toBeGreaterThan(4000);
  });

  it("repairs an invented quote once and never returns the invalid conclusion", async () => {
    const invalid = finding();
    invalid.hypotheses[0].citations![0].quote = "A fabricated quote";
    vi.mocked(researchJson)
      .mockResolvedValueOnce({ data: { evaluation: invalid, paymentEvidenceIds: [] }, usage })
      .mockResolvedValueOnce({ data: { evaluation: finding(), paymentEvidenceIds: [] }, usage });
    const result = await evaluateResearch({ userId: "u1", plan, evidence: records });
    expect(result.usage).toHaveLength(2);
    expect(result.evaluation.hypotheses[0].citations![0].quote).toBe(records[0].text);
    expect(vi.mocked(researchJson).mock.calls[1][3]).toMatchObject({ repair: { validationError: expect.stringContaining("original evidence") } });
  });

  it("fails closed after one unsuccessful semantic repair", async () => {
    const invalid = finding();
    invalid.hypotheses[0].citations![0].quote = "A fabricated quote";
    vi.mocked(researchJson).mockResolvedValue({ data: { evaluation: invalid, paymentEvidenceIds: [] }, usage });
    await expect(evaluateResearch({ userId: "u1", plan, evidence: records })).rejects.toThrow("after one repair");
    expect(researchJson).toHaveBeenCalledTimes(2);
  });

  it("deduplicates completed replan tasks and rejects new unapproved sources", async () => {
    const task = { id: "t1", kind: "discover" as const, sourceId: "github", query: "triage problems", language: "en" as const, hypothesisIds: ["h1"], rationale: "Find contrasting workflows" };
    vi.mocked(researchJson).mockResolvedValueOnce({ data: { tasks: [task] }, usage });
    expect((await replanResearch({ userId: "u1", plan, evaluation: finding(), evidence: records, completedTaskKeys: [researchTaskKey(task)] })).tasks).toEqual([]);
    vi.mocked(researchJson).mockResolvedValueOnce({ data: { tasks: [{ ...task, sourceId: "private-source" }] }, usage });
    await expect(replanResearch({ userId: "u1", plan, evaluation: finding(), evidence: records, completedTaskKeys: [] })).rejects.toThrow("source");
  });
  it("replans against a known feed URL while retaining configured-source and permission boundaries", async () => {
    const feedUrl = "https://example.org/feed.xml";
    const feedPlan: ResearchPlan = { ...plan, sourceIds: ["rss"], assumptions: [`User supplied feed: ${feedUrl}`] };
    const task = { id: "rss-next", kind: "discover" as const, sourceId: "rss", urls: [feedUrl], language: "en" as const, hypothesisIds: ["h1"], rationale: "Inspect recent source entries for the evidence gap" };
    vi.mocked(researchJson).mockResolvedValueOnce({ data: { tasks: [task] }, usage });
    const status = { sourceId: "rss", status: "partial" as const, discovery: "needs_configuration" as const, message: "Feed URL required" };
    expect((await replanResearch({ userId: "u1", plan: feedPlan, evaluation: finding(), evidence: records, completedTaskKeys: [], sourceStatuses: [status] })).tasks[0].urls).toEqual([feedUrl]);
    vi.mocked(researchJson).mockResolvedValueOnce({ data: { tasks: [{ ...task, urls: ["https://invented.example.org/feed"] }] }, usage });
    await expect(replanResearch({ userId: "u1", plan: feedPlan, evaluation: finding(), evidence: records, completedTaskKeys: [], sourceStatuses: [status] })).rejects.toThrow("Discovery URL was not supplied");
    vi.mocked(researchJson).mockResolvedValueOnce({ data: { tasks: [task] }, usage });
    await expect(replanResearch({ userId: "u1", plan: feedPlan, evaluation: finding(), evidence: records, completedTaskKeys: [], sourceStatuses: [{ ...status, discovery: "access_denied" }] })).rejects.toThrow("currently unavailable");
  });
});
