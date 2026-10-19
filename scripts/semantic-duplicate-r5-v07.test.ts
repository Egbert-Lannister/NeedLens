/** Fixed consumer R5 responses: negative replay only, not semantic acceptance.
 * No network, DB, changed raw JSON, merged duplicate properties or model calls. */
import { beforeEach,afterEach,describe,it,expect,vi } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import type { ZodType } from "zod";
const fixture=vi.hoisted(()=>({capture:vi.fn(),request:vi.fn(),usage:vi.fn()}));
vi.mock("@/lib/ai/provider",()=>({getAiClient:async()=>({client:{chat:{completions:{create:fixture.request}}},model:"offline",label:"offline"})}));
vi.mock("@/lib/db",()=>({prisma:{researchUsage:{create:fixture.usage}}}));
vi.mock("../prisma/backups/verification/bench-v07/current-production-20261004-r5/current-source/src/lib/research/model",async()=>({...await import("../src/lib/research/model"),researchJson:fixture.capture}));
import { reviewClaimBatch as frozenReview } from "../prisma/backups/verification/bench-v07/current-production-20261004-r5/current-source/src/lib/research/v3/semantic-review";
import { readEvidence } from "../prisma/backups/verification/bench-v07/current-production-20261004-r5/current-source/src/lib/research/evidence";
import { researchJson,withResearchUsage } from "../src/lib/research/model";
import { jsonKeyFailure } from "../src/lib/research/model-field-repair";
const archive=resolve("prisma/backups/verification/bench-v07/current-production-20261004-r5/consumer-engine3/2026-10-04T16-15-28-406Z-fe0cd076");
const json=(file:string)=>JSON.parse(readFileSync(resolve(archive,file),"utf8"));
const hash=(file:string)=>createHash("sha256").update(readFileSync(resolve(archive,file))).digest("hex");
const hashes={
  "calls/000099.request.json":"523e305e04c53f7bc3aee14876300e07d55787db61c1f9cb8a568e91fcfe8b72",
  "calls/000099.response.raw.json":"315124f5219521a79dec7737e898294b0c505bc6419f9fd32d7c6f7f6cd3c4f4",
  "calls/000100.request.json":"ac63298fda00839660a5cbfd0998b52366de1ed8fbd03c1bc5b4174f494f11c0",
  "calls/000100.response.raw.json":"48a037efa9f0b16b089ba6decbc16340eb999d2d652142b862acfcb0fb513261",
};
type Context={units:Array<{unitRef:string}>;outputLimits:{reviews:number}};
async function capture(){
  const run=json("database-ValidationRun.json")[0],state=JSON.parse(run.researchState);
  const plan=JSON.parse(json("database-ResearchPlan.json")[0].data),evidence=readEvidence(json("database-ResearchEvidence.json"));
  const claims=json("database-ResearchClaimV3.json").map((row:{id:string;data:string})=>({...JSON.parse(row.data),id:row.id}));
  await expect(frozenReview({userId:"offline-owner",plan,evidence,claims,corrections:state.corrections})).rejects.toThrow("OFFLINE_SCHEMA_CAPTURE");
  const [,purpose,system,input,schema]=fixture.capture.mock.calls[0] as [string,string,string,Context,ZodType];
  const request=json("calls/000099.request.json");expect(isDeepStrictEqual(JSON.parse(JSON.stringify(input)),JSON.parse(request.messages[1].content))).toBe(true);
  expect(input.units.map(u=>u.unitRef)).toEqual(["u0","u1","u2","u3","u4","u5","u6"]);expect(input.outputLimits.reviews).toBe(7);
  return {purpose,system,input,schema};
}
beforeEach(()=>{fixture.capture.mockReset().mockRejectedValue(Error("OFFLINE_SCHEMA_CAPTURE"));fixture.request.mockReset();fixture.usage.mockReset().mockResolvedValue({});vi.stubGlobal("fetch",()=>{throw Error("NO_NETWORK");});});
afterEach(()=>vi.unstubAllGlobals());
describe("consumer R5 duplicate reviews negative replay",()=>{
  it("rejects both original responses before schema validation and preserves failed accounting/raw hashes",async()=>{
    for(const [file,digest] of Object.entries(hashes))expect(hash(file)).toBe(digest);
    const {purpose,system,input,schema}=await capture();
    const responses=["000099","000100"].map(n=>json(`calls/${n}.response.raw.json`));
    for(const response of responses){expect(response.choices[0].finish_reason).toBe("stop");expect(jsonKeyFailure(response.choices[0].message.content)).toBe("duplicate_keys");}
    fixture.request.mockResolvedValueOnce(responses[0]).mockResolvedValueOnce(responses[1]);
    const error=await withResearchUsage("offline-r5",1,()=>researchJson("offline-owner",purpose,system,input,schema)).catch(e=>e);
    expect(error.code).toBe("INVALID_MODEL_OUTPUT");expect(fixture.request).toHaveBeenCalledTimes(2);expect(error.diagnostics.repairAudit).toBeUndefined();
    expect(error.diagnostics.attempts.map((a:{failureKind:string;jsonFailure:string;issues?:unknown})=>({failureKind:a.failureKind,jsonFailure:a.jsonFailure,issues:a.issues}))).toEqual([
      {failureKind:"json_parse",jsonFailure:"duplicate_keys",issues:undefined},{failureKind:"json_parse",jsonFailure:"duplicate_keys",issues:undefined},
    ]);
    expect(fixture.usage.mock.calls.map(c=>({status:c[0].data.status,input:c[0].data.inputTokens,output:c[0].data.outputTokens,total:c[0].data.totalTokens}))).toEqual([
      {status:"failed",input:10965,output:1540,total:12505},{status:"failed",input:12340,output:1330,total:13670},
    ]);
    const repair=JSON.parse(fixture.request.mock.calls[1][0].messages[1].content);
    expect(repair.originalInput).toEqual(JSON.parse(JSON.stringify(input)));expect(repair.jsonStructureInstruction).toContain("one reviews array covering all supplied unitRefs exactly once");
    for(const [file,digest] of Object.entries(hashes))expect(hash(file)).toBe(digest);
  });
  it("allows one entirely synthetic complete array as a format control, never a repaired real conclusion",async()=>{
    const {purpose,system,input,schema}=await capture();
    const control={reviews:input.units.map(u=>({unitRef:u.unitRef,audienceFit:"uncertain",grounding:"unsupported",role:"context",reason:"SYNTHETIC engineering format control; not a real research judgment",limitations:["No semantic acceptance or real model run"]}))};
    fixture.request.mockResolvedValueOnce({choices:[{finish_reason:"stop",message:{content:JSON.stringify(control)}}],usage:{prompt_tokens:1,completion_tokens:1,total_tokens:2}});
    const result=await withResearchUsage("synthetic-only",1,()=>researchJson("fixture",purpose,system,input,schema));
    expect(result.data).toEqual(control);expect(fixture.request).toHaveBeenCalledOnce();expect(fixture.usage.mock.calls[0][0].data).toMatchObject({status:"success",totalTokens:2});
    for(const [file,digest] of Object.entries(hashes))expect(hash(file)).toBe(digest);
  });
});
