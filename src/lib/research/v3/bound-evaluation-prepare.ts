import { semanticReviewSummary, semanticReviewUnits } from "./semantic-review";
import { effectiveQuoteReview, currentQuoteFidelity } from "./quote-fidelity-policy";
import { currentQuoteFidelityFailure } from "./quote-fidelity-failure";
import { currentSemanticReviewFailure } from "./semantic-review-failure";
import { isExcluded } from "./types";
import { boundHash, boundInputFingerprint, boundMarketKey, boundTextHash, sealBoundWork } from "./bound-evaluation-identity";
import { BOUND_EVALUATION_PROTOCOL, BOUND_COUNTEREVIDENCE_POLICY, BOUND_REPORT_PRESENTATION_POLICY, BOUND_STATEMENT_SEMANTIC_POLICY, BOUND_QUALIFICATION_DRAFT_POLICY, type BoundEvaluationInput, type BoundEvaluationWork, type BoundScope, type BoundSelection, type BoundTask } from "./bound-evaluation-types";
import { PROPOSITION_AUDIENCE_ROLE_POLICY } from "./audience-policy";
import { applyConfirmedScopeReuse } from "./bound-evaluation-reuse";

export const BOUND_SELECTIONS_PER_TASK = 12;
/** A former AI opposition label is not itself a real-world counterexample.
 * Only two current, explicit, quote-anchored review classifications may dispose
 * of that proposal. Failed/changed/uncertain/revoked units grant no dismissal. */
export function reviewedNonOpposition(unit: ReturnType<typeof semanticReviewUnits>[number]): BoundScope["reviewedNonOpposition"][number] | undefined {
  const check = currentQuoteFidelity(unit), review = unit.review, application = check?.applicability;
  if (!review || review.role === "oppose" || !check || check.verdict !== "passed" || check.candidateRelation !== "preserved" || !application ||
    !application.quoteSpans.length || check.effectiveRole === "oppose") return;
  const irrelevant = review.role === "irrelevant" && application.hypothesisFit === "irrelevant" && application.proposedRole === "irrelevant" && check.effectiveRole === "irrelevant";
  const context = review.role === "context" && application.hypothesisFit === "contextual" && application.proposedRole === "context" && check.effectiveRole === "context" && application.audienceFit !== "uncertain";
  if (!irrelevant && !context) return;
  return { claimIdentity: boundHash({ id: unit.claim.id, fingerprint: unit.fingerprint, statement: unit.claim.statement }), citationIndex: unit.citationIndex,
    evidenceId: unit.record.id, quoteSha256: boundTextHash(unit.claim.citations[unit.citationIndex].quote), reviewIdentity: boundHash({ review, check }), reason: irrelevant ? "reviewed_irrelevant" : "reviewed_context_only" };
}
/** No database/model work. Current quote-fidelity/applicability permissions are
 * rederived, never inherited from a previous report or from model-produced refs. */
