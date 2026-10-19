/** Closed narrative grammar. Never use model-provided JSON paths as setters. */
export type EvaluationTextSlot =
  | { kind: "finding_rationale"; hypothesisRef: string }
  | { kind: "finding_gap"; hypothesisRef: string; index: number }
  | { kind: "market_summary" | "conflict" | "unknown" | "next_action" | "opposition_reason" | "gap_limitation"; index: number }
  | { kind: "summary" };
type ObjectValue = Record<string, unknown>;
const record = (value: unknown): value is ObjectValue => !!value && typeof value === "object" && !Array.isArray(value);
const own = (value: object, key: string | number) => Object.prototype.hasOwnProperty.call(value, key);
export function narrativeSlotPath(slot: EvaluationTextSlot): (string | number)[] {
  switch (slot.kind) {
    case "finding_rationale": return ["findings", slot.hypothesisRef, "rationale"];
    case "finding_gap": return ["findings", slot.hypothesisRef, "gaps", slot.index];
    case "market_summary": return ["markets", slot.index, "summary"];
    case "opposition_reason": return ["oppositionDismissals", slot.index, "reason"];
    case "gap_limitation": return ["gapUpdates", slot.index, "limitation"];
    case "conflict": return ["conflicts", slot.index];
    case "unknown": return ["unknowns", slot.index];
    case "next_action": return ["nextActions", slot.index];
    case "summary": return ["summary"];
  }
}
/** Finite server-owned branches, existing containers only. */
function target(draft: ObjectValue, slot: EvaluationTextSlot): { container: ObjectValue | unknown[]; key: string | number } | undefined {
  if (slot.kind === "summary") return { container: draft, key: "summary" };
  if ("index" in slot && (!Number.isSafeInteger(slot.index) || slot.index < 0)) return;
  if (slot.kind === "finding_rationale" || slot.kind === "finding_gap") {
    if (!/^h(?:0|[1-9][0-9]*)$/.test(slot.hypothesisRef) || !record(draft.findings) || !own(draft.findings, slot.hypothesisRef)) return;
    const finding = draft.findings[slot.hypothesisRef]; if (!record(finding)) return;
    if (slot.kind === "finding_rationale") return { container: finding, key: "rationale" };
    return Array.isArray(finding.gaps) ? { container: finding.gaps, key: slot.index } : undefined;
  }
  if (slot.kind === "conflict" || slot.kind === "unknown" || slot.kind === "next_action") {
    const array = draft[slot.kind === "conflict" ? "conflicts" : slot.kind === "unknown" ? "unknowns" : "nextActions"];
    return Array.isArray(array) ? { container: array, key: slot.index } : undefined;
  }
  const array = draft[slot.kind === "market_summary" ? "markets" : slot.kind === "opposition_reason" ? "oppositionDismissals" : "gapUpdates"];
  const item = Array.isArray(array) && own(array, slot.index) ? array[slot.index] : undefined;
  return record(item) ? { container: item, key: slot.kind === "market_summary" ? "summary" : slot.kind === "opposition_reason" ? "reason" : "limitation" } : undefined;
}
export function readNarrativeSlot(draft: unknown, slot: EvaluationTextSlot): string | undefined {
  if (!record(draft)) return;
  const found = target(draft, slot); if (!found || !own(found.container, found.key)) return;
  const value = (found.container as ObjectValue)[found.key]; return typeof value === "string" ? value : undefined;
}
export function writeNarrativeSlot(draft: unknown, slot: EvaluationTextSlot, value: string): void {
  if (typeof value !== "string" || readNarrativeSlot(draft, slot) === undefined) throw Error("Unregistered or missing narrative string leaf");
  const found = target(draft as ObjectValue, slot)!;
  (found.container as ObjectValue)[found.key] = value;
}
export function existingNarrativeSlots(value: unknown, activeHypothesisRefs: readonly string[]): EvaluationTextSlot[] {
  if (!record(value)) return [];
  const slots: EvaluationTextSlot[] = [{ kind: "summary" }];
  for (const hypothesisRef of activeHypothesisRefs) {
    slots.push({ kind: "finding_rationale", hypothesisRef });
    const finding = record(value.findings) ? value.findings[hypothesisRef] : undefined;
    if (record(finding) && Array.isArray(finding.gaps)) finding.gaps.forEach((_, index) => slots.push({ kind: "finding_gap", hypothesisRef, index }));
  }
  for (const [field, kind] of [["markets", "market_summary"], ["conflicts", "conflict"], ["unknowns", "unknown"], ["nextActions", "next_action"], ["oppositionDismissals", "opposition_reason"], ["gapUpdates", "gap_limitation"]] as const)
    if (Array.isArray(value[field])) value[field].forEach((_, index) => slots.push({ kind, index }));
  return slots.filter(slot => readNarrativeSlot(value, slot) !== undefined);
}
export const narrativeSlotMaximum = (slot: EvaluationTextSlot) => slot.kind === "summary" ? 1600 : slot.kind === "finding_rationale" ? 1200 : slot.kind === "market_summary" ? 900 : 480;
/** The local repair prompt and validator share the exact string contract.
 * JavaScript/Zod count UTF-16 code units, not words or Unicode code points.
 * This is descriptive metadata; it never truncates or rewrites model text. */
export const narrativeSlotConstraints = (slot: EvaluationTextSlot) => ({
  type: "string" as const,
  minLength: 1,
  maxLength: narrativeSlotMaximum(slot),
  trimBeforeValidation: true as const,
  lengthUnit: "UTF-16 code units" as const,
});
