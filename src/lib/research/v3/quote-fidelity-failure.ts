import { createHash } from "node:crypto";
import { z } from "zod";
import { ResearchModelError, type ResearchModelAttemptDiagnostic } from "../model";
import { currentQuoteFidelity, fidelityBinding, type FidelityUnit } from "./quote-fidelity-policy";
import type { QuoteFidelityFailure, QuoteFidelityReviewScope, ResearchClaim } from "./types";
export type { QuoteFidelityReviewScope } from "./types";

const hash=(value:unknown)=>createHash("sha256").update(JSON.stringify(value)).digest("hex");
const digest=z.string().regex(/^[a-f0-9]{64}$/);
const scopeSchema=z.object({runId:z.string().min(1).max(256),revision:z.number().int().positive()}).strict();
// Copy only value-free protocol diagnostics. No model messages, raw text,
// provider error bodies, arbitrary property names or credentials are persisted.
const pathPart=z.union([z.number().int().nonnegative().max(100000),z.enum(["checks","unitRef","candidateRelation","fields","fieldRef","assertions","fragment","assessment","quoteSnippets","applicability","audienceFit","hypothesisFit","proposedRole","reason","[key]"])]);
const issueSchema=z.object({
  code:z.enum(["invalid_type","invalid_literal","custom","invalid_union","invalid_union_discriminator","invalid_enum_value","unrecognized_keys","invalid_arguments","invalid_return_type","invalid_date","invalid_string","too_small","too_big","invalid_intersection_types","not_multiple_of","not_finite"]),
  path:z.array(pathPart).max(12),
  constraints:z.object({maximum:z.number().finite().optional(),minimum:z.number().finite().optional(),expected:z.enum(["string","number","array","object","undefined","null","boolean","enum"]).optional(),type:z.enum(["string","number","array","object","undefined","null","boolean","enum"]).optional(),inclusive:z.boolean().optional(),exact:z.boolean().optional()}).strict().optional(),
  fidelity:z.object({rule:z.enum(["field_set","nonliteral_fragment","missing_support_anchor","nonliteral_quote_snippet","field_coverage","invalid_applicability_anchor"]),unitRef:z.string().regex(/^u[0-3]$/),fieldRef:z.string().regex(/^(statement|reason|limitation[0-3])$/).optional()}).strict().optional(),
}).strict();
const attemptSchema=z.object({finishReason:z.enum(["stop","length"]),outputTokens:z.number().int().nonnegative(),outputCharacters:z.number().int().nonnegative(),failureKind:z.enum(["schema","json_parse","truncated"]),jsonFailure:z.enum(["duplicate_keys","nesting_limit"]).optional(),issues:z.array(issueSchema).max(24).optional(),issueCount:z.number().int().nonnegative().optional(),issuesTruncated:z.boolean().optional(),responseSha256:digest}).strict().superRefine((a,ctx)=>{
  if(a.failureKind==="truncated"?a.finishReason!=="length":a.finishReason!=="stop")ctx.addIssue({code:"custom",message:"Only definite malformed responses are terminal"});
});
/** Shape validation is audit readability only, never current permission. Use
 * currentQuoteFidelityFailure with fresh authorized originals and scope. */
export const quoteFidelityFailureSchema=z.object({protocolVersion:z.literal(1),textPolicy:z.literal("bounded-narrative-v1").optional(),status:z.literal("check_failed"),...scopeSchema.shape,claimId:z.string().min(1).max(256),citationIndex:z.number().int().nonnegative(),policyRevision:z.string().min(1),fingerprint:digest,semanticFingerprint:digest,phase1OutputHash:digest,exactQuoteHash:digest,batchFingerprint:digest,requestPayloadSha256:digest,batchUnitFingerprints:z.array(digest).min(1).max(4),unitRef:z.string().regex(/^u[0-3]$/),errorCode:z.enum(["INVALID_MODEL_OUTPUT","MODEL_OUTPUT_TRUNCATED"]),attempts:z.array(attemptSchema).length(2),failedAt:z.string().datetime()}).strict();
function batchHash(scope:QuoteFidelityReviewScope,requestPayloadSha256:string,batchUnitFingerprints:string[]){return hash({protocolVersion:1,...scope,requestPayloadSha256,batchUnitFingerprints});}
function validAttempts(errorCode:string,attempts:ResearchModelAttemptDiagnostic[]){
  const parsed=z.array(attemptSchema).length(2).safeParse(attempts);
  if(!parsed.success)return undefined;
  if((parsed.data[1].failureKind==="truncated")!==(errorCode==="MODEL_OUTPUT_TRUNCATED"))return undefined;
  return parsed.data;
}

