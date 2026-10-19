/** Exact production identity helpers; no database, provider or external request. */
import { describe, expect, it, vi } from "vitest";
vi.mock("@/lib/db",()=>({prisma:{}}));
vi.mock("@/lib/ai/provider",()=>({getAiClient:async()=>{throw Error("No model in identity contract tests");}}));
import { recoverableTaskKey, reviewRecoveryIdentity } from "./controller";
import { semanticReviewUnits, selectSemanticReviewBatch, semanticPolicyRevision, type SemanticReviewInput } from "./semantic-review";
import { fidelityBinding } from "./quote-fidelity-policy";
import { selectQuoteFidelityBatch } from "./quote-fidelity";
import { SCOPE_BATCH_POLICY } from "./scope-batching";
import type { CitationSemanticReview, ResearchClaim } from "./types";
import type { EvidenceRecord } from "../types";
const state={round:1,planVersion:1,scopeBatchPolicy:SCOPE_BATCH_POLICY};
const quote="Our product advertises stock alerts.";
const review=(citationIndex:number):CitationSemanticReview=>({citationIndex,audienceFit:"match",grounding:"explicit",role:"context",groundedStatement:quote,reason:"Synthetic supplier description, not user behavior.",limitations:[],model:"synthetic",reviewedAt:"2026-10-15T00:00:00.000Z"});
function fixture():SemanticReviewInput{
  const evidence:EvidenceRecord[]=["source-a","source-b"].map(id=>({id,sourceId:"web",url:`https://example.invalid/${id}`,text:quote,kind:"product_description",language:"en",retrievedAt:"2026-10-01T00:00:00.000Z",method:"synthetic",completeness:"full",hypothesisIds:["h"],contentHash:id,independentKey:id}));
  const claim:ResearchClaim={id:"claim-one",hypothesisId:"h",language:"en",semanticKey:"claim",statement:quote,stance:"context",citations:evidence.map(e=>({evidenceId:e.id,quote})),evidenceIds:evidence.map(e=>e.id),independentKeys:evidence.map(e=>e.independentKey),limitations:[],relation:"new"};
  return {scopeBatchPolicy:SCOPE_BATCH_POLICY,plan:{objective:"Compare supplier claims",targetUsers:"Small teams",markets:[{language:"en",priority:1}],sourceIds:["web"],tasks:[],assumptions:[],hypotheses:[{id:"h",question:"What do suppliers advertise?",importance:"core",requiresDirectFeedback:false}]},evidence,claims:[claim]};
}
describe("production controller recovery identity",()=>{
  it("distinguishes two separately scheduled citations sharing the same semantic fingerprint",()=>{
    const f=fixture(),first=selectSemanticReviewBatch(f);expect(first).toHaveLength(1);expect(first[0].citationIndex).toBe(0);
    f.claims[0].semanticReview={protocolVersion:1,policyRevision:semanticPolicyRevision(f),fingerprint:first[0].fingerprint,citations:[review(0)]};
    const second=selectSemanticReviewBatch(f);expect(second).toHaveLength(1);expect(second[0].citationIndex).toBe(1);expect(second[0].fingerprint).toBe(first[0].fingerprint);
    // Demonstrate the original collision, then use the actual controller helper.
    expect(recoverableTaskKey(state,"semantic_review",first.map(u=>u.fingerprint))).toBe(recoverableTaskKey(state,"semantic_review",second.map(u=>u.fingerprint)));
    expect(recoverableTaskKey(state,"semantic_review",reviewRecoveryIdentity("semantic_review",first))).not.toBe(recoverableTaskKey(state,"semantic_review",reviewRecoveryIdentity("semantic_review",second)));
  });
  it("distinguishes fidelity units even when quote and complete phase-one reviews are identical",()=>{
    const f=fixture(),fingerprint=semanticReviewUnits(f)[0].fingerprint;
    f.claims[0].semanticReview={protocolVersion:1,policyRevision:semanticPolicyRevision(f),fingerprint,citations:[review(0),review(1)]};
    const units=semanticReviewUnits(f);expect(units).toHaveLength(2);expect(selectQuoteFidelityBatch(f)).toHaveLength(1);
    expect(fidelityBinding(units[0]).fingerprint).toBe(fidelityBinding(units[1]).fingerprint);
    expect(recoverableTaskKey(state,"quote_fidelity",reviewRecoveryIdentity("quote_fidelity",[units[0]]))).not.toBe(recoverableTaskKey(state,"quote_fidelity",reviewRecoveryIdentity("quote_fidelity",[units[1]])));
  });
  it("does not globally deduplicate equal payload identity across legitimate stages",()=>{
    const identity={payload:"identical original input"};
    expect(recoverableTaskKey(state,"semantic_review",identity)).not.toBe(recoverableTaskKey(state,"quote_fidelity",identity));
    expect(recoverableTaskKey(state,"planning",identity)).not.toBe(recoverableTaskKey(state,"replanning",identity));
  });
  it("keeps identical resumed work stable but binds batch order, round and execution policy",()=>{
    const units=semanticReviewUnits(fixture()),identity=reviewRecoveryIdentity("semantic_review",units),key=recoverableTaskKey(state,"semantic_review",identity);
    expect(recoverableTaskKey({...state},"semantic_review",structuredClone(identity))).toBe(key);
    expect(recoverableTaskKey(state,"semantic_review",reviewRecoveryIdentity("semantic_review",[...units].reverse()))).not.toBe(key);
    expect(recoverableTaskKey({...state,round:2},"semantic_review",identity)).not.toBe(key);
    expect(recoverableTaskKey({...state,scopeBatchPolicy:undefined},"semantic_review",identity)).not.toBe(key);
    expect(recoverableTaskKey({...state,statementSemanticPolicy:"evidence-use-qualifications-v1"},"semantic_review",identity)).toBe(key);
    expect(recoverableTaskKey({...state,statementSemanticPolicy:undefined},"semantic_review",identity)).toBe(key);
    expect(recoverableTaskKey({...state,statementSemanticPolicy:"evidence-use-qualifications-v1"},"bound_evaluation",identity)).not.toBe(recoverableTaskKey(state,"bound_evaluation",identity));
  });
});
