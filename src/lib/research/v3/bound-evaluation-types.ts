import type { EvidenceRecord, MarketScope, ResearchEvaluation, ResearchHypothesis, ResearchPlan, SemanticReviewSummary, SourceStatus, UsageRecord } from "../types";
import type { QuoteFidelityReviewScope, ResearchClaim, ResearchGap } from "./types";
import type { PROPOSITION_AUDIENCE_ROLE_POLICY } from "./audience-policy";

export type BoundReviewProtocol = "legacy-v1" | "locator-v2";
export const BOUND_SCOPE_REUSE_POLICY = "confirmed-scope-reuse-v1" as const;
export const BOUND_SUFFICIENCY_POLICY = "resolved-original-coverage-v2" as const;
export const BOUND_COUNTEREVIDENCE_POLICY = "visible-omission-witness-v1" as const;
export const BOUND_REPORT_PRESENTATION_POLICY = "separate-audit-v1" as const;
export const BOUND_STATEMENT_SEMANTIC_POLICY = "evidence-use-qualifications-v1" as const;
export const BOUND_REVIEW_CONTRACT_POLICY = "registered-review-coverage-v1" as const;
export const BOUND_QUALIFICATION_DRAFT_POLICY = "bound-qualification-choice-v1" as const;
export type BoundReviewPolicy = { reviewProtocol?: BoundReviewProtocol; audiencePolicy?: typeof PROPOSITION_AUDIENCE_ROLE_POLICY;
  scopeReusePolicy?: typeof BOUND_SCOPE_REUSE_POLICY; sufficiencyPolicy?: typeof BOUND_SUFFICIENCY_POLICY; textPolicy?: "bounded-narrative-v1"; reviewFailurePolicy?: "isolated-check-failures-v1"; citationRolePolicy?: "statement-quote-role-v1";
  counterevidencePolicy?: typeof BOUND_COUNTEREVIDENCE_POLICY; reportPresentationPolicy?: typeof BOUND_REPORT_PRESENTATION_POLICY;
  statementSemanticPolicy?: typeof BOUND_STATEMENT_SEMANTIC_POLICY; reviewContractPolicy?: typeof BOUND_REVIEW_CONTRACT_POLICY;
  qualificationDraftPolicy?: typeof BOUND_QUALIFICATION_DRAFT_POLICY };

/** Separate protocol: archived free-narrative evaluations never inherit this seal. */
export const BOUND_EVALUATION_PROTOCOL = "bound-statements-v1" as const;
export type BoundRole = "support" | "oppose" | "context";
export type BoundMarket = Pick<MarketScope, "language" | "region">;
export type BoundSelection = {
  ref: string; hypothesisId: string; market: BoundMarket; role: BoundRole;
  evidenceId: string; quote: string; sourceRef: string; reviewIdentity: string;
  contentHash: string; textSha256: string; quoteSha256: string;
  context: { before: string; after: string };
  source: Pick<EvidenceRecord, "sourceId" | "url" | "kind" | "author" | "publishedAt" | "retrievedAt" | "completeness" | "language" | "market" | "independentKey">;
};
export type BoundQualificationCode = "context_not_observation" | "supplier_claim_not_verified" | "quote_lacks_target_observation" | "quote_lacks_payment_observation";
export type BoundQualification = { protocol: typeof BOUND_STATEMENT_SEMANTIC_POLICY; ref: string; code: BoundQualificationCode;
  classification: "interpretive" | "bounded_absence"; selectionRef: string; quoteSha256: string; scope: "selected_quote_only";
  hypothesisId:string; market:BoundMarket; role:BoundRole; contentHash:string;
  text: string; recordHash: string };
export type BoundStatementDraft = { kind: "fact" | "inference"; role: BoundRole; text: string; selectionRefs: string[]; qualifications?: BoundQualification[] };
export type BoundStatement = BoundStatementDraft & {
  id: string; hypothesisId: string; market: BoundMarket; bindings: BoundSelection[];
};
export type BoundStatementReview = {
  technicalFailure?: import("./bound-review-failure").BoundReviewTechnicalFailure;
  statementId: string; statementSha256: string; bindingsSha256: string;
  status: "pass" | "needs_revision" | "uncertain" | "failed";
  reason: string; limitations: string[];
  /** This is a server-owned mapping receipt, NOT a new model review. */
  reuse?: BoundReviewReuse;
};
export type BoundReviewReuse = {
  protocol: "confirmed-scope-review-reuse-v1"; receiptHash: string; scopeDependencyHash: string;
  source: { snapshotId: string; snapshotHash: string; revision: number; compileHash: string; scopeId: string };
  originalStatement: BoundStatement; originalReview: BoundStatementReview;
  selectionMapping: Array<{ from: string; to: string }>;
};
export type BoundScopeReceipt = {
  protocol: typeof BOUND_SCOPE_REUSE_POLICY; scopeId: string; dependencyHash: string; analysisComplete: boolean;
  ownerId: string; runId: string; revision: number;
  reusedFrom?: { snapshotId: string; snapshotHash: string; revision: number; compileHash: string; scopeId: string; dependencyHash: string };
};
export type BoundReuseParent = { ownerId: string; runId: string; revision: number; snapshotId: string; snapshotHash: string;
  plan: ResearchPlan; evidence: EvidenceRecord[]; evaluation: ResearchEvaluation; evidenceIdMap: Array<{from:string;to:string}> };
