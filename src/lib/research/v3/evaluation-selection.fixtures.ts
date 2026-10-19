/** Engineering-only wire encoder for existing canonical-output fixtures. */
import type { EvaluationFindingGroup } from "./evaluation-selection";
type GroupInput = { findingGroups?: Record<string, EvaluationFindingGroup> };
type Finding = { hypothesisRef: string; supportRefs: string[]; opposeRefs: string[]; contextRefs?: string[]; [key: string]: unknown };
export function fixtureLegacyContext<T>(raw: T) {
  const groups = (raw as GroupInput).findingGroups || {};
  const claims = Object.values(groups).flatMap(g => g.claims);
  const allowedRoleRefsByHypothesis = Object.fromEntries(Object.entries(groups).map(([h, group]) => [h, {
    support: group.selections.filter(s => s.role === "support").map(s => s.quoteRef),
    oppose: group.selections.filter(s => s.role === "oppose").map(s => s.quoteRef),
    context: group.selections.filter(s => s.role === "context").map(s => s.quoteRef),
  }]));
  const allowedRefsByHypothesis = Object.fromEntries(Object.entries(groups).map(([h, group]) => [h, [...new Set(group.selections.map(s => s.quoteRef))]]));
  return { ...raw, claims, allowedRoleRefsByHypothesis, allowedRefsByHypothesis };
}
export function fixtureSelectionWire<T extends { findings: Finding[] }>(canonical: T, raw: unknown) {
  const groups = (raw as GroupInput).findingGroups || {};
  const selections = Object.values(groups).flatMap(g => g.selections);
  return { ...canonical, findings: Object.fromEntries(canonical.findings.map(f => {
    const { hypothesisRef, supportRefs, opposeRefs, contextRefs = [], ...rest } = f;
    const selectionRefs = ([['support', supportRefs], ['oppose', opposeRefs], ['context', contextRefs]] as const).flatMap(([role, refs]) => refs.map(q =>
      groups[hypothesisRef]?.selections.find(s => s.role === role && s.quoteRef === q)?.ref
        || selections.find(s => s.role === role && s.quoteRef === q)?.ref || "UNREGISTERED_SELECTION"));
    return [hypothesisRef, { ...rest, selectionRefs }];
  })) };
}
