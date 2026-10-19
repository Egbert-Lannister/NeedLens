/** Synthetic policy integration only; no real model, source, parent cloning or semantic acceptance. */
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import type { EvidenceRecord, ResearchPlan } from "../src/lib/research/types";
import type { ResearchClaim } from "../src/lib/research/v3/types";
const model = vi.hoisted(() => ({ json: vi.fn(() => { throw Error("OFFLINE_MODEL_FORBIDDEN"); }) }));
vi.mock("../src/lib/research/model", async original => ({...await original<typeof import("../src/lib/research/model")>(), researchJson: model.json }));
import { ResearchModelError } from "../src/lib/research/model";
import { currentQuoteFidelityFailure, recordQuoteFidelityBatchFailure } from "../src/lib/research/v3/quote-fidelity-failure";
import { semanticReviewUnits } from "../src/lib/research/v3/semantic-review";
import { currentQuoteFidelity, fidelityBinding, effectiveQuoteReview, QUOTE_FIDELITY_POLICY } from "../src/lib/research/v3/quote-fidelity-policy";
import { fixtureReviewedClaims } from "../src/lib/research/v3/semantic-review.fixtures";
import { auditPhaseTwo, assertPhaseTwoComplete } from "./correction-phase2-contract-v07.mjs";

beforeAll(() => vi.stubGlobal("fetch", () => { throw Error("OFFLINE_NETWORK_FORBIDDEN"); }));
afterAll(() => { expect(model.json).not.toHaveBeenCalled(); vi.unstubAllGlobals(); });
function fixture() {
  const plan: ResearchPlan = {objective: "Synthetic contract only", targetUsers: "Synthetic people", hypotheses: [{id: "h1", question: "Synthetic question?", importance: "core", requiresDirectFeedback: false}], markets: [{language: "en", priority: 1}], sourceIds: ["web"], tasks: [], assumptions: []};
  const evidence: EvidenceRecord[] = [{id: "e1", sourceId: "web", url: "https://example.invalid/synthetic", text: "Synthetic original text.", kind: "discussion", language: "en", hypothesisIds: ["h1"], method: "synthetic_fixture", completeness: "full", retrievedAt: "2026-10-04T00:00:00.000Z", independentKey: "synthetic-one", contentHash: "synthetic-content"}];
  const claim: ResearchClaim = {id: "c1", hypothesisId: "h1", language: "en", semanticKey: "synthetic", statement: "Synthetic engineering interpretation", stance: "support", citations: [{evidenceId: "e1", quote: evidence[0].text}], evidenceIds: ["e1"], limitations: [], relation: "new", independentKeys: ["synthetic-one"]};
  return {plan, evidence, claims: fixtureReviewedClaims({plan, evidence, claims: [claim]})};
}
function audit(input: ReturnType<typeof fixture>, citationRole = "support", extra: Record<string, unknown> = {}) {
  const reviewScope = {runId: "synthetic-correction-run", revision: 2};
  const units = semanticReviewUnits({...input, reviewScope}).map(unit => ({revision: 2, claimId: unit.claim.id!, citationIndex: unit.citationIndex, hypothesisId: unit.claim.hypothesisId, evidenceId: unit.record.id, quote: unit.claim.citations[unit.citationIndex].quote, language: unit.claim.language, region: unit.claim.region, phaseOneRole: unit.review?.role, role: effectiveQuoteReview(unit)?.role || unit.review?.role, grounding: unit.review?.grounding, phaseOneCurrent: Boolean(unit.review), binding: unit.review ? fidelityBinding(unit) : undefined, check: currentQuoteFidelity(unit), failure: currentQuoteFidelityFailure(unit, reviewScope)}));
  return auditPhaseTwo({runId: reviewScope.runId, revision: 2, baseRevision: 1, policy: QUOTE_FIDELITY_POLICY, units, citations: [{hypothesisId: "h1", evidenceId: input.evidence[0].id, quote: input.evidence[0].text, role: citationRole}], rawClaimCount: input.claims.length, dirtyHypothesisIds: ["h1"], ...extra});
}
it("validates a current production content-bound check without treating synthetic fixtures as real review", () => {
  const result = audit(fixture());
  expect(result.passedUnits).toBe(1); expect(result.qualityAcceptance).toBe(false); expect(() => assertPhaseTwoComplete(result)).not.toThrow();
});
it.each(["missing", "old-policy", "changed-phase-one", "malformed-field", "changed-source"])("%s cannot reuse a stale or absent phase2 check", mode => {
  const value = fixture();
  if (mode === "missing") value.claims[0].quoteFidelityChecks = undefined;
  if (mode === "old-policy") value.claims[0].quoteFidelityChecks![0].policyRevision = "obsolete";
  if (mode === "changed-phase-one") value.claims[0].semanticReview!.citations[0].reason += " Changed.";
  if (mode === "malformed-field") value.claims[0].quoteFidelityChecks![0].fields = [];
  if (mode === "changed-source") value.evidence[0].author = "Different original actor";
  const result = audit(value); expect(result.pendingUnits).toBe(1); expect(() => assertPhaseTwoComplete(result)).toThrow(/NOT_COMPLETE/);
});
it("uses production phase2 effective role; accurate but contextual marketing cannot retain phase1 support permission", () => {
  const value = fixture(), check = value.claims[0].quoteFidelityChecks![0];
  check.applicability = {...check.applicability!, audienceFit: "uncertain", hypothesisFit: "contextual", proposedRole: "context"};
  check.effectiveRole = "context";
  const factual = audit(value); expect(factual.passedUnits).toBe(1); expect(factual.units[0].phaseOneRole).toBe("support"); expect(factual.units[0].role).toBe("context"); expect(() => assertPhaseTwoComplete(factual)).toThrow(/NOT_COMPLETE/);
  expect(() => assertPhaseTwoComplete(audit(value, "context"))).not.toThrow();
});
it("reuses a legitimately identical content binding across revision IDs without mutating the old record", () => {
  const before = fixture(), snapshot = JSON.stringify(before), remapped = structuredClone(before);
  remapped.evidence[0].id = "revision2-evidence"; remapped.claims[0].id = "revision2-claim"; remapped.claims[0].evidenceIds = ["revision2-evidence"]; remapped.claims[0].citations[0].evidenceId = "revision2-evidence";
  const result = audit(remapped); expect(result.passedUnits).toBe(1); expect(result.units[0].evidenceId).toBe("revision2-evidence"); expect(JSON.stringify(before)).toBe(snapshot);
});
it("real scoped failure recorder is distinct from pending and cannot authorize citations", () => {
  const value = fixture(), scope = {runId: "synthetic-correction-run", revision: 2};
  value.claims[0].quoteFidelityChecks = undefined;
  const failure = recordQuoteFidelityBatchFailure({claims: value.claims, scope, batch: semanticReviewUnits(value), payload: {synthetic: true}, error: new ResearchModelError("Synthetic", "INVALID_MODEL_OUTPUT", {attempts: [1,2].map(i => ({finishReason: "stop", failureKind: "schema", outputTokens: 1, outputCharacters: 1, responseSha256: String(i).repeat(64)}))})});
  expect(failure).toBeDefined(); value.claims = failure!.claims;
  const limited = {citations: [], conclusion: {opportunity: "uncertain", sufficiency: "insufficient", hypotheses: [{hypothesisId: "h1", status: "insufficient"}]}};
  const result = audit(value, "support", limited);
  expect(result).toMatchObject({technicalFailedUnits: 1, passedUnits: 0, pendingUnits: 0, limitedConclusionValid: true});
  expect(() => assertPhaseTwoComplete(result)).not.toThrow();
  expect(() => assertPhaseTwoComplete(audit(value))).toThrow(/NOT_COMPLETE/);
  value.claims[0].quoteFidelityFailures![0].revision = 1;
  expect(audit(value, "support", limited)).toMatchObject({technicalFailedUnits: 0, pendingUnits: 1});
});
