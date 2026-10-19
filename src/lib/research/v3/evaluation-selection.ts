import { z, type ZodIssue, type ZodRawShape, type ZodType } from "zod";
import { researchSelectionIssueParams, type ResearchSelectionRegistration } from "../model";

export const EVALUATION_SELECTION_PROTOCOL = "hypothesis-role-selection-v1";
type Role = ResearchSelectionRegistration["role"];
type Claim = { ref: string; hypothesisRef?: string; stance: string; refs: string[] };
export type EvaluationSelection = ResearchSelectionRegistration & { claimRefs: string[] };
export type EvaluationFindingGroup<C = Claim> = { claims: C[]; selections: EvaluationSelection[] };
type WireFinding = { status: "supported" | "refuted" | "conflicted" | "insufficient"; selectionRefs: string[]; rationale: string; gaps: string[] };
type WireOutput = Record<string, unknown> & { findings: Record<string, WireFinding> };
const roles: Role[] = ["support", "oppose", "context"];
const labels: Record<Role, string> = { support: "sup", oppose: "opp", context: "ctx" };

/** Transport handles authorize one exact (hypothesis, reviewed role, quotation).
 * Repeated interpretations remain visible in claims and claimRefs; they are not
 * votes, independent sources or consensus. Different roles/hypotheses NEVER merge.
 */
export function evaluationSelections<C extends Claim>(activeHypothesisRefs: string[], claims: C[]) {
  const groups: Record<string, EvaluationFindingGroup<C>> = Object.fromEntries(activeHypothesisRefs.map(h => [h, { claims: claims.filter(c => c.hypothesisRef === h), selections: [] }]));
  const registry = new Map<string, EvaluationSelection>();
  for (const hypothesisRef of activeHypothesisRefs) {
    const group = groups[hypothesisRef];
    for (const role of roles) {
      const quotes = [...new Set(group.claims.filter(c => c.stance === role).flatMap(c => c.refs))];
      for (const [index, quoteRef] of quotes.entries()) {
        const ref = `${hypothesisRef}_${labels[role]}_${index}`;
        const selection = { ref, hypothesisRef, role, quoteRef, claimRefs: group.claims.filter(c => c.stance === role && c.refs.includes(quoteRef)).map(c => c.ref) };
        registry.set(ref, selection); group.selections.push(selection);
      }
    }
  }
  return { groups, registry };
}

/** No output transform: registered-field repair must retain the RAW wire draft.
 * Both decoding and the full existing canonical schema run inside safeParse in
 * callOnce, before that API call can be recorded as successful. Decoding afterwards
 * repeats only a deterministic checked lookup; it never assigns a fallback role.
 */
