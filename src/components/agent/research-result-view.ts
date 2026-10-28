import type { ResearchRunView } from "@/lib/research/types";
import { decisionBriefSchema, decisionFrameSchema } from "@/lib/research/decision-contract";

/** A presentation of the authorized server response, never a new evaluation. */
export function researchResultView(run: ResearchRunView) {
  const { research } = run;
  const seal = research.evaluation?.boundEvaluation;
  const available = new Map(research.evidence.map(e => [e.id, e]));
  const statements = research.stopReason === "source_purged" ? [] : (seal?.statements ?? []).filter(s => {
    const reviews = seal!.reviews.filter(r => r.statementId === s.id);
    return reviews.length === 1 && reviews[0].status === "pass" && s.bindings.length > 0 &&
      s.bindings.every(b => {
        const evidence = available.get(b.evidenceId);
        return evidence && evidence.metadata?.excluded !== true && evidence.metadata?.deleted !== true && evidence.metadata?.superseded !== true
          && evidence.contentHash === b.contentHash;
      });
  });
  const featuredIds = new Set(seal?.selectedStatementIds ?? []);
  const parsedBrief = decisionBriefSchema.safeParse(research.artifacts?.decisionBrief);
  const parsedFrame = decisionFrameSchema.safeParse(research.plan?.decisionFrame);
  const visibleIds = new Set(statements.map(statement => statement.id));
  // The server verifies fingerprints and authorization. This presentation check
  // also withholds a stored brief when its basis is absent from the current view.
  const brief = parsedBrief.success ? parsedBrief.data : null;
  const referencedIds = brief ? [
    ...brief.basisStatementIds, ...brief.counterEvidenceStatementIds,
    ...brief.content.recommendation.statementIds,
    ...brief.content.findings.flatMap(finding => finding.statementIds),
    ...brief.content.alternatives.flatMap(alternative => alternative.statementIds),
    ...brief.content.unknowns.flatMap(unknown => unknown.statementIds),
  ] : [];
  const decisionBrief = brief && seal && parsedFrame.success && research.stopReason !== "source_purged"
    && brief.evaluationHash === seal.compileHash
    && brief.review.inputHash === brief.inputHash && brief.review.checks.every(check => check.verdict === "bounded")
    && JSON.stringify(parsedFrame.data) === JSON.stringify(brief.frame)
    && referencedIds.every(id => visibleIds.has(id)) ? brief : null;
  return {
    statements,
    decisionBrief,
    // A framed result whose brief was removed by the server must not fall back
    // to a template investment verdict. Historical plans without a frame can.
    briefWithheld: Boolean(research.artifacts && (research.artifacts.decisionBrief || parsedFrame.success)) && !decisionBrief,
    featured: statements.filter(s => featuredIds.has(s.id)),
    additional: statements.filter(s => !featuredIds.has(s.id)),
    failedSources: [...new Set(research.tasks.filter(t => t.status === "failed").map(t => t.sourceId))],
    missingLanguages: (research.plan?.markets ?? []).filter(m => !research.evidence.some(e => e.language === m.language && e.kind !== "search_snippet")).map(m => m.language),
    snippets: research.evidence.filter(e => e.kind === "search_snippet").length,
    originals: research.evidence.filter(e => e.kind !== "search_snippet").length,
    rounds: [...new Set(research.tasks.map(t => t.round))].sort((a,b) => a-b).map(round => ({
      round,
      completed: research.tasks.filter(t => t.round === round && t.status === "completed").length,
      failed: research.tasks.filter(t => t.round === round && t.status === "failed").length,
      continuations: research.tasks.filter(t => t.round === round && t.status === "completed" && t.checkpointId).length,
    })),
  };
}
