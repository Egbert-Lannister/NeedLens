import type { ResearchEvaluation } from "../types";

/** Explicit outbound conclusion projection. Never spread the evaluation: new
 * audit/checkpoint fields can contain rejected interpretations and originals. */
export function evaluationModelContext(evaluation:ResearchEvaluation,includeContextCitations=true){
  const review=evaluation.semanticReviewSummary;
  return {
    sufficiency:evaluation.sufficiency,opportunity:evaluation.opportunity,summary:evaluation.summary,
    hypotheses:evaluation.hypotheses.map(h=>({hypothesisId:h.hypothesisId,status:h.status,rationale:h.rationale,gaps:h.gaps,
      supportingEvidenceIds:h.supportingEvidenceIds,opposingEvidenceIds:h.opposingEvidenceIds,citations:h.citations,
      ...(includeContextCitations?{contextCitations:h.contextCitations}:{})})),
    marketFindings:evaluation.marketFindings,conflicts:evaluation.conflicts,unknowns:evaluation.unknowns,nextActions:evaluation.nextActions,
    needsUserEvidence:evaluation.needsUserEvidence,needsPublicEvidence:evaluation.needsPublicEvidence,suggestedTasks:evaluation.suggestedTasks,
    ...(review?{semanticReviewSummary:{reviewer:review.reviewer,protocolVersion:review.protocolVersion,
      totalCitationUnits:review.totalCitationUnits,reviewedCitationUnits:review.reviewedCitationUnits,pendingCitationUnits:review.pendingCitationUnits,
      limitations:review.limitations,quoteFidelity:review.quoteFidelity}}:{}),
  };
}
