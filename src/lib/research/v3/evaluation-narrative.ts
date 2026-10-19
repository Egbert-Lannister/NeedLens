/** Pure alias authorization; parsing/checking never edits model prose. */
export const EVALUATION_CANDIDATE_PROTOCOL = "narrative-before-accounting-v1";
export const EVALUATION_REPAIR_POLICY = "registered-string-leaves-v1";
export type NarrativeFailure = "direct_evidence_id" | "unknown_reference" | "citation_hypothesis" | "citation_scope" | "hypothesis_scope" | "market_scope" | "gap_scope";
export type NarrativeDiagnostic = { reason: NarrativeFailure; path: (string | number)[]; scope?: { hypothesisRef?: string; marketRef?: string; gapRef?: string }; reference?: string; referenceKind?: "q" | "h" | "m" | "g"; allowedRefs: string[]; allowedRefCount: number; allowedRefsTruncated: boolean };
export type NarrativeScope = { permitted: ReadonlySet<string>; hypothesisId?: string; marketRef?: string; gapRef?: string };
export type NarrativeBindings = {
  quotes: ReadonlyMap<string, { evidenceId: string; hypothesisIds: ReadonlySet<string> }>;
  hypothesisIds: ReadonlyMap<string, string>; hypothesisRefs: ReadonlyMap<string, string>;
  markets: ReadonlyMap<string, { language: string; region?: string }>;
  gaps: ReadonlyMap<string, { id: string; hypothesisId: string }>;
  gapBindings: ReadonlyMap<string, { marketRef: string }>;
};
const messages: Record<NarrativeFailure, string> = {
  direct_evidence_id: "Model narrative must use registered qN references, not direct evidence IDs",
  unknown_reference: "Unknown or mismatched original citation reference in narrative",
  citation_hypothesis: "Unknown or mismatched original citation reference in narrative hypothesis",
  citation_scope: "Narrative citation is not selected in its permitted scope",
  hypothesis_scope: "Narrative hypothesis reference is outside its permitted scope",
  market_scope: "Narrative market reference is outside its permitted scope",
  gap_scope: "Narrative gap reference is outside its permitted scope",
};
export class ResearchNarrativeError extends Error {
  readonly code = "RESEARCH_NARRATIVE_REFERENCE";
  constructor(readonly diagnostics: NarrativeDiagnostic) { super(`${messages[diagnostics.reason]}: ${JSON.stringify(diagnostics)}`); this.name = "ResearchNarrativeError"; }
}
/** Registry-derived aliases only; unknown input text/IDs never enter diagnostics. */
export function inspectNarrative(text: string, path: (string | number)[], scope: NarrativeScope, b: NarrativeBindings): NarrativeDiagnostic[] {
  const issues: NarrativeDiagnostic[] = [];
  const { hypothesisId, marketRef, gapRef, permitted } = scope;
  const fail = (reason: NarrativeFailure, ref?: string) => {
    const kind = ref?.[0] as NarrativeDiagnostic["referenceKind"];
    const registered = kind === "q" ? b.quotes.has(ref!) : kind === "h" ? b.hypothesisIds.has(ref!) : kind === "m" ? b.markets.has(ref!) : kind === "g" ? b.gaps.has(ref!) : false;
    const allowed = kind === "h" ? [...b.hypothesisIds].filter(([, id]) => !hypothesisId || id === hypothesisId).map(([ref]) => ref)
      : kind === "m" ? [...b.markets.keys()].filter(ref => !marketRef || ref === marketRef)
      : kind === "g" ? [...b.gaps].filter(([ref, g]) => (!hypothesisId || g.hypothesisId === hypothesisId) && (!marketRef || b.gapBindings.get(ref)?.marketRef === marketRef)).map(([ref]) => ref)
      : [...permitted].filter(ref => { const q = b.quotes.get(ref); return q && (!hypothesisId || q.hypothesisIds.has(hypothesisId)); });
    const safeScope = { ...(hypothesisId && b.hypothesisRefs.has(hypothesisId) ? { hypothesisRef: b.hypothesisRefs.get(hypothesisId)! } : {}), ...(marketRef && b.markets.has(marketRef) ? { marketRef } : {}), ...(gapRef && b.gaps.has(gapRef) ? { gapRef } : {}) };
    issues.push({ reason, path, ...(Object.keys(safeScope).length ? { scope: safeScope } : {}), ...(registered ? { reference: ref } : {}), ...(kind ? { referenceKind: kind } : {}), allowedRefs: allowed.slice(0, 128), allowedRefCount: allowed.length, allowedRefsTruncated: allowed.length > 128 });
  };
  if (/\bh\d+_[a-z][a-z0-9]*_/i.test(text)) fail("unknown_reference");
  if (/\[evidence:[^\]]*\]/.test(text)) fail("direct_evidence_id");
  for (const [ref] of text.matchAll(/\b([qhgm]\d+)\b/g)) {
    if (ref[0] === "q") { const q = b.quotes.get(ref); if (!q) fail("unknown_reference", ref); else if (hypothesisId && !q.hypothesisIds.has(hypothesisId)) fail("citation_hypothesis", ref); else if (!permitted.has(ref)) fail("citation_scope", ref); }
    else if (ref[0] === "h") { const id = b.hypothesisIds.get(ref); if (!id || hypothesisId && id !== hypothesisId) fail("hypothesis_scope", ref); }
    else if (ref[0] === "m") { if (!b.markets.has(ref) || marketRef && ref !== marketRef) fail("market_scope", ref); }
    else { const gap = b.gaps.get(ref); if (!gap || hypothesisId && gap.hypothesisId !== hypothesisId || marketRef && b.gapBindings.get(ref)?.marketRef !== marketRef) fail("gap_scope", ref); }
  }
  return [...new Map(issues.map(issue => [JSON.stringify(issue), issue])).values()];
}
/** Only checked identities are rendered; this is not error correction. */
export function renderNarrative(text: string, path: (string | number)[], scope: NarrativeScope, b: NarrativeBindings): string {
  const issues = inspectNarrative(text, path, scope, b); if (issues.length) throw new ResearchNarrativeError(issues[0]);
  return text.replace(/\b([qhgm]\d+)\b/g, ref => {
    if (ref[0] === "q") return `[evidence:${b.quotes.get(ref)!.evidenceId}]`;
    if (ref[0] === "h") return `[hypothesis:${b.hypothesisIds.get(ref)}]`;
    if (ref[0] === "m") { const m = b.markets.get(ref)!; return `[market:${m.language}${m.region ? `/${m.region}` : ""}]`; }
    return `[gap:${b.gaps.get(ref)!.id}]`;
  });
}
