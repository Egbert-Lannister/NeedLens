import { createHash } from "node:crypto";
import type { EvidenceRecord, ResearchPlan } from "../types";
import { BOUND_EVALUATION_PROTOCOL, type BoundEvaluationInput, type BoundEvaluationWork, type BoundMarket } from "./bound-evaluation-types";

/** JSON wire identity, not a credential or a claim of semantic correctness. */
export const boundHash = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
export const boundTextHash = (value: string) => createHash("sha256").update(value).digest("hex");
export const boundRegion = (value?: string) => (value || "").normalize("NFKC").trim().toLowerCase();
export const boundMarketKey = (market: BoundMarket) => JSON.stringify([market.language, boundRegion(market.region)]);
export const boundPlanHash = (plan: ResearchPlan) => boundHash(plan);
export const boundEvidenceHash = (evidence: EvidenceRecord[]) => boundHash(evidence);
export function boundInputFingerprint(input: BoundEvaluationInput, reviewProtocol = input.reviewProtocol ?? "locator-v2"): string {
  return boundHash({ protocol: BOUND_EVALUATION_PROTOCOL, userId: input.userId, reviewScope: input.reviewScope,
    ...(reviewProtocol !== "legacy-v1" ? { reviewProtocol } : {}), ...(input.audiencePolicy ? { audiencePolicy: input.audiencePolicy } : {}),
    plan: input.plan, evidence: input.evidence, claims: input.claims, corrections: input.corrections || [],
    sourceStatuses: input.sourceStatuses || [], gaps: input.gaps || [], dirtyHypothesisIds: input.dirtyHypothesisIds || [],
    ...(input.scopeReusePolicy ? {scopeReusePolicy:input.scopeReusePolicy,processedKeys:input.processedKeys||[],reuseParent:input.reuseParent||null} : {}),
    ...(input.sufficiencyPolicy ? {sufficiencyPolicy:input.sufficiencyPolicy}:{}),...(input.textPolicy ? {textPolicy:input.textPolicy}:{}),...(input.reviewFailurePolicy?{reviewFailurePolicy:input.reviewFailurePolicy}:{}),...(input.citationRolePolicy?{citationRolePolicy:input.citationRolePolicy}:{}),
    ...(input.counterevidencePolicy?{counterevidencePolicy:input.counterevidencePolicy}:{}),...(input.reportPresentationPolicy?{reportPresentationPolicy:input.reportPresentationPolicy}:{}),...(input.statementSemanticPolicy?{statementSemanticPolicy:input.statementSemanticPolicy}:{}),...(input.reviewContractPolicy?{reviewContractPolicy:input.reviewContractPolicy}:{}),
    ...(input.qualificationDraftPolicy?{qualificationDraftPolicy:input.qualificationDraftPolicy}:{}) });
}
export function sealBoundWork(work: BoundEvaluationWork): BoundEvaluationWork {
  const { checkpointHash: _previous, ...value } = work; void _previous;
  return { ...value, checkpointHash: boundHash(value) };
}
export function assertBoundWorkIdentity(input: BoundEvaluationInput, work: BoundEvaluationWork) {
  const protocol = work.reviewProtocol ?? "legacy-v1";
  if (!["legacy-v1", "locator-v2"].includes(protocol) || input.reviewProtocol && input.reviewProtocol !== protocol || input.audiencePolicy !== work.audiencePolicy || input.scopeReusePolicy!==work.scopeReusePolicy || input.sufficiencyPolicy!==work.sufficiencyPolicy || input.textPolicy!==work.textPolicy || input.reviewFailurePolicy!==work.reviewFailurePolicy || input.citationRolePolicy!==work.citationRolePolicy ||
      input.counterevidencePolicy!==work.counterevidencePolicy || input.reportPresentationPolicy!==work.reportPresentationPolicy || input.statementSemanticPolicy!==work.statementSemanticPolicy || input.reviewContractPolicy!==work.reviewContractPolicy || input.qualificationDraftPolicy!==work.qualificationDraftPolicy || work.protocol !== BOUND_EVALUATION_PROTOCOL || work.inputFingerprint !== boundInputFingerprint(input, protocol)) throw Error("BOUND_EVALUATION_STALE_INPUT");
  if (sealBoundWork(work).checkpointHash !== work.checkpointHash) throw Error("BOUND_EVALUATION_CHECKPOINT_CHANGED");
}
