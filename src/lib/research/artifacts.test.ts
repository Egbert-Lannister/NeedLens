import { beforeEach, describe, expect, it, vi } from "vitest";
import { researchJson } from "./model";
import { generateResearchArtifacts, validateArtifactCitations } from "./artifacts";
import type { EvidenceRecord, ResearchEvaluation, ResearchPlan, UsageRecord } from "./types";

vi.mock("./model", () => ({ researchJson: vi.fn() }));
const usage: UsageRecord = { purpose: "test", model: "test", inputTokens: 1, outputTokens: 2, totalTokens: 3, durationMs: 1, estimatedCostUsd: null, status: "success", createdAt: "2026-09-27T00:00:00Z" };
const plan: ResearchPlan = { objective: "Understand triage", targetUsers: "maintainers", markets: [{ language: "en", priority: 1 }], hypotheses: [{ id: "h1", question: "Is triage time-consuming?", importance: "core", requiresDirectFeedback: true }], sourceIds: ["github"], tasks: [], assumptions: ["Provisional target audience"] };
const evaluation: ResearchEvaluation = { hypotheses: [{ hypothesisId: "h1", status: "insufficient", supportingEvidenceIds: [], opposingEvidenceIds: [], rationale: "No evidence", gaps: ["User feedback"] }], sufficiency: "insufficient", opportunity: "uncertain", summary: "Unknown", marketFindings: [], conflicts: [], unknowns: ["Payment intent unknown"], nextActions: ["Interview maintainers"], needsUserEvidence: true, suggestedTasks: [] };
const input = { userId: "u1", plan, evaluation, evidence: [], mode: "report" as const };
const evidence = ["e1", "e2"].map((id): EvidenceRecord => ({ id, sourceId: "github", url: `https://github.com/example/${id}/issues/1`, text: `Maintainer ${id}: daily triage takes an hour.`, kind: "discussion", language: "en", method: "api", completeness: "full", retrievedAt: "2026-09-27", independentKey: id, contentHash: id, hypothesisIds: ["h1"] }));
const sufficient: ResearchEvaluation = { ...evaluation, hypotheses: [{ hypothesisId: "h1", status: "supported", supportingEvidenceIds: ["e1", "e2"], opposingEvidenceIds: [], rationale: "Two independent maintainers", gaps: [], citations: evidence.map((item) => ({ evidenceId: item.id, quote: item.text })) }], sufficiency: "sufficient", opportunity: "promising", marketFindings: [{ language: "en", summary: "Independent recurring pain", evidenceIds: ["e1", "e2"] }], needsUserEvidence: false };
beforeEach(() => vi.resetAllMocks());

describe("research artifacts", () => {
  it("blocks an ordinary MVP before calling the model when evidence is insufficient", async () => {
    await expect(generateResearchArtifacts({ ...input, mode: "mvp" })).rejects.toThrow("requires sufficient evidence");
    expect(researchJson).not.toHaveBeenCalled();
  });

  it("allows an explicitly labeled low-evidence learning experiment", async () => {
    vi.mocked(researchJson).mockResolvedValueOnce({ data: { report: "# Inconclusive research", actionPlan: "Interview three maintainers; target is proposed", prd: "Test the assumed need using a concierge exercise", prompt: "Build a disposable validation prototype", citations: [] }, usage });
    const result = await generateResearchArtifacts({ ...input, mode: "experiment" });
    expect(result.prd).toContain("UNVALIDATED LEARNING EXPERIMENT");
    expect(result.prompt).toContain("not a validated MVP");
    expect(result.prd).toContain("Payment intent unknown");
    expect(result.usage).toEqual([usage]);
  });

  it("produces report and action plan without silently creating product artifacts", async () => {
    vi.mocked(researchJson).mockResolvedValueOnce({ data: { report: "# Research question remains open", actionPlan: "Collect original statements", citations: [] }, usage });
    const result = await generateResearchArtifacts(input);
    expect(result.prd).toBeUndefined();
    expect(result.prompt).toBeUndefined();
    expect(result.report).toContain("Payment intent unknown");
  });

  it("rejects fabricated references and quotations", () => {
    const record: EvidenceRecord = { id: "e1", sourceId: "github", url: "https://example.com/issue", text: "Triage takes one hour", kind: "user_statement", language: "en", method: "api", completeness: "full", retrievedAt: "2026-09-27", independentKey: "a", contentHash: "h", hypothesisIds: ["h1"] };
    expect(() => validateArtifactCitations(["Proven [evidence:fake]"], [], [record])).toThrow("unknown evidence");
    expect(() => validateArtifactCitations(["Proven [evidence:e1]"], [{ evidenceId: "e1", quote: "User paid $100" }], [record])).toThrow("original evidence");
    expect(() => validateArtifactCitations(["Claim [evidence:e1]"], [{ evidenceId: "e1", quote: "Triage takes one hour" }], [record])).not.toThrow();
  });

  it("does not fall back to canned report text after a provider failure", async () => {
    vi.mocked(researchJson).mockRejectedValueOnce(new Error("API unavailable"));
    await expect(generateResearchArtifacts(input)).rejects.toThrow("API unavailable");
  });

  it("generates a narrow MVP when sufficient promising evidence is actually cited", async () => {
    vi.mocked(researchJson).mockResolvedValueOnce({ data: { report: "Two maintainers describe costly triage [evidence:e1] [evidence:e2]", actionPlan: "Pilot a narrow triage workflow", prd: "Reduce daily manual triage [evidence:e1]", prompt: "Inspect workspace and implement the narrow pilot", citations: sufficient.hypotheses[0].citations }, usage });
    const result = await generateResearchArtifacts({ ...input, evaluation: sufficient, evidence, mode: "mvp" });
    expect(result.prd).toContain("Reduce daily manual triage");
    expect(result.prd).not.toContain("UNVALIDATED LEARNING EXPERIMENT");
    expect(result.report).toContain("https://github.com/example/e1/issues/1");
    expect(result.report).toContain(evidence[0].text);
  });

  it("rejects a report that omits evidence underlying a hypothesis conclusion", async () => {
    vi.mocked(researchJson).mockResolvedValue({ data: { report: "Demand is established", actionPlan: "Build", citations: [] }, usage });
    await expect(generateResearchArtifacts({ ...input, evaluation: sufficient, evidence })).rejects.toThrow("omitted evidence");
    expect(researchJson).toHaveBeenCalledTimes(2);
  });

  it("allows one semantic repair without publishing the invalid first document", async () => {
    vi.mocked(researchJson)
      .mockResolvedValueOnce({ data: { report: "Unsupported claim", actionPlan: "Build", citations: [] }, usage })
      .mockResolvedValueOnce({ data: { report: "Two triage reports [evidence:e1] [evidence:e2]", actionPlan: "Check demand with maintainers", citations: sufficient.hypotheses[0].citations }, usage });
    const result = await generateResearchArtifacts({ ...input, evaluation: sufficient, evidence });
    expect(result.report).not.toContain("Unsupported claim");
    expect(result.report).toContain("Two triage reports");
    expect(result.usage).toHaveLength(2);
    expect(vi.mocked(researchJson).mock.calls[1][3]).toMatchObject({ repair: { validationError: expect.stringContaining("omitted evidence") } });
  });

  it("rejects rewritten quotes even when normalization would have matched", () => {
    const original = [{ ...evidence[0], text: "I paid １００ dollars." }];
    expect(() => validateArtifactCitations(["Cost [evidence:e1]"], [{ evidenceId: "e1", quote: "I paid 100 dollars." }], original)).toThrow("original evidence");
  });
});
