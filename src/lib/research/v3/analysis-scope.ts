import {createHash} from "node:crypto";
import {z} from "zod";
import type {EvidenceInput,EvidenceRecord,ResearchPlan} from "../types";
import {CLAIM_INTERPRETATION_POLICY,evidenceChunks,analysisSourceAuthorized,type EvidenceChunk} from "./claims";
import {isExcluded,type ResearchClaim} from "./types";
import {assertScopeBatchPolicy,SCOPE_BATCH_POLICY,SCOPE_BATCH_LIMITS,type ScopeBatchPolicy} from "./scope-batching";
import {assertInflightOwner,selectInflightWork,type InflightWork} from "./inflight-work";

export const ANALYSIS_SCOPE_PROTOCOL="saved-original-hypothesis-analysis-v1";
export const ANALYSIS_METADATA_KEY="researchAnalysisV1";
const digest=(value:unknown)=>createHash("sha256").update(JSON.stringify(value)).digest("hex");
const sourceHash=(value:unknown)=>createHash("sha256").update(JSON.stringify(value,(_key,item)=>item&&typeof item==="object"&&!Array.isArray(item)?Object.fromEntries(Object.entries(item).sort(([a],[b])=>a.localeCompare(b))):item)).digest("hex");
const region=(value?:string)=>(value||"").normalize("NFKC").trim().toLowerCase();
/** Connector/import data cannot assert server-owned analysis provenance. */
export function stripAnalysisMetadata<T extends EvidenceInput>(input:T):T{
  if(!input.metadata||!Object.hasOwn(input.metadata,ANALYSIS_METADATA_KEY))return input;
  const metadata={...input.metadata};delete metadata[ANALYSIS_METADATA_KEY];return {...input,metadata};
}
export type AnalysisWork={key:string;chunk:EvidenceChunk;hypothesisId:string;language:"zh"|"en";region?:string;inputDigest:string;sourceDigest:string;planDigest:string};
export type AnalysisScopeInput={userId:string;runId:string;revision:number;plan:ResearchPlan;evidence:EvidenceRecord[];processedKeys:Iterable<string>;corrections?:unknown[];hypothesisIds?:string[];scopeBatchPolicy?:ScopeBatchPolicy;inflightWork?:InflightWork};
function sourceDigest(record:EvidenceRecord){
  // Associations are analysis provenance, not a new source content version. Adding
  // a link must not cause every previous local-analysis task to run forever.
  const {hypothesisIds:_h,metadata,...original}=stripAnalysisMetadata(record);void _h;
  // Persisted JSON gains metadata before row-derived id/hash fields. Replacing
  // an existing key preserves its insertion position, so remove it first; merely
  // adding the server registry must not change this original-content digest.
  return sourceHash({...original,metadata:metadata||{}});
}
function relevantCorrections(input:AnalysisScopeInput,record:EvidenceRecord,hypothesisId:string){
  return (input.corrections||[]).filter(value=>{if(!value||typeof value!=="object")return false;const c=value as Record<string,unknown>;return c.hypothesisId===hypothesisId&&(!c.evidenceId||c.evidenceId===record.id);});
}
function workFor(input:AnalysisScopeInput,chunk:EvidenceChunk,hypothesisId:string):AnalysisWork|undefined{
  const {plan}=input,e=chunk.record,hypothesis=plan.hypotheses.find(h=>h.id===hypothesisId);
  // Existing project imports/survey responses were linked at plan approval.
  // Preserve those *existing* permissions, never expand their source scope.
  registry(e); // Validate provenance, never use it to grant/restrict plan permissions.
  if(!hypothesis||!analysisSourceAuthorized(e,plan,hypothesisId)||isExcluded(e)||e.kind==="search_snippet"||e.metadata?.languageVerified===false||!["zh","en"].includes(e.language))return undefined;
  const markets=plan.markets.filter(m=>m.language===e.language);
  const market=markets.find(m=>m.region&&e.metadata?.marketVerified===true&&region(m.region)===region(e.market))||markets.find(m=>!m.region);
  if(!market)return undefined;
  const corrections=relevantCorrections(input,e,hypothesisId);
  const planDigest=digest({objective:plan.objective,targetUsers:plan.targetUsers,hypothesis,markets:plan.markets,sourceIds:plan.sourceIds,assumptions:plan.assumptions});
  const source=sourceDigest(e),inputDigest=digest({protocol:ANALYSIS_SCOPE_PROTOCOL,claimInterpretationPolicy:CLAIM_INTERPRETATION_POLICY,userId:input.userId,runId:input.runId,revision:input.revision,planDigest,source,chunk:{key:chunk.key,text:chunk.text},hypothesisId,market,corrections});
  return {key:`analysis-v1:${inputDigest}`,chunk,hypothesisId,language:market.language,region:market.region,inputDigest,sourceDigest:source,planDigest};
}
/** Complete read-only census of one unchanged input. Scheduling still belongs
 * to selectAnalysisBatch; this retains its hypothesis/chunk candidate order and
 * uses the same permission, provenance and identity checks without paging. */