export type BoundSufficiencyAudit = {scopeId:string;unrepresentedSelectionRefs:string[];unresolvedStatementIds:string[];
  retainedRejected:Array<{statementId:string;reviewHash:string;coveredByStatementIds:string[];reason:"definitively_rejected_and_originals_covered"}>};
export type BoundReviewInput = BoundReviewPolicy & {
  failureScope?: {runId:string;revision:number;inputFingerprint:string;taskId:string};
  userId: string; objective: string; targetUsers: string;
  hypothesis: ResearchHypothesis; market: BoundMarket;
  selections: BoundSelection[]; statements: BoundStatement[];
  technicalFailures: number; counterevidence: BoundSelection[];
};
export type BoundReviewAudit = {
  technicalFailure?: import("./bound-review-failure").BoundReviewTechnicalFailure;
  protocol: string; reviewer: "model"; humanReview: false; scopeHash: string; inputHash: string;
  reviewedStatementIds: string[]; records: BoundStatementReview[]; usage: UsageRecord[];
  complete: boolean; rawResponse?: unknown; error?: { code: string; message: string };
};
export type BoundReviewResult = { reviews: BoundStatementReview[]; audit: BoundReviewAudit };
export type BoundUnknownReason = "no_eligible_evidence" | "technical_review_failed" | "pending_quote_review" | "statement_not_verified" | "unaddressed_counterevidence" | "direct_feedback_missing" | "payment_unverified" | "scope_incomplete" | "opposition_conflict" | "market_difference";
export type BoundScope = {
  id: string; hypothesisId: string; market: BoundMarket; selectionRefs: string[];
  technicalFailures: number; pendingReviews: number; withheldOpposition: number;
  reviewedNonOpposition: Array<{ claimIdentity: string; citationIndex: number; evidenceId: string; quoteSha256: string; reviewIdentity: string; reason: "reviewed_irrelevant" | "reviewed_context_only" }>;
};
export type BoundTask = { id: string; kind: "draft" | "review" | "assess_scope" | "review_gaps" | "aggregate"; scopeId?: string; selectionRefs?: string[]; statementIds?: string[]; status: "pending" | "completed" | "blocked" };
export type BoundScopeAssessment = { scopeId: string; status: "supported" | "refuted" | "conflicted" | "insufficient"; statementIds: string[]; gaps: Array<{ gapId: string; status: "open" | "answered" | "user_required"; statementIds: string[] }> };
export type BoundGapReview = { scopeId: string; hypothesisResolved: boolean; gaps: Array<{ gapId: string; resolved: boolean }> };
export type BoundDraftAudit = { taskId: string; inputHash: string; response: unknown; statementIds: string[]; usage: UsageRecord[];
  qualificationMapping?: Array<{statementIndex:number;choiceIndex:number;selectionRef:string;code:BoundQualificationCode;qualificationRef:string}>;
  repairAudit?: import("../model-field-repair").FieldRepairAudit; validationTrace?: import("../model").ResearchValidationTrace };
export type BoundAggregate = { sufficiency: ResearchEvaluation["sufficiency"]; opportunity: ResearchEvaluation["opportunity"]; statementIds: string[] };
export type BoundEvaluationInput = BoundReviewPolicy & {
  userId: string; plan: ResearchPlan; evidence: EvidenceRecord[]; claims: ResearchClaim[];
  corrections?: unknown[]; sourceStatuses?: SourceStatus[]; gaps?: ResearchGap[];
  reviewScope: QuoteFidelityReviewScope; previous?: ResearchEvaluation | null; dirtyHypothesisIds?: string[];
  processedKeys?: string[]; reuseParent?: BoundReuseParent;
};
export type BoundEvaluationWork = BoundReviewPolicy & {
  protocol: typeof BOUND_EVALUATION_PROTOCOL; inputFingerprint: string;
  checkpointHash: string;
  status: "working" | "blocked" | "completed"; stage: BoundTask["kind"] | "completed";
  sequence: number; scopes: BoundScope[]; selections: BoundSelection[]; tasks: BoundTask[];
  statements: BoundStatement[]; reviews: BoundStatementReview[]; draftAudits: BoundDraftAudit[]; reviewAudits: BoundReviewAudit[];
  scopeAssessments: BoundScopeAssessment[]; gapReviews: BoundGapReview[];
  scopeAudits: Array<{ taskId: string; inputHash: string; response: unknown; usage: UsageRecord[] }>;
  semanticReviewSummary: SemanticReviewSummary; aggregate?: BoundAggregate; aggregateAudit?: { response: unknown; usage: UsageRecord[] };
  scopeReceipts?: BoundScopeReceipt[];
  error?: { code: string; message: string; taskId: string; diagnostics?: unknown };
};
export type BoundEvaluationSeal = BoundReviewPolicy & {
  protocol: typeof BOUND_EVALUATION_PROTOCOL; inputFingerprint: string; planHash: string; evidenceHash: string;
  scopes: BoundScope[]; selections: BoundSelection[]; statements: BoundStatement[]; reviews: BoundStatementReview[];
  scopeAssessments: BoundScopeAssessment[]; gapReviews: BoundGapReview[];
  selectedStatementIds: string[]; compileHash: string;
  scopeReceipts?: BoundScopeReceipt[]; sufficiencyAudit?: BoundSufficiencyAudit[];
};
export type BoundResearchEvaluation = ResearchEvaluation & { boundEvaluation: BoundEvaluationSeal };
export type BoundEvaluationAdvance = { work: BoundEvaluationWork; evaluation?: BoundResearchEvaluation; gaps?: ResearchGap[] };
