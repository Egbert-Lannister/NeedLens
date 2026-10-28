/** Pure parity/complexity checks. No database or model execution. */
import {afterEach,describe,expect,it,vi} from "vitest";
import type {EvidenceRecord} from "../types";
import type {BoundEvaluationInput,BoundScope} from "./bound-evaluation-types";
vi.mock("../model",()=>({researchJson:()=>{throw Error("CENSUS_MODEL_FORBIDDEN");},ResearchModelError:class extends Error{}}));
import * as analysis from "./analysis-scope";
import * as claims from "./claims";
import {boundHash,boundMarketKey} from "./bound-evaluation-identity";
import {prepareBoundEvaluation} from "./bound-evaluation-prepare";
import {boundScopeDependencyInput} from "./bound-evaluation-reuse";

const canonical=(value:unknown):unknown=>Array.isArray(value)?value.map(canonical):value&&typeof value==="object"
  ?Object.fromEntries(Object.entries(value).filter(([,v])=>v!==undefined).sort(([a],[b])=>a.localeCompare(b)).map(([k,v])=>[k,canonical(v)])):value;
const hash=(value:unknown)=>boundHash(canonical(value));
const sorted=(values:unknown[])=>values.map(canonical).sort((a,b)=>JSON.stringify(a).localeCompare(JSON.stringify(b)));
function sourceIdentity(record:EvidenceRecord){const {id,metadata,...rest}=analysis.stripAnalysisMetadata(record);void id;return hash({...rest,metadata:metadata||{}});}
const analysisInput=(input:BoundEvaluationInput)=>({userId:input.userId,runId:input.reviewScope.runId,revision:input.reviewScope.revision,plan:input.plan,evidence:input.evidence,corrections:input.corrections,processedKeys:[] as string[]});
/** Independent old paging consumer: completion, duplicate and market rules are
 * retained here so the optimized full traversal cannot certify its own output. */
function legacyCensus(input:BoundEvaluationInput,scope:BoundScope){
  const discovered=new Set<string>(),done=new Set(input.processedKeys||[]),entries:unknown[]=[];let complete=Array.isArray(input.processedKeys);
  for(let round=0;round<100;round++){
    const batch=analysis.selectAnalysisBatch({...analysisInput(input),processedKeys:discovered,hypothesisIds:[scope.hypothesisId]});
    if(!batch.length)return {complete,entries:sorted(entries)};
    for(const work of batch){
      if(discovered.has(work.key))throw Error("LEGACY_CENSUS_LOOP");discovered.add(work.key);
      if(boundMarketKey(work)!==boundMarketKey(scope.market))continue;
      const registry=work.chunk.record.metadata?.[analysis.ANALYSIS_METADATA_KEY] as {registrations?:Array<{key:string;sourceDigest:string;planDigest:string;outcome:string;claimCount:number}>}|undefined;
      const registration=registry?.registrations?.find(r=>r.key===work.key&&r.sourceDigest===work.sourceDigest&&r.planDigest===work.planDigest);
      const valid=done.has(work.key)&&!!registration;complete=complete&&valid;
      entries.push({source:sourceIdentity(work.chunk.record),chunk:work.chunk.key.slice(work.chunk.record.id.length),text:work.chunk.text,complete:valid,outcome:registration?.outcome,claimCount:registration?.claimCount});
    }
  }
  throw Error("LEGACY_CENSUS_NOT_FINITE");
}
function fixture():BoundEvaluationInput{
  const record=(id:string,language:"en"|"zh",extra:Partial<EvidenceRecord>={}):EvidenceRecord=>({id,sourceId:"web",url:`https://example.invalid/${id}`,text:`Original ${id}. `.repeat(380),kind:"discussion",language,retrievedAt:"2026-10-01T00:00:00Z",method:"saved-original",completeness:"full",contentHash:`saved-${id}`,independentKey:id,hypothesisIds:["h1"],metadata:{languageVerified:true},...extra});
  const input:BoundEvaluationInput={userId:"owner",reviewScope:{runId:"run",revision:1},scopeReusePolicy:"confirmed-scope-reuse-v1",reviewProtocol:"locator-v2",plan:{objective:"Census identity",targetUsers:"Makers",hypotheses:["h1","h2"].map(id=>({id,question:id,importance:"core",requiresDirectFeedback:false})),markets:[{language:"en",priority:1},{language:"zh",priority:1},{language:"en",region:"US",priority:1}],sourceIds:["web"],tasks:[],assumptions:[]},
    evidence:[record("a","en"),record("b","zh"),record("c","en"),record("us","en",{market:" us ",metadata:{languageVerified:true,marketVerified:true}}),record("excluded","en",{metadata:{excluded:true}}),record("unapproved","en",{sourceId:"private"}),record("unverified","zh",{metadata:{languageVerified:false}})],claims:[],gaps:[],processedKeys:[],corrections:[{hypothesisId:"h2",evidenceId:"b",reason:"Preserve this exact correction"}]};
  const done=new Set<string>();
  for(let round=0;round<100;round++){
    const batch=analysis.selectAnalysisBatch({...analysisInput(input),processedKeys:done});if(!batch.length)break;
    input.evidence=input.evidence.map(e=>analysis.registerAnalysis(e,batch,[]));batch.forEach(w=>done.add(w.key));
  }
  input.processedKeys=[...done];
  return input;
}
afterEach(()=>vi.restoreAllMocks());

