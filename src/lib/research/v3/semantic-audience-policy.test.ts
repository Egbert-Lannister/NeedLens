/** Synthetic engineering protocol checks; not live model semantic acceptance. */
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ResearchPlan, EvidenceRecord, UsageRecord } from "../types";
import type { ResearchClaim } from "./types";
const model=vi.hoisted(()=>({json:vi.fn()}));
vi.mock("../model",()=>({researchJson:model.json}));
import { PROPOSITION_AUDIENCE_ROLE_POLICY } from "./audience-policy";
import { PROPOSITION_SEMANTIC_POLICY_REVISION, SEMANTIC_POLICY_REVISION, reviewClaimBatch, semanticReviewUnits, selectSemanticReviewBatch, semanticReviewFingerprint, reviewedFactualClaims, semanticReviewSummary, type SemanticReviewInput } from "./semantic-review";
import { reviewQuoteFidelityBatch, selectQuoteFidelityBatch, quoteFidelityPayload } from "./quote-fidelity";

const usage:UsageRecord={purpose:"synthetic",model:"synthetic-offline",inputTokens:0,outputTokens:0,totalTokens:0,durationMs:0,estimatedCostUsd:null,status:"success",createdAt:new Date(0).toISOString()};
function fixture(newPolicy=true, requiresDirectFeedback=false):SemanticReviewInput {
  const plan:ResearchPlan={objective:"What capability does the supplier claim?",targetUsers:"Procurement researchers",hypotheses:[{id:"h",question:"Does this supplier advertise inventory alerts?",importance:"supporting",requiresDirectFeedback}],markets:[{language:"en",priority:1}],sourceIds:["web"],tasks:[],assumptions:[]};
  const text="Our product offers inventory alerts.";
  const evidence:EvidenceRecord[]=[{id:"e",sourceId:"web",url:"https://example.invalid/supplier",kind:"product_description",text,language:"en",method:"synthetic",completeness:"full",retrievedAt:new Date(0).toISOString(),independentKey:"e",contentHash:"e",hypothesisIds:["h"]}];
  const claims:ResearchClaim[]=[{hypothesisId:"h",language:"en",semanticKey:"supplier",statement:"The supplier advertises inventory alerts.",stance:"support",citations:[{evidenceId:"e",quote:text}],evidenceIds:["e"],independentKeys:["e"],limitations:[],relation:"new"}];
  return {plan,evidence,claims,...(newPolicy?{audiencePolicy:PROPOSITION_AUDIENCE_ROLE_POLICY}:{})};
}
type Payload={units:Array<{unitRef:string;fields?:Array<{fieldRef:string;text:string}>}>;exactQuote?:string};
function respond(audienceFit="not_required",role="support",grounding="explicit") {
  model.json.mockImplementation(async(_u:string,purpose:string,_s:string,p:Payload)=>({usage,data:purpose==="research_v3_semantic_review"?{
    reviews:p.units.map(u=>({unitRef:u.unitRef,audienceFit,role,grounding,groundedStatement:"The supplier advertises inventory alerts.",reason:"Explicit supplier assertion only, not an observation of customer use.",limitations:["Actual performance, adoption and payment are not established."]}))
  }:{checks:p.units.map(u=>({unitRef:u.unitRef,candidateRelation:"preserved",fields:u.fields!.map(f=>({fieldRef:f.fieldRef,assertions:[{fragment:f.text,assessment:f.fieldRef==="statement"?"supported":"interpretive",quoteSnippets:f.fieldRef==="statement"?[p.exactQuote]:[]}]})),applicability:{audienceFit,hypothesisFit:"direct",proposedRole:role,reason:"Synthetic proposition-specific permission check",quoteSnippets:[p.exactQuote]}}))}}));
}
beforeEach(()=>{model.json.mockReset();respond();});

