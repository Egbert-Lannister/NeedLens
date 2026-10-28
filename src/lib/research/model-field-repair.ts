import { z, type ZodIssue, type ZodType, type ZodTypeAny } from "zod";
import { createHash } from "node:crypto";
import { narrativeSlotConstraints, narrativeSlotPath, readNarrativeSlot, writeNarrativeSlot, type EvaluationTextSlot } from "./v3/evaluation-text-slots";
import { buildFindingsEnvelopeRepair, type FindingsEnvelopeRegistration } from "./model-envelope-repair";

export type QualificationRepairChoice = { selectionRef: string; code: "quote_lacks_target_observation" | "quote_lacks_payment_observation" };
export type FieldRepairOptions<Rule extends string = string> = {
  fields: readonly string[];
  allowedCustomBindingRules?: readonly Rule[];
  /** These fields require trusted, caller-allowlisted custom binding failures. */
  customOnlyFields?: readonly string[];
  preserveValidArrayItems?: readonly string[];
  preserveValidArrayValues?: readonly string[];
  /** Explicit opt-in: never regenerate the whole response after local failure. */
  registeredOnly?: boolean;
  /** Server-owned hypothesis paths, never JSON paths supplied by the model. */
  findingSelectionSlots?: readonly { hypothesisRef: string; allowedValues: readonly string[] }[];
  /** Market identities are registered by the server; array offsets are not authority. */
  marketReferenceSlots?: readonly { marketRef: string; allowedValues: readonly string[]; repairDependentSummary?: boolean }[];
  /** Exact server catalog; only existing failed statement qualification pairs
   * can be replaced. This option never permits whole-statement replacement. */
  qualificationChoices?: readonly QualificationRepairChoice[];
  /** Pure server-owned checks, also run when Zod skipped a parent refinement. */
  candidateValidation?: (value: unknown) => { issues: ZodIssue[]; complete: boolean; textSlots?: EvaluationTextSlot[] };
  /** Explicit, values-preserving repair for one unambiguous evaluation envelope. */
  findingsRootEnvelope?: FindingsEnvelopeRegistration;
};
export type RegisteredField = { ref: string; field: string; kind?: EvaluationTextSlot["kind"] | "finding_selections" | "market_references" | "root_envelope" | "bound_qualification_choice"; path?: (string | number)[] };
export type MarketRepairDependency = { marketRef: string; summaryRef: string; referencesRef: string };
export type FieldRepairAudit = { mode: "registered_fields"|"registered_envelope"; draftSha256: string; registeredFields: RegisteredField[]; marketDependencies?: MarketRepairDependency[]; patchSha256?: string; mergedSha256?: string; mergedValidation?: "passed" | "failed"; envelope?:{protocol:"registered-findings-envelope-v1";proposedSha256:string;registeredMoves:Array<{ref:string;from:string[];to:string[]}>} };
type Candidate = { value: unknown; issues: ZodIssue[]; repairSafe?: boolean; textSlots?: EvaluationTextSlot[] };
export type CandidateParse<T> = { success: true; data: T } | { success: false; error: z.ZodError };
/** Obtained only through the model module's trusted server-diagnostic channel. */
export type RepairReferenceDiagnostic = { rule?: string; reason?: string; scope: Record<string,string>; referenceKind?: string; reference?: string; allowedRefs: string[]; allowedRefCount: number; allowedRefsTruncated: boolean };
const forbidden = new Set(["__proto__", "constructor", "prototype"]);
const localIssueCodes = new Set(["invalid_type", "invalid_literal", "invalid_enum_value", "invalid_string", "too_small", "too_big", "not_multiple_of", "not_finite", "unrecognized_keys"]);
// This only controls whether an optional repair payload can contain a full draft.
// It is not a model-output truncation, acceptance relaxation, or research budget.
const MAX_DRAFT_CHARACTERS = 64000;
const MAX_DRAFT_NODES = 10000;
const MAX_DRAFT_DEPTH = 32;
const own = (value: object, key: string | number) => Object.prototype.hasOwnProperty.call(value, key);

/** Called only after JSON.parse succeeds. Decode keys, including escaped keys.
 * Fixed categories never expose a potentially private key or its value. */