/** Scope is supplied by the owner-checked controller, never inferred from a
 * historical marker. A new revision must actually try the pending check again. */
export function currentQuoteFidelityFailure(unit:FidelityUnit,scope?:QuoteFidelityReviewScope):QuoteFidelityFailure|undefined{
  if(!scopeSchema.safeParse(scope).success||!unit.review||!unit.claim.id||currentQuoteFidelity(unit))return undefined;
  const binding=fidelityBinding(unit);
  const matches=(Array.isArray(unit.claim.quoteFidelityFailures)?unit.claim.quoteFidelityFailures:[]).filter(f=>f&&f.runId===scope!.runId&&f.revision===scope!.revision&&f.claimId===unit.claim.id&&f.citationIndex===unit.citationIndex&&f.fingerprint===binding.fingerprint);
  if(matches.length!==1)return undefined;
  const parsed=quoteFidelityFailureSchema.safeParse(matches[0]);if(!parsed.success)return undefined;
  const f=parsed.data,index=Number(f.unitRef.slice(1));
  if(Object.entries(binding).some(([key,value])=>f[key as keyof typeof f]!==value)||f.batchUnitFingerprints[index]!==binding.fingerprint||new Set(f.batchUnitFingerprints).size!==f.batchUnitFingerprints.length||f.batchFingerprint!==batchHash(scope!,f.requestPayloadSha256,f.batchUnitFingerprints)||!validAttempts(f.errorCode,f.attempts))return undefined;
  return f;
}

/** Called only around researchJson. Whole malformed batches are withheld: no
 * partial JSON parsing, no salvaging another unit, and no additional request. */
export function recordQuoteFidelityBatchFailure(input:{claims:ResearchClaim[];scope?:QuoteFidelityReviewScope;batch:Array<FidelityUnit&{claimIndex:number}>;payload:unknown;error:unknown}){
  const {error,scope,batch}=input;
  if(!scopeSchema.safeParse(scope).success||!(error instanceof ResearchModelError)||!["INVALID_MODEL_OUTPUT","MODEL_OUTPUT_TRUNCATED"].includes(error.code)||error.diagnostics?.validationTrace?.finalFailure)return undefined;
  const attempts=validAttempts(error.code,error.diagnostics?.attempts||[]);
  if(!attempts||!batch.length||batch.length>4||batch.some(u=>!u.claim.id||input.claims[u.claimIndex]!==u.claim||!u.review||currentQuoteFidelity(u)||currentQuoteFidelityFailure(u,scope)))return undefined;
  const bindings=batch.map(fidelityBinding),batchUnitFingerprints=bindings.map(b=>b.fingerprint);
  if(new Set(batch.map(u=>`${u.claim.id}:${u.citationIndex}`)).size!==batch.length||new Set(batchUnitFingerprints).size!==batch.length)return undefined;
  const requestPayloadSha256=hash(input.payload),batchFingerprint=batchHash(scope!,requestPayloadSha256,batchUnitFingerprints),failedAt=new Date().toISOString();
  const updated=new Map<number,ResearchClaim>();
  for(const [i,u] of batch.entries()){
    const claim=updated.get(u.claimIndex)||{...u.claim};
    const failure:QuoteFidelityFailure={protocolVersion:1,status:"check_failed",...scope!,claimId:u.claim.id!,citationIndex:u.citationIndex,...bindings[i],batchFingerprint,requestPayloadSha256,batchUnitFingerprints:[...batchUnitFingerprints],unitRef:`u${i}`,errorCode:error.code as QuoteFidelityFailure["errorCode"],attempts:structuredClone(attempts),failedAt};
    claim.quoteFidelityFailures=[...(Array.isArray(claim.quoteFidelityFailures)?claim.quoteFidelityFailures:[]),failure];updated.set(u.claimIndex,claim);
  }
  return {claims:input.claims.map((c,i)=>updated.get(i)||c),reviewedUnits:0,technicalFailedUnits:batch.length,usage:[]};
}
