/** R12 sealed public-output replay through the complete production evaluator.
 * Test-authored repairs prove boundaries only, never real model/semantic success.
 * All input files are hash-pinned and read-only; no DB or network is accessed. */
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
const folder=resolve("prisma/backups/verification/bench-v07/current-production-20261015-r12/sparse-engine3/2026-10-15T08-52-09-880Z-6ec7f0ef");
const pins={
  "calls/000001.request.json":"25109bea21ab25cf45a9fbcf447bbdd9e926f4bf3dbbdc891c2842af169ca92a",
  "calls/000001.response.raw.json":"31d886711187d611fd67db848a980ff4e32d2cd146eeee171aa71be432c3fb52",
  "calls/000002.response.raw.json":"c6f8113f6e51a2d6ba16ba67c3d5f57703e1480fc4f18b696835f2d4be5db5ec",
  "run.json":"562806d2327b0b27357a0facf33b5559a2e6a27c4a84cb041b3a83144fcf5359",
  "database-ResearchClaimV3.json":"6593cacd9e3d3d855b44d9ee921ded2d83569fadc71558884406e7fb382ed39f",
};
const available=Object.keys(pins).every(name=>existsSync(resolve(folder,name)));
const sha=(value:unknown)=>createHash("sha256").update(JSON.stringify(value)).digest("hex");
function read(name:keyof typeof pins){const raw=readFileSync(resolve(folder,name));expect(createHash("sha256").update(raw).digest("hex")).toBe(pins[name]);return JSON.parse(raw.toString("utf8"));}
type Run={id:string;research:{revision:number;plan:ResearchPlan;evidence:EvidenceRecord[];evaluation:ResearchEvaluation;sourceStatuses:SourceStatus[]}};
type GapContext={hypothesisRef:string;marketRef:string;kind:ResearchGap["kind"];expectedInformation:string;status:ResearchGap["status"];limitation?:string};
function fixture(){
  const run=read("run.json") as Run,context=JSON.parse(read("calls/000001.request.json").messages[1].content),first=read("calls/000001.response.raw.json"),decline=read("calls/000002.response.raw.json"),draft=JSON.parse(first.choices[0].message.content);
  const claims=(read("database-ResearchClaimV3.json") as Array<{id:string;createdAt:string;data:string}>).sort((a,b)=>a.createdAt.localeCompare(b.createdAt)).map(row=>({...JSON.parse(row.data),id:row.id}) as ResearchClaim).filter(hasCurrentClaimIdentity);
  const originals=initialGaps(run.research.plan);
  const gaps=(context.gaps as GapContext[]).map(g=>{const h=run.research.plan.hypotheses[Number(g.hypothesisRef.slice(1))],m=run.research.plan.markets[Number(g.marketRef.slice(1))],matches=originals.filter(x=>x.hypothesisId===h.id&&x.kind===g.kind&&x.language===m.language&&x.region===m.region&&x.expectedInformation===g.expectedInformation);expect(matches).toHaveLength(1);return {...matches[0],status:g.status,...(g.limitation?{limitation:g.limitation}:{})};});
  return {run,context,first,decline,draft,claims,gaps};
}
const summary="English-language background only: q5 describes CSV import/export, q9 markets generic stock tracking, and q30 lists threshold highlighting. These are product descriptions, not weekend stall vendors' accounts or measured outcomes. Vendor needs, actual alternatives, and payment remain unverified; technical review failures leave part of this market's review scope unknown.";
type Mode="decline"|"paired"|"unselected_ref"|"unselected_prose"|"drop_valid"|"unregistered"|"oversize"|"missing_pair";
beforeEach(()=>{transport.request.mockReset();transport.usage.mockReset().mockResolvedValue({});vi.stubGlobal("fetch",()=>{throw Error("Offline R12 replay forbids network");});});
afterEach(()=>vi.unstubAllGlobals());
describe.skipIf(!available)("R12 market-dependency replay (not live/semantic acceptance)",()=>{
  async function replay(mode:Mode){
    const f=fixture();
    transport.request.mockImplementation(async(request:{messages:Array<{content:string}>})=>{
      const p=JSON.parse(request.messages[1].content);
      if(!p.mode){for(const key of ["goal","findingGroups","citationCatalog","gaps","allowedRefsByMarket","coverage"])expect(p[key]).toEqual(f.context[key]);return f.first;}
      expect(p.draft).toEqual(f.draft);
      expect(p.registeredFields).toEqual([{ref:"f0",field:"markets",kind:"market_summary",path:["markets",1,"summary"]},{ref:"f1",field:"markets",kind:"market_references",path:["markets",1,"refs"]}]);
      expect(p.fieldContexts[0]).toMatchObject({issueCount:0,textConstraints:{maxLength:900}});
      expect(p.fieldContexts[1].referenceConstraints[0]).toMatchObject({rule:"MARKET_SELECTED",invalidReferences:["q41"]});
      expect(p.marketRepairGroups).toEqual([{marketRef:"m1",summaryRef:"f0",referencesRef:"f1",allowedRefs:["q1","q5","q9","q12","q17","q18","q30","q31","q36","q40","q53"]}]);
      expect(p.marketDependencyInstruction).toContain("Do not silently erase an unsupported substantive assertion");
      if(mode==="decline")return f.decline;
      const replacements:Record<string,unknown>={f0:mode==="unselected_prose"?summary+" q41 also establishes demand.":mode==="oversize"?"x".repeat(901):summary,f1:mode==="unselected_ref"?["q5","q9","q30","q41"]:mode==="drop_valid"?["q5","q30"]:["q5","q9","q30"]};
      if(mode==="missing_pair")delete replacements.f0;
      const patch={action:"replace",replacements,...(mode==="unregistered"?{findings:f.draft.findings}:{})};
      return {...f.decline,choices:[{finish_reason:"stop",message:{content:JSON.stringify(patch)}}]};
    });
    const promise=withResearchUsage(f.run.id,f.run.research.revision,()=>evaluateResearch({userId:"offline",plan:f.run.research.plan,evidence:f.run.research.evidence,previous:f.run.research.evaluation,sourceStatuses:f.run.research.sourceStatuses,claims:f.claims,gaps:f.gaps,reviewScope:{runId:f.run.id,revision:f.run.research.revision}}));
    return {f,promise};
  }
  it("does not adopt the saved decline or treat q41's market permission as a finding selection",async()=>{
    const {f,promise}=await replay("decline"),error=await promise.catch(e=>e);
    expect(JSON.parse(f.decline.choices[0].message.content)).toEqual({action:"decline"});
    expect(f.context.allowedContextRefsByMarket.m1).toContain("q41");expect(f.context.allowedFactualRefsByMarket.m1).toEqual([]);
    expect(error.code).toBe("INVALID_MODEL_OUTPUT");expect(transport.request).toHaveBeenCalledTimes(2);
    expect(error.diagnostics.attempts[0].issues).toContainEqual(expect.objectContaining({binding:expect.objectContaining({rule:"MARKET_SELECTED",reference:"q41"})}));
    expect(transport.usage.mock.calls.map(c=>c[0].data.status)).toEqual(["failed","failed"]);
  });
  it("accepts an explicit test re-evaluation of only the dependent market pair and keeps all uncertainty",async()=>{
    const {f,promise}=await replay("paired"),result=await promise;
    const merged=structuredClone(f.draft);merged.markets[1].summary=summary;merged.markets[1].refs=["q5","q9","q30"];
    expect(result.evaluation.modelRepairAudit).toMatchObject({draftSha256:sha(f.draft),mergedSha256:sha(merged),mergedValidation:"passed",marketDependencies:[{marketRef:"m1",summaryRef:"f0",referencesRef:"f1"}]});
    expect(result.evaluation.modelValidationTrace?.repairPolicy).toBe("registered-market-dependency-v4");
    expect(result.evaluation.opportunity).toBe("uncertain");expect(result.evaluation.hypotheses.every(h=>h.status==="insufficient")).toBe(true);
    expect(result.evaluation.semanticReviewSummary?.quoteFidelity?.technicalFailed).toBe(76);
    expect(result.evaluation.marketFindings[0].evidenceIds).toEqual([]);
    expect(transport.request).toHaveBeenCalledTimes(2);expect(transport.usage.mock.calls.map(c=>c[0].data.status)).toEqual(["failed","success"]);
    for(const name of Object.keys(pins) as Array<keyof typeof pins>)read(name);
  });
  it.each(["unselected_ref","unselected_prose","drop_valid","unregistered","oversize","missing_pair"] as const)("still rejects %s without a third repair or changed findings",async mode=>{
    const {promise}=await replay(mode);await expect(promise).rejects.toMatchObject({code:"INVALID_MODEL_OUTPUT"});
    expect(transport.request).toHaveBeenCalledTimes(2);expect(transport.usage.mock.calls.map(c=>c[0].data.status)).toEqual(["failed","failed"]);
  });
});