export function jsonKeyFailure(text: string): "duplicate_keys" | "nesting_limit" | undefined {
  const stack: Array<{ object: boolean; expectKey: boolean; keys: Set<string> }> = [];
  for (let index = 0; index < text.length; index++) {
    const char = text[index];
    if (char === '"') {
      const start = index++;
      while (index < text.length && text[index] !== '"') {
        if (text[index] === "\\") index++;
        index++;
      }
      const top = stack.at(-1);
      if (top?.object && top.expectKey) {
        const key = JSON.parse(text.slice(start, index + 1)) as string;
        if (top.keys.has(key)) return "duplicate_keys";
        top.keys.add(key); top.expectKey = false;
      }
    } else if (char === "{" || char === "[") {
      stack.push({ object: char === "{", expectKey: char === "{", keys: new Set() });
      if (stack.length > 128) return "nesting_limit";
    } else if (char === "}" || char === "]") stack.pop();
    else if (char === "," && stack.at(-1)?.object) stack.at(-1)!.expectKey = true;
  }
  return undefined;
}
/** Compatibility: existing strict-repair callers reject either unsafe shape. */
export const hasDuplicateJsonKeys = (text: string): boolean => Boolean(jsonKeyFailure(text));

function safeDraft(value: unknown): value is Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const queue: Array<{ value: unknown; depth: number }> = [{ value, depth: 0 }]; let nodes = 0;
  while (queue.length) {
    const next = queue.pop()!;
    if (++nodes > MAX_DRAFT_NODES || next.depth > MAX_DRAFT_DEPTH) return false;
    if (!next.value || typeof next.value !== "object") continue;
    if (!Array.isArray(next.value) && Object.getPrototypeOf(next.value) !== Object.prototype && Object.getPrototypeOf(next.value) !== null) return false;
    for (const [key, child] of Object.entries(next.value)) {
      if (forbidden.has(key)) return false;
      queue.push({ value: child, depth: next.depth + 1 });
    }
  }
  return true;
}
/** Refinement wrappers do not change the underlying object shape; transforms can. */
function unwrap(node: ZodTypeAny, root = false): ZodTypeAny | undefined {
  const seen = new Set<ZodTypeAny>();
  while (!seen.has(node)) {
    seen.add(node);
    if (node instanceof z.ZodEffects) {
      if (node._def.effect.type !== "refinement") return undefined;
      node = node._def.schema;
    } else if (!root && (node instanceof z.ZodOptional || node instanceof z.ZodNullable || node instanceof z.ZodDefault || node instanceof z.ZodReadonly)) node = node._def.innerType;
    else return node;
  }
  return undefined;
}
/** Reject record/union keys, missing properties and invented array indices. */
function declaredExistingPath(root: ZodTypeAny, draft: unknown, path: (string | number)[]) {
  if (!path.length || path.length > 12) return false;
  let node: ZodTypeAny | undefined = root, current = draft;
  for (const segment of path) {
    node = node && unwrap(node);
    if (typeof segment === "string") {
      if (forbidden.has(segment) || !(node instanceof z.ZodObject) || !own(node.shape, segment) || !current || typeof current !== "object" || Array.isArray(current) || !own(current, segment)) return false;
      node = node.shape[segment]; current = (current as Record<string, unknown>)[segment];
    } else {
      if (!Number.isSafeInteger(segment) || segment < 0 || !(node instanceof z.ZodArray) || !Array.isArray(current) || !own(current, segment)) return false;
      node = node.element; current = current[segment];
    }
  }
  return true;
}

/** A replacement is parsed before full validation; effectful transforms must not run twice. */
function hasTransform(node: ZodTypeAny, seen = new Set<ZodTypeAny>()): boolean {
  if (seen.has(node)) return false;
  seen.add(node);
  if (node instanceof z.ZodLazy) return true; // Dynamic shapes cannot be proven safe here.
  if (node instanceof z.ZodEffects && node._def.effect.type !== "refinement") return true;
  const definition = node._def as Record<string, unknown>;
  if (node instanceof z.ZodObject && Object.values(node.shape).some(child => hasTransform(child as ZodTypeAny, seen))) return true;
  for (const key of ["type", "innerType", "schema", "left", "right", "valueType", "in", "out"])
    if (definition[key] instanceof z.ZodType && hasTransform(definition[key] as ZodTypeAny, seen)) return true;
  const options = definition.options instanceof Map ? [...definition.options.values()] : definition.options;
  for (const children of [options, definition.items])
    if (Array.isArray(children) && children.some(child => child instanceof z.ZodType && hasTransform(child, seen))) return true;
  return false;
}

