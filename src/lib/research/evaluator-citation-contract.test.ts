/** Synthetic protocol tests only. No real review or acceptance is implied. */
import { beforeEach, expect, it, vi } from "vitest";
import { createHash } from "node:crypto";
const offline = vi.hoisted(() => ({ call: vi.fn() }));
vi.mock("./model", async actual => ({ ...await actual<typeof import("./model")>(), researchJson: offline.call }));
vi.mock("@/lib/db", () => ({ prisma: new Proxy({}, { get() { throw Error("NO_DATABASE_CITATION_TEST"); } }) }));
vi.mock("@/lib/ai/provider", () => ({ getAiClient() { throw Error("NO_NETWORK_CITATION_TEST"); } }));
import { evaluationSchema, exactOriginalQuoteSchema, validateEvaluationReferences } from "./evaluator";
import { generateResearchArtifacts } from "./artifacts";
import { renderResearchReport } from "./v3/artifacts";
import { semanticReviewSummary, semanticReviewUnits } from "./v3/semantic-review";
import { fixtureReviewedClaims } from "./v3/semantic-review.fixtures";
import { ISOLATED_REVIEW_FAILURE_POLICY, recordSemanticReviewBatchFailure } from "./v3/semantic-review-failure";
import { ResearchModelError } from "./model";
import type { ResearchClaim } from "./v3/types";
import type { EvidenceRecord, ResearchEvaluation, ResearchPlan, UsageRecord } from "./types";
const hash = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const scope = { runId: "engineering-only", revision: 1 }, policy = ISOLATED_REVIEW_FAILURE_POLICY;
const plan: ResearchPlan = { objective: "Synthetic question", targetUsers: "Synthetic readers", markets: [{ language: "en", priority: 1 }], hypotheses: [{ id: "h1", question: "Synthetic source capability?", importance: "core", requiresDirectFeedback: false }], sourceIds: ["github"], tasks: [], assumptions: [] };
const usage: UsageRecord = { purpose: "test", model: "synthetic", inputTokens: 0, outputTokens: 0, totalTokens: 0, durationMs: 0, estimatedCostUsd: null, status: "success", createdAt: "2026-10-15T00:00:00.000Z" };
function material(quote: string): EvidenceRecord { return { id: "e1", sourceId: "github", url: "https://example.org/synthetic", text: quote + "Another original.", kind: "discussion", language: "en", method: "synthetic", completeness: "full", retrievedAt: usage.createdAt, contentHash: hash(quote), independentKey: "synthetic-one", hypothesisIds: ["h1"] }; }
function claim(quote: string, id = "failed"): ResearchClaim { return { id, hypothesisId: "h1", language: "en", semanticKey: id, statement: "Unapproved synthetic interpretation", stance: "context", citations: [{ evidenceId: "e1", quote }], evidenceIds: ["e1"], independentKeys: ["synthetic-one"], limitations: [], relation: "new" }; }
function finding(): ResearchEvaluation { return { hypotheses: [{ hypothesisId: "h1", status: "insufficient", supportingEvidenceIds: [], opposingEvidenceIds: [], rationale: "Unknown", gaps: ["Unresolved"], citations: [] }], sufficiency: "insufficient", opportunity: "uncertain", summary: "Unknown, not absent", marketFindings: [], conflicts: [], unknowns: ["Not assessed"], nextActions: ["User validation"], needsUserEvidence: true, suggestedTasks: [] }; }
function failedFixture(quote = " Exact original. ", successfulQuote?: string) {
  const evidence = [material(quote)], input = { plan, evidence, claims: [claim(quote)], reviewScope: scope, reviewFailurePolicy: policy };
  const batch = semanticReviewUnits(input), error = new ResearchModelError("Synthetic definite output failure", "INVALID_MODEL_OUTPUT", { attempts: [1, 2].map(i => ({ finishReason: "stop", outputTokens: 1, outputCharacters: 20, failureKind: "json_parse", jsonFailure: "duplicate_keys", responseSha256: hash(i) })) });
  const claims = recordSemanticReviewBatchFailure({ claims: input.claims, batch, scope, policy, payload: { engineering: true }, error })!.claims;
  if (successfulQuote) claims.push(...fixtureReviewedClaims({ ...input, claims: [claim(successfulQuote, "separate-success")] }));
  const evaluation = finding(); evaluation.semanticReviewSummary = semanticReviewSummary({ ...input, claims });
  return { evaluation, evidence, quote };
}
beforeEach(() => offline.call.mockReset());

