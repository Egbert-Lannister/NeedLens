/** Offline real researchJson boundary. Fixture transport is not semantic acceptance. */
import {afterEach,beforeEach,describe,expect,it,vi} from "vitest";
import {createHash} from "node:crypto";
import type {EvidenceRecord,ResearchPlan} from "../types";
import type {ResearchClaim} from "./types";
const transport=vi.hoisted(()=>({request:vi.fn(),usage:vi.fn()}));
vi.mock("@/lib/ai/provider",()=>({getAiClient:async()=>({client:{chat:{completions:{create:transport.request}}},model:"fixture",label:"unpriced-fixture"})}));
vi.mock("@/lib/db",()=>({prisma:{researchUsage:{create:transport.usage}}}));
import {ResearchModelError,withResearchModelGuard,withResearchUsage} from "../model";
import {recordQuoteFidelityBatchFailure,currentQuoteFidelityFailure} from "./quote-fidelity-failure";
import {reviewQuoteFidelityBatch,selectQuoteFidelityBatch,quoteFidelityPayload} from "./quote-fidelity";
import {semanticReviewUnits,semanticReviewSummary,reviewedFactualClaims} from "./semantic-review";
import {effectiveQuoteReview,currentQuoteFidelity} from "./quote-fidelity-policy";
import {fixtureReviewedClaims} from "./semantic-review.fixtures";
const hash=(text:string)=>createHash("sha256").update(text).digest("hex");
const scope={runId:"offline-run",revision:1};
function fixture(){
  const plan:ResearchPlan={objective:"Read actual task behavior",targetUsers:"Task users",hypotheses:[{id:"h",question:"What behavior is observed?",importance:"core",requiresDirectFeedback:false}],markets:[{language:"en",priority:1}],sourceIds:["web"],tasks:[],assumptions:[]};
  const evidence:EvidenceRecord[]=[{id:"e0",sourceId:"web",url:"https://example.invalid/fixture",text:"First exact original. Second exact original.",kind:"discussion",language:"en",hypothesisIds:["h"],method:"fixture",completeness:"full",retrievedAt:"2026-10-04",independentKey:"source",contentHash:"source"}];
  const claims:ResearchClaim[]=[0,1,2].map(i=>({id:`claim-${i}`,hypothesisId:"h",language:"en",semanticKey:`topic-${i}`,statement:`PRIVATE fixture interpretation ${i}`,stance:i===0?"oppose":"support",citations:[{evidenceId:"e0",quote:i<2?"First exact original.":"Second exact original."}],evidenceIds:["e0"],independentKeys:["source"],limitations:[],relation:"new"}));
  return {plan,evidence,reviewScope:scope,claims:fixtureReviewedClaims({plan,evidence,claims}).map(c=>({...c,quoteFidelityChecks:undefined}))};
}
type Payload={exactQuote:string;units:Array<{unitRef:string;fields:Array<{fieldRef:string;text:string}>}>};
function valid(p:Payload){return {checks:p.units.map(u=>({unitRef:u.unitRef,candidateRelation:"preserved",fields:u.fields.map(f=>({fieldRef:f.fieldRef,assertions:[{fragment:f.text,assessment:"interpretive",quoteSnippets:[]}]})),applicability:{audienceFit:"uncertain",hypothesisFit:"contextual",proposedRole:"context",reason:"Fixture, not observed behavior",quoteSnippets:[]}}))};}
const response=(text:string,finish_reason="stop")=>({choices:[{finish_reason,message:{content:text}}],usage:{prompt_tokens:7,completion_tokens:3,total_tokens:10}});
const bad='{"checks":[]}';
const run=(f:ReturnType<typeof fixture>)=>withResearchUsage(scope.runId,f.reviewScope.revision,()=>reviewQuoteFidelityBatch({...f,userId:"fixture"}));
beforeEach(()=>{transport.request.mockReset().mockResolvedValue(response(bad));transport.usage.mockReset().mockResolvedValue({});vi.stubGlobal("fetch",()=>{throw Error("NO_NETWORK");});});
afterEach(()=>vi.unstubAllGlobals());
describe("revision-scoped technical quote-check failure isolation",()=>{
  it("atomically withholds all batch units after two definite malformed responses, with real hashes/failed usage and no fabricated AI verdict",async()=>{
    const f=fixture(),before=structuredClone(f.claims),result=await run(f),next={...f,claims:result.claims};
    expect(transport.request).toHaveBeenCalledTimes(2);expect(result.reviewedUnits).toBe(0);expect(result).toMatchObject({technicalFailedUnits:2,usage:[]});expect(f.claims).toEqual(before);
    for(const c of result.claims.slice(0,2)){
      expect(c.quoteFidelityChecks).toBeUndefined();expect(c.semanticReview).toEqual(before.find(p=>p.id===c.id)!.semanticReview);
      expect(c.quoteFidelityFailures).toHaveLength(1);const failure=c.quoteFidelityFailures![0];
      expect(failure).toMatchObject({status:"check_failed",runId:scope.runId,revision:1,claimId:c.id,errorCode:"INVALID_MODEL_OUTPUT"});
      expect(failure.attempts.map(a=>a.responseSha256)).toEqual([hash(bad),hash(bad)]);
      expect(JSON.stringify(failure)).not.toContain("PRIVATE");expect(JSON.stringify(failure)).not.toContain("First exact original");
    }
    expect(result.claims[2]).toBe(f.claims[2]);expect(reviewedFactualClaims(next)).toEqual([]);
    for(const u of semanticReviewUnits(next).slice(0,2)){expect(currentQuoteFidelityFailure(u,scope)).toBeDefined();expect(currentQuoteFidelity(u)).toBeUndefined();expect(effectiveQuoteReview(u)).toBeUndefined();}
    expect(semanticReviewSummary(next).quoteFidelity).toMatchObject({total:3,pending:1,technicalFailed:2,passed:0,rejected:0,uncertain:0});
    expect(transport.usage.mock.calls.map(c=>c[0].data)).toEqual([expect.objectContaining({status:"failed",inputTokens:7,outputTokens:3}),expect.objectContaining({status:"failed",inputTokens:7,outputTokens:3})]);
  });
  it("continues the next registered batch, never salvages u1 from either failed response",async()=>{
    const f=fixture();transport.request.mockImplementation(async(request:{messages:Array<{content:string}>})=>{const raw=JSON.parse(request.messages[1].content),p=raw.originalInput||raw,value=valid(p);value.checks[0].fields[0].assertions=[];return response(JSON.stringify(value));});
    const first=await run(f),next={...f,claims:first.claims};expect(first.claims.slice(0,2).every(c=>c.quoteFidelityFailures?.length===1&&!c.quoteFidelityChecks)).toBe(true);
    expect(selectQuoteFidelityBatch(next).map(u=>u.claim.id)).toEqual(["claim-2"]);
    transport.request.mockImplementation(async(request:{messages:Array<{content:string}>})=>response(JSON.stringify(valid(JSON.parse(request.messages[1].content)))));
    const second=await run(next),final={...f,claims:second.claims};expect(selectQuoteFidelityBatch(final)).toEqual([]);expect(transport.request).toHaveBeenCalledTimes(3);
    expect(semanticReviewSummary(final).quoteFidelity).toMatchObject({pending:0,technicalFailed:2,passed:1,uncertain:0});expect(reviewedFactualClaims(final)).toEqual([]);
  });
  it.each(["json","duplicate","truncated"])("isolates only exhausted definite %s responses without a third request",async kind=>{
    transport.request.mockResolvedValue(response(kind==="json"?"{":kind==="duplicate"?'{"checks":[],"checks":[]}':bad,kind==="truncated"?"length":"stop"));
    const result=await run(fixture());expect(result).toMatchObject({technicalFailedUnits:2});expect(transport.request).toHaveBeenCalledTimes(2);
    expect(result.claims[0].quoteFidelityFailures![0].attempts.every(a=>a.failureKind===(kind==="truncated"?"truncated":"json_parse"))).toBe(true);
  });
  it.each(["candidateRelation","assessment","audienceFit"].flatMap(field=>["missing","null","wrong_type"].map(mode=>({field,mode}))))("isolates exhausted enum schema failures for $field/$mode with fixed value-free diagnostics",async({field,mode})=>{
    const raw:string[]=[];
    transport.request.mockImplementation(async(request:{messages:Array<{content:string}>})=>{
      const input=JSON.parse(request.messages[1].content),value=valid(input.originalInput||input),check=value.checks[0];
      const target=(field==="candidateRelation"?check:field==="assessment"?check.fields[0].assertions[0]:check.applicability) as unknown as Record<string,unknown>;
      if(mode==="missing")delete target[field];else target[field]=mode==="null"?null:{private_value:"MUST_NOT_PERSIST"};
      const text=JSON.stringify(value);raw.push(text);return response(text);
    });
    const f=fixture(),result=await run(f),failure=result.claims[0].quoteFidelityFailures![0];
    expect(transport.request).toHaveBeenCalledTimes(2);expect(result).toMatchObject({reviewedUnits:0,technicalFailedUnits:2,usage:[]});
    expect(failure.attempts.map(a=>a.responseSha256)).toEqual(raw.map(hash));
    for(const attempt of failure.attempts)expect(attempt.issues).toEqual(expect.arrayContaining([expect.objectContaining({code:"invalid_type",path:expect.arrayContaining([field]),constraints:{expected:"enum"}})]));
    expect(JSON.stringify(failure)).not.toContain("MUST_NOT_PERSIST");expect(JSON.stringify(failure)).not.toContain("private_value");
    expect(result.claims.slice(0,2).every(c=>!c.quoteFidelityChecks&&c.quoteFidelityFailures?.length===1)).toBe(true);
    expect(selectQuoteFidelityBatch({...f,claims:result.claims}).map(u=>u.claim.id)).toEqual(["claim-2"]);
    expect(transport.usage.mock.calls.every(c=>c[0].data.status==="failed")).toBe(true);
  });
  it("keeps model uncertain distinct from technical failure",async()=>{
    transport.request.mockImplementation(async(request:{messages:Array<{content:string}>})=>{const value=valid(JSON.parse(request.messages[1].content));value.checks.forEach(c=>c.candidateRelation="uncertain");return response(JSON.stringify(value));});
    const f=fixture(),result=await run(f);expect(result.claims[0].quoteFidelityFailures).toBeUndefined();expect(semanticReviewSummary({...f,claims:result.claims}).quoteFidelity).toMatchObject({uncertain:2,technicalFailed:0,pending:1});
  });
  it("requires literal connector/qualifier coverage and keeps applicability outside registered fields",async()=>{
    await run(fixture());const system=transport.request.mock.calls[0][0].messages[0].content as string;
    expect(system).toContain("and, or, not and only");expect(system).toContain("server never supplies missing words or ignores stopwords");
    expect(system).toContain("if any assertion is unsupported, the entire fragment must be unsupported");expect(system).toContain("applicability is a SIBLING of fields");
  });
  it.each(["revision","run","claim","quote","phase1","policy","missing_scope","hash","duplicate_marker"])("does not reuse technical terminal state after %s changes",async kind=>{
    const f=fixture(),result=await run(f),next={...f,claims:structuredClone(result.claims)};
    if(kind==="revision")next.reviewScope={...scope,revision:2};if(kind==="run")next.reviewScope={...scope,runId:"another"};
    if(kind==="claim")next.claims.forEach(c=>c.id+="-copied");if(kind==="quote")next.claims[0].citations[0].quote="Second exact original.";
    if(kind==="phase1")next.claims[0].semanticReview!.citations[0].reason+=" Changed.";
    if(kind==="policy")next.claims[0].quoteFidelityFailures![0].policyRevision="old";
    if(kind==="missing_scope")next.reviewScope=undefined as never;
    if(kind==="hash")next.claims[0].quoteFidelityFailures![0].batchFingerprint="f".repeat(64);
    if(kind==="duplicate_marker")next.claims[0].quoteFidelityFailures!.push(structuredClone(next.claims[0].quoteFidelityFailures![0]));
    const unit=semanticReviewUnits(next).find(u=>u.claim.id?.startsWith("claim-0"))!;expect(currentQuoteFidelityFailure(unit,next.reviewScope)).toBeUndefined();
    expect(result.claims[0].quoteFidelityFailures).toHaveLength(1);
  });
  it("retains old revision failure audit but explicitly retries in a new revision",async()=>{
    const f=fixture(),result=await run(f),old=structuredClone(result.claims[0].quoteFidelityFailures),next={...f,reviewScope:{...scope,revision:2},claims:result.claims};
    expect(selectQuoteFidelityBatch(next)).toHaveLength(2);const retried=await run(next);expect(transport.request).toHaveBeenCalledTimes(4);expect(result.claims[0].quoteFidelityFailures).toEqual(old);
    expect(retried.claims[0].quoteFidelityFailures!.map(f=>f.revision)).toEqual([1,2]);expect(retried.claims[0].quoteFidelityFailures![0]).toEqual(old![0]);
  });
  it.each(["config","forbidden","network","filter","lease_after_first","empty","unknown_finish"])("does not mask %s as a citation failure",async kind=>{
    const f=fixture();if(["config","forbidden","network"].includes(kind))transport.request.mockRejectedValue(Object.assign(new Error("Fixture unavailable"),{code:kind==="config"?"MODEL_NOT_CONFIGURED":kind==="forbidden"?"FORBIDDEN":"ECONNRESET"}));
    if(kind==="filter")transport.request.mockResolvedValue(response("","content_filter"));if(kind==="empty")transport.request.mockResolvedValue(response(""));if(kind==="unknown_finish")transport.request.mockResolvedValue(response(bad,"tool_calls"));
    let count=0;const call=()=>kind==="lease_after_first"?withResearchModelGuard(async()=>{if(++count===2)throw Object.assign(Error("Stopped"),{code:"STALE_EXECUTION"});},()=>run(f)):run(f);
    await expect(call()).rejects.toThrow();expect(f.claims.every(c=>!c.quoteFidelityFailures&&!c.quoteFidelityChecks)).toBe(true);
    expect(transport.request.mock.calls.length).toBeLessThanOrEqual(2);
  });
  it.each(["single","no_hash","raw_message","wrong_finish","transport_trace","unknown_expected","unknown_type"])("refuses an incomplete or unsafe error proof: %s",mode=>{
    const f=fixture(),batch=selectQuoteFidelityBatch(f),payload=quoteFidelityPayload(f,batch);
    const attempt={finishReason:"stop",outputTokens:1,outputCharacters:2,failureKind:"schema" as const,responseSha256:"a".repeat(64)};
    const attempts=[structuredClone(attempt),structuredClone(attempt)];if(mode==="single")attempts.pop();if(mode==="no_hash")delete (attempts[0] as Partial<typeof attempt>).responseSha256;if(mode==="raw_message")Object.assign(attempts[0],{message:"PRIVATE"});if(mode==="wrong_finish")attempts[0].finishReason="content_filter";
    if(mode==="unknown_expected"||mode==="unknown_type")Object.assign(attempts[0],{issues:[{code:"invalid_type",path:["checks",0,"candidateRelation"],constraints:{[mode==="unknown_expected"?"expected":"type"]:"PRIVATE_ARBITRARY_LABEL"}}]});
    const error=new ResearchModelError("Fixture","INVALID_MODEL_OUTPUT",{attempts,...(mode==="transport_trace"?{validationTrace:{protocol:"candidate-before-accounting-v1" as const,repairPolicy:"registered-string-leaves-v1" as const,calls:[],failures:[],finalFailure:"transport_or_guard" as const}}:{})});
    expect(recordQuoteFidelityBatchFailure({claims:f.claims,scope,batch,payload,error})).toBeUndefined();
  });
});