export function enumerateAnalysisWork(input:Omit<AnalysisScopeInput,"processedKeys"|"scopeBatchPolicy"|"inflightWork">):AnalysisWork[]{
  if(!input.userId||!input.runId||!Number.isSafeInteger(input.revision)||input.revision<1)throw Error("Invalid local analysis owner/run/revision");
  const allowed=new Set(input.plan.hypotheses.map(h=>h.id));
  if(input.hypothesisIds?.some(id=>!allowed.has(id)))throw Error("Local analysis exceeds approved hypotheses");
  const chunks=evidenceChunks(input.evidence),context={...input,processedKeys:[]},result:AnalysisWork[]=[];
  for(const hypothesis of input.plan.hypotheses.filter(h=>!input.hypothesisIds?.length||input.hypothesisIds.includes(h.id))){
    for(const chunk of chunks){const work=workFor(context,chunk,hypothesis.id);if(work)result.push(work);}
  }
  return result;
}
/** One advance handles at most two passages for ONE approved hypothesis/market.
 * Legacy record:offset markers do not claim that all hypotheses were examined.
 * Each successful empty result gets the same durable per-scope completion key.
 */
export function selectAnalysisBatch(input:AnalysisScopeInput):AnalysisWork[]{
  assertScopeBatchPolicy(input.scopeBatchPolicy);
  if(!input.userId||!input.runId||!Number.isSafeInteger(input.revision)||input.revision<1)throw Error("Invalid local analysis owner/run/revision");
  const allowed=new Set(input.plan.hypotheses.map(h=>h.id));
  if(input.hypothesisIds?.some(id=>!allowed.has(id)))throw Error("Local analysis exceeds approved hypotheses");
  const done=new Set(input.processedKeys),chunks=evidenceChunks(input.evidence),result:AnalysisWork[]=[];
  if(input.inflightWork){
    assertInflightOwner(input.inflightWork,input.userId,input.runId,input.revision);
    const pending=input.plan.hypotheses.filter(h=>!input.hypothesisIds?.length||input.hypothesisIds.includes(h.id)).flatMap(h=>chunks.flatMap(chunk=>{const work=workFor(input,chunk,h.id);return work&&!done.has(work.key)?[work]:[];}));
    const inherited=selectInflightWork(input.inflightWork,"analysis",pending,w=>w.key)!;
    prepareAnalysisChunks(inherited,input.scopeBatchPolicy);
    return inherited;
  }
  if(input.scopeBatchPolicy===SCOPE_BATCH_POLICY){
    // Work identity stays per original chunk / hypothesis / market. Only the
    // transport presentation is combined; a completion never covers unseen work.
    const hypotheses=input.plan.hypotheses.filter(h=>!input.hypothesisIds?.length||input.hypothesisIds.includes(h.id));
    const seed:AnalysisWork[]=[];
    for(const h of hypotheses){
      for(const chunk of chunks){
        const work=workFor(input,chunk,h.id);if(!work||done.has(work.key))continue;
        if(seed.length&&(work.language!==seed[0].language||region(work.region)!==region(seed[0].region)))continue;
        seed.push(work);if(seed.length===SCOPE_BATCH_LIMITS.originalChunks)break;
      }
      if(seed.length)break;
    }
    const first=seed[0];if(!first)return [];
    let selectedHypotheses=0;
    for(const h of hypotheses){
      const scoped=seed.flatMap(w=>{const work=h.id===w.hypothesisId?w:workFor(input,w.chunk,h.id);return work&&!done.has(work.key)&&work.language===first.language&&region(work.region)===region(first.region)?[work]:[];});
      if(!scoped.length)continue;
      result.push(...scoped);if(++selectedHypotheses===SCOPE_BATCH_LIMITS.hypotheses)break;
    }
    return result;
  }
  // Hypothesis-first order avoids letting a large early source permanently hide
  // missing question coverage. No keyword/answer/case-specific routing is used.
  for(const h of input.plan.hypotheses.filter(h=>!input.hypothesisIds?.length||input.hypothesisIds.includes(h.id))){
    for(const chunk of chunks){
      const work=workFor(input,chunk,h.id);if(!work||done.has(work.key))continue;
      if(result.length&&(work.hypothesisId!==result[0].hypothesisId||work.language!==result[0].language||region(work.region)!==region(result[0].region)))continue;
      result.push(work);if(result.length===2)return result;
    }
    if(result.length)return result;
  }
  return result;
}
/** Reconstruct, never string-relabel, completed work in an unchanged revision copy.
 * Only explicitly retained hypotheses and current, recorded old work are eligible.
 * The new key binds the new row IDs/revision; provenance grants no new authority. */