const qualificationChoiceSchema=z.object({selectionRef:z.string().regex(/^b(?:0|[1-9][0-9]*)$/),code:z.enum(["quote_lacks_target_observation","quote_lacks_payment_observation"])}).strict();
const qualificationKey=(value:{selectionRef:string;code:string})=>JSON.stringify([value.selectionRef,value.code]);
/** Separate fixed branch: adding this option cannot accidentally fall back to
 * a top-level `statements` repair. All paths and allowed pairs are server-owned. */
function buildQualificationChoiceRepair<T>(input:{
  schema:ZodType<T>;options:FieldRepairOptions;candidate:Candidate;validate?:(value:unknown)=>CandidateParse<T>;
}){
  const {schema,options,candidate}=input,registration=options.qualificationChoices;
  if(!registration?.length||registration.length>256||!options.registeredOnly||!options.candidateValidation||candidate.repairSafe!==true||
    options.fields.length!==1||options.fields[0]!=="statements"||options.findingSelectionSlots||options.marketReferenceSlots||options.findingsRootEnvelope||hasTransform(schema))return undefined;
  if(registration.some(c=>!qualificationChoiceSchema.safeParse(c).success)||new Set(registration.map(qualificationKey)).size!==registration.length)return undefined;
  if(!safeDraft(candidate.value)||!candidate.issues.length||candidate.issues.length>256)return undefined;
  const draft=structuredClone(candidate.value),statements=draft.statements;
  if(!Array.isArray(statements))return undefined;
  const slots=new Map<string,{path:(string|number)[];statementIndex:number;choiceIndex:number;currentValue:QualificationRepairChoice;allowedChoices:QualificationRepairChoice[]}>();
  for(const issue of candidate.issues){
    const [field,statementIndex,choiceField,choiceIndex,leaf]=issue.path;
    if(field!=="statements"||choiceField!=="optionalQualifications"||typeof statementIndex!=="number"||typeof choiceIndex!=="number"||
      ![4,5].includes(issue.path.length)||issue.path.length===5&&leaf!=="selectionRef"&&leaf!=="code"||
      !["invalid_enum_value","custom"].includes(issue.code))return undefined;
    const path=["statements",statementIndex,"optionalQualifications",choiceIndex];
    if(!declaredExistingPath(schema,candidate.value,path))return undefined;
    const statement=statements[statementIndex] as Record<string,unknown>,refs=statement.selectionRefs,choices=statement.optionalQualifications;
    if(!Array.isArray(refs)||refs.some(ref=>typeof ref!=="string"||!registration.some(c=>c.selectionRef===ref))||new Set(refs).size!==refs.length||!Array.isArray(choices))return undefined;
    const current=choices[choiceIndex];
    if(!current||typeof current!=="object"||Array.isArray(current)||Object.keys(current).length!==2||typeof current.selectionRef!=="string"||typeof current.code!=="string")return undefined;
    const inScope=registration.filter(c=>refs.includes(c.selectionRef));
    // A valid choice (including a duplicate) cannot authorize rewriting it.
    if(inScope.some(c=>qualificationKey(c)===qualificationKey(current)))return undefined;
    const stableChoices=choices.filter(c=>c&&typeof c==="object"&&!Array.isArray(c)&&inScope.some(a=>qualificationKey(a)===qualificationKey(c)));
    const allowedChoices=inScope.filter(c=>
      (!refs.includes(current.selectionRef)||c.selectionRef===current.selectionRef)&&
      (!registration.some(a=>a.code===current.code)||c.code===current.code)&&
      !stableChoices.some(a=>qualificationKey(a)===qualificationKey(c))).map(c=>({...c}));
    if(!allowedChoices.length)return undefined;
    slots.set(JSON.stringify(path),{path,statementIndex,choiceIndex,currentValue:structuredClone(current),allowedChoices});
  }
  if(!slots.size)return undefined;
  const entries=[...slots.values()].sort((a,b)=>a.statementIndex-b.statementIndex||a.choiceIndex-b.choiceIndex);
  const registeredFields:RegisteredField[]=entries.map((s,i)=>({ref:`f${i}`,field:"statements",kind:"bound_qualification_choice",path:s.path}));
  const fieldContexts=entries.map((s,i)=>({...registeredFields[i],currentValue:s.currentValue,issueCount:candidate.issues.filter(issue=>s.path.every((p,j)=>issue.path[j]===p)).length,
    referenceConstraints:[] as RepairReferenceDiagnostic[],qualificationConstraints:{allowedChoices:s.allowedChoices}}));
  const replacements=z.object(Object.fromEntries(entries.map((s,i)=>[`f${i}`,qualificationChoiceSchema.refine(c=>s.allowedChoices.some(a=>qualificationKey(a)===qualificationKey(c)),"Choose only this slot's registered pair")]))).strict();
  const patchSchema=z.discriminatedUnion("action",[
    z.object({action:z.literal("replace"),replacements}).strict(),z.object({action:z.literal("decline")}).strict(),
  ]);
  const audit:FieldRepairAudit={mode:"registered_fields",draftSha256:createHash("sha256").update(JSON.stringify(draft)).digest("hex"),registeredFields};
  const mergedSchema=patchSchema.transform((patch,ctx)=>{
    if(patch.action==="decline"){ctx.addIssue({code:"custom",message:"Registered qualification repair declined"});return z.NEVER;}
    const merged=structuredClone(draft),items=merged.statements as Array<{optionalQualifications:QualificationRepairChoice[]}>;
    entries.forEach((s,i)=>{items[s.statementIndex].optionalQualifications[s.choiceIndex]=patch.replacements[`f${i}`];});
    // No caller/model-supplied path is executed; every other leaf stays exact.
    const parsed=input.validate?input.validate(merged):schema.safeParse(merged);
    audit.mergedSha256=createHash("sha256").update(JSON.stringify(merged)).digest("hex");audit.mergedValidation=parsed.success?"passed":"failed";
    if(!parsed.success){for(const issue of parsed.error.issues)ctx.addIssue(issue);return z.NEVER;}
    return parsed.data;
  });
  return {schema:mergedSchema as unknown as ZodType<T>,draft,registeredFields,fieldContexts,marketRepairGroups:[] as Array<MarketRepairDependency & {allowedRefs:string[]}>,audit,envelope:undefined,protectedArrayItems:[] as Array<{field:string;mode:"items"|"values";failedIndices:number[];length:number;path:(string|number)[]|undefined}>};
}