it.each([" leading and trailing ", "\r\n中文原句。\r\n", "\u00a0Ａe\u0301。\u3000"])("preserves exact quote bytes in evaluation and artifact output: %j", async quote => {
  const evidence = [material(quote)], evaluation = finding();
  evaluation.hypotheses[0].contextCitations = [{ evidenceId: "e1", quote }];
  expect(exactOriginalQuoteSchema.parse(quote)).toBe(quote);
  expect(evaluationSchema.parse(evaluation).hypotheses[0].contextCitations![0].quote).toBe(quote);
  offline.call.mockResolvedValue({ data: { report: "Synthetic source [evidence:e1]", actionPlan: "Validate", citations: [{ evidenceId: "e1", quote }] }, usage });
  const output = await generateResearchArtifacts({ userId: "offline", plan, evaluation, evidence, mode: "report" });
  expect(output.report).toContain("> " + quote.replace(/\r?\n/g, "\n  > "));
  const responseSchema = offline.call.mock.calls[0][4];
  expect(responseSchema.parse({ report: "r", actionPlan: "a", citations: [{ evidenceId: "e1", quote }] }).citations[0].quote).toBe(quote);
});
it.each(["", " \r\n\t", "\u00a0\u3000"])("rejects wholly blank quotations without normalizing valid ones: %j", quote => expect(exactOriginalQuoteSchema.safeParse(quote).success).toBe(false));
it("rejects Unicode normalization and newline replacement as original quote identity", () => {
  const quote = "Start\r\nＡe\u0301。 ", evidence = [material(quote)], evaluation = finding();
  for (const changed of [quote.normalize("NFKC"), quote.replace(/\r\n/g, "\n")]) {
    evaluation.hypotheses[0].contextCitations = [{ evidenceId: "e1", quote: changed }];
    expect(() => validateEvaluationReferences(evaluation, plan, evidence)).toThrow("Background citation does not occur");
  }
});
it("renders a separate complete failed-check ledger without manufacturing a semantic review", () => {
  const { evaluation, evidence } = failedFixture();
  expect(evaluation.semanticReviewSummary).toMatchObject({ totalCitationUnits: 1, reviewedCitationUnits: 0, pendingCitationUnits: 1, audits: [], semanticReviewFailures: { failedCitationUnits: 1 } });
  expect(() => validateEvaluationReferences(evaluation, plan, evidence)).not.toThrow();
  const report = renderResearchReport(plan, evaluation, evidence);
  expect(report).toContain("Failed interpretation checks"); expect(report).toContain("duplicate_keys"); expect(report).toContain("check_failed");
  expect(evaluation.semanticReviewSummary!.audits).toEqual([]);
});
it("accepts only the registered text-policy marker on generated semantic-review audit records", () => {
  const quote=" Exact original. ",evidence=[material(quote)],input={plan,evidence,claims:[claim(quote,"reviewed")],textPolicy:"bounded-narrative-v1" as const};
  const evaluation=finding();evaluation.semanticReviewSummary=semanticReviewSummary({...input,claims:fixtureReviewedClaims(input)});
  expect(evaluation.semanticReviewSummary.audits[0]).toMatchObject({textPolicy:"bounded-narrative-v1"});
  expect(()=>validateEvaluationReferences(evaluation,plan,evidence)).not.toThrow();
  (evaluation.semanticReviewSummary.audits[0] as unknown as {textPolicy:string}).textPolicy="invented";
  expect(()=>validateEvaluationReferences(evaluation,plan,evidence)).toThrow("Invalid AI semantic-review audit contract");
});
it.each(["context", "support", "oppose"] as const)("failed phase-one interpretation does not grant %s permission", role => {
  const { evaluation, evidence, quote } = failedFixture(), h = evaluation.hypotheses[0];
  if (role === "context") h.contextCitations = [{ evidenceId: "e1", quote }];
  else { h.citations = [{ evidenceId: "e1", quote }]; if (role === "support") h.supportingEvidenceIds = ["e1"]; else h.opposingEvidenceIds = ["e1"]; }
  expect(() => validateEvaluationReferences(evaluation, plan, evidence)).toThrow("A failed semantic interpretation cannot become");
});
it("allows a separate successful interpretation only for its exact original and effective role", () => {
  const { evaluation, evidence, quote } = failedFixture(" Exact original. ", " Exact original. ");
  evaluation.hypotheses[0].contextCitations = [{ evidenceId: "e1", quote }];
  expect(() => validateEvaluationReferences(evaluation, plan, evidence)).not.toThrow();
  const other = failedFixture(" Exact original. ", "Another original."); other.evaluation.hypotheses[0].contextCitations = [{ evidenceId: "e1", quote }];
  expect(() => validateEvaluationReferences(other.evaluation, plan, other.evidence)).toThrow("A failed semantic interpretation cannot become");
  evaluation.hypotheses[0].contextCitations = []; evaluation.hypotheses[0].supportingEvidenceIds = ["e1"]; evaluation.hypotheses[0].citations = [{ evidenceId: "e1", quote }];
  expect(() => validateEvaluationReferences(evaluation, plan, evidence)).toThrow("A failed semantic interpretation cannot become");
});
it.each(["quote", "scope", "count", "duplicate", "verdict"])("rejects failed-check ledger tampering: %s", mutation => {
  const { evaluation, evidence } = failedFixture(), failure = evaluation.semanticReviewSummary!.semanticReviewFailures!.audits[0];
  if (mutation === "quote") failure.quote = failure.quote.trim();
  if (mutation === "scope") failure.revision++;
  if (mutation === "count") evaluation.semanticReviewSummary!.semanticReviewFailures!.failedCitationUnits++;
  if (mutation === "duplicate") evaluation.semanticReviewSummary!.semanticReviewFailures!.audits.push(failure);
  if (mutation === "verdict") evaluation.hypotheses[0].status = "supported";
  expect(() => validateEvaluationReferences(evaluation, plan, evidence)).toThrow();
});
