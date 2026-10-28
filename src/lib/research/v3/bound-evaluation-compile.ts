import { enforceEvidenceGuardrails, independentEvidenceCount, validateEvaluationReferences } from "../evaluator";
import type { EvidenceRecord, HypothesisEvaluation, ResearchEvaluation, ResearchPlan } from "../types";
import { initialGaps } from "./planning";
import { isExcluded, type ResearchGap } from "./types";
import { assertBoundWorkIdentity, boundEvidenceHash, boundHash, boundMarketKey, boundPlanHash, boundTextHash } from "./bound-evaluation-identity";
import { assertCurrentBoundStatementReview, assertScopeReceipts } from "./bound-evaluation-reuse";
import { PROPOSITION_AUDIENCE_ROLE_POLICY } from "./audience-policy";
import { ISOLATED_REVIEW_FAILURE_POLICY } from "./semantic-review-failure";
import { BOUND_CITATION_ROLE_POLICY } from "./bound-citations";
import { boundScopeCoverage, RESOLVED_ORIGINAL_COVERAGE_POLICY } from "./bound-sufficiency-policy";
import { BOUND_EVALUATION_PROTOCOL, BOUND_QUALIFICATION_DRAFT_POLICY, BOUND_STATEMENT_SEMANTIC_POLICY, type BoundEvaluationInput, type BoundEvaluationSeal, type BoundEvaluationWork, type BoundResearchEvaluation, type BoundScope, type BoundStatement, type BoundUnknownReason } from "./bound-evaluation-types";

const unique = <T>(values: T[]) => [...new Set(values)];
const originals = (statements: BoundStatement[]) => [...new Map(statements.flatMap(s => s.bindings).map(b => [boundHash([b.evidenceId, b.quote]), { evidenceId: b.evidenceId, quote: b.quote }])).values()];
const label = (scope: BoundScope) => `[hypothesis:${scope.hypothesisId}] [market:${scope.market.language}${scope.market.region ? `/${scope.market.region}` : ""}]`;
/** Unknown cannot carry model-authored prose or facts. Parameters are only
 * server-registered scope identities; all substantive wording is code-owned. */
