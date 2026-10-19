import type { ResearchResponseAudit } from "../model";
import type { BoundEvaluationWork } from "./bound-evaluation-types";

/** Append-only execution history. The full registry is saved once per input;
 * later entries keep only newly completed judgments/reviews, not N full copies. */
export function boundStepAudit(before: BoundEvaluationWork | undefined, after: BoundEvaluationWork | undefined, responses: ResearchResponseAudit[]) {
  if (before===after && !responses.length) return undefined;
  if (!after) return { protocol: "bound-step-audit-v1", kind:"attempted",checkpointCommitted:false,responses };
  if (!before || before.inputFingerprint !== after.inputFingerprint) return {
    protocol: "bound-step-audit-v1", kind: "initialized", checkpointCommitted:true,checkpoint: after,
    ...(before ? { supersededCheckpointHash: before.checkpointHash } : {}), responses,
  };
  return {
    protocol: "bound-step-audit-v1", kind:before.checkpointHash===after.checkpointHash?"attempted":"advanced",checkpointCommitted:before.checkpointHash!==after.checkpointHash, inputFingerprint: after.inputFingerprint,
    previousCheckpointHash: before.checkpointHash, checkpointHash: after.checkpointHash,
    sequence: after.sequence, status: after.status, stage: after.stage, tasks: after.tasks,
    statements: after.statements.slice(before.statements.length), reviews: after.reviews.slice(before.reviews.length),
    draftAudits: after.draftAudits.slice(before.draftAudits.length), reviewAudits: after.reviewAudits.slice(before.reviewAudits.length),
    scopeAssessments:after.scopeAssessments.slice(before.scopeAssessments.length),gapReviews:after.gapReviews.slice(before.gapReviews.length),scopeAudits:after.scopeAudits.slice(before.scopeAudits.length),
    aggregate: after.aggregate, aggregateAudit: after.aggregateAudit, error: after.error, responses,
  };
}