export function remapAnalysisCompletions(previous:AnalysisScopeInput,next:AnalysisScopeInput,evidenceIds:ReadonlyMap<string,string>):{keys:string[];evidence:EvidenceRecord[]}{
  if(!previous.userId||previous.userId!==next.userId||!previous.runId||previous.runId!==next.runId||
    !Number.isSafeInteger(previous.revision)||previous.revision<1||next.revision!==previous.revision+1)throw Error("Invalid analysis revision transfer");
  const hypotheses=next.hypothesisIds||[];
  if(hypotheses.some(id=>!next.plan.hypotheses.some(h=>h.id===id)||!previous.plan.hypotheses.some(h=>h.id===id)))throw Error("Analysis transfer exceeds approved hypotheses");
  if(new Set(evidenceIds.values()).size!==evidenceIds.size)throw Error("Analysis transfer aliases original records");
  if(!hypotheses.length)return {keys:[],evidence:next.evidence};
  const completed=new Set(previous.processedKeys),nextRecords=new Map(next.evidence.map(e=>[e.id,e])),keys=new Set<string>(),registries=new Map<string,Registry>();
  const nextChunks=new Map(evidenceChunks(next.evidence).map(chunk=>[chunk.key,chunk]));
  const stableOriginal=(record:EvidenceRecord)=>{
    const {id:_id,metadata,...original}=stripAnalysisMetadata(record);void _id;
    // Actual hypothesis associations and all non-bookkeeping metadata remain bound.
    return sourceHash({...original,metadata:metadata||{}});
  };
  for(const chunk of evidenceChunks(previous.evidence)){
    const old=chunk.record,newId=evidenceIds.get(old.id),record=newId?nextRecords.get(newId):undefined;
    if(!record||stableOriginal(old)!==stableOriginal(record))continue;
    const suffix=chunk.key.slice(old.id.length),newChunk=nextChunks.get(record.id+suffix);
    if(!newChunk||newChunk.text!==chunk.text)continue;
    for(const hypothesisId of hypotheses){
      const before=workFor(previous,chunk,hypothesisId);
      if(!before||!completed.has(before.key))continue;
      const registration=registry(old).registrations.find(r=>r.key===before.key&&r.hypothesisId===hypothesisId&&r.sourceDigest===before.sourceDigest&&r.planDigest===before.planDigest);
      if(!registration)continue; // No completion from unknown/legacy/partial provenance.
      const after=workFor(next,newChunk,hypothesisId);
      if(!after||before.planDigest!==after.planDigest)continue;
      const remappedCorrections=relevantCorrections(previous,old,hypothesisId).map(value=>{
        const c=value as Record<string,unknown>;
        return typeof c.evidenceId==="string"?{...c,evidenceId:evidenceIds.get(c.evidenceId)}:c;
      });
      if(sourceHash(remappedCorrections)!==sourceHash(relevantCorrections(next,record,hypothesisId)))continue;
      keys.add(after.key);
      const state=registries.get(record.id)||registry(record);
      const transferred={...registration,key:after.key,sourceDigest:after.sourceDigest,planDigest:after.planDigest};
      const existing=state.registrations.find(r=>r.key===after.key);
      if(existing&&digest(existing)!==digest(transferred))throw Error("Conflicting transferred analysis completion");
      if(!existing)state.registrations.push(transferred);
      registries.set(record.id,state);
    }
  }
  return {keys:[...keys],evidence:next.evidence.map(record=>registries.has(record.id)?{...record,metadata:{...record.metadata,[ANALYSIS_METADATA_KEY]:registries.get(record.id)}}:record)};
}
/** Temporary extraction view only. It grants no evaluator reference or AI role. */
export function prepareAnalysisChunks(works:AnalysisWork[],scopeBatchPolicy?:ScopeBatchPolicy):EvidenceChunk[]{
  assertScopeBatchPolicy(scopeBatchPolicy);
  if(scopeBatchPolicy===SCOPE_BATCH_POLICY){
    const first=works[0];if(!first)return [];
    if(new Set(works.map(w=>w.key)).size!==works.length||new Set(works.map(w=>w.chunk.key)).size>SCOPE_BATCH_LIMITS.originalChunks||new Set(works.map(w=>w.hypothesisId)).size>SCOPE_BATCH_LIMITS.hypotheses
      ||works.some(w=>w.language!==first.language||region(w.region)!==region(first.region)))throw Error("Multiplex analysis exceeds registered batch scope");
    const unique=new Map<string,EvidenceChunk>();
    for(const work of works){
      const prior=unique.get(work.chunk.key);
      if(prior&&(prior.text!==work.chunk.text||prior.evidenceId!==work.chunk.evidenceId))throw Error("Multiplex analysis aliases original chunks");
      // Only pending permissions in THIS batch enter the extraction view. Existing
      // completed or acquisition links are retained on the saved record, not here.
      unique.set(work.chunk.key,{...work.chunk,record:{...work.chunk.record,hypothesisIds:[...new Set([...(prior?.record.hypothesisIds||[]),work.hypothesisId])]}});
    }
    return [...unique.values()];
  }
  return works.map(w=>({...w.chunk,record:{...w.chunk.record,hypothesisIds:[...new Set([...w.chunk.record.hypothesisIds,w.hypothesisId])]}}));
}
type Registration={key:string;hypothesisId:string;language:string;region?:string;sourceDigest:string;planDigest:string;outcome:"candidate_claims"|"no_candidate_claims";claimCount:number};
type Registry={protocol:typeof ANALYSIS_SCOPE_PROTOCOL;collectionHypothesisIds:string[];registrations:Registration[]};
const hashSchema=z.string().regex(/^[a-f0-9]{64}$/);
const registrySchema=z.object({protocol:z.literal(ANALYSIS_SCOPE_PROTOCOL),collectionHypothesisIds:z.array(z.string().min(1)).refine(ids=>new Set(ids).size===ids.length),registrations:z.array(z.object({key:z.string().regex(/^analysis-v1:[a-f0-9]{64}$/),hypothesisId:z.string().min(1),language:z.enum(["zh","en"]),region:z.string().min(1).optional(),sourceDigest:hashSchema,planDigest:hashSchema,outcome:z.enum(["candidate_claims","no_candidate_claims"]),claimCount:z.number().int().nonnegative()}).strict().refine(r=>(r.outcome==="no_candidate_claims") === (r.claimCount===0))).refine(rows=>new Set(rows.map(r=>r.key)).size===rows.length)}).strict();
function registry(record:EvidenceRecord):Registry{
  const old=record.metadata?.[ANALYSIS_METADATA_KEY];
  if(old===undefined)return {protocol:ANALYSIS_SCOPE_PROTOCOL,collectionHypothesisIds:[...record.hypothesisIds],registrations:[]};
  const parsed=registrySchema.safeParse(old);if(!parsed.success)throw Error("Invalid stored local analysis provenance");
  return parsed.data;
}
/** Commit only after scope revalidation, claim validation and lease fencing.
 * Raw collection purpose is retained. A candidate link still requires fresh
 * normal semantic review; metadata/association changes invalidate old fingerprints.
 */