export function buildRegisteredFieldRepair<T>(input: {
  schema: ZodType<T>; options?: FieldRepairOptions; candidate?: Candidate;
  finishReason: string | null; outputCharacters: number;
  trustedRule: (params: Record<string, unknown> | undefined) => string | undefined;
  trustedNarrative?: (params: Record<string, unknown> | undefined) => boolean;
  referenceDiagnostic?: (params: Record<string, unknown> | undefined) => RepairReferenceDiagnostic | undefined;
  validate?: (value: unknown) => CandidateParse<T>;
}) {
  const { schema, options, candidate } = input;
  if(options?.registeredOnly&&options.findingsRootEnvelope){
    const envelope=buildFindingsEnvelopeRepair({schema,registration:options.findingsRootEnvelope,candidate,finishReason:input.finishReason,outputCharacters:input.outputCharacters,validate:input.validate});
    if(envelope)return envelope;
  }
  if (!options || !candidate || candidate.repairSafe === false || input.finishReason !== "stop" || input.outputCharacters > MAX_DRAFT_CHARACTERS || !safeDraft(candidate.value)) return undefined;
  if(options.qualificationChoices!==undefined)return buildQualificationChoiceRepair({...input,options,candidate});
  if (!options.fields.length || options.fields.length > 32 || new Set(options.fields).size !== options.fields.length || options.fields.some(field => forbidden.has(field))) return undefined;
  if (options.customOnlyFields?.some(field => !options.fields.includes(field))) return undefined;
  if (options.preserveValidArrayItems?.some(field => !options.fields.includes(field))) return undefined;
  if (options.preserveValidArrayValues?.some(field => !options.fields.includes(field) || options.preserveValidArrayItems?.includes(field))) return undefined;
  const registrations=options.findingSelectionSlots||[];
  if(new Set(registrations.map(slot=>slot.hypothesisRef)).size!==registrations.length||registrations.some(slot=>!/^h(?:0|[1-9][0-9]*)$/.test(slot.hypothesisRef)||new Set(slot.allowedValues).size!==slot.allowedValues.length||slot.allowedValues.some(ref=>!new RegExp(`^${slot.hypothesisRef}_(?:sup|opp|ctx)_(?:0|[1-9][0-9]*)$`).test(ref))))return undefined;
  const marketRegistrations=options.marketReferenceSlots||[];
  if(new Set(marketRegistrations.map(slot=>slot.marketRef)).size!==marketRegistrations.length||marketRegistrations.some(slot=>!/^m(?:0|[1-9][0-9]*)$/.test(slot.marketRef)||new Set(slot.allowedValues).size!==slot.allowedValues.length||slot.allowedValues.some(ref=>!/^q(?:0|[1-9][0-9]*)$/.test(ref))))return undefined;
  const object = unwrap(schema, true);
  if (!(object instanceof z.ZodObject) || options.fields.some(field => !own(object.shape, field))) return undefined;
  const issues = candidate.issues;
  if (!issues.length || issues.length > 256) return undefined;
  const fields: string[] = [];
  const failedSlots: EvaluationTextSlot[] = [];
  const selectionSlots: Array<{ hypothesisRef: string; allowedValues: readonly string[]; failed: Set<number>; original: string[] }> = [];
  const marketSlots: Array<{ marketRef: string; index: number; allowedValues: string[]; failed: Set<number>; original: string[]; repairDependentSummary?: boolean }> = [];
  for (const issue of issues) {
    if(marketRegistrations.length&&issue.path.length===4&&issue.path[0]==="markets"&&issue.path[2]==="refs"){
      // Only the trusted selected-binding diagnostic grants this narrow repair.
      // A scope mismatch, malformed reference, market identity or whole object
      // remains immutable. Never infer permission from a model/Zod message.
      if(issue.code!=="custom"||input.trustedRule(issue.params)!=="MARKET_SELECTED"||!declaredExistingPath(object,candidate.value,issue.path))return undefined;
      const index=issue.path[1],failedIndex=issue.path[3];
      const markets=candidate.value.markets;
      if(typeof index!=="number"||typeof failedIndex!=="number"||!Array.isArray(markets))return undefined;
      const market=markets[index] as Record<string,unknown>,original=market.refs;
      const registration=marketRegistrations.find(slot=>slot.marketRef===market.marketRef);
      const diagnostic=input.referenceDiagnostic?.(issue.params);
      if(!registration||markets.filter(m=>m&&m.marketRef===registration.marketRef).length!==1||!Array.isArray(original)||original.some(v=>typeof v!=="string")||!diagnostic||diagnostic.rule!=="MARKET_SELECTED"||diagnostic.scope.marketRef!==registration.marketRef||Object.keys(diagnostic.scope).length!==1||diagnostic.referenceKind!=="q"||diagnostic.reference!==original[failedIndex]||diagnostic.allowedRefsTruncated||diagnostic.allowedRefCount!==diagnostic.allowedRefs.length||diagnostic.allowedRefs.some(q=>!registration.allowedValues.includes(q))||diagnostic.allowedRefs.includes(original[failedIndex]))return undefined;
      let selected=marketSlots.find(slot=>slot.marketRef===registration.marketRef);
      if(!selected){selected={marketRef:registration.marketRef,index,allowedValues:[...diagnostic.allowedRefs],original:original as string[],failed:new Set(),repairDependentSummary:registration.repairDependentSummary};marketSlots.push(selected);}
      else selected.allowedValues=selected.allowedValues.filter(q=>diagnostic.allowedRefs.includes(q));
      selected.failed.add(failedIndex);
      continue;
    }
    const selectionSlot=options.findingSelectionSlots?.find(slot=>issue.path.length===4&&issue.path[0]==="findings"&&issue.path[1]===slot.hypothesisRef&&issue.path[2]==="selectionRefs");
    if(selectionSlot){
      if(!/^h(?:0|[1-9][0-9]*)$/.test(selectionSlot.hypothesisRef)||issue.code!=="custom"||input.trustedRule(issue.params)!=="FINDING_SELECTION_SCOPE"||!declaredExistingPath(object,candidate.value,issue.path))return undefined;
      const index=issue.path[3];
      const finding=(candidate.value.findings as Record<string, Record<string, unknown>>)?.[selectionSlot.hypothesisRef];
      const original=finding?.selectionRefs;
      if(typeof index!=="number"||!Array.isArray(original)||original.some(v=>typeof v!=="string")||selectionSlot.allowedValues.includes(original[index]))return undefined;
      let selected=selectionSlots.find(slot=>slot.hypothesisRef===selectionSlot.hypothesisRef);
      if(!selected){selected={...selectionSlot,original:original as string[],failed:new Set()};selectionSlots.push(selected);}
      selected.failed.add(index);
      continue;
    }
    const slot=candidate.textSlots?.find(slot=>JSON.stringify(narrativeSlotPath(slot))===JSON.stringify(issue.path));
    if(slot){
      if(readNarrativeSlot(candidate.value,slot)===undefined||!declaredExistingPath(object,candidate.value,issue.path))return undefined;
      const allowed=issue.code==="custom"?input.trustedNarrative?.(issue.params):(issue.code==="too_small"||issue.code==="too_big")&&issue.type==="string";
      if(!allowed)return undefined;
      if(!failedSlots.some(s=>JSON.stringify(narrativeSlotPath(s))===JSON.stringify(issue.path)))failedSlots.push(slot);
      continue;
    }
    const field = issue.path[0];
    if (typeof field !== "string" || !options.fields.includes(field) || !declaredExistingPath(object, candidate.value, issue.path)) return undefined;
    if (issue.code === "custom") {
      const rule = input.trustedRule(issue.params);
      if (!rule || !options.allowedCustomBindingRules?.includes(rule)) return undefined;
    } else if (options.customOnlyFields?.includes(field) || !localIssueCodes.has(issue.code)) return undefined;
    if (!fields.includes(field)) fields.push(field);
  }
  // A refs change also changes the basis of prose even when that prose contains
  // no literal qN. Opt in only after an authentic MARKET_SELECTED diagnostic,
  // registering the existing same-market summary, not arbitrary dependent text.
  // No source, finding, role, market identity or previously valid ref is opened.
  for(const market of marketSlots.filter(slot=>slot.repairDependentSummary)){
    if(!options.candidateValidation||candidate.repairSafe!==true)return undefined;
    const slot=candidate.textSlots?.find(slot=>slot.kind==="market_summary"&&slot.index===market.index);
    if(!slot||readNarrativeSlot(candidate.value,slot)===undefined||!declaredExistingPath(object,candidate.value,narrativeSlotPath(slot)))return undefined;
    if(!failedSlots.some(s=>JSON.stringify(narrativeSlotPath(s))===JSON.stringify(narrativeSlotPath(slot))))failedSlots.push(slot);
  }
  if (fields.some(field => hasTransform(object.shape[field]))) return undefined;
  if(marketSlots.length&&hasTransform(object.shape.markets))return undefined;
  const draft = structuredClone(candidate.value);
  // Parent/child replacement overlap is prohibited even for an accidental caller
  // configuration. Selection arrays use their separately registered fixed branch.
  if(failedSlots.some(slot=>fields.includes(String(narrativeSlotPath(slot)[0])))||(selectionSlots.length&&fields.includes("findings"))||(marketSlots.length&&fields.includes("markets")))return undefined;
  const registeredFields:RegisteredField[] = [...fields.map((field, index) => ({ ref: `f${index}`, field })),...failedSlots.map((slot,index)=>({ref:`f${fields.length+index}`,field:String(narrativeSlotPath(slot)[0]),kind:slot.kind,path:narrativeSlotPath(slot)})),...selectionSlots.map((slot,index)=>({ref:`f${fields.length+failedSlots.length+index}`,field:"findings",kind:"finding_selections" as const,path:["findings",slot.hypothesisRef,"selectionRefs"]})),...marketSlots.map((slot,index)=>({ref:`f${fields.length+failedSlots.length+selectionSlots.length+index}`,field:"markets",kind:"market_references" as const,path:["markets",slot.index,"refs"]}))];
  const slotsByRef=new Map(failedSlots.map((slot,index)=>[`f${fields.length+index}`,slot]));
  const selectionsByRef=new Map(selectionSlots.map((slot,index)=>[`f${fields.length+failedSlots.length+index}`,slot]));
  const marketsByRef=new Map(marketSlots.map((slot,index)=>[`f${fields.length+failedSlots.length+selectionSlots.length+index}`,slot]));
  const marketDependencies:MarketRepairDependency[]=marketSlots.filter(slot=>slot.repairDependentSummary).map(market=>({marketRef:market.marketRef,summaryRef:[...slotsByRef].find(([,slot])=>slot.kind==="market_summary"&&slot.index===market.index)![0],referencesRef:[...marketsByRef].find(([,slot])=>slot===market)![0]}));
  const marketRepairGroups=marketDependencies.map(dependency=>({...dependency,allowedRefs:[...marketsByRef.get(dependency.referencesRef)!.allowedValues]}));
  const protectedArrays = new Map<string, { failed: Set<number>; mode: "items" | "values" }>();
  for (const field of fields.filter(name => options.preserveValidArrayItems?.includes(name) || options.preserveValidArrayValues?.includes(name))) {
    const fieldIssues = issues.filter(issue => issue.path[0] === field);
    if (!Array.isArray(draft[field]) || fieldIssues.some(issue => issue.path.length < 2 || typeof issue.path[1] !== "number")) return undefined;
    protectedArrays.set(field, { failed: new Set(fieldIssues.map(issue => issue.path[1] as number)), mode: options.preserveValidArrayItems?.includes(field) ? "items" : "values" });
  }
  // Group the COMPLETE failure set by the registered replacement, not the
  // bounded diagnostics display. This only clarifies existing permissions; it
  // neither edits prose nor grants a reference new hypothesis/role authority.
  const fieldContexts=registeredFields.map(registration=>{
    const path=registration.path||[registration.field];
    const relevant=issues.filter(issue=>path.every((part,index)=>issue.path[index]===part));
    const groups=new Map<string,RepairReferenceDiagnostic & {invalidReferences:string[];unregisteredReferencePresent:boolean}>();
    for(const issue of relevant){
      const diagnostic=issue.code==="custom"?input.referenceDiagnostic?.(issue.params):undefined;if(!diagnostic)continue;
      const {reference,...binding}=diagnostic,key=JSON.stringify(binding);
      let group=groups.get(key);
      if(!group){group={...structuredClone(binding),invalidReferences:[],unregisteredReferencePresent:false};groups.set(key,group);}
      if(reference&&!group.invalidReferences.includes(reference))group.invalidReferences.push(reference);
      if(!reference)group.unregisteredReferencePresent=true;
    }
    const slot=slotsByRef.get(registration.ref),selection=selectionsByRef.get(registration.ref),market=marketsByRef.get(registration.ref);
    const currentValue=slot?readNarrativeSlot(draft,slot):selection?selection.original:market?market.original:draft[registration.field];
    return {...registration,path,currentValue:structuredClone(currentValue),issueCount:relevant.length,referenceConstraints:[...groups.values()],...(slot?{textConstraints:narrativeSlotConstraints(slot),currentTrimmedLength:(currentValue as string).trim().length}:{})};
  });
  const replacementShape = Object.fromEntries(registeredFields.map(({ ref, field }) => {
    const selection=selectionsByRef.get(ref)||marketsByRef.get(ref);
    if(selection){
      const allowed=selection.allowedValues.length?z.enum([...selection.allowedValues] as [string,...string[]]):z.never();
      return [ref,z.array(allowed).max(selection.original.length).superRefine((replacement,ctx)=>{
        let cursor=0;
        for(const [index,value] of selection.original.entries())if(!selection.failed.has(index)){
          while(cursor<replacement.length&&replacement[cursor]!==value)cursor++;
          if(cursor===replacement.length){ctx.addIssue({code:z.ZodIssueCode.custom,message:"Reference-array repair must retain every valid handle in its original order"});break;}
          cursor++;
        }
        if(new Set(replacement).size!==replacement.length)ctx.addIssue({code:z.ZodIssueCode.custom,message:"Reference-array repair cannot duplicate a registered handle"});
      })];
    }
    const slot=slotsByRef.get(ref);
    if(slot){
      const bounds=narrativeSlotConstraints(slot);
      return [ref,z.string().trim().min(bounds.minLength).max(bounds.maxLength)];
    }
    const original = object.shape[field] as ZodTypeAny, protection = protectedArrays.get(field);
    const fieldSchema = protection ? z.preprocess((replacement, ctx) => {
      const originalArray = draft[field] as unknown[];
      let preserves = Array.isArray(replacement);
      if (Array.isArray(replacement) && protection.mode === "items") preserves = replacement.length === originalArray.length && originalArray.every((value, index) => protection.failed.has(index) || JSON.stringify(replacement[index]) === JSON.stringify(value));
      else if (Array.isArray(replacement)) {
        preserves = replacement.length <= originalArray.length;
        let cursor = 0;
        for (const [index, value] of originalArray.entries()) if (!protection.failed.has(index)) {
          while (cursor < replacement.length && JSON.stringify(replacement[cursor]) !== JSON.stringify(value)) cursor++;
          if (cursor === replacement.length) { preserves = false; break; }
          cursor++;
        }
      }
      if (!preserves)
        ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Registered array repair must preserve count, order and every unfailed item" });
      return replacement;
    }, original) : original;
    return [ref, fieldSchema];
  }));
  const replacements = z.preprocess((value, ctx) => {
    if (!value || typeof value !== "object" || Array.isArray(value) || Object.keys(value).length !== registeredFields.length || registeredFields.some(({ ref }) => !own(value, ref)))
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Return every registered replacement explicitly and no other fields" });
    return value;
  }, z.object(replacementShape).strict());
  const response = z.preprocess((patch, ctx) => {
    if (!safeDraft(patch)) ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Unsafe registered repair envelope" });
    return patch;
  }, z.discriminatedUnion("action", [
    z.object({ action: z.literal("replace"), replacements }).strict(),
    z.object({ action: z.literal("decline") }).strict(),
  ]));
  // Merged validation is part of THIS call's schema validation, before usage is
  // recorded. A structurally valid patch cannot be recorded as success when its
  // full candidate or cross-field refinements still fail.
  const audit: FieldRepairAudit = { mode: "registered_fields", draftSha256: createHash("sha256").update(JSON.stringify(draft)).digest("hex"), registeredFields,...(marketDependencies.length?{marketDependencies}:{}) };
  const mergedSchema = response.transform((patch, ctx) => {
    if (patch.action === "decline") {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Registered field repair declined" });
      return z.NEVER;
    }
    const merged = structuredClone(draft);
    for (const { ref, field } of registeredFields) {
      const market=marketsByRef.get(ref);
      if(market){
        (merged.markets as Array<Record<string,unknown>>)[market.index].refs=patch.replacements[ref];
        continue;
      }
      const selection=selectionsByRef.get(ref);
      if(selection){
        // The fixed branch was registered by the caller and verified against the
        // existing schema/draft above. No model-provided path is ever executed.
        ((merged.findings as Record<string,Record<string,unknown>>)[selection.hypothesisRef]).selectionRefs=patch.replacements[ref];
        continue;
      }
      const slot=slotsByRef.get(ref);
      if(slot)writeNarrativeSlot(merged,slot,patch.replacements[ref] as string);
      else merged[field] = patch.replacements[ref];
    }
    const parsed = input.validate ? input.validate(merged) : schema.safeParse(merged);
    if(options.candidateValidation){audit.mergedSha256=createHash("sha256").update(JSON.stringify(merged)).digest("hex");audit.mergedValidation=parsed.success?"passed":"failed";}
    if (!parsed.success) {
      for (const issue of parsed.error.issues) ctx.addIssue(issue);
      return z.NEVER;
    }
    return parsed.data;
  });
  // The transport always validates unknown JSON; only the output type is T.
  return { schema: mergedSchema as unknown as ZodType<T>, draft, registeredFields, fieldContexts, marketRepairGroups, audit, envelope:undefined, protectedArrayItems: [...protectedArrays].map(([field, protection]) => ({ field, mode: protection.mode, failedIndices: [...protection.failed], length: (draft[field] as unknown[]).length, path: undefined as (string|number)[]|undefined })).concat(selectionSlots.map(slot=>({field:"findings",mode:"values" as const,failedIndices:[...slot.failed],length:slot.original.length,path:["findings",slot.hypothesisRef,"selectionRefs"]})),marketSlots.map(slot=>({field:"markets",mode:"values" as const,failedIndices:[...slot.failed],length:slot.original.length,path:["markets",slot.index,"refs"]}))) };
}
