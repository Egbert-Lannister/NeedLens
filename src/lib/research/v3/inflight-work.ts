/** An imported unknown call owns one exact batch until its business commit.
 * This is scheduling provenance, never a model result or source permission. */
import {createHash} from "node:crypto";
import {z} from "zod";

export const INFLIGHT_WORK_PROTOCOL="exact-inflight-work-v1";
const sha=z.string().regex(/^[a-f0-9]{64}$/);
const sourceSchema=z.object({sourceManifestSha256:sha,sourceExecution:z.string().regex(/^[\w-]+$/),sourceRequestSha256:sha,sourceCodeSha256:sha,targetCodeSha256:sha,sourceCallNumber:z.number().int().positive()}).strict();
export const inflightWorkSchema=z.object({
  protocol:z.literal(INFLIGHT_WORK_PROTOCOL),ownerId:z.string().min(1),runId:z.string().min(1),revision:z.number().int().positive(),
  kind:z.enum(["analysis","semantic_review","quote_fidelity"]),taskKeys:z.array(z.string().min(1)).min(1).max(8).refine(keys=>new Set(keys).size===keys.length),
  source:sourceSchema,contextSha256:sha,registeredAt:z.string().datetime(),status:z.enum(["registered","ready"]),
  logicalTaskKey:sha.optional(),requestSha256:sha.optional(),mappingSha256:sha.optional(),
}).strict().superRefine((value,ctx)=>{if(value.status==="ready"&&(!value.logicalTaskKey||!value.requestSha256||!value.mappingSha256))ctx.addIssue({code:"custom",message:"Ready inherited work requires its exact quota mapping"});});
export type InflightWork=z.infer<typeof inflightWorkSchema>;
export type InflightWorkSource=z.infer<typeof sourceSchema>;
export type InflightWorkKind=InflightWork["kind"];
const canonical=(v:unknown):unknown=>Array.isArray(v)?v.map(canonical):v&&typeof v==="object"?Object.fromEntries(Object.entries(v).sort(([a],[b])=>a.localeCompare(b)).map(([k,x])=>[k,canonical(x)])):v;
export function inflightContextHash(input:{ownerId:string;runId:string;revision:number;state:Record<string,unknown>;plan:unknown;evidence:unknown[];claims:unknown[];processedKeys:string[]}){
  const state=input.state;
  return createHash("sha256").update(JSON.stringify(canonical({...input,state:{policies:Object.fromEntries(Object.entries(state).filter(([k])=>/Policy$|Protocol$|PolicyBundle$/.test(k))),round:state.round,planVersion:state.planVersion,corrections:state.corrections,dirtyHypothesisIds:state.dirtyHypothesisIds,scopeReuseParent:state.scopeReuseParent},processedKeys:[...input.processedKeys].sort()}))).digest("hex");
}
export function assertInflightOwner(work:InflightWork,ownerId:string,runId:string,revision:number){
  inflightWorkSchema.parse(work);
  if(work.ownerId!==ownerId||work.runId!==runId||work.revision!==revision)throw Error("INFLIGHT_WORK_OWNER_OR_REVISION_CHANGED");
}
/** Undefined means normal scheduling; [] means another inherited phase owns
 * the queue. Missing/completed/changed keys fail closed, never fall through. */
export function selectInflightWork<T>(work:InflightWork|undefined,kind:InflightWorkKind,pending:T[],key:(unit:T)=>string):T[]|undefined{
  if(!work)return;
  inflightWorkSchema.parse(work);
  if(work.kind!==kind)return [];
  return work.taskKeys.map(wanted=>{
    const matches=pending.filter(unit=>key(unit)===wanted);
    if(matches.length!==1)throw Error("INFLIGHT_WORK_MISSING_CHANGED_OR_COMPLETED");
    return matches[0];
  });
}