export function registerAnalysis(record:EvidenceRecord,works:AnalysisWork[],claims:ResearchClaim[]):EvidenceRecord{
  for(const claim of claims){
    if(!claim.citations.length||claim.citations.some(c=>!c.quote.trim()||!works.some(w=>w.hypothesisId===claim.hypothesisId&&w.language===claim.language&&region(w.region)===region(claim.region)&&w.chunk.evidenceId===c.evidenceId&&w.chunk.text.includes(c.quote))))throw Error("Candidate exceeds registered local analysis original/hypothesis/market scope");
  }
  const state=registry(record),hypotheses=new Set(record.hypothesisIds);
  for(const work of works.filter(w=>w.chunk.evidenceId===record.id)){
    if(sourceDigest(record)!==work.sourceDigest)throw Error("Original changed during local analysis");
    const related=claims.filter(c=>c.hypothesisId===work.hypothesisId&&c.citations.some(q=>q.evidenceId===record.id&&work.chunk.text.includes(q.quote)));
    const entry:Registration={key:work.key,hypothesisId:work.hypothesisId,language:work.language,region:work.region,sourceDigest:work.sourceDigest,planDigest:work.planDigest,outcome:related.length?"candidate_claims":"no_candidate_claims",claimCount:related.length};
    const previous=state.registrations.find(r=>r.key===work.key);
    if(previous&&digest(previous)!==digest(entry))throw Error("Local analysis registration already has a different result");
    if(!previous)state.registrations.push(entry);
    if(related.length)hypotheses.add(work.hypothesisId);
  }
  return {...record,hypothesisIds:[...hypotheses],metadata:{...record.metadata,[ANALYSIS_METADATA_KEY]:state}};
}
/** A later collection task can add acquisition purposes without erasing which
 * purposes were acquired versus introduced by local reanalysis. */
export function extendCollectionPurposes(record:EvidenceRecord,hypothesisIds:string[]):EvidenceRecord{
  if(record.metadata?.[ANALYSIS_METADATA_KEY]===undefined)return record;
  const state=registry(record);state.collectionHypothesisIds=[...new Set([...state.collectionHypothesisIds,...hypothesisIds])];
  return {...record,metadata:{...record.metadata,[ANALYSIS_METADATA_KEY]:state}};
}