describe("phase-one proposition audience policy is explicit and version bound",()=>{
  it.each(["support","oppose"])("retains attributed supplier %s only through both registered review phases",async role=>{
    const f=fixture();f.claims[0].stance=role as "support"|"oppose";respond("not_required",role);
    const original=JSON.stringify(f),one=await reviewClaimBatch({...f,userId:"synthetic"}),next={...f,claims:one.claims};
    expect(one.claims[0].semanticReview!.policyRevision).toBe(PROPOSITION_SEMANTIC_POLICY_REVISION);
    expect(one.claims[0].semanticReview!.citations[0]).toMatchObject({role,audienceFit:"not_required",groundedStatement:"The supplier advertises inventory alerts."});
    expect(reviewedFactualClaims(next)).toEqual([]); // Phase one alone grants no factual eligibility.
    const two=await reviewQuoteFidelityBatch({...next,userId:"synthetic"});
    expect(reviewedFactualClaims({...next,claims:two.claims})).toMatchObject([{stance:role,statement:"The supplier advertises inventory alerts."}]);
    expect(selectQuoteFidelityBatch({...next,claims:two.claims})).toEqual([]);
    expect(JSON.stringify(f)).toBe(original);
    expect(model.json.mock.calls[0][2]).toContain("not verified capability, actual performance or customer behavior");
    expect(model.json.mock.calls[0][3].hypothesis.requiresDirectFeedback).toBe(false);
  });
  it("does not upgrade old unmarked reviews or their fingerprint format",async()=>{
    const f=fixture(false);respond("match");
    const one=await reviewClaimBatch({...f,userId:"synthetic"}),old={...f,claims:one.claims},saved=JSON.stringify(one.claims);
    expect(one.claims[0].semanticReview!.policyRevision).toBe(SEMANTIC_POLICY_REVISION);
    expect(selectSemanticReviewBatch(old)).toEqual([]);
    expect(selectSemanticReviewBatch({...old,audiencePolicy:PROPOSITION_AUDIENCE_ROLE_POLICY})).toHaveLength(1);
    expect(JSON.stringify(old.claims)).toBe(saved);
    expect(semanticReviewFingerprint(old,old.claims[0])).not.toBe(semanticReviewFingerprint({...old,audiencePolicy:PROPOSITION_AUDIENCE_ROLE_POLICY},old.claims[0]));
  });
  it("does not interpret a new-policy audit under the old policy",async()=>{
    const f=fixture(),one=await reviewClaimBatch({...f,userId:"synthetic"}),next={...f,claims:one.claims};
    expect(selectSemanticReviewBatch(next)).toEqual([]);
    expect(selectSemanticReviewBatch({...next,audiencePolicy:undefined})).toHaveLength(1);
    expect(semanticReviewSummary(next).audits[0].audienceFit).toBe("not_required");
  });
  it.each(["support","oppose"])("rejects factual not_required for a user-feedback hypothesis: %s",async role=>{
    respond("not_required",role);await expect(reviewClaimBatch({...fixture(true,true),userId:"synthetic"})).rejects.toThrow();
  });
  it.each([false,true])("retains bounded background without treating it as user feedback (required=%s)",async required=>{
    const f=fixture(true,required);respond("not_required","context","qualified");
    const one=await reviewClaimBatch({...f,userId:"synthetic"}),next={...f,claims:one.claims};
    expect(one.claims[0].semanticReview!.citations[0]).toMatchObject({role:"context",audienceFit:"not_required"});
    const two=await reviewQuoteFidelityBatch({...next,userId:"synthetic"});
    expect(two.claims[0].quoteFidelityChecks![0].effectiveRole).toBe("context");
    expect(reviewedFactualClaims({...next,claims:two.claims})).toEqual([]);
    expect(semanticReviewSummary({...next,claims:two.claims}).audits[0].groundedStatement).toBe("The supplier advertises inventory alerts.");
  });
  it("keeps the legacy not_required schema prohibition",async()=>{
    await expect(reviewClaimBatch({...fixture(false),userId:"synthetic"})).rejects.toThrow();
  });
  it.each(["mismatch","uncertain"])("does not convert %s into factual support in a non-population question",async fit=>{
    respond(fit);await expect(reviewClaimBatch({...fixture(),userId:"synthetic"})).rejects.toThrow();
  });
  it.each(["qualified","unsupported"])("requires explicit original grounding, not %s",async grounding=>{
    respond("not_required","support",grounding);await expect(reviewClaimBatch({...fixture(),userId:"synthetic"})).rejects.toThrow();
  });
  it("does not accept an unknown policy or model-proposed permission flag",async()=>{
    const f=fixture();f.audiencePolicy="unregistered" as typeof PROPOSITION_AUDIENCE_ROLE_POLICY;
    await expect(reviewClaimBatch({...f,userId:"synthetic"})).rejects.toThrow("UNREGISTERED");expect(model.json).not.toHaveBeenCalled();
    respond();const normal=model.json.getMockImplementation()!;
    model.json.mockImplementation(async(...args)=>{const r=await normal(...args);r.data.reviews[0].requiresDirectFeedback=false;return r;});
    await expect(reviewClaimBatch({...fixture(true,true),userId:"synthetic"})).rejects.toThrow();
  });
  it("invalidates cache when the approved plan's feedback requirement changes and rejects a forged phase-two unit",async()=>{
    const f=fixture(),one=await reviewClaimBatch({...f,userId:"synthetic"}),next={...f,claims:one.claims};
    const batch=selectQuoteFidelityBatch(next);expect(batch).toHaveLength(1);
    expect(()=>quoteFidelityPayload(next,[{...batch[0],hypothesisRequiresDirectFeedback:true}])).toThrow("unregistered");
    next.plan={...next.plan,hypotheses:next.plan.hypotheses.map(h=>({...h,requiresDirectFeedback:true}))};
    expect(selectSemanticReviewBatch(next)).toHaveLength(1);
    expect(semanticReviewUnits(next)[0].review).toBeUndefined();
  });
});
