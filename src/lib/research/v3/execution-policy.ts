import { BOUND_EVALUATION_PROTOCOL, BOUND_SCOPE_REUSE_POLICY, BOUND_SUFFICIENCY_POLICY, BOUND_STATEMENT_SEMANTIC_POLICY, BOUND_REVIEW_CONTRACT_POLICY, BOUND_QUALIFICATION_DRAFT_POLICY } from "./bound-evaluation-types";
import { PROPOSITION_AUDIENCE_ROLE_POLICY } from "./audience-policy";
import { RESEARCH_TEXT_POLICY } from "../text-contract";
import { MODEL_RECOVERY_PROTOCOL } from "../model-recovery";
import { SCOPE_BATCH_POLICY } from "./scope-batching";

/** An explicit migration contract, not defaults inferred while reading history. */
export const RESEARCH_EXECUTION_POLICY_BUNDLE = "research-execution-v4" as const;
export type ResearchExecutionPolicyBundle = "research-execution-v3" | typeof RESEARCH_EXECUTION_POLICY_BUNDLE;
export const BOUND_NEW_RUN_POLICIES = Object.freeze({
  reviewProtocol: "locator-v2",
  audiencePolicy: PROPOSITION_AUDIENCE_ROLE_POLICY,
  scopeReusePolicy: BOUND_SCOPE_REUSE_POLICY,
  sufficiencyPolicy: BOUND_SUFFICIENCY_POLICY,
  textPolicy: RESEARCH_TEXT_POLICY,
  reviewFailurePolicy: "isolated-check-failures-v1",
  citationRolePolicy: "statement-quote-role-v1",
  counterevidencePolicy: "visible-omission-witness-v1",
  statementSemanticPolicy: BOUND_STATEMENT_SEMANTIC_POLICY,
  reviewContractPolicy: BOUND_REVIEW_CONTRACT_POLICY,
  qualificationDraftPolicy: BOUND_QUALIFICATION_DRAFT_POLICY,
  reportPresentationPolicy: "separate-audit-v1",
} as const);
/** Bound-only reassessment cannot silently invalidate or relabel upstream
 * semantic/fidelity reviews. Their original policies are explicitly inherited. */
export const BOUND_REASSESSMENT_POLICIES = Object.freeze({
  reviewProtocol: BOUND_NEW_RUN_POLICIES.reviewProtocol,
  counterevidencePolicy: BOUND_NEW_RUN_POLICIES.counterevidencePolicy,
  statementSemanticPolicy: BOUND_NEW_RUN_POLICIES.statementSemanticPolicy,
  reviewFailurePolicy: BOUND_NEW_RUN_POLICIES.reviewFailurePolicy,
  reviewContractPolicy: BOUND_NEW_RUN_POLICIES.reviewContractPolicy,
  qualificationDraftPolicy: BOUND_NEW_RUN_POLICIES.qualificationDraftPolicy,
  reportPresentationPolicy: BOUND_NEW_RUN_POLICIES.reportPresentationPolicy,
});
export const BOUND_REASSESSMENT_INHERITED_POLICY_KEYS = ["audiencePolicy", "scopeReusePolicy", "sufficiencyPolicy", "textPolicy", "citationRolePolicy"] as const;
const { reviewProtocol, ...evaluationPolicies } = BOUND_NEW_RUN_POLICIES;
export const RESEARCH_EXECUTION_POLICIES = Object.freeze({
  executionPolicyBundle: RESEARCH_EXECUTION_POLICY_BUNDLE,
  evaluationProtocol: BOUND_EVALUATION_PROTOCOL,
  boundReviewProtocol: reviewProtocol,
  ...evaluationPolicies,
  scopeBatchPolicy: SCOPE_BATCH_POLICY,
  modelRecoveryPolicy: MODEL_RECOVERY_PROTOCOL,
} as const);

export function hasCurrentExecutionPolicy(state: object): boolean {
  return Object.entries(RESEARCH_EXECUTION_POLICIES).every(([key, value]) => (state as Record<string, unknown>)[key] === value);
}

/** Old unmarked runs stay old. A named bundle may not silently lose one policy. */
export function assertExecutionPolicyBundle(state: object): void {
  const marker = (state as { executionPolicyBundle?: unknown }).executionPolicyBundle;
  // Validate the original v3 contract without adding the new draft policy.
  // Reading history never migrates its inputs, work identity or model requests.
  if (marker === "research-execution-v3") {
    const values = state as Record<string, unknown>;
    if (values.qualificationDraftPolicy !== undefined || Object.entries(RESEARCH_EXECUTION_POLICIES)
      .filter(([key]) => key !== "executionPolicyBundle" && key !== "qualificationDraftPolicy")
      .some(([key, value]) => values[key] !== value)) throw Error("RESEARCH_EXECUTION_POLICY_BUNDLE_MISMATCH");
    return;
  }
  if (marker !== undefined && (marker !== RESEARCH_EXECUTION_POLICY_BUNDLE || !hasCurrentExecutionPolicy(state)))
    throw Error("RESEARCH_EXECUTION_POLICY_BUNDLE_MISMATCH");
}
