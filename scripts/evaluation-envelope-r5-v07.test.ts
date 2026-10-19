/** Immutable R5 failure replay, not new-policy research acceptance. Captures the
 * original frozen evaluator's schema/permissions before any provider call. Tests
 * the new repair channel against those exact saved inputs, never re-signing old
 * phase-one reviews or replacing the malformed saved result. No DB or network. */
import { beforeEach,afterEach,describe,it,expect,vi } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { ZodError } from "zod";
import type { ZodType,ZodIssue } from "zod";
import type { ResearchFieldRepairOptions } from "../src/lib/research/model";
const fixture=vi.hoisted(()=>({capture:vi.fn(),request:vi.fn(),usage:vi.fn()}));
vi.mock("@/lib/ai/provider",()=>({getAiClient:async()=>({client:{chat:{completions:{create:fixture.request}}},model:"offline",label:"offline"})}));
vi.mock("@/lib/db",()=>({prisma:{researchUsage:{create:fixture.usage}}}));
vi.mock("../prisma/backups/verification/bench-v07/current-production-20261004-r5/current-source/src/lib/research/model",async()=>({...await import("../src/lib/research/model"),researchJson:fixture.capture}));
import { evaluateResearch as frozenEvaluate } from "../prisma/backups/verification/bench-v07/current-production-20261004-r5/current-source/src/lib/research/v3/evaluation";
import { readEvidence } from "../prisma/backups/verification/bench-v07/current-production-20261004-r5/current-source/src/lib/research/evidence";
import { initialGaps } from "../prisma/backups/verification/bench-v07/current-production-20261004-r5/current-source/src/lib/research/v3/planning";
import { buildFindingsEnvelopeRepair } from "../src/lib/research/model-envelope-repair";
import { researchJson,withResearchUsage } from "../src/lib/research/model";
const archive=resolve("prisma/backups/verification/bench-v07/current-production-20261004-r5/specific-engine3/2026-10-04T16-15-27-394Z-bd12b562");
const json=(file:string)=>JSON.parse(readFileSync(resolve(archive,file),"utf8"));
const hash=(file:string)=>createHash("sha256").update(readFileSync(resolve(archive,file))).digest("hex");
const hashes={"calls/000110.request.json":"aa55556788e8b4ff7194653b601f9c10b7b5336985b7d01b9fa620bca3e5a21f","calls/000110.response.raw.json":"e21e8e16416b2c8df0351653f18b9554228cea58ae2eb14eb3b7f57825b3e3b3"};
type Context={activeHypothesisRefs:string[]};
async function capture(){
  const run=json("database-ValidationRun.json")[0],state=JSON.parse(run.researchState);
  const plan=JSON.parse(json("database-ResearchPlan.json")[0].data),evidence=readEvidence(json("database-ResearchEvidence.json"));
  const claims=json("database-ResearchClaimV3.json").map((row:{id:string;data:string})=>({...JSON.parse(row.data),id:row.id}));
  const request=json("calls/000110.request.json"),original=JSON.parse(request.messages[1].content),response=json("calls/000110.response.raw.json"),raw=JSON.parse(response.choices[0].message.content);
  // The archive omits ResearchGap rows; preserve the exact gN order and state
  // from the immutable request, matching each to the frozen plan-derived gap.
  const planned=initialGaps(plan),gaps=original.gaps.map((g:{hypothesisRef:string;marketRef:string;kind:string;status:string;expectedInformation:string})=>{
    const hypothesis=plan.hypotheses[Number(g.hypothesisRef.slice(1))],market=plan.markets[Number(g.marketRef.slice(1))];
    const matches=planned.filter(p=>p.hypothesisId===hypothesis.id&&p.language===market.language&&(p.region||"")===(market.region||"")&&p.kind===g.kind&&p.expectedInformation===g.expectedInformation);
    expect(matches).toHaveLength(1);expect(g.status).toBe("open");return matches[0];
  });
  await expect(frozenEvaluate({userId:"offline-owner",plan,evidence,claims,gaps,sourceStatuses:state.sourceStatuses,corrections:state.corrections})).rejects.toThrow("OFFLINE_SCHEMA_CAPTURE");
  expect(fixture.capture).toHaveBeenCalledOnce();
  const [,purpose,system,input,schema,options]=fixture.capture.mock.calls[0] as [string,string,string,Context,ZodType,ResearchFieldRepairOptions];
  expect(isDeepStrictEqual(JSON.parse(JSON.stringify(input)),original)).toBe(true);
  return {purpose,system,input,schema,options,response,raw};
}
beforeEach(()=>{fixture.capture.mockReset().mockRejectedValue(Error("OFFLINE_SCHEMA_CAPTURE"));fixture.request.mockReset();fixture.usage.mockReset().mockResolvedValue({});vi.stubGlobal("fetch",()=>{throw Error("NO_NETWORK");});});
afterEach(()=>vi.unstubAllGlobals());
describe("fixed R5 misplaced evaluation envelope",()=>{
  it("reconstructs the original permissions and retains raw hashes, including correct structural refusal",async()=>{
    for(const [file,digest] of Object.entries(hashes))expect(hash(file)).toBe(digest);
    const {schema,raw}=await capture();expect(Object.keys(raw)).toEqual(["findings"]);
    expect(Object.keys(raw.findings)).toHaveLength(18);expect(schema.safeParse(raw).success).toBe(false);
    expect(fixture.request).not.toHaveBeenCalled();
  });
  it("does not relocate the real result when its unchanged values also violate original citation permissions",async()=>{
    const {purpose,system,input,schema,options,response,raw}=await capture();
    const {h0,h1,h2,h3,h4,h5,...root}=raw.findings,relocated={findings:{h0,h1,h2,h3,h4,h5},...root};
    const validate=(value:unknown)=>{const parsed=schema.safeParse(value),extra=options.candidateValidation!(value);const issues:ZodIssue[]=[...(parsed.success?[]:parsed.error.issues),...extra.issues];if(!extra.complete&&!issues.length)issues.push({code:"custom",path:[],message:"Incomplete"});return issues.length?{success:false as const,error:new ZodError(issues)}:parsed;};
    const checked=validate(relocated);expect(checked.success).toBe(false);
    if(!checked.success){
      expect(checked.error.issues.map(issue=>({code:issue.code,path:issue.path}))).toEqual([{code:"custom",path:["markets",1,"refs",0]}]);
      expect(checked.error.issues[0].message).toMatch(/^Selected finding binding required:/);
    }
    // MARKET_SELECTED blocks the original candidate's complete narrative scan;
    // it would be false to call unchanged prose "verified" after relocation.
    expect(options.candidateValidation!(relocated).complete).toBe(false);
    // Keep the failure as failure: structural relocation cannot grant references.
    expect(buildFindingsEnvelopeRepair({schema,registration:{activeHypothesisRefs:input.activeHypothesisRefs},candidate:{value:raw},finishReason:"stop",outputCharacters:response.choices[0].message.content.length,validate})).toBeUndefined();
    fixture.request.mockResolvedValueOnce(response);
    const error=await withResearchUsage("offline-r5",1,()=>researchJson("offline-owner",purpose,system,input,schema,{...options,findingsRootEnvelope:{activeHypothesisRefs:input.activeHypothesisRefs}})).catch(e=>e);
    expect(error.code).toBe("INVALID_MODEL_OUTPUT");expect(fixture.request).toHaveBeenCalledOnce();expect(error.diagnostics.repairAudit).toBeUndefined();
    expect(fixture.usage.mock.calls[0][0].data).toMatchObject({status:"failed",inputTokens:44436,outputTokens:2676,totalTokens:47112});
    for(const [file,digest] of Object.entries(hashes))expect(hash(file)).toBe(digest);
  });
});
