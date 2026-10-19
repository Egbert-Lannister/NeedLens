import type { ResearchPlan } from "../types";
import { boundHash, boundMarketKey } from "./bound-evaluation-identity";
import { assertCurrentBoundStatementReview, originalBoundReview } from "./bound-evaluation-reuse";
import { BOUND_SUFFICIENCY_POLICY, type BoundEvaluationWork, type BoundScope, type BoundStatement, type BoundStatementReview, type BoundSufficiencyAudit } from "./bound-evaluation-types";

export const RESOLVED_ORIGINAL_COVERAGE_POLICY = BOUND_SUFFICIENCY_POLICY;
type Work = Pick<BoundEvaluationWork, "statements" | "reviews" | "selections" | "reviewProtocol" | "audiencePolicy" | "sufficiencyPolicy" | "scopeReusePolicy" | "textPolicy" | "reviewFailurePolicy" | "inputFingerprint" | "counterevidencePolicy" | "statementSemanticPolicy" | "reviewContractPolicy">;
type ReviewCheck = { atomic: boolean; assertions: Array<{ assessment: "supported" | "unsupported" | "uncertain" }>;
  qualificationChecks?:Array<{assessment:"warranted"|"unsupported"|"uncertain"}>;
  applicability: { hypothesisFit: "direct" | "contextual" | "irrelevant" | "uncertain"; audienceFit: "match" | "mismatch" | "uncertain" | "not_required";
    actor: string; market: string; role: string; modality: string; counterevidence: string } };

/** A rejected sentence is not automatically an unresolved original. A complete,
 * definite rejection may be retained only as audit when EACH exact original /
 * role binding already has an independently passed interpretation. This never
 * grants the rejected candidate permission to enter any delivered conclusion. */
function definitiveRejection(review: BoundStatementReview,counterevidencePolicy?:BoundEvaluationWork['counterevidencePolicy']): boolean {
  if (review.status !== "needs_revision" || review.limitations.length) return false;
  // assertBoundStatementReview has already validated this normalized check and
  // its complete original locator coverage. No reason-string heuristics.
  const check = (originalBoundReview(review) as BoundStatementReview & { check?: ReviewCheck }).check;
  if (!check?.atomic || !check.assertions.length || check.assertions.some(a => a.assessment === "uncertain") || check.qualificationChecks?.some(q=>q.assessment!=="warranted")) return false;
  const a = check.applicability;
  if ([a.hypothesisFit, a.audienceFit, a.actor, a.market, a.role, a.modality, a.counterevidence].includes("uncertain") ||
      !["addressed", "not_applicable",...(counterevidencePolicy==='visible-omission-witness-v1'?['not_available']:[])].includes(a.counterevidence)) return false;
  // Unsupported assertions or explicit irrelevance are rejected content, not
  // a claim that the original is absent. Non-atomic, incomplete, ambiguous,
  // omitted-counterevidence and merely badly-labelled candidates remain open.
  return check.assertions.every(a => a.assessment === "unsupported") || a.hypothesisFit === "irrelevant";
}

export function boundScopeCoverage(plan: ResearchPlan, work: Work, scope: BoundScope): { accepted: BoundStatement[]; audit: BoundSufficiencyAudit } {
  if (work.sufficiencyPolicy !== undefined && work.sufficiencyPolicy !== RESOLVED_ORIGINAL_COVERAGE_POLICY) throw Error("BOUND_SUFFICIENCY_POLICY_INVALID");
  const statements = work.statements.filter(s => s.hypothesisId === scope.hypothesisId && boundMarketKey(s.market) === boundMarketKey(scope.market));
  const reviews = new Map<string, BoundStatementReview>();
  for (const statement of statements) {
    const matches = work.reviews.filter(r => r.statementId === statement.id);
    if (matches.length !== 1) continue;
    assertCurrentBoundStatementReview(statement, matches[0], { ...work, hypothesis: plan.hypotheses.find(h => h.id === statement.hypothesisId)!, reviewProtocol: work.reviewProtocol ?? "legacy-v1" });
    reviews.set(statement.id, matches[0]);
  }
  const accepted = statements.filter(s => reviews.get(s.id)?.status === "pass");
  const represented = new Set(accepted.flatMap(s => s.selectionRefs));
  const audit: BoundSufficiencyAudit = { scopeId: scope.id, unrepresentedSelectionRefs: scope.selectionRefs.filter(ref => !represented.has(ref)), unresolvedStatementIds: [], retainedRejected: [] };
  for (const statement of statements.filter(s => !accepted.includes(s))) {
    const review = reviews.get(statement.id);
    const covering = accepted.filter(s => statement.bindings.some(b => s.bindings.some(approved => boundHash(approved) === boundHash(b))));
    const fullyCovered = statement.bindings.length > 0 && statement.bindings.every(b => covering.some(s => s.bindings.some(approved => boundHash(approved) === boundHash(b))));
    if (work.sufficiencyPolicy === RESOLVED_ORIGINAL_COVERAGE_POLICY && review && definitiveRejection(review,work.counterevidencePolicy) && fullyCovered) {
      audit.retainedRejected.push({ statementId: statement.id, reviewHash: boundHash(review), coveredByStatementIds: covering.map(s => s.id), reason: "definitively_rejected_and_originals_covered" });
    } else audit.unresolvedStatementIds.push(statement.id);
  }
  return { accepted, audit };
}

export function boundScopeCanDecide(plan: ResearchPlan, work: Work, scope: BoundScope): boolean {
  if (scope.technicalFailures || scope.pendingReviews || scope.withheldOpposition) return false;
  const { audit } = boundScopeCoverage(plan, work, scope);
  return !audit.unrepresentedSelectionRefs.length && !audit.unresolvedStatementIds.length;
}
