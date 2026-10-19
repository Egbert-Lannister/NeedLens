/** Offline controller-boundary checks. No real source/model acceptance. */
import { beforeEach, describe, expect, it, vi } from "vitest";
const model=vi.hoisted(()=>({request:vi.fn(),usage:vi.fn()}));
vi.mock("@/lib/ai/provider",()=>({getAiClient:async()=>({client:{chat:{completions:{create:model.request}}},model:"offline",label:"offline"})}));
vi.mock("@/lib/db",()=>({prisma:{researchUsage:{create:model.usage}}}));
import { ResearchModelError } from "../model";
import { reviewClaimBatch, selectSemanticReviewBatch, semanticReviewSummary, reviewedFactualClaims, type SemanticReviewInput } from "./semantic-review";
import { ISOLATED_REVIEW_FAILURE_POLICY } from "./semantic-review-failure";
import { RESEARCH_TEXT_POLICY } from "../text-contract";
function fixture():SemanticReviewInput{
  const quote="The source describes a possible drawback.";
  return {textPolicy:RESEARCH_TEXT_POLICY,reviewFailurePolicy:ISOLATED_REVIEW_FAILURE_POLICY,reviewScope:{runId:"fixture-run",revision:1},plan:{objective:"Test",targetUsers:"Users",markets:[{language:"en",priority:1}],hypotheses:[{id:"h",question:"Does it help?",importance:"core",requiresDirectFeedback:true}],sourceIds:["web"],tasks:[],assumptions:[]},
    evidence:[{id:"e",sourceId:"web",url:"https://example.invalid/source",text:quote,kind:"discussion",language:"en",method:"fixture",completeness:"full",retrievedAt:"2026-10-15",contentHash:"fixture",independentKey:"fixture",hypothesisIds:["h"]}],
    claims:[{id:"c",hypothesisId:"h",language:"en",semanticKey:"fixture",statement:"Unverified possible counterevidence",stance:"oppose",citations:[{evidenceId:"e",quote}],evidenceIds:["e"],limitations:[],relation:"new",independentKeys:["fixture"]}]};
}
function definiteFailure(){return {choices:[{finish_reason:"stop",message:{content:'{"reviews":[],"reviews":[]}'}}],usage:{prompt_tokens:1,completion_tokens:1,total_tokens:2}};}
beforeEach(()=>{model.request.mockReset();model.usage.mockReset().mockResolvedValue({});});
describe("explicit phase-one terminal failure integration",()=>{
  it("isolates a definite failed check, preserves opposition, counts unknown and does not automatically call it again",async()=>{
    const f=fixture(),before=structuredClone(f);model.request.mockResolvedValue(definiteFailure());
    const result=await reviewClaimBatch({...f,userId:"synthetic"}),next={...f,claims:result.claims};
    expect(result).toMatchObject({reviewedUnits:0,technicalFailedUnits:1});expect(f).toEqual(before);
    expect(result.claims[0].statement).toBe(f.claims[0].statement);expect(result.claims[0].stance).toBe("oppose");
    expect(selectSemanticReviewBatch(next)).toEqual([]);expect(reviewedFactualClaims(next)).toEqual([]);
    const summary=semanticReviewSummary(next);expect(summary).toMatchObject({totalCitationUnits:1,reviewedCitationUnits:0,pendingCitationUnits:1,semanticReviewFailures:{failedCitationUnits:1}});
    expect(summary.semanticReviewFailures!.audits[0].quote).toBe(f.claims[0].citations[0].quote);
    expect(summary.quoteFidelity?.passed).toBe(0);await reviewClaimBatch({...next,userId:"synthetic"});expect(model.request).toHaveBeenCalledTimes(2);
    expect(selectSemanticReviewBatch({...next,reviewScope:{runId:"fixture-run",revision:2}})).toHaveLength(1);
  });
  it("does not isolate failures for old unmarked runs or changed input",async()=>{
    const f=fixture();model.request.mockResolvedValue(definiteFailure());
    await expect(reviewClaimBatch({...f,reviewFailurePolicy:undefined,userId:"synthetic"})).rejects.toThrow("output");
    const result=await reviewClaimBatch({...f,userId:"synthetic"});
    expect(selectSemanticReviewBatch({...f,claims:result.claims,plan:{...f.plan,targetUsers:"Other users"}})).toHaveLength(1);
  });
  it("does not swallow transport/control failures",async()=>{
    for(const error of [new Error("STALE_EXECUTION"),new ResearchModelError("Network timeout","MODEL_TIMEOUT")]){
      model.request.mockRejectedValue(error);await expect(reviewClaimBatch({...fixture(),userId:"synthetic"})).rejects.toBe(error);
    }
  });
});