export function prepareBoundEvaluation(input: BoundEvaluationInput): BoundEvaluationWork {
  const { plan, evidence, reviewScope } = input;
  if (!reviewScope?.runId || !Number.isSafeInteger(reviewScope.revision) || reviewScope.revision < 1) throw Error("BOUND_EVALUATION_REQUIRES_REVISION");
  if (!input.userId || !plan.hypotheses.length || !plan.markets.length || new Set(plan.hypotheses.map(h => h.id)).size !== plan.hypotheses.length || new Set(plan.markets.map(boundMarketKey)).size !== plan.markets.length || new Set(evidence.map(e => e.id)).size !== evidence.length) throw Error("BOUND_EVALUATION_INVALID_SCOPE");
  if (input.gaps && (new Set(input.gaps.map(g => g.id)).size !== input.gaps.length || input.gaps.some(g => !plan.hypotheses.some(h => h.id === g.hypothesisId) || !plan.markets.some(m => boundMarketKey(m) === boundMarketKey(g))))) throw Error("BOUND_EVALUATION_GAP_SCOPE");
  const reviewProtocol = input.reviewProtocol ?? "locator-v2";
  if (!["locator-v2", "legacy-v1"].includes(reviewProtocol)) throw Error("BOUND_EVALUATION_REVIEW_PROTOCOL");
  if(input.counterevidencePolicy!==undefined&&(input.counterevidencePolicy!==BOUND_COUNTEREVIDENCE_POLICY||reviewProtocol!=="locator-v2"))throw Error("BOUND_EVALUATION_COUNTEREVIDENCE_POLICY");
  if(input.reportPresentationPolicy!==undefined&&input.reportPresentationPolicy!==BOUND_REPORT_PRESENTATION_POLICY)throw Error("BOUND_EVALUATION_REPORT_POLICY");
  if(input.statementSemanticPolicy!==undefined&&(input.statementSemanticPolicy!==BOUND_STATEMENT_SEMANTIC_POLICY||reviewProtocol!=="locator-v2"))throw Error("BOUND_EVALUATION_STATEMENT_SEMANTIC_POLICY");
  if(input.reviewContractPolicy!==undefined&&(input.reviewContractPolicy!=="registered-review-coverage-v1"||reviewProtocol!=="locator-v2"))throw Error("BOUND_EVALUATION_REVIEW_CONTRACT_POLICY");
  if(input.qualificationDraftPolicy!==undefined&&(input.qualificationDraftPolicy!==BOUND_QUALIFICATION_DRAFT_POLICY||input.statementSemanticPolicy!==BOUND_STATEMENT_SEMANTIC_POLICY||reviewProtocol!=="locator-v2"))throw Error("BOUND_EVALUATION_QUALIFICATION_DRAFT_POLICY");
  if (input.audiencePolicy !== undefined && input.audiencePolicy !== PROPOSITION_AUDIENCE_ROLE_POLICY) throw Error("BOUND_EVALUATION_AUDIENCE_POLICY");
  const reviewInput = { plan, evidence, claims: input.claims, corrections: input.corrections, reviewScope, textPolicy:input.textPolicy,reviewFailurePolicy:input.reviewFailurePolicy,
    ...(input.audiencePolicy === PROPOSITION_AUDIENCE_ROLE_POLICY ? { audiencePolicy: input.audiencePolicy } : {}) };
  const units = semanticReviewUnits(reviewInput), selections: BoundSelection[] = [], scopes: BoundScope[] = [];
  for (const [hi, hypothesis] of plan.hypotheses.entries()) for (const [mi, market] of plan.markets.entries()) {
    const scopeUnits = units.filter(u => u.claim.hypothesisId === hypothesis.id && boundMarketKey(u.claim) === boundMarketKey(market));
    const grouped = new Map<string, typeof scopeUnits>();
    for (const u of scopeUnits) {
      const role = effectiveQuoteReview(u);
      if (!role || role.role === "irrelevant" || role.grounding === "unsupported" || isExcluded(u.record)) continue;
      const quote = u.claim.citations[u.citationIndex].quote;
      const key = boundHash([u.record.id, quote, role.role]);
      grouped.set(key, [...(grouped.get(key) || []), u]);
    }
    const refs: string[] = [];
    for (const group of grouped.values()) {
      const first = group[0], record = first.record, quote = first.claim.citations[first.citationIndex].quote;
      const at = record.text.indexOf(quote);
      if (at < 0 || !quote.trim()) throw Error("BOUND_EVALUATION_ORIGINAL_ANCHOR");
      const ref = `b${selections.length}`;
      refs.push(ref);
      selections.push({ ref, hypothesisId: hypothesis.id, market: { language: market.language, ...(market.region ? { region: market.region } : {}) },
        role: effectiveQuoteReview(first)!.role as BoundSelection["role"], evidenceId: record.id, quote,
        sourceRef: record.independentKey, reviewIdentity: boundHash(group.map(u => ({ fingerprint: u.fingerprint, review: u.review, fidelity: currentQuoteFidelity(u) }))),
        contentHash: record.contentHash, textSha256: boundTextHash(record.text), quoteSha256: boundTextHash(quote),
        context: { before: record.text.slice(Math.max(0, at - 250), at), after: record.text.slice(at + quote.length, at + quote.length + 250) },
        source: { sourceId: record.sourceId, url: record.url, kind: record.kind, author: record.author, publishedAt: record.publishedAt,
          retrievedAt: record.retrievedAt, completeness: record.completeness, language: record.language, market: record.market, independentKey: record.independentKey } });
    }
    // Every omitted potential opposition remains a blocker, not an implied
    // absence. This includes revoked/unavailable original citations.
    const opposing = input.claims.filter(c => c.hypothesisId === hypothesis.id && boundMarketKey(c) === boundMarketKey(market) && c.stance === "oppose");
    const dismissed: BoundScope["reviewedNonOpposition"] = [];
    const withheldOpposition = opposing.filter(c => !c.citations.length || c.citations.some((q, citationIndex) => {
      if (selections.some(s => refs.includes(s.ref) && s.role === "oppose" && s.evidenceId === q.evidenceId && s.quote === q.quote)) return false;
      const unit = scopeUnits.find(u => u.claim === c && u.citationIndex === citationIndex), dismissal = unit && reviewedNonOpposition(unit);
      if (!dismissal) return true;
      dismissed.push(dismissal); return false;
    })).length;
    scopes.push({ id: `h${hi}m${mi}`, hypothesisId: hypothesis.id, market: { language: market.language, ...(market.region ? { region: market.region } : {}) }, selectionRefs: refs,
      technicalFailures: scopeUnits.filter(u => currentQuoteFidelityFailure(u, reviewScope)||currentSemanticReviewFailure(u,reviewScope,input.reviewFailurePolicy)).length,
      pendingReviews: scopeUnits.filter(u => !currentQuoteFidelity(u) && !currentQuoteFidelityFailure(u, reviewScope)&&!currentSemanticReviewFailure(u,reviewScope,input.reviewFailurePolicy)).length, withheldOpposition, reviewedNonOpposition: dismissed });
  }
  const tasks: BoundTask[] = scopes.flatMap(scope => {
    const result: BoundTask[] = [];
    for (let offset = 0; offset < scope.selectionRefs.length; offset += BOUND_SELECTIONS_PER_TASK)
      result.push({ id: `${scope.id}-draft-${offset / BOUND_SELECTIONS_PER_TASK}`, kind: "draft", scopeId: scope.id, selectionRefs: scope.selectionRefs.slice(offset, offset + BOUND_SELECTIONS_PER_TASK), status: "pending" });
    result.push({ id: `${scope.id}-assess`, kind: "assess_scope", scopeId: scope.id, status: "pending" }, { id: `${scope.id}-gap-review`, kind: "review_gaps", scopeId: scope.id, status: "pending" });
    return result;
  });
  tasks.push({ id: "aggregate", kind: "aggregate", status: "pending" });
  const summary = semanticReviewSummary(reviewInput);
  summary.limitations.push(`Bound evaluation processes all ${selections.length} eligible registered original/role selections in pages of at most ${BOUND_SELECTIONS_PER_TASK}; no eligible selection is discarded by a global model window. Completed generation/review is not complete source discovery or human acceptance.`);
  const dismissed = scopes.reduce((count, scope) => count + scope.reviewedNonOpposition.length, 0);
  if (dismissed) summary.limitations.push(`${dismissed} original AI opposition proposals have current, quote-anchored non-opposition review classifications. Their original proposals and both review levels remain auditable; this does not prove that real-world counterevidence is absent.`);
  return sealBoundWork(applyConfirmedScopeReuse(input,{ protocol: BOUND_EVALUATION_PROTOCOL, inputFingerprint: boundInputFingerprint(input), checkpointHash: "",
    ...(reviewProtocol === "locator-v2" ? { reviewProtocol } : {}), ...(input.audiencePolicy ? { audiencePolicy: input.audiencePolicy } : {}),
    ...(input.scopeReusePolicy?{scopeReusePolicy:input.scopeReusePolicy}:{}),...(input.sufficiencyPolicy?{sufficiencyPolicy:input.sufficiencyPolicy}:{}),...(input.textPolicy?{textPolicy:input.textPolicy}:{}),...(input.reviewFailurePolicy?{reviewFailurePolicy:input.reviewFailurePolicy}:{}),...(input.citationRolePolicy?{citationRolePolicy:input.citationRolePolicy}:{}),
    ...(input.counterevidencePolicy?{counterevidencePolicy:input.counterevidencePolicy}:{}),...(input.reportPresentationPolicy?{reportPresentationPolicy:input.reportPresentationPolicy}:{}),...(input.statementSemanticPolicy?{statementSemanticPolicy:input.statementSemanticPolicy}:{}),...(input.reviewContractPolicy?{reviewContractPolicy:input.reviewContractPolicy}:{}),
    ...(input.qualificationDraftPolicy?{qualificationDraftPolicy:input.qualificationDraftPolicy}:{}),
    status: "working", stage: tasks[0].kind, sequence: 0, scopes, selections, tasks, statements: [], reviews: [], draftAudits: [], reviewAudits: [], scopeAssessments: [], gapReviews: [], scopeAudits: [], semanticReviewSummary: summary }));
}
