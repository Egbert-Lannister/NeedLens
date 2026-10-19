import type { EvidenceRecord, ResearchTaskSpec } from "../types";

export const GAP_KINDS = ["audience", "pain_intensity", "counterevidence", "alternatives", "switching_cost", "market_difference", "payment_behavior"] as const;
export type GapKind = typeof GAP_KINDS[number];
export type ResearchGap = { id: string; hypothesisId: string; kind: GapKind; language: "zh" | "en"; region?: string; question: string; expectedInformation: string; status: "open" | "answered" | "user_required"; limitation?: string };
export type CitationSemanticReview = {
  textPolicy?: import("../text-contract").ResearchTextPolicy;
  citationIndex: number; audienceFit: "match" | "mismatch" | "uncertain" | "not_required";
  grounding: "explicit" | "qualified" | "unsupported";
  role: "support" | "oppose" | "context" | "irrelevant";
  groundedStatement?: string; reason: string; limitations: string[];
  model: string; reviewedAt: string;
};
export type ClaimSemanticReview = { textPolicy?: import("../text-contract").ResearchTextPolicy; protocolVersion: 1; policyRevision?: string; fingerprint: string; citations: CitationSemanticReview[] };
export type QuoteFidelityAssertion = { fragment: string; assessment: "supported" | "bounded_absence" | "interpretive" | "unsupported" | "uncertain"; quoteSpans: Array<{start:number;end:number;text:string}> };
export type QuoteFidelityField = { fieldRef:string; assertions:QuoteFidelityAssertion[] };
export type QuoteApplicability = { audienceFit:"match"|"mismatch"|"uncertain"|"not_required"; hypothesisFit:"direct"|"contextual"|"irrelevant"|"uncertain"; proposedRole:CitationSemanticReview["role"]; reason:string; quoteSpans:Array<{start:number;end:number;text:string}> };
// New fields are optional only so archived v1 records remain readable. Current
// policy validation requires both; absence never inherits old role permission.
export type QuoteFidelityCheck = { textPolicy?: import("../text-contract").ResearchTextPolicy; protocolVersion:1; policyRevision:string; citationIndex:number; fingerprint:string; semanticFingerprint:string; phase1OutputHash:string; exactQuoteHash:string; candidateRelation:"preserved"|"narrowed"|"changed"|"uncertain"; verdict:"passed"|"rejected"|"uncertain"; fields:QuoteFidelityField[]; applicability?:QuoteApplicability; effectiveRole?:CitationSemanticReview["role"]; model:string; checkedAt:string };
export type QuoteFidelityReviewScope = {runId:string;revision:number};
/** Technical completion, never an AI verdict or evidence permission. Original
 * failed usage stays in ResearchUsage; no successful usage is fabricated here. */
export type QuoteFidelityFailure = {
  textPolicy?: import("../text-contract").ResearchTextPolicy;
  protocolVersion:1;status:"check_failed";runId:string;revision:number;claimId:string;citationIndex:number;
  policyRevision:string;fingerprint:string;semanticFingerprint:string;phase1OutputHash:string;exactQuoteHash:string;
  batchFingerprint:string;requestPayloadSha256:string;batchUnitFingerprints:string[];unitRef:string;
  errorCode:"INVALID_MODEL_OUTPUT"|"MODEL_OUTPUT_TRUNCATED";
  attempts:import("../model").ResearchModelAttemptDiagnostic[];failedAt:string;
};
export type ResearchClaim = { textPolicy?: import("../text-contract").ResearchTextPolicy; id?: string; hypothesisId: string; language: "zh" | "en"; region?: string; semanticKey: string; statement: string; stance: "support" | "oppose" | "context"; citations: Array<{evidenceId:string; quote:string}>; evidenceIds: string[]; limitations: string[]; relation: "new" | "duplicate" | "corroboration" | "contradiction"; independentKeys: string[]; semanticReview?: ClaimSemanticReview; semanticReviewFailures?:import("./semantic-review-failure").SemanticReviewFailure[]; quoteFidelityChecks?:QuoteFidelityCheck[]; quoteFidelityFailures?:QuoteFidelityFailure[]; interpretationPolicy?: string; storageKey?: string };
export type CorrectionItem = { kind: "interpretation" | "audience" | "marketing" | "repost" | "outdated" | "irrelevant" | "restore"; hypothesisId: string; evidenceId?: string; reason: string };
export type CheckpointView = { id: string; sourceId: string; spec: ResearchTaskSpec; pagesRead: number };
export const isExcluded = (record: EvidenceRecord) => record.metadata?.excluded === true || record.metadata?.deleted === true || record.metadata?.superseded === true;