export function boundUnknownText(reason: BoundUnknownReason, scope: BoundScope): string {
  const messages: Record<BoundUnknownReason, string> = {
    no_eligible_evidence: "No eligible reviewed original is registered for this scope; this is unknown, not evidence of absence.",
    technical_review_failed: "Original-text review failed technically for this scope. Failed material grants no fact or background permission and remains unresolved.",
    pending_quote_review: "Some original interpretations have no current completed review. They remain unavailable for judgment.",
    statement_not_verified: "Some proposed statements were not independently verified or eligible originals remain unrepresented; their scope is unresolved.",
    unaddressed_counterevidence: "Potential counterevidence remains unaddressed or unavailable. No definite conclusion is authorized for this scope.",
    direct_feedback_missing: "First-hand target-user feedback is missing. Product descriptions and public interest do not verify need, use or payment.",
    payment_unverified: "Actual willingness to pay or paid behavior remains unknown without appropriately verified first-hand evidence.",
    scope_incomplete: "The registered question is not fully resolved by independently reviewed statements; no conclusion is transferred from another market.",
    opposition_conflict: "Registered support and counterevidence conflict. Both remain visible; no side is silently removed.",
    market_difference: "Reviewed statements point in opposite directions across registered markets. This is a between-market difference, not a contradiction established within this market; do not transfer conclusions between markets.",
  };
  return `${label(scope)} ${messages[reason]}`;
}
function acceptedStatements(input: BoundEvaluationInput, work: Pick<BoundEvaluationWork, "statements" | "reviews" | "selections" | "reviewProtocol" | "audiencePolicy" | "scopeReusePolicy" | "textPolicy" | "reviewFailurePolicy" | "inputFingerprint" | "counterevidencePolicy" | "statementSemanticPolicy" | "reviewContractPolicy">) {
  return work.statements.filter(statement => {
    const reviews = work.reviews.filter(r => r.statementId === statement.id);
    if (reviews.length !== 1) return false;
    assertCurrentBoundStatementReview(statement, reviews[0], { ...work, hypothesis: input.plan.hypotheses.find(h => h.id === statement.hypothesisId)!, reviewProtocol: work.reviewProtocol ?? "legacy-v1" });
    return reviews[0].status === "pass";
  });
}
export function boundScopeReasons(scope: BoundScope, input: BoundEvaluationInput, work: BoundEvaluationWork): BoundUnknownReason[] {
  const relevant = acceptedStatements(input, work).filter(s => s.hypothesisId === scope.hypothesisId && boundMarketKey(s.market) === boundMarketKey(scope.market));
  const selected = new Set(relevant.flatMap(s => s.selectionRefs));
  const selections = work.selections.filter(s => scope.selectionRefs.includes(s.ref));
  const reasons: BoundUnknownReason[] = [];
  if (!selections.length) reasons.push("no_eligible_evidence");
  const boundCheckFailed = work.reviewFailurePolicy === ISOLATED_REVIEW_FAILURE_POLICY && work.statements.some(s => s.hypothesisId === scope.hypothesisId && boundMarketKey(s.market) === boundMarketKey(scope.market) && work.reviews.some(r => r.statementId === s.id && r.status === "failed" && "technicalFailure" in r && r.technicalFailure));
  if (scope.technicalFailures || boundCheckFailed) reasons.push("technical_review_failed");
  if (scope.pendingReviews) reasons.push("pending_quote_review");
  if (scope.withheldOpposition || selections.some(s => s.role === "oppose" && !selected.has(s.ref))) reasons.push("unaddressed_counterevidence");
  const coverage = boundScopeCoverage(input.plan, work, scope).audit;
  if (coverage.unrepresentedSelectionRefs.length || coverage.unresolvedStatementIds.length) reasons.push("statement_not_verified");
  if (!relevant.some(s => s.role !== "context")) reasons.push("scope_incomplete");
  const assessment = work.scopeAssessments.find(a => a.scopeId === scope.id), verified = work.gapReviews.find(r => r.scopeId === scope.id);
  if (assessment && (assessment.status === "insufficient" || verified && !verified.hypothesisResolved)) reasons.push("scope_incomplete");
  if (input.plan.hypotheses.find(h => h.id === scope.hypothesisId)!.requiresDirectFeedback && !relevant.some(s => s.role !== "context" && s.bindings.some(b => {
    const record = input.evidence.find(e => e.id === b.evidenceId)!;
    return record.completeness !== "snippet" && (["user_statement", "review", "discussion", "survey"].includes(record.kind) || record.kind === "manual" && record.metadata?.directFeedbackVerified === true);
  }))) reasons.push("direct_feedback_missing");
  return unique(reasons);
}
/** Rendering never asks a model to rewrite a fact after its review. */
export function renderBoundStatement(statement: BoundStatement): string {
  const meaning = statement.kind === "inference" ? "Inference / 推断" : "Source-grounded statement / 原文所述";
  const role = statement.role === "context" ? "Context only / 仅背景" : statement.role === "oppose" ? "Counterevidence / 反证" : "Support / 支持";
  return `${meaning}; ${role}; [market:${statement.market.language}${statement.market.region ? `/${statement.market.region}` : ""}]: ${statement.text} ${unique(statement.bindings.map(b => `[evidence:${b.evidenceId}]`)).join(" ")}`+
    (statement.qualifications?.length?'\n'+statement.qualifications.map(q=>`Evidence-use qualification / 证据用途限制 (${q.classification}; ${q.code}; selected quote ${q.selectionRef}): ${q.text}`).join('\n'):'');
}
export function boundActionText(scope: BoundScope): string {
  return `${label(scope)} User-controlled validation: recruit relevant target users; observe one real task and record errors/time separately from self-report. Agree a decision threshold before collecting results; no threshold is established here. No automatic outreach or execution.`;
}
export function boundHypothesisStatus(input: BoundEvaluationInput, work: BoundEvaluationWork, hypothesisId: string): HypothesisEvaluation["status"] {
  const scopes = work.scopes.filter(s => s.hypothesisId === hypothesisId);
  const accepted = acceptedStatements(input, work).filter(s => s.hypothesisId === hypothesisId);
  if (scopes.some(s => boundScopeReasons(s, input, work).length)) return "insufficient";
  if (scopes.some(scope => !work.gapReviews.find(r => r.scopeId === scope.id)?.hypothesisResolved)) return "insufficient";
  const support = accepted.filter(s => s.role === "support"), oppose = accepted.filter(s => s.role === "oppose");
  const a = new Set(support.flatMap(s => s.bindings.map(b => b.evidenceId))), b = new Set(oppose.flatMap(s => s.bindings.map(b => b.evidenceId)));
  if (!work.citationRolePolicy && [...a].some(id => b.has(id))) return "insufficient";
  if (support.length && oppose.length) return "conflicted";
  // A repeated record, translated listing or different quote from one upstream
  // is not independent corroboration. Each authorized market stands alone.
  const enough = (role: "support" | "oppose") => scopes.every(scope => independentEvidenceCount(input.evidence.filter(e => accepted.some(s => s.role === role && boundMarketKey(s.market) === boundMarketKey(scope.market) && s.bindings.some(binding => binding.evidenceId === e.id)))) >= 2);
  return support.length && enough("support") && scopes.every(scope => work.scopeAssessments.find(a => a.scopeId === scope.id)?.status === "supported") ? "supported" : oppose.length && enough("oppose") && scopes.every(scope => work.scopeAssessments.find(a => a.scopeId === scope.id)?.status === "refuted") ? "refuted" : "insufficient";
}
/** Only normative conclusions are sealed. Independent server accounting (e.g.
 * informationGainAudit) can be attached later; unknown prose cannot be changed. */
