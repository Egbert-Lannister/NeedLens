import type { EvidenceRecord, HypothesisEvaluation, ResearchEvaluation } from "../types";
import { isExcluded, type ResearchGap } from "./types";

const regionKey = (region?: string) => (region || "").normalize("NFKC").trim().toLowerCase();
const feedbackKinds = new Set(["user_statement", "review", "discussion", "survey"]);
const originalFeedback = (e: EvidenceRecord) => !isExcluded(e) && e.text.trim().length > 0 && e.completeness !== "snippet"
  && (feedbackKinds.has(e.kind) || (e.kind === "manual" && e.metadata?.directFeedbackVerified === true));
const exactMarket = (e: EvidenceRecord, gap: ResearchGap) => e.language === gap.language && e.metadata?.languageVerified !== false
  && (!gap.region || (e.metadata?.marketVerified === true && regionKey(e.market) === regionKey(gap.region)));

function citedOriginals(finding: HypothesisEvaluation, byId: Map<string, EvidenceRecord>) {
  const referenced = [...finding.supportingEvidenceIds, ...finding.opposingEvidenceIds];
  if (!referenced.length || finding.supportingEvidenceIds.some(id => finding.opposingEvidenceIds.includes(id))) return null;
  const citations = finding.citations || [];
  for (const id of referenced) {
    const e = byId.get(id);
    if (!e || !originalFeedback(e) || !e.hypothesisIds.includes(finding.hypothesisId)
      || !citations.some(c => c.evidenceId === id && c.quote.trim() && e.text.includes(c.quote))) return null;
  }
  if (citations.some(c => !referenced.includes(c.evidenceId) || !c.quote.trim() || !byId.get(c.evidenceId)?.text.includes(c.quote))) return null;
  return {
    support: finding.supportingEvidenceIds.map(id => byId.get(id)!),
    oppose: finding.opposingEvidenceIds.map(id => byId.get(id)!),
  };
}

/**
 * Stable, once-per-market interpretation milestones, not a count of new documents.
 * Call only with the active, already-authorized corpus and validated evaluation.
 * Gap records currently lack their own citations, so an answered flag alone is
 * insufficient: the hypothesis must have no unresolved finding-level gaps and
 * source-backed findings in that exact market. This deliberately under-counts
 * partially resolved gaps rather than allowing arbitrary answered flags to
 * keep a research loop alive. These checks do not establish semantic accuracy.
 */
export function evaluationInformationKeys(evaluation: ResearchEvaluation, gaps: ResearchGap[], evidence: EvidenceRecord[]): string[] {
  const byId = new Map(evidence.map(e => [e.id, e]));
  if (byId.size !== evidence.length) return [];
  const keys = new Set<string>();
  for (const finding of evaluation.hypotheses) {
    if (finding.status === "insufficient") continue;
    const original = citedOriginals(finding, byId);
    if (!original) continue;
    const hypothesisGaps = gaps.filter(g => g.hypothesisId === finding.hypothesisId);
    for (const gap of hypothesisGaps) {
      const support = original.support.filter(e => exactMarket(e, gap));
      const oppose = original.oppose.filter(e => exactMarket(e, gap));
      const backed = finding.status === "supported" ? support.length > 0 && oppose.length === 0
        : finding.status === "refuted" ? oppose.length > 0 && support.length === 0
        : support.some(s => oppose.some(o => o.id !== s.id && o.contentHash !== s.contentHash && o.text !== s.text));
      if (!backed) continue;
      const scope = [finding.hypothesisId, gap.language, regionKey(gap.region)];
      keys.add(JSON.stringify(["evaluation-state-v1", ...scope, finding.status]));
      if (gap.status !== "answered" || finding.gaps.length) continue;
      // Public willingness-to-pay prose cannot resolve a behavior/payment gap.
      // A user-attested observation is behavioral evidence, not verified payment.
      if (gap.kind === "payment_behavior" && ![...support, ...oppose].some(e => e.metadata?.paymentVerified === true
        || (e.kind === "manual" && e.metadata?.resultKind === "observed" && e.metadata?.directFeedbackVerified === true))) continue;
      keys.add(JSON.stringify(["evaluation-gap-v1", ...scope, gap.kind, "answered"]));
    }
  }
  return [...keys].sort();
}