describe("complete analysis census",()=>{
  it("retains every old paged work identity and per-market order, including tail chunks",()=>{
    const input=fixture(),scopeInput=analysisInput(input),all=analysis.enumerateAnalysisWork(scopeInput);
    const before=JSON.stringify(input),done=new Set<string>(),paged:analysis.AnalysisWork[]=[];
    for(let n=0;n<100;n++){const batch=analysis.selectAnalysisBatch({...scopeInput,processedKeys:done});if(!batch.length)break;paged.push(...batch);batch.forEach(w=>done.add(w.key));}
    for(const h of input.plan.hypotheses)for(const market of input.plan.markets){
      const inScope=(w:analysis.AnalysisWork)=>w.hypothesisId===h.id&&boundMarketKey(w)===boundMarketKey(market);
      expect(all.filter(inScope)).toEqual(paged.filter(inScope));
    }
    expect(all.map(w=>w.key).sort()).toEqual(paged.map(w=>w.key).sort());
    expect(all.some(w=>w.chunk.key.endsWith(":3800"))).toBe(true);
    expect(all.some(w=>["excluded","unapproved","unverified"].includes(w.chunk.evidenceId))).toBe(false);
    expect(JSON.stringify(input)).toBe(before);
  });
  it.each(["complete","partial","unregistered","missing-processed"] as const)("matches old dependency hashes for %s completion",mode=>{
    const input=fixture();
    if(mode==="partial")input.processedKeys=input.processedKeys!.slice(1);
    if(mode==="unregistered")input.evidence=input.evidence.map(analysis.stripAnalysisMetadata);
    if(mode==="missing-processed")input.processedKeys=undefined;
    const before=JSON.stringify(input),work=prepareBoundEvaluation(input);
    for(const scope of work.scopes){
      const old=legacyCensus(input,scope),current=boundScopeDependencyInput(input,scope);
      expect(current.analysisComplete).toBe(old.complete);expect(current.dependencies.analysis).toEqual(old.entries);
      const expectedHash=hash({...current.dependencies,analysis:old.entries});
      expect(work.scopeReceipts!.find(r=>r.scopeId===scope.id)).toMatchObject({analysisComplete:old.complete,dependencyHash:expectedHash});
    }
    expect(JSON.stringify(input)).toBe(before);
  });
  it("enumerates/chunks once for all scopes and rebuilds after input or completion changes",()=>{
    const input=fixture(),enumerate=vi.spyOn(analysis,"enumerateAnalysisWork"),chunks=vi.spyOn(claims,"evidenceChunks");
    const before=prepareBoundEvaluation(input);
    expect(enumerate).toHaveBeenCalledTimes(1);expect(chunks).toHaveBeenCalledTimes(1);
    input.processedKeys=[];input.evidence[0].text+=" A newly saved exact statement.";
    const after=prepareBoundEvaluation(input);
    expect(enumerate).toHaveBeenCalledTimes(2);expect(chunks).toHaveBeenCalledTimes(2);
    expect(after.inputFingerprint).not.toBe(before.inputFingerprint);
    expect(after.scopeReceipts!.map(r=>r.dependencyHash)).not.toEqual(before.scopeReceipts!.map(r=>r.dependencyHash));
    expect(after.scopeReceipts!.filter(r=>r.analysisComplete)).toEqual([]);
  });
  it("still rejects malformed provenance and scopes outside the approved plan",()=>{
    const input=fixture();input.evidence[2].metadata={...input.evidence[2].metadata,[analysis.ANALYSIS_METADATA_KEY]:{protocol:"forged"}};
    expect(()=>analysis.enumerateAnalysisWork(analysisInput(input))).toThrow("Invalid stored local analysis provenance");
    expect(()=>prepareBoundEvaluation(input)).toThrow("Invalid stored local analysis provenance");
    expect(()=>analysis.enumerateAnalysisWork({...analysisInput(fixture()),hypothesisIds:["foreign"]})).toThrow("approved hypotheses");
  });
  it("keeps an absent qualification policy absent and binds an explicit policy",()=>{
    const input={...fixture(),statementSemanticPolicy:"evidence-use-qualifications-v1" as const},before=prepareBoundEvaluation(input),scope=before.scopes[0];
    expect(boundScopeDependencyInput(input,scope).dependencies).not.toHaveProperty("qualificationDraftPolicy");
    input.qualificationDraftPolicy="bound-qualification-choice-v1";
    expect(boundScopeDependencyInput(input,scope).dependencies).toHaveProperty("qualificationDraftPolicy","bound-qualification-choice-v1");
    expect(prepareBoundEvaluation(input).scopeReceipts!.map(r=>r.dependencyHash)).not.toEqual(before.scopeReceipts!.map(r=>r.dependencyHash));
  });
});