function normative(evaluation: ResearchEvaluation) {
  return { hypotheses: evaluation.hypotheses, sufficiency: evaluation.sufficiency, opportunity: evaluation.opportunity, summary: evaluation.summary,
    marketFindings: evaluation.marketFindings, conflicts: evaluation.conflicts, unknowns: evaluation.unknowns, nextActions: evaluation.nextActions,
    needsUserEvidence: evaluation.needsUserEvidence, needsPublicEvidence: evaluation.needsPublicEvidence, suggestedTasks: evaluation.suggestedTasks,
    semanticReviewSummary: evaluation.semanticReviewSummary, modelSelectionProtocol: evaluation.modelSelectionProtocol, evaluationInputPolicy: evaluation.evaluationInputPolicy };
}
function compileSeal(evaluation: ResearchEvaluation, proof: Omit<BoundEvaluationSeal, "compileHash">): string { return boundHash({ evaluation: normative(evaluation), proof }); }
export function compileBoundEvaluation(input: BoundEvaluationInput, work: BoundEvaluationWork): { evaluation: BoundResearchEvaluation; gaps: ResearchGap[] } {
  assertBoundWorkIdentity(input, work);
  if (!work.aggregate || work.status !== "completed" || work.tasks.some(t => t.status !== "completed")) throw Error("BOUND_EVALUATION_NOT_COMPLETE");
  const accepted = acceptedStatements(input, work), byId = new Map(accepted.map(s => [s.id, s]));
  if (work.aggregate.statementIds.some(id => !byId.has(id)) || new Set(work.aggregate.statementIds).size !== work.aggregate.statementIds.length) throw Error("BOUND_EVALUATION_UNREVIEWED_SUMMARY");
  const unknowns: string[] = [], conflicts: string[] = [];
  const hypotheses: HypothesisEvaluation[] = input.plan.hypotheses.map(hypothesis => {
    const statements = accepted.filter(s => s.hypothesisId === hypothesis.id), scopes = work.scopes.filter(s => s.hypothesisId === hypothesis.id);
    const support = statements.filter(s => s.role === "support"), oppose = statements.filter(s => s.role === "oppose");
    const supportIds = unique(support.flatMap(s => s.bindings.map(b => b.evidenceId))), opposeIds = unique(oppose.flatMap(s => s.bindings.map(b => b.evidenceId)));
    // New protocol keeps each exact reviewed quote role. One original can
    // contain both directions; no review has authorized a context relabel.
    const mixed = new Set(work.citationRolePolicy ? [] : supportIds.filter(id => opposeIds.includes(id)));
    const gaps = scopes.flatMap(scope => boundScopeReasons(scope, input, work).map(reason => boundUnknownText(reason, scope)));
    const directions = scopes.map(scope => ({ scope,
      support: support.some(s => boundMarketKey(s.market) === boundMarketKey(scope.market)),
      oppose: oppose.some(s => boundMarketKey(s.market) === boundMarketKey(scope.market)) }));
    const differingMarkets = directions.some(s => s.support && !s.oppose) && directions.some(s => s.oppose && !s.support);
    for (const { scope, support: hasSupport, oppose: hasOppose } of directions) {
      const reason = hasSupport && hasOppose ? "opposition_conflict" : differingMarkets && (hasSupport || hasOppose) ? "market_difference" : undefined;
      if (reason) { const text = boundUnknownText(reason, scope); gaps.push(text); conflicts.push(text); }
    }
    const status = boundHypothesisStatus(input, work, hypothesis.id);
    if (status === "insufficient" && !gaps.length) gaps.push(...scopes.map(scope => boundUnknownText("scope_incomplete", scope)));
    unknowns.push(...gaps);
    const factual = [...support, ...oppose].map(s => ({ ...s, bindings: s.bindings.filter(b => !mixed.has(b.evidenceId)) })).filter(s => s.bindings.length);
    const context = [...statements.filter(s => s.role === "context"), ...statements.map(s => ({ ...s, bindings: s.bindings.filter(b => mixed.has(b.evidenceId)) })).filter(s => s.bindings.length)];
    return { hypothesisId: hypothesis.id, status, supportingEvidenceIds: supportIds.filter(id => !mixed.has(id)), opposingEvidenceIds: opposeIds.filter(id => !mixed.has(id)),
      rationale: [...statements.map(renderBoundStatement), ...gaps].join("\n") || scopes.map(s => boundUnknownText("scope_incomplete", s)).join("\n"), gaps: unique(gaps), citations: originals(factual), contextCitations: originals(context) };
  });
  const selectedSummary = work.aggregate.statementIds.map(id => byId.get(id)!);
  // All accepted opposition remains in the summary even when the summarizer
  // would omit it; these are rendered reviewed statements, never invented text.
  for (const statement of accepted.filter(s => s.role === "oppose")) if (!selectedSummary.some(s => s.id === statement.id)) selectedSummary.push(statement);
  const pending = hypotheses.some(h => ["insufficient", "conflicted"].includes(h.status));
  const factual = hypotheses.flatMap(h => h.citations || []);
  const payment = input.evidence.filter(e => factual.some(c => c.evidenceId === e.id) && e.metadata?.paymentVerified === true).map(e => e.id);
  const actions = work.scopes.filter(scope => boundScopeReasons(scope, input, work).length).map(boundActionText);
  const gaps = (input.gaps || initialGaps(input.plan)).map(gap => {
    const scope = work.scopes.find(s => s.hypothesisId === gap.hypothesisId && boundMarketKey(s.market) === boundMarketKey(gap));
    if (!scope) throw Error("BOUND_EVALUATION_GAP_SCOPE");
    const proposed = work.scopeAssessments.find(a => a.scopeId === scope.id)?.gaps.find(g => g.gapId === gap.id);
    const reviewed = work.gapReviews.find(a => a.scopeId === scope.id)?.gaps.find(g => g.gapId === gap.id);
    const gapStatements = accepted.filter(s => proposed?.statementIds.includes(s.id) && s.role !== "context" && s.hypothesisId === gap.hypothesisId && boundMarketKey(s.market) === boundMarketKey(gap));
    const exactFactualSelection = Boolean(proposed?.statementIds.length) && gapStatements.length === proposed!.statementIds.length;
    const scopedPayment = gapStatements.some(s => s.bindings.some(b => input.evidence.find(e => e.id === b.evidenceId)?.metadata?.paymentVerified === true));
    const answered = proposed?.status === "answered" && reviewed?.resolved === true && exactFactualSelection && !scope.technicalFailures && !scope.pendingReviews && !scope.withheldOpposition && (gap.kind !== "payment_behavior" || scopedPayment);
    return { ...gap, status: answered ? "answered" as const : proposed?.status === "user_required" || gap.kind === "payment_behavior" && !scopedPayment ? "user_required" as const : "open" as const,
      limitation: answered ? undefined : boundUnknownText(gap.kind === "payment_behavior" ? "payment_unverified" : "scope_incomplete", scope) };
  });
  const hasPublicGap = gaps.some(g => g.kind !== "payment_behavior" && g.status === "open");
  const evidence = input.evidence.filter(e => !isExcluded(e));
  const proof: Omit<BoundEvaluationSeal, "compileHash"> = { protocol: BOUND_EVALUATION_PROTOCOL, inputFingerprint: work.inputFingerprint, planHash: boundPlanHash(input.plan), evidenceHash: boundEvidenceHash(input.evidence),
    ...(work.reviewProtocol ? { reviewProtocol: work.reviewProtocol } : {}), ...(work.audiencePolicy ? { audiencePolicy: work.audiencePolicy } : {}),
    ...(work.sufficiencyPolicy ? { sufficiencyPolicy: work.sufficiencyPolicy, sufficiencyAudit: work.scopes.map(scope => boundScopeCoverage(input.plan, work, scope).audit) } : {}),
    ...(work.scopeReusePolicy ? { scopeReusePolicy: work.scopeReusePolicy, scopeReceipts: work.scopeReceipts } : {}), ...(work.textPolicy ? { textPolicy: work.textPolicy } : {}),
    ...(work.reviewFailurePolicy ? { reviewFailurePolicy: work.reviewFailurePolicy } : {}), ...(work.citationRolePolicy ? { citationRolePolicy: work.citationRolePolicy } : {}),
    ...(work.counterevidencePolicy ? { counterevidencePolicy: work.counterevidencePolicy } : {}), ...(work.reportPresentationPolicy ? { reportPresentationPolicy: work.reportPresentationPolicy } : {}),
    ...(work.statementSemanticPolicy?{statementSemanticPolicy:work.statementSemanticPolicy}:{}),...(work.reviewContractPolicy?{reviewContractPolicy:work.reviewContractPolicy}:{}),
    ...(work.qualificationDraftPolicy?{qualificationDraftPolicy:work.qualificationDraftPolicy}:{}),
    scopes: work.scopes, selections: work.selections, statements: work.statements, reviews: work.reviews, scopeAssessments: work.scopeAssessments, gapReviews: work.gapReviews, selectedStatementIds: selectedSummary.map(s => s.id) };
  const proposed: ResearchEvaluation = { hypotheses,
    sufficiency: !factual.length ? "insufficient" : pending && work.aggregate.sufficiency === "sufficient" ? "partial" : work.aggregate.sufficiency,
    opportunity: pending || !factual.length ? "uncertain" : work.aggregate.opportunity,
    summary: [...selectedSummary.map(renderBoundStatement), ...unique(unknowns)].join("\n") || "No independently reviewed statement is available; the result remains unknown, not a negative opportunity verdict.",
    marketFindings: input.plan.markets.map(market => { const statements = accepted.filter(s => boundMarketKey(s.market) === boundMarketKey(market)), scopes = work.scopes.filter(s => boundMarketKey(s.market) === boundMarketKey(market));
      return { language: market.language, summary: [...statements.map(renderBoundStatement), ...scopes.flatMap(scope => boundScopeReasons(scope, input, work).map(reason => boundUnknownText(reason, scope)))].join("\n") || scopes.map(scope => boundUnknownText("scope_incomplete", scope)).join("\n"), evidenceIds: unique(statements.flatMap(s => s.bindings.map(b => b.evidenceId))) }; }),
    conflicts: unique(conflicts), unknowns: unique(unknowns), nextActions: actions, needsUserEvidence: pending || !payment.length,
    needsPublicEvidence: hasPublicGap && (input.sourceStatuses || []).some(s => ["available", "partial"].includes(s.status)), suggestedTasks: [], semanticReviewSummary: work.semanticReviewSummary,
    modelSelectionProtocol: BOUND_EVALUATION_PROTOCOL, evaluationInputPolicy: BOUND_EVALUATION_PROTOCOL,
  };
  // Bind the authoritative quote roles before guards inspect the compatibility
  // projections. The final guard-restricted result receives its own seal below.
  if(work.citationRolePolicy)proposed.boundEvaluation={...proof,compileHash:compileSeal(proposed,proof)};
  const evaluation=enforceEvidenceGuardrails(proposed, input.plan, evidence, payment);
  // Legacy guards may add restrictions, but their evidence-ID co-occurrence
  // heuristic cannot upgrade a source-bound unresolved scope to "conflicted".
  // In particular a technical failure must remain insufficient even when other
  // reviewed originals contain both directions. Keep both sets of quotations.
  const unresolved = new Set(hypotheses.filter(h => h.status === "insufficient").map(h => h.hypothesisId));
  for (const hypothesis of evaluation.hypotheses) if (unresolved.has(hypothesis.hypothesisId)) hypothesis.status = "insufficient";
  const result = { ...evaluation, boundEvaluation: { ...proof, compileHash: compileSeal(evaluation, proof) } };
  assertBoundEvaluation(result, input.plan, input.evidence);
  return { evaluation: result, gaps };
}
export function assertBoundEvaluation(value: ResearchEvaluation, plan: ResearchPlan, evidence: EvidenceRecord[]): asserts value is BoundResearchEvaluation {
  const seal = (value as Partial<BoundResearchEvaluation>).boundEvaluation;
  if (!seal || seal.protocol !== BOUND_EVALUATION_PROTOCOL || seal.planHash !== boundPlanHash(plan) || seal.evidenceHash !== boundEvidenceHash(evidence)) throw Error("BOUND_EVALUATION_SEAL_SCOPE");
  if (seal.reviewProtocol !== undefined && !["legacy-v1", "locator-v2"].includes(seal.reviewProtocol) || seal.audiencePolicy !== undefined && seal.audiencePolicy !== PROPOSITION_AUDIENCE_ROLE_POLICY) throw Error("BOUND_EVALUATION_SEAL_POLICY");
  if (seal.sufficiencyPolicy !== undefined && seal.sufficiencyPolicy !== RESOLVED_ORIGINAL_COVERAGE_POLICY ||
      !seal.sufficiencyPolicy && seal.sufficiencyAudit !== undefined) throw Error("BOUND_EVALUATION_SEAL_POLICY");
  if (seal.reviewFailurePolicy !== undefined && seal.reviewFailurePolicy !== ISOLATED_REVIEW_FAILURE_POLICY ||
      !seal.reviewFailurePolicy && value.semanticReviewSummary?.semanticReviewFailures !== undefined) throw Error("BOUND_EVALUATION_SEAL_POLICY");
  if (seal.citationRolePolicy !== undefined && seal.citationRolePolicy !== BOUND_CITATION_ROLE_POLICY) throw Error("BOUND_EVALUATION_SEAL_POLICY");
  if(seal.counterevidencePolicy!==undefined&&(seal.counterevidencePolicy!=="visible-omission-witness-v1"||seal.reviewProtocol!=="locator-v2")||seal.reportPresentationPolicy!==undefined&&seal.reportPresentationPolicy!=="separate-audit-v1")throw Error("BOUND_EVALUATION_SEAL_POLICY");
  if(seal.statementSemanticPolicy!==undefined&&(seal.statementSemanticPolicy!=="evidence-use-qualifications-v1"||seal.reviewProtocol!=="locator-v2"))throw Error("BOUND_EVALUATION_SEAL_POLICY");
  if(seal.reviewContractPolicy!==undefined&&(seal.reviewContractPolicy!=="registered-review-coverage-v1"||seal.reviewProtocol!=="locator-v2"))throw Error("BOUND_EVALUATION_SEAL_POLICY");
  if(seal.qualificationDraftPolicy!==undefined&&(seal.qualificationDraftPolicy!==BOUND_QUALIFICATION_DRAFT_POLICY||seal.statementSemanticPolicy!==BOUND_STATEMENT_SEMANTIC_POLICY||seal.reviewProtocol!=="locator-v2"))throw Error("BOUND_EVALUATION_SEAL_POLICY");
  const { compileHash: expected, ...proof } = seal;
  if (compileSeal(value, proof) !== expected) throw Error("BOUND_EVALUATION_COMPILE_CHANGED");
  assertScopeReceipts(seal, plan);
  if (seal.sufficiencyPolicy && boundHash(seal.sufficiencyAudit) !== boundHash(seal.scopes.map(scope => boundScopeCoverage(plan, seal, scope).audit))) throw Error("BOUND_EVALUATION_SUFFICIENCY_AUDIT_CHANGED");
  const registry = new Map(seal.selections.map(s => [s.ref, s]));
  if (registry.size !== seal.selections.length || new Set(seal.statements.map(s => s.id)).size !== seal.statements.length) throw Error("BOUND_EVALUATION_DUPLICATE_IDENTITY");
  if (seal.reviewProtocol === "locator-v2" && (seal.reviews.length !== seal.statements.length || new Set(seal.reviews.map(r => r.statementId)).size !== seal.statements.length || seal.reviews.some(r => !seal.statements.some(s => s.id === r.statementId)))) throw Error("BOUND_EVALUATION_REVIEW_COVERAGE");
  for (const statement of seal.statements) {
    if (!statement.selectionRefs.length || statement.bindings.length !== statement.selectionRefs.length || statement.bindings.some((b, index) => b.ref !== statement.selectionRefs[index] || boundHash(registry.get(b.ref)) !== boundHash(b))) throw Error("BOUND_EVALUATION_BINDING_CHANGED");
    for (const binding of statement.bindings) {
      const record = evidence.find(e => e.id === binding.evidenceId);
      if (!record || isExcluded(record) || !record.hypothesisIds.includes(statement.hypothesisId) || binding.hypothesisId !== statement.hypothesisId || binding.role !== statement.role || boundMarketKey(binding.market) !== boundMarketKey(statement.market) || record.language !== statement.market.language || statement.market.region && (record.metadata?.marketVerified !== true || boundMarketKey({ language: statement.market.language, region: record.market }) !== boundMarketKey(statement.market)) || !record.text.includes(binding.quote) || record.contentHash !== binding.contentHash || boundTextHash(record.text) !== binding.textSha256 || boundTextHash(binding.quote) !== binding.quoteSha256) throw Error("BOUND_EVALUATION_ORIGINAL_CHANGED");
    }
    const review = seal.reviews.find(r => r.statementId === statement.id);
    if (!review) throw Error("BOUND_EVALUATION_UNREVIEWED_STATEMENT");
    assertCurrentBoundStatementReview(statement, review, { ...seal, hypothesis: plan.hypotheses.find(h => h.id === statement.hypothesisId)!, reviewProtocol: seal.reviewProtocol ?? "legacy-v1" });
  }
  if (seal.selectedStatementIds.some(id => !seal.statements.some(s => s.id === id) || seal.reviews.find(r => r.statementId === id)?.status !== "pass")) throw Error("BOUND_EVALUATION_UNREVIEWED_SUMMARY");
  validateEvaluationReferences(value, plan, evidence.filter(e => !isExcluded(e)));
}
