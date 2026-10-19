/** READ-ONLY replay of the two actual R7 failure responses through production
 * schema/model accounting. No model, database, rewritten phase one or live
 * acceptance. The final synthetic control is explicitly not a research result. */
import { beforeEach,afterEach,describe,it,expect,vi } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createHash } from "node:crypto";
import type { ResearchPlan } from "../src/lib/research/types";
import type { ResearchClaim } from "../src/lib/research/v3/types";
const transport=vi.hoisted(()=>({request:vi.fn(),usage:vi.fn()}));
vi.mock("@/lib/ai/provider",()=>({getAiClient:async()=>({client:{chat:{completions:{create:transport.request}}},model:"offline-r7-fixture",label:"offline-r7-fixture"})}));
vi.mock("@/lib/db",()=>({prisma:{researchUsage:{create:transport.usage}}}));
import { withResearchUsage } from "../src/lib/research/model";
import { quoteFidelityPayload,selectQuoteFidelityBatch,reviewRegisteredQuoteFidelityBatch } from "../src/lib/research/v3/quote-fidelity";
import { readEvidence } from "../src/lib/research/evidence";
const archive=resolve("prisma/backups/verification/bench-v07/current-production-20261004-r7/sparse-engine3/2026-10-04T17-14-35-267Z-e01a9f8a");
const expectedHashes={
  "calls/000001.request.json":"3d8757f1e0b8f02a316fb9679bef4384ea25b5d3f5a68d7c837e2045074dd595",
  "calls/000001.response.raw.json":"e6d507053322389c8eaa23af49ef87a3830aeb98dc8b7c6831b7d37b6f3b816f",
  "calls/000002.request.json":"ce446cc208b4a6a455dead7eee0f38d4eea4739889a022b26565d4ca43db51fb",
  "calls/000002.response.raw.json":"4268b764cf5d2a8edd29cec57e6852c73ecc28518ef37fb40a082d3177bc27ef",
};
const json=(file:string)=>JSON.parse(readFileSync(resolve(archive,file),"utf8"));
const hash=(file:string)=>createHash("sha256").update(readFileSync(resolve(archive,file))).digest("hex");
function fixture(){
  const plan=JSON.parse(json("database-ResearchPlan.json")[0].data) as ResearchPlan;
  const evidence=readEvidence(json("database-ResearchEvidence.json"));
  const claims=json("database-ResearchClaimV3.json").map((r:{id:string;data:string})=>({...JSON.parse(r.data),id:r.id})) as ResearchClaim[];
  const input={plan,evidence,claims,userId:"offline-r7-owner"},batch=selectQuoteFidelityBatch(input);
  const original=JSON.parse(json("calls/000001.request.json").messages[1].content);
  return {input,batch,original};
}
beforeEach(()=>{
  transport.request.mockReset();transport.usage.mockReset().mockResolvedValue({});
  vi.stubGlobal("fetch",()=>{throw Error("Offline replay forbids network");});
});
afterEach(()=>vi.unstubAllGlobals());
describe("R7 actual nonliteral-fragment failures, never semantic acceptance",()=>{
  it("preserves every raw request/response and reconstructs exactly the two original registered units",()=>{
    for(const [file,digest] of Object.entries(expectedHashes))expect(hash(file)).toBe(digest);
    const {input,batch,original}=fixture();expect(batch).toHaveLength(2);
    expect(batch.map(u=>u.claim.id)).toEqual(["cmutni55f00sihv6wy4umhqz9","cmutni55j00slhv6wxqt031po"]);
    expect(batch.every(u=>u.review)).toBe(true);
    expect(JSON.parse(JSON.stringify(quoteFidelityPayload(input,batch)))).toEqual(original);
    expect(original.units[0].fields.find((f:{fieldRef:string})=>f.fieldRef==="limitation1").text).toBe("It provides no evidence of vendor behavior, demand, sales, or payment.");
  });
  it("still rejects both unmodified responses, exposes the exact path and registered field to one bounded repair",async()=>{
    const {input,batch,original}=fixture(),before=JSON.stringify(input);
    const first=json("calls/000001.response.raw.json"),second=json("calls/000002.response.raw.json");
    expect(first.choices[0].message.content.length).toBe(6264);
    transport.request.mockResolvedValueOnce(first).mockResolvedValueOnce(second);
    const error=await withResearchUsage("offline-r7",1,()=>reviewRegisteredQuoteFidelityBatch(input,batch)).catch(error=>error);
    expect(error.code).toBe("INVALID_MODEL_OUTPUT");expect(transport.request).toHaveBeenCalledTimes(2);
    expect(error.diagnostics.attempts).toHaveLength(2);
    for(const attempt of error.diagnostics.attempts){
      expect(attempt.issues).toEqual([{code:"custom",path:["checks",0,"fields",3,"assertions",0,"fragment"],fidelity:{rule:"nonliteral_fragment",unitRef:"u0",fieldRef:"limitation1"}}]);
      expect(attempt.failureKind).toBe("schema");expect(attempt.finishReason).toBe("stop");
    }
    const repair=JSON.parse(transport.request.mock.calls[1][0].messages[1].content);
    expect(repair.originalInput).toEqual(original);expect(repair.invalidOutputOmitted).toBe(true);expect(repair).not.toHaveProperty("invalidOutput");
    expect(repair.quoteFidelityInstruction).toContain("without paraphrasing, replacing pronouns");
    expect(error.message).not.toContain("The quote provides no evidence");expect(error.message).not.toContain("Market Basket");
    expect(transport.usage.mock.calls.map(c=>c[0].data.status)).toEqual(["failed","failed"]);
    const usage=transport.usage.mock.calls.map(c=>c[0].data);
    expect(usage.reduce((n,u)=>n+u.totalTokens,0)).toBe(19602);
    expect(JSON.stringify(input)).toBe(before);expect(batch.every(u=>!u.claim.quoteFidelityChecks?.length)).toBe(true);
    for(const [file,digest] of Object.entries(expectedHashes))expect(hash(file)).toBe(digest);
  });
  it("synthetic localization control accepts a copied original fragment without changing old phase one or granting factual roles",async()=>{
    const {input,batch,original}=fixture(),before=JSON.stringify(input);
    // IN MEMORY ONLY, not a replacement of either real archived response.
    const control=json("calls/000002.response.raw.json"),data=JSON.parse(control.choices[0].message.content);
    data.checks[0].fields[3].assertions[0].fragment=original.units[0].fields.find((f:{fieldRef:string})=>f.fieldRef==="limitation1").text;
    control.choices[0].message.content=JSON.stringify(data);transport.request.mockResolvedValueOnce(control);
    const result=await withResearchUsage("offline-control",1,()=>reviewRegisteredQuoteFidelityBatch(input,batch));
    expect(transport.request).toHaveBeenCalledOnce();expect(result.reviewedUnits).toBe(2);
    for(const unit of batch){
      expect(result.claims[unit.claimIndex].semanticReview).toEqual(unit.claim.semanticReview);
      expect(result.claims[unit.claimIndex].quoteFidelityChecks?.[0].effectiveRole).toBe("context");
    }
    expect(JSON.stringify(input)).toBe(before);
    for(const [file,digest] of Object.entries(expectedHashes))expect(hash(file)).toBe(digest);
  });
});
