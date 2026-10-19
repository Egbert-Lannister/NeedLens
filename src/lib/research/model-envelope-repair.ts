import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { z, type ZodType, type ZodTypeAny } from "zod";
import type { CandidateParse, FieldRepairAudit, RegisteredField } from "./model-field-repair";

export const FINDINGS_ENVELOPE_PROTOCOL="registered-findings-envelope-v1";
export type FindingsEnvelopeRegistration={activeHypothesisRefs:readonly string[]};
const ROOT_FIELDS=["sufficiency","opportunity","summary","markets","conflicts","unknowns","nextActions","needsUserEvidence","needsPublicEvidence","gapUpdates","paymentRefs","oppositionDismissals"] as const;
const forbidden=new Set(["__proto__","constructor","prototype"]);
const hash=(value:unknown)=>createHash("sha256").update(JSON.stringify(value)).digest("hex");
const own=(value:object,key:string)=>Object.prototype.hasOwnProperty.call(value,key);
const plain=(value:unknown):value is Record<string,unknown>=>Boolean(value&&typeof value==="object"&&!Array.isArray(value)&&[Object.prototype,null].includes(Object.getPrototypeOf(value)));
function safeTree(value:unknown){
  if(!plain(value))return false;
  const pending:Array<{value:unknown;depth:number}>=[{value,depth:0}];let nodes=0;
  while(pending.length){const current=pending.pop()!;if(++nodes>10000||current.depth>32)return false;
    if(!current.value||typeof current.value!=="object")continue;
    if(!Array.isArray(current.value)&&!plain(current.value))return false;
    for(const [key,child] of Object.entries(current.value)){if(forbidden.has(key))return false;pending.push({value:child,depth:current.depth+1});}
  }
  return true;
}
function objectSchema(schema:ZodTypeAny):z.AnyZodObject|undefined{
  while(schema instanceof z.ZodEffects){if(schema._def.effect.type!=="refinement")return undefined;schema=schema._def.schema;}
  return schema instanceof z.ZodObject&&schema._def.unknownKeys==="strict"?schema:undefined;
}
/** Recognition never authorizes acceptance. Only the model's explicit registered
 * action can produce a result, and every original semantic leaf stays fixed. */
export function buildFindingsEnvelopeRepair<T>(input:{schema:ZodType<T>;registration?:FindingsEnvelopeRegistration;candidate?:{value:unknown};finishReason:string|null;outputCharacters:number;validate?:(value:unknown)=>CandidateParse<T>}){
  if(!input.registration||!input.candidate||input.finishReason!=="stop"||input.outputCharacters>64000||!safeTree(input.candidate.value))return undefined;
  const refs=[...input.registration.activeHypothesisRefs];
  if(!refs.length||refs.length>32||new Set(refs).size!==refs.length||refs.some(ref=>!/^h(?:0|[1-9][0-9]*)$/.test(ref)||ref.length>9))return undefined;
  const shape=objectSchema(input.schema),root=input.candidate.value;
  if(!shape||!plain(root)||Object.keys(root).length!==1||!own(root,"findings")||!plain(root.findings))return undefined;
  const registeredRoots=Object.keys(shape.shape).filter(key=>key!=="findings");
  if(!own(shape.shape,"findings")||registeredRoots.length!==ROOT_FIELDS.length||ROOT_FIELDS.some(key=>!registeredRoots.includes(key)))return undefined;
  const findingShape=objectSchema(shape.shape.findings);
  if(!findingShape||Object.keys(findingShape.shape).length!==refs.length||refs.some(ref=>!own(findingShape.shape,ref)))return undefined;
  const nested=root.findings,keys=Object.keys(nested),allowed=new Set<string>([...refs,...ROOT_FIELDS]);
  if(keys.some(key=>!allowed.has(key))||refs.some(ref=>!own(nested,ref))||ROOT_FIELDS.some(key=>key!=="oppositionDismissals"&&!own(nested,key)))return undefined;
  const moved=ROOT_FIELDS.filter(key=>own(nested,key));
  const draft=structuredClone(root),relocated:Record<string,unknown>={findings:Object.fromEntries(refs.map(ref=>[ref,structuredClone(nested[ref])]))};
  for(const field of moved)relocated[field]=structuredClone(nested[field]);
  const validate=input.validate||((value:unknown)=>input.schema.safeParse(value));
  // Reject all other schema, reference and narrative failures before a second
  // request. Parsing must not trim/default/transform any retained leaf either.
  const eligible=validate(relocated);
  if(!eligible.success||!isDeepStrictEqual(eligible.data,relocated))return undefined;
  const registeredMoves=moved.map((field,index)=>({ref:`e${index}`,from:["findings",field],to:[field]}));
  const registeredFields:RegisteredField[]=moved.map((field,index)=>({ref:`e${index}`,field,kind:"root_envelope",path:["findings",field]}));
  const draftSha256=hash(draft),proposedSha256=hash(relocated);
  const audit:FieldRepairAudit={mode:"registered_envelope",draftSha256,registeredFields,envelope:{protocol:FINDINGS_ENVELOPE_PROTOCOL,proposedSha256,registeredMoves}};
  const moveRefs=registeredMoves.map(move=>move.ref);
  const response=z.discriminatedUnion("action",[
    z.object({action:z.literal("relocate"),draftSha256:z.literal(draftSha256),moveRefs:z.array(z.enum(moveRefs as [string,...string[]])).length(moveRefs.length).refine(values=>values.every((value,index)=>value===moveRefs[index]),"Use every registered move exactly once, in order")}).strict(),
    z.object({action:z.literal("decline")}).strict(),
  ]);
  const schema=response.transform((patch,ctx)=>{
    if(patch.action==="decline"){ctx.addIssue({code:"custom",message:"Registered envelope repair declined"});return z.NEVER;}
    // Recheck closure integrity and the full unmodified production validator at
    // acceptance time. Never execute a path or replacement supplied by the model.
    if(hash(draft)!==draftSha256||hash(relocated)!==proposedSha256){ctx.addIssue({code:"custom",message:"Registered envelope changed"});return z.NEVER;}
    const result=validate(structuredClone(relocated));audit.mergedSha256=proposedSha256;
    audit.mergedValidation=result.success&&isDeepStrictEqual(result.data,relocated)?"passed":"failed";
    if(!result.success){for(const issue of result.error.issues)ctx.addIssue(issue);return z.NEVER;}
    if(!isDeepStrictEqual(result.data,relocated)){ctx.addIssue({code:"custom",message:"Envelope repair cannot alter semantic leaves"});return z.NEVER;}
    return result.data;
  });
  return {schema:schema as unknown as ZodType<T>,draft,registeredFields,fieldContexts:[],protectedArrayItems:[],audit,envelope:{protocol:FINDINGS_ENVELOPE_PROTOCOL,draftSha256,registeredMoves}};
}
