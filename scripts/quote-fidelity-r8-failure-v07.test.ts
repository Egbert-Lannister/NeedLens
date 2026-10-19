/** Exact immutable R8 malformed responses replayed through the CURRENT production
 * gate. Not a live API call, semantic acceptance, research rerun or DB mutation. */
import {beforeEach,afterEach,describe,it,expect,vi} from "vitest";
import {readFileSync} from "node:fs";
import {resolve} from "node:path";
import {createHash} from "node:crypto";
const transport=vi.hoisted(()=>({request:vi.fn(),usage:vi.fn()}));
vi.mock("@/lib/ai/provider",()=>({getAiClient:async()=>({client:{chat:{completions:{create:transport.request}}},model:"offline-r8",label:"offline-r8"})}));
vi.mock("@/lib/db",()=>({prisma:{researchUsage:{create:transport.usage}}}));
import {withResearchUsage} from "../src/lib/research/model";
import {readEvidence} from "../src/lib/research/evidence";
import {reviewQuoteFidelityBatch,selectQuoteFidelityBatch,quoteFidelityPayload} from "../src/lib/research/v3/quote-fidelity";
import {fidelityBinding,currentQuoteFidelity,effectiveQuoteReview} from "../src/lib/research/v3/quote-fidelity-policy";
import {currentQuoteFidelityFailure} from "../src/lib/research/v3/quote-fidelity-failure";
import {semanticReviewUnits,semanticReviewSummary,reviewedFactualClaims} from "../src/lib/research/v3/semantic-review";
import type {ResearchClaim} from "../src/lib/research/v3/types";
const root=resolve("prisma/backups/verification/bench-v07/current-production-20261004-r8"),archive=resolve(root,"sparse-engine3/2026-10-04T17-38-21-321Z-dec20e33");
const json=(file:string)=>JSON.parse(readFileSync(resolve(archive,file),"utf8"));
const hash=(file:string)=>createHash("sha256").update(readFileSync(file)).digest("hex");
const pinned={
  "calls/000014.request.json":"5a1ad2906e6729d0af2a1d59e3afdac0e1770a230901389cca5c3bb656fd3ab7",
  "calls/000015.request.json":"3ed0ddaf7d8ae32bc0cb48747e5e994be1ae04a951e42b66161e1c07926cf189",
  "calls/000014.response.raw.json":"e346f73bb894d29cf3f7aff875b08753a056a23ff9f6049ef993f469b0970823",
  "calls/000015.response.raw.json":"685f869f7f3c6311baa855c3632fa7002a393803713d2e103c21b918f4e188c0",
};
const responseHashes=["148a81b9fa3a6ec9783ce1124bf1c47a7031d5039b3018e44477ea95849ab1db","31cc747051dab34dcd95f5f49dde45a9f603c2cddb7bcc42b3e50e68b3629e14"];
function input(){
  const run=json("database-ValidationRun.json")[0],state=JSON.parse(run.researchState);
  const plan=JSON.parse(json("database-ResearchPlan.json")[0].data),evidence=readEvidence(json("database-ResearchEvidence.json")),claims=json("database-ResearchClaimV3.json").map((r:{id:string;data:string})=>({...JSON.parse(r.data),id:r.id})) as ResearchClaim[];
  return {userId:"offline-r8-owner",reviewScope:{runId:run.id,revision:state.revision},plan,evidence,claims,corrections:state.corrections};
}
beforeEach(()=>{transport.request.mockReset().mockResolvedValueOnce(json("calls/000014.response.raw.json")).mockResolvedValueOnce(json("calls/000015.response.raw.json"));transport.usage.mockReset().mockResolvedValue({});vi.stubGlobal("fetch",()=>{throw Error("NO_NETWORK");});});
afterEach(()=>vi.unstubAllGlobals());
describe("actual R8 exhausted quote-check failure, not quality acceptance",()=>{
  it("keeps both responses invalid and isolates both units only in an explicit production revision",async()=>{
    for(const [file,digest] of Object.entries(pinned))expect(hash(resolve(archive,file))).toBe(digest);
    const database=resolve(root,"sparse-engine3/research.db"),databaseBefore=hash(database),manifestBefore=hash(resolve(root,"manifest.json"));
    const f=input(),before=JSON.stringify(f.claims),batch=selectQuoteFidelityBatch(f),oldChecks=f.claims.map(c=>JSON.stringify(c.quoteFidelityChecks));
    expect(batch).toHaveLength(2);expect(quoteFidelityPayload(f,batch)).toEqual(JSON.parse(json("calls/000014.request.json").messages[1].content));
    const prior=semanticReviewSummary(f).quoteFidelity!;expect(prior).toMatchObject({total:603,pending:584,passed:14,rejected:4,uncertain:1,technicalFailed:0});
    const result=await withResearchUsage(f.reviewScope.runId,f.reviewScope.revision,()=>reviewQuoteFidelityBatch(f)),next={...f,claims:result.claims};
    expect(result).toMatchObject({reviewedUnits:0,technicalFailedUnits:2,usage:[]});expect(transport.request).toHaveBeenCalledTimes(2);
    expect(JSON.stringify(f.claims)).toBe(before);expect(result.claims.map(c=>JSON.stringify(c.quoteFidelityChecks))).toEqual(oldChecks);
    const units=semanticReviewUnits(next),failed=batch.map(b=>units.find(u=>u.claim.id===b.claim.id&&u.citationIndex===b.citationIndex)!);
    for(const unit of failed){
      expect(currentQuoteFidelity(unit)).toBeUndefined();expect(effectiveQuoteReview(unit)).toBeUndefined();
      const failure=currentQuoteFidelityFailure(unit,f.reviewScope)!;expect(failure.status).toBe("check_failed");expect(failure.attempts.map(a=>a.responseSha256)).toEqual(responseHashes);
      expect(failure.attempts[0].issues).toEqual(expect.arrayContaining([expect.objectContaining({code:"too_small",path:["checks",0,"fields",4,"assertions"]}),expect.objectContaining({fidelity:{rule:"field_set",unitRef:"u0"}})]));
      expect(failure.attempts[1].issues).toEqual([expect.objectContaining({code:"custom",path:["checks",0,"fields",0,"assertions"],fidelity:{rule:"field_coverage",unitRef:"u0",fieldRef:"statement"}})]);
    }
    expect(failed[0].claim.quoteFidelityFailures![0].batchFingerprint).toBe(failed[1].claim.quoteFidelityFailures![0].batchFingerprint);
    const blocked=new Set(batch.map(u=>fidelityBinding(u).fingerprint)),following=selectQuoteFidelityBatch(next);expect(following.length).toBeGreaterThan(0);expect(following.every(u=>!blocked.has(fidelityBinding(u).fingerprint))).toBe(true);
    expect(semanticReviewSummary(next).quoteFidelity).toMatchObject({total:603,pending:582,technicalFailed:2,passed:14,rejected:4,uncertain:1});expect(reviewedFactualClaims(next)).toEqual([]);
    expect(transport.usage.mock.calls.map(c=>c[0].data.status)).toEqual(["failed","failed"]);
    expect(transport.usage.mock.calls.map(c=>c[0].data.totalTokens)).toEqual([json("calls/000014.response.raw.json").usage.total_tokens,json("calls/000015.response.raw.json").usage.total_tokens]);
    for(const [file,digest] of Object.entries(pinned))expect(hash(resolve(archive,file))).toBe(digest);expect(hash(database)).toBe(databaseBefore);expect(hash(resolve(root,"manifest.json"))).toBe(manifestBefore);
  });
  it("keeps no-scope diagnostic/probe mode throwing, without manufacturing a terminal record",async()=>{
    const f=input(),before=JSON.stringify(f.claims),{reviewScope:_scope,...diagnostic}=f;void _scope;
    const error=await reviewQuoteFidelityBatch(diagnostic).catch(error=>error);expect(error.code).toBe("INVALID_MODEL_OUTPUT");expect(error.diagnostics.attempts.map((a:{responseSha256:string})=>a.responseSha256)).toEqual(responseHashes);
    expect(transport.request).toHaveBeenCalledTimes(2);expect(JSON.stringify(f.claims)).toBe(before);expect(selectQuoteFidelityBatch(f).map(u=>u.claim.id)).toEqual(["cmutnj82f00t4hv6wzgb4h9tw","cmutnj82g00t5hv6whpac85ky"]);
  });
});
