/** Diagnostic replay of four known-wrong old outputs, NOT semantic acceptance.
 * Reads saved public artifacts; model transport mocked; no DB or network writes.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { EvidenceRecord, ResearchPlan } from "../src/lib/research/types";
import type { ResearchClaim } from "../src/lib/research/v3/types";
const transport=vi.hoisted(()=>({request:vi.fn(),usage:vi.fn()}));
vi.mock("@/lib/ai/provider",()=>({getAiClient:async()=>({client:{chat:{completions:{create:transport.request}}},model:"offline-recorded-replay",label:"offline-recorded-replay"})}));
vi.mock("@/lib/db",()=>({prisma:{researchUsage:{create:transport.usage}}}));

const root=resolve("prisma/backups/verification/bench-v07/current-production-20261004-r5");
const consumer="2026-10-04T13-50-35-348Z-35a96194",sparse="2026-10-04T13-50-41-600Z-9aed5614";
const cases=[
  {title:"Kepori",arm:"consumer",execution:consumer,call:"000002",unit:"u2",borrowed:"Search by keyword",wrongOutput:"keyword search"},
  {title:"MarkMark",arm:"consumer",execution:consumer,call:"000001",unit:"u0",borrowed:"offline web archives",wrongOutput:"offline web archives"},
  {title:"Nest Egg Lite",arm:"sparse",execution:sparse,call:"000001",unit:"u2",borrowed:"CATEGORIES AND LOCATIONS",wrongOutput:"categories and sub-categories"},
  {title:"Partender",arm:"sparse",execution:sparse,call:"000003",unit:"u2",borrowed:"Monitor actual depletions",wrongOutput:"monitoring actual depletions"},
];
type Unit={unitRef:string;quote:string;originalUnverifiedStatement:string;sourceContext:{url:string;originalOpening:string};before:string;after:string};
function load(c:typeof cases[number]){
  const arm=resolve(root,`${c.arm}-engine3`),calls=resolve(arm,c.execution,"calls");
  const request=JSON.parse(readFileSync(resolve(calls,`${c.call}.request.json`),"utf8")),input=JSON.parse(request.messages[1].content);
  const raw=JSON.parse(readFileSync(resolve(calls,`${c.call}.response.raw.json`),"utf8"));
  const db=new DatabaseSync(resolve(arm,"research.db"),{readOnly:true});
  try{
    const plan=JSON.parse(db.prepare("SELECT data FROM ResearchPlan ORDER BY version DESC LIMIT 1").get()!.data as string) as ResearchPlan;
    const evidence=db.prepare("SELECT id,data,hypothesisIds FROM ResearchEvidence").all().map(r=>({...JSON.parse(r.data as string),id:r.id,hypothesisIds:JSON.parse(r.hypothesisIds as string)})) as EvidenceRecord[];
    const allClaims=db.prepare("SELECT id,data FROM ResearchClaimV3 ORDER BY createdAt ASC").all().map(r=>({...JSON.parse(r.data as string),id:r.id})) as ResearchClaim[];
    const removed=new Map<string,Set<number>>();
    for(const u of input.units as Unit[]){
      const matches=allClaims.flatMap(claim=>claim.hypothesisId!==input.hypothesis.id||claim.statement!==u.originalUnverifiedStatement?[]:claim.citations.flatMap((q,index)=>q.quote===u.quote&&evidence.find(e=>e.id===q.evidenceId)?.url===u.sourceContext.url?[{claim,index}]:[]));
      expect(matches).toHaveLength(1);
      const {claim,index}=matches[0];if(!removed.has(claim.id!))removed.set(claim.id!,new Set());removed.get(claim.id!)!.add(index);
    }
    const claims=allClaims.filter(claim=>removed.has(claim.id!)).map(claim=>({...claim,semanticReview:claim.semanticReview?{...claim.semanticReview,citations:claim.semanticReview.citations.filter(r=>!removed.get(claim.id!)!.has(r.citationIndex))}:undefined}));
    return {request,input,raw,plan,evidence,claims};
  }finally{db.close();}
}
beforeEach(()=>{transport.request.mockReset();transport.usage.mockReset().mockResolvedValue({});vi.stubGlobal("fetch",()=>{throw Error("Diagnostic replay forbids network");});});
afterEach(()=>vi.unstubAllGlobals());
describe("frozen R6 v5 baseline: quote-only instruction still admits same-original subfact borrowing",()=>{
  for(const c of cases)it(`${c.title}: source text outside quote is exposed and the saved wrong paraphrase passes structural validation`,async()=>{
    const frozen=resolve("prisma/backups/verification/bench-v07/current-production-20261004-r6/current-source/src/lib/research");
    const {withResearchUsage}=await import(/* @vite-ignore */resolve(frozen,"model.ts")) as typeof import("../src/lib/research/model");
    const {reviewClaimBatch,selectSemanticReviewBatch}=await import(/* @vite-ignore */resolve(frozen,"v3/semantic-review.ts")) as typeof import("../src/lib/research/v3/semantic-review");
    const f=load(c),unit=(f.input.units as Unit[]).find(u=>u.unitRef===c.unit)!;
    expect(unit.quote).not.toContain(c.borrowed);
    expect(unit.after).toContain(c.borrowed);
    expect((f.input.units as Unit[]).some(u=>u.unitRef!==c.unit&&u.quote.includes(c.borrowed))).toBe(true);
    expect(f.request.messages[0].content).toContain("GroundedStatement is checked against THIS UNIT'S quote only");
    expect(f.input.evidenceIsolation).toContain("not neighboring units");
    const batch=selectSemanticReviewBatch(f);
    expect(batch.map(u=>({statement:u.claim.statement,quote:u.claim.citations[u.citationIndex].quote}))).toEqual((f.input.units as Unit[]).map(u=>({statement:u.originalUnverifiedStatement,quote:u.quote})));
    transport.request.mockImplementation(async r=>{
      const sent=JSON.parse(r.messages[1].content);
      // Replay the exact real registered unit inputs, not a simplified fixture.
      expect(sent.units).toEqual(f.input.units);
      return f.raw;
    });
    const result=await withResearchUsage("offline-scope-replay",1,()=>reviewClaimBatch({...f,userId:"offline"}));
    expect(transport.request).toHaveBeenCalledTimes(1);expect(result.reviewedUnits).toBe(f.input.units.length);
    const target=batch[Number(c.unit.slice(1))],claim=result.claims[target.claimIndex];
    const review=claim.semanticReview!.citations.find(r=>r.citationIndex===target.citationIndex)!;
    expect(review.role).toBe("context");expect(review.groundedStatement).toContain(c.wrongOutput);
    expect(transport.usage.mock.calls[0][0].data.status).toBe("success");
    // This success is structural parsing/accounting only: the known semantic
    // error above remains. No original DB, cached review or report is updated.
  });
});
