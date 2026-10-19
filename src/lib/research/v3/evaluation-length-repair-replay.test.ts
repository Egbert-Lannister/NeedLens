/** Offline replay of R11's saved public outputs through the current evaluator.
 * The old model patch must still fail. The explicit test patch proves only the
 * local repair boundary, not model reliability, semantic quality or live acceptance.
 * No original file/database, model cache or historical run is modified. */
import { existsSync, readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { EvidenceRecord, ResearchEvaluation, ResearchPlan, SourceStatus } from "../types";
import type { ResearchClaim, ResearchGap } from "./types";

const transport=vi.hoisted(()=>({request:vi.fn(),usage:vi.fn()}));
vi.mock("@/lib/ai/provider",()=>({getAiClient:async()=>({client:{chat:{completions:{create:transport.request}}},model:"offline-replay",label:"offline-replay"})}));
vi.mock("@/lib/db",()=>({prisma:{researchUsage:{create:transport.usage}}}));
import { withResearchUsage } from "../model";
import { evaluateResearch } from "./evaluation";
import { hasCurrentClaimIdentity } from "./claims";
import { initialGaps } from "./planning";

const folder=resolve("prisma/backups/verification/bench-v07/current-production-20261004-r11/sparse-engine3/2026-10-15T07-12-51-936Z-436c1176");
const pins={
  "calls/000186.request.json":"25109bea21ab25cf45a9fbcf447bbdd9e926f4bf3dbbdc891c2842af169ca92a",
  "calls/000186.response.raw.json":"35a2fce9575959b1e8ff67f5cdf3f7dc612a039aedbf22e7f652811b414b6854",
  "calls/000187.response.raw.json":"5b44205aabb0235e86adb00d3c8cfddcf71f36845369e6fd85c416d7cef68087",
  "run.json":"5c86f8ad625cfb2f1b9bbb8c89874d56f2861684a1d5dc3c88088ebef86f3e15",
  "database-ResearchClaimV3.json":"6593cacd9e3d3d855b44d9ee921ded2d83569fadc71558884406e7fb382ed39f",
};
const available=Object.keys(pins).every(name=>existsSync(resolve(folder,name)));
const sha=(value:unknown)=>createHash("sha256").update(JSON.stringify(value)).digest("hex");
function read(name:keyof typeof pins){
  const raw=readFileSync(resolve(folder,name));
  expect(createHash("sha256").update(raw).digest("hex")).toBe(pins[name]);
  return JSON.parse(raw.toString("utf8"));
}
type GapContext={hypothesisRef:string;marketRef:string;kind:ResearchGap["kind"];expectedInformation:string;status:ResearchGap["status"];limitation?:string};
type Run={id:string;research:{revision:number;plan:ResearchPlan;evidence:EvidenceRecord[];evaluation:ResearchEvaluation;sourceStatuses:SourceStatus[]}};
function fixture(){
  const run=read("run.json") as Run;
  const context=JSON.parse(read("calls/000186.request.json").messages[1].content);
  const first=read("calls/000186.response.raw.json"),oldPatch=read("calls/000187.response.raw.json");
  const draft=JSON.parse(first.choices[0].message.content),patch=JSON.parse(oldPatch.choices[0].message.content);
  const rows=read("database-ResearchClaimV3.json") as Array<{id:string;createdAt:string;data:string}>;
  const claims=rows.sort((a,b)=>a.createdAt.localeCompare(b.createdAt)).map(row=>({...JSON.parse(row.data),id:row.id}) as ResearchClaim).filter(hasCurrentClaimIdentity);
  // Reconstruct only the saved input's gap identities/order from the approved
  // plan; no live DB read and no fabricated phase-one/phase-two review records.
  const originals=initialGaps(run.research.plan);
  const gaps=(context.gaps as GapContext[]).map(g=>{
    const h=run.research.plan.hypotheses[Number(g.hypothesisRef.slice(1))],m=run.research.plan.markets[Number(g.marketRef.slice(1))];
    const matches=originals.filter(x=>x.hypothesisId===h.id&&x.kind===g.kind&&x.language===m.language&&x.region===m.region&&x.expectedInformation===g.expectedInformation);
    expect(matches).toHaveLength(1);
    return {...matches[0],status:g.status,...(g.limitation?{limitation:g.limitation}:{})};
  });
  return {run,context,first,oldPatch,draft,patch,claims,gaps};
}
const repairedAction="h3 / m0 and m1: User recruits vendors per language market. With a labeled, non-operational mock-up, measure voluntary repeat use and input refusals; record stated trust separately. Only then test payment, distinguishing verified transactions from stated intent. Suggested condition awaiting confirmation: repeat use and verified transactions merit study, not interview approval.";
beforeEach(()=>{transport.request.mockReset();transport.usage.mockReset().mockResolvedValue({});vi.stubGlobal("fetch",()=>{throw Error("Offline R11 replay forbids network");});});
afterEach(()=>vi.unstubAllGlobals());

describe.skipIf(!available)("R11 action-length failure replay (not live or semantic acceptance)",()=>{
  async function replay(mode:"old"|"fixed"|"unregistered"){
    const f=fixture();
    transport.request.mockImplementation(async(request:{messages:Array<{content:string}>})=>{
      const p=JSON.parse(request.messages[1].content);
      if(!p.mode){
        // Exact saved aliases, quotes, permissions and technical failures must
        // match before replaying any output against the current full evaluator.
        for(const key of ["goal","findingGroups","citationCatalog","gaps","allowedRefsByMarket","coverage"])
          expect(p[key]).toEqual(f.context[key]);
        return f.first;
      }
      expect(p.draft).toEqual(f.draft);
      expect(p.registeredFields).toEqual([{ref:"f0",field:"nextActions",kind:"next_action",path:["nextActions",3]},{ref:"f1",field:"markets",kind:"market_summary",path:["markets",1,"summary"]},{ref:"f2",field:"markets",kind:"market_references",path:["markets",1,"refs"]}]);
      expect(p.fieldContexts[0]).toMatchObject({ref:"f0",currentTrimmedLength:585,textConstraints:{type:"string",minLength:1,maxLength:480,trimBeforeValidation:true,lengthUnit:"UTF-16 code units"}});
      expect(p.fieldContexts[2].textConstraints).toBeUndefined();
      expect(p.fieldContexts[2].referenceConstraints[0]).toMatchObject({rule:"MARKET_SELECTED",invalidReferences:["q0","q8","q9"]});
      if(mode==="old")return f.oldPatch;
      const patch={...f.patch,replacements:{f0:repairedAction,f1:f.draft.markets[1].summary,f2:f.patch.replacements.f1},...(mode==="unregistered"?{summary:"Unauthorized changed judgment"}:{})};
      return {...f.oldPatch,choices:[{finish_reason:"stop",message:{content:JSON.stringify(patch)}}]};
    });
    const promise=withResearchUsage(f.run.id,f.run.research.revision,()=>evaluateResearch({userId:"offline",plan:f.run.research.plan,evidence:f.run.research.evidence,previous:f.run.research.evaluation,sourceStatuses:f.run.research.sourceStatuses,claims:f.claims,gaps:f.gaps,reviewScope:{runId:f.run.id,revision:f.run.research.revision}}));
    return {f,promise};
  }
  it("still rejects the original 522-unit patch after the original 585-unit action",async()=>{
    const {f,promise}=await replay("old");
    expect(f.draft.nextActions[3]).toHaveLength(585);expect(f.patch.replacements.f0).toHaveLength(522);
    const error=await promise.catch(e=>e);
    expect(error.code).toBe("INVALID_MODEL_OUTPUT");
    expect(error.diagnostics.attempts[1].issues).toContainEqual(expect.objectContaining({code:"too_big",path:["replacements","f0"],constraints:expect.objectContaining({maximum:480,type:"string"})}));
    expect(transport.request).toHaveBeenCalledTimes(2);
    expect(transport.usage.mock.calls.map(c=>c[0].data.status)).toEqual(["failed","failed"]);
  });
  it("accepts only an explicit bounded test rewrite with all other draft values retained",async()=>{
    expect(repairedAction.length).toBeLessThanOrEqual(384);
    const {f,promise}=await replay("fixed"),result=await promise;
    const merged=structuredClone(f.draft);merged.nextActions[3]=repairedAction;merged.markets[1].refs=f.patch.replacements.f1;
    expect(result.evaluation.modelRepairAudit).toMatchObject({draftSha256:sha(f.draft),mergedSha256:sha(merged),mergedValidation:"passed"});
    expect(result.evaluation.opportunity).toBe("uncertain");
    expect(result.evaluation.hypotheses.every(h=>h.status==="insufficient")).toBe(true);
    expect(result.evaluation.semanticReviewSummary?.quoteFidelity?.technicalFailed).toBe(76);
    expect(result.evaluation.nextActions).toHaveLength(f.draft.nextActions.length);
    expect(transport.usage.mock.calls.map(c=>c[0].data.status)).toEqual(["failed","success"]);
    expect(transport.request).toHaveBeenCalledTimes(2);
    // Verify immutable snapshot hashes again after the in-memory replay.
    for(const name of Object.keys(pins) as Array<keyof typeof pins>)read(name);
  });
  it("rejects any unregistered edit even when both registered fields are valid",async()=>{
    const {promise}=await replay("unregistered");
    await expect(promise).rejects.toMatchObject({code:"INVALID_MODEL_OUTPUT"});
    expect(transport.request).toHaveBeenCalledTimes(2);
  });
});