export function evaluationSelectionSchema<T>(input: {
  activeHypothesisRefs: string[]; registry: ReadonlyMap<string, EvaluationSelection>;
  canonicalSchema: ZodType<T>; otherShape: ZodRawShape;
  diagnosticRegistry: { hypothesisRefs: ReadonlySet<string>; marketRefs: ReadonlySet<string>; gapRefs: ReadonlySet<string>; quoteRefs: ReadonlySet<string> };
}) {
  const { activeHypothesisRefs, registry } = input;
  const decode = (wire: WireOutput) => {
    if (!wire.findings || Array.isArray(wire.findings) || Object.keys(wire.findings).length !== activeHypothesisRefs.length || activeHypothesisRefs.some(h => !Object.prototype.hasOwnProperty.call(wire.findings, h)))
      throw Error("Invalid evaluation selection: findings must cover each active hypothesis exactly once");
    return { ...wire, findings: activeHypothesisRefs.map(hypothesisRef => {
      const { selectionRefs, ...finding } = wire.findings[hypothesisRef];
      if (!Array.isArray(selectionRefs) || new Set(selectionRefs).size !== selectionRefs.length) throw Error("Invalid evaluation selection: duplicate or malformed selection");
      const chosen = selectionRefs.map(ref => {
        const entry = registry.get(ref);
        if (!entry || entry.hypothesisRef !== hypothesisRef) throw Error("Invalid evaluation selection: unknown or mismatched original citation reference / semantic role mismatch");
        return entry;
      });
      return { ...finding, hypothesisRef, supportRefs: chosen.filter(s => s.role === "support").map(s => s.quoteRef), opposeRefs: chosen.filter(s => s.role === "oppose").map(s => s.quoteRef), contextRefs: chosen.filter(s => s.role === "context").map(s => s.quoteRef) };
    }) };
  };
  const findingShape = Object.fromEntries(activeHypothesisRefs.map(hypothesisRef => {
    const permitted = [...registry.values()].filter(s => s.hypothesisRef === hypothesisRef).map(s => s.ref);
    const choice = permitted.length ? z.enum(permitted as [string, ...string[]]) : z.never();
    // The custom gate adds only server-registered diagnostic handles; the enum is
    // still exact for this hypothesis. Private/invented strings are never logged.
    const selection = z.string().superRefine((reference, ctx) => {
      if (!permitted.includes(reference)) ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Select a registered choice for this hypothesis", params: researchSelectionIssueParams({ hypothesisRef, reference }, { ...input.diagnosticRegistry, selections: registry }) });
    }).pipe(choice);
    return [hypothesisRef, z.object({
      status: z.enum(["supported", "refuted", "conflicted", "insufficient"]),
      selectionRefs: z.array(selection).max(permitted.length).refine(values => new Set(values).size === values.length, "Select each registered choice at most once"),
      rationale: z.string().trim().min(1).max(1200), gaps: z.array(z.string().trim().min(1).max(480)),
    }).strict()];
  }));
  const schema = z.object({ ...input.otherShape, findings: z.object(findingShape).strict() }).strict().superRefine((wire, ctx) => {
    // A dirty child selector already has an exact server-registered issue. Do
    // not add a synthetic whole-findings failure that hides its repairable slot.
    // Shape/missing/duplicate failures remain owned by the strict child schemas.
    if(activeHypothesisRefs.some(h=>wire.findings[h].selectionRefs.some((ref:string)=>registry.get(ref)?.hypothesisRef!==h)||new Set(wire.findings[h].selectionRefs).size!==wire.findings[h].selectionRefs.length))return;
    let decoded: ReturnType<typeof decode>;
    try { decoded = decode(wire as WireOutput); }
    catch { ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["findings"], message: "Invalid registered evaluation selection" }); return; }
    const result = input.canonicalSchema.safeParse(decoded);
    if (result.success) return;
    for (const issue of result.error.issues) {
      // Root/global fields retain their exact paths for bounded field repair.
      // Canonical finding-role paths become the server-owned wire finding slot.
      const path = issue.path[0] === "findings" && typeof issue.path[1] === "number"
        ? ["findings", activeHypothesisRefs[issue.path[1]], ...(String(issue.path[2]).endsWith("Refs") ? ["selectionRefs"] : issue.path.slice(2))]
        : issue.path;
      ctx.addIssue({ ...issue, path } as ZodIssue);
    }
  });
  const inspectionShape = z.object({ ...input.otherShape, findings: z.object(Object.fromEntries(activeHypothesisRefs.map(hypothesisRef=>{
    const finding=findingShape[hypothesisRef];
    return [hypothesisRef,finding.extend({selectionRefs:z.array(z.string()).max([...registry.values()].filter(s=>s.hypothesisRef===hypothesisRef).length).refine(values=>new Set(values).size===values.length,"Select each registered choice at most once")})];
  }))).strict() }).strict();
  return {
    schema, decode: (wire: unknown) => decode(wire as WireOutput) as T,
    /** Inspection only: invalid selectors are omitted from a temporary copy so
     * dependent checks can be classified. Never used as model output or saved.
     * Final repair always parses the unmodified draft plus explicit patch against
     * schema above and performs the normal strict decode again. */
    inspect: (wire: unknown) => {
      if(!inspectionShape.safeParse(wire).success)return undefined;
      const copy=structuredClone(wire) as WireOutput;
      const pendingHypotheses:string[]=[];
      for(const h of activeHypothesisRefs){
        const original=copy.findings[h].selectionRefs;
        const valid=original.filter(ref=>registry.get(ref)?.hypothesisRef===h);
        if(valid.length!==original.length)pendingHypotheses.push(h);
        copy.findings[h].selectionRefs=valid;
      }
      return {decoded:decode(copy) as T,pendingHypotheses};
    },
  };
}
