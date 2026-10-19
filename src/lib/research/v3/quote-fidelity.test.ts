/** Synthetic protocol checks, not evidence that a live checker understands meaning. */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createHash } from "node:crypto";
import type { EvidenceRecord, ResearchPlan, UsageRecord } from "../types";
const model=vi.hoisted(()=>({json:vi.fn()}));vi.mock("../model",()=>({researchJson:model.json}));
import { selectQuoteFidelityBatch, reviewQuoteFidelityBatch, quoteFidelityPayload } from "./quote-fidelity";
import { currentQuoteFidelity, effectiveQuoteReview, fidelityBinding, hasCurrentQuoteFidelity, QUOTE_FIDELITY_POLICY } from "./quote-fidelity-policy";
import { semanticReviewUnits, reviewedFactualClaims, semanticReviewSummary } from "./semantic-review";
import { fixtureReviewedClaims } from "./semantic-review.fixtures";
import type { ResearchClaim } from "./types";
import { trustedFidelityDiagnostic } from "../model-fidelity-diagnostics";
import { RESEARCH_TEXT_POLICY } from "../text-contract";
const plan:ResearchPlan={objective:"Check task behavior",targetUsers:"People doing the task",hypotheses:[{id:"h",question:"What does this original show?",importance:"core",requiresDirectFeedback:false}],markets:[{language:"en",priority:1}],sourceIds:["web"],tasks:[],assumptions:[]};
const usage:UsageRecord={purpose:"offline",model:"synthetic",inputTokens:1,outputTokens:1,totalTokens:2,durationMs:1,estimatedCostUsd:null,status:"success",createdAt:new Date(0).toISOString()};
function fixture(){
  const evidence:EvidenceRecord[]=[{id:"source",sourceId:"web",url:"https://example.invalid/original",text:"First exact quotation. SECOND_UNQUOTED_SECRET.",kind:"discussion",language:"en",hypothesisIds:["h"],method:"fixture",completeness:"full",retrievedAt:"2026-10-04",independentKey:"one",contentHash:"one"}];
  const claims:ResearchClaim[]=[{hypothesisId:"h",language:"en",semanticKey:"one",statement:"Interpret the original",stance:"support",citations:[{evidenceId:"source",quote:"First exact quotation."}],evidenceIds:["source"],independentKeys:["one"],limitations:[],relation:"new"}];
  const reviewed=fixtureReviewedClaims({plan,evidence,claims}).map(c=>({...c,quoteFidelityChecks:undefined}));
  return {plan,evidence,claims:reviewed};
}
type Payload={exactQuote:string;units:Array<{unitRef:string;fields:Array<{fieldRef:string;text:string}>}>};
function answer(p:Payload,verdict="supported"){return {checks:p.units.map(u=>({unitRef:u.unitRef,candidateRelation:"preserved",fields:u.fields.map(f=>({fieldRef:f.fieldRef,assertions:[{fragment:f.text,assessment:verdict,quoteSnippets:verdict==="supported"?[p.exactQuote]:[]}]})),applicability:{audienceFit:"match",hypothesisFit:"direct",proposedRole:"support",reason:"Synthetic applicability response only",quoteSnippets:[p.exactQuote]}}))};}
function respond(verdict="supported"){model.json.mockImplementation(async(_u:string,_p:string,_s:string,p:Payload)=>({data:answer(p,verdict),usage}));}
beforeEach(()=>{model.json.mockReset();respond();});
describe("independent quote-only interpretation gate",()=>{
  it("binds long applicability explanations to the explicit stored text policy",async()=>{
    const f={...fixture(),textPolicy:RESEARCH_TEXT_POLICY};f.claims=fixtureReviewedClaims(f).map(c=>({...c,quoteFidelityChecks:undefined}));
    const reason="This is an independent synthetic applicability check, not human acceptance. ".repeat(18);
    model.json.mockImplementation(async(_u:string,_p:string,_s:string,p:Payload)=>{const data=answer(p);data.checks[0].applicability.reason=reason;return {data,usage};});
    const result=await reviewQuoteFidelityBatch({...f,userId:"fixture"}),next={...f,claims:JSON.parse(JSON.stringify(result.claims))};
    expect(currentQuoteFidelity(semanticReviewUnits(next)[0])?.applicability.reason).toBe(reason);
    delete next.claims[0].quoteFidelityChecks[0].textPolicy;
    expect(currentQuoteFidelity(semanticReviewUnits(next)[0])).toBeUndefined();
  });
  it.each([false,true])("identifies a paraphrased fragment without echoing its value (reordered=%s)",async reorder=>{
    const f=fixture();
    model.json.mockImplementation(async(_u:string,_p:string,_s:string,p:Payload)=>{
      const value=answer(p);if(reorder)value.checks[0].fields.reverse();
      value.checks[0].fields.find(field=>field.fieldRef==="reason")!.assertions[0].fragment="PRIVATE_PARAPHRASED_FIELD";
      return {data:value,usage};
    });
    const error=await reviewQuoteFidelityBatch({...f,userId:"fixture"}).catch(error=>error);
    const issue=error.issues.find((issue:{params?:object})=>trustedFidelityDiagnostic(issue.params)?.rule==="nonliteral_fragment");
    const payload=model.json.mock.calls[0][3] as Payload;
    const fields=reorder?[...payload.units[0].fields].reverse():payload.units[0].fields;
    expect(issue.path).toEqual(["checks",0,"fields",fields.findIndex(f=>f.fieldRef==="reason"),"assertions",0,"fragment"]);
    expect(trustedFidelityDiagnostic(issue.params)).toEqual({rule:"nonliteral_fragment",unitRef:"u0",fieldRef:"reason"});
    expect(JSON.stringify(issue)).not.toContain("PRIVATE_PARAPHRASED_FIELD");
    expect(f.claims[0].quoteFidelityChecks).toBeUndefined();
  });
  it("does not accept old phase-one cache as fidelity checked or factual progress",()=>{const f=fixture();expect(selectQuoteFidelityBatch(f)).toHaveLength(1);expect(reviewedFactualClaims(f)).toEqual([]);expect(semanticReviewSummary(f).quoteFidelity).toMatchObject({pending:1,passed:0});});
  it("excludes other source text and preserves the exact old candidate and complete audit",async()=>{
    const f=fixture(),original=structuredClone(f.claims[0]),result=await reviewQuoteFidelityBatch({...f,userId:"fixture"});
    const payload=model.json.mock.calls[0][3];expect(payload.exactQuote).toBe("First exact quotation.");expect(JSON.stringify(payload)).not.toContain("SECOND_UNQUOTED_SECRET");expect(payload).not.toHaveProperty("before");expect(payload.units[0].originalCandidate.statement).toBe(original.statement);
    expect(result.claims[0].semanticReview).toEqual(original.semanticReview);expect(f.claims[0]).toEqual(original);
    const next={...f,claims:result.claims},unit=semanticReviewUnits(next)[0];expect(hasCurrentQuoteFidelity(unit)).toBe(true);expect(reviewedFactualClaims(next)).toHaveLength(1);expect(selectQuoteFidelityBatch(next)).toEqual([]);
  });
  it.each(["unsupported","uncertain"])("persists %s as a terminal unit without silently repairing text or retrying it",async assessment=>{
    respond(assessment);const f=fixture(),result=await reviewQuoteFidelityBatch({...f,userId:"fixture"}),next={...f,claims:result.claims};
    expect(currentQuoteFidelity(semanticReviewUnits(next)[0])?.verdict).toBe(assessment==="unsupported"?"rejected":"uncertain");expect(selectQuoteFidelityBatch(next)).toEqual([]);expect(reviewedFactualClaims(next)).toEqual([]);
    await reviewQuoteFidelityBatch({...next,userId:"fixture"});expect(model.json).toHaveBeenCalledTimes(1);expect(result.claims[0].semanticReview).toEqual(f.claims[0].semanticReview);
  });
  it("does not let a rejected quotation exclude a different valid quotation from that same original",async()=>{
    const f=fixture(),second={...f.claims[0],semanticKey:"two",citations:[{evidenceId:"source",quote:"SECOND_UNQUOTED_SECRET."}]};
    f.claims=fixtureReviewedClaims({...f,claims:[f.claims[0],second]}).map(c=>({...c,quoteFidelityChecks:undefined}));
    expect(selectQuoteFidelityBatch(f)).toHaveLength(1);respond("unsupported");const first=await reviewQuoteFidelityBatch({...f,userId:"fixture"});respond("supported");const secondResult=await reviewQuoteFidelityBatch({...f,claims:first.claims,userId:"fixture"});
    const next={...f,claims:secondResult.claims};expect(selectQuoteFidelityBatch(next)).toEqual([]);expect(semanticReviewSummary(next).quoteFidelity).toMatchObject({passed:1,rejected:1});expect(reviewedFactualClaims(next)[0].citations[0].quote).toBe("SECOND_UNQUOTED_SECRET.");
  });
  it.each(["outside_quote","missing_field","missing_assertion","invented_fragment","no_support_span"])("rejects incomplete or falsely localized checks: %s",async mode=>{
    const f=fixture();model.json.mockImplementation(async(_u:string,_p:string,_s:string,p:Payload)=>{
      const value=answer(p),field=value.checks[0].fields[0];
      if(mode==="outside_quote")field.assertions[0].quoteSnippets=["SECOND_UNQUOTED_SECRET."];
      if(mode==="missing_field")value.checks[0].fields.pop();
      if(mode==="missing_assertion")field.assertions[0].fragment=field.assertions[0].fragment.slice(0,3);
      if(mode==="invented_fragment")field.assertions[0].fragment="Not in the field";
      if(mode==="no_support_span")field.assertions[0].quoteSnippets=[];
      return {data:value,usage};
    });await expect(reviewQuoteFidelityBatch({...f,userId:"fixture"})).rejects.toThrow();expect(f.claims[0].quoteFidelityChecks).toBeUndefined();
  });
  it("invalidates the independent check if the phase-one interpretation changes",async()=>{const f=fixture(),r=await reviewQuoteFidelityBatch({...f,userId:"fixture"}),next={...f,claims:r.claims};expect(selectQuoteFidelityBatch(next)).toEqual([]);next.claims[0].semanticReview!.citations[0].reason+=" Changed interpretation.";expect(selectQuoteFidelityBatch(next)).toHaveLength(1);expect(hasCurrentQuoteFidelity(semanticReviewUnits(next)[0])).toBe(false);});
  it.each(["narrowed","changed","uncertain"])("does not turn a %s candidate into factual support even when each retained phrase passes",async relation=>{
    const f=fixture();model.json.mockImplementation(async(_u:string,_p:string,_s:string,p:Payload)=>{const value=answer(p);value.checks[0].candidateRelation=relation;return {data:value,usage};});
    const result=await reviewQuoteFidelityBatch({...f,userId:"fixture"}),next={...f,claims:result.claims};
    expect(currentQuoteFidelity(semanticReviewUnits(next)[0])?.verdict).toBe(relation==="uncertain"?"uncertain":"rejected");
    expect(reviewedFactualClaims(next)).toEqual([]);expect(selectQuoteFidelityBatch(next)).toEqual([]);expect(result.claims[0].statement).toBe(f.claims[0].statement);
  });
  it("allows explicitly narrowed background only without granting the original compound candidate factual status",async()=>{
    const f=fixture();f.claims[0].semanticReview!.citations[0].role="context";f.claims[0].semanticReview!.citations[0].grounding="qualified";
    model.json.mockImplementation(async(_u:string,_p:string,_s:string,p:Payload)=>{const value=answer(p);value.checks[0].candidateRelation="narrowed";return {data:value,usage};});
    const result=await reviewQuoteFidelityBatch({...f,userId:"fixture"}),next={...f,claims:result.claims};
    expect(currentQuoteFidelity(semanticReviewUnits(next)[0])?.verdict).toBe("passed");expect(reviewedFactualClaims(next)).toEqual([]);
  });
  it("keeps a matching substring from being treated as proof of a correct semantic check",async()=>{
    const f=fixture();const result=await reviewQuoteFidelityBatch({...f,userId:"fixture"});
    // Mocked model says the phrase is supported; this test deliberately cannot
    // establish entailment. The protocol and UI must not call it human proof.
    expect(model.json.mock.calls[0][2]).toContain("An exact snippet's existence is NOT proof");
    expect(result.claims[0].quoteFidelityChecks![0].model).toBe("synthetic");
  });
  it("binds the current source/hypothesis fingerprint and exact quote, not row identity",async()=>{const f=fixture(),r=await reviewQuoteFidelityBatch({...f,userId:"fixture"}),next={...f,claims:r.claims};const original=fidelityBinding(semanticReviewUnits(next)[0]);next.evidence[0].id="remapped";next.claims[0].citations[0].evidenceId="remapped";next.claims[0].evidenceIds=["remapped"];expect(fidelityBinding(semanticReviewUnits(next)[0])).toEqual(original);expect(selectQuoteFidelityBatch(next)).toEqual([]);next.evidence[0].hypothesisIds=[];expect(semanticReviewUnits(next)).toEqual([]);});
  it.each(["contextual","uncertain"])("retains accurate text as background when hypothesis fit is %s, without claiming factual gain",async fit=>{
    const f=fixture();model.json.mockImplementation(async(_u:string,_p:string,_s:string,p:Payload)=>{const value=answer(p);value.checks[0].applicability.hypothesisFit=fit;value.checks[0].applicability.proposedRole="context";return {data:value,usage};});
    const result=await reviewQuoteFidelityBatch({...f,userId:"fixture"}),next={...f,claims:result.claims},unit=semanticReviewUnits(next)[0];
    expect(currentQuoteFidelity(unit)?.verdict).toBe("passed");expect(effectiveQuoteReview(unit)?.role).toBe("context");expect(reviewedFactualClaims(next)).toEqual([]);expect(selectQuoteFidelityBatch(next)).toEqual([]);expect(result.claims[0].semanticReview).toEqual(f.claims[0].semanticReview);
  });
  it.each(["mismatch","uncertain"])("does not confuse an intended audience with observed target users: %s",async fit=>{
    const f=fixture();model.json.mockImplementation(async(_u:string,_p:string,_s:string,p:Payload)=>{const value=answer(p);value.checks[0].applicability.audienceFit=fit;return {data:value,usage};});
    const result=await reviewQuoteFidelityBatch({...f,userId:"fixture"}),next={...f,claims:result.claims};expect(effectiveQuoteReview(semanticReviewUnits(next)[0])?.role).toBe("context");expect(reviewedFactualClaims(next)).toEqual([]);
  });
  it("requires affirmative quote-local incompatibility for mismatch without silently rewriting model labels",async()=>{
    const f=fixture();model.json.mockImplementation(async(_u:string,_p:string,_s:string,p:Payload)=>{const value=answer(p);value.checks[0].applicability.audienceFit="mismatch";return {data:value,usage};});
    const result=await reviewQuoteFidelityBatch({...f,userId:"fixture"}),prompt=model.json.mock.calls[0][2] as string;
    expect(prompt).toContain("mismatch requires affirmative evidence IN THIS EXACT QUOTE");
    expect(prompt).toContain("Missing age, occupation, target-user identification or direct feedback is uncertainty, NOT affirmative mismatch");
    expect(prompt).toContain("absence of observed behavior does not establish the wrong audience");
    expect(QUOTE_FIDELITY_POLICY).toBe("2026-10-04-quote-only-applicability-v3");
    // A prompt assertion is not semantic proof. Preserve even a fallible model
    // label in the audit; do not fabricate an unseen corrected model decision.
    expect(result.claims[0].quoteFidelityChecks![0].applicability?.audienceFit).toBe("mismatch");
    expect(result.claims[0].semanticReview).toEqual(f.claims[0].semanticReview);
  });
  it.each(["oppose","context"])("never flips/promotes an old %s role to a new support proposal",async prior=>{
    const f=fixture();f.claims[0].semanticReview!.citations[0].role=prior as "oppose"|"context";
    const result=await reviewQuoteFidelityBatch({...f,userId:"fixture"}),next={...f,claims:result.claims};expect(effectiveQuoteReview(semanticReviewUnits(next)[0])?.role).toBe("context");expect(reviewedFactualClaims(next)).toEqual([]);expect(result.claims[0].semanticReview).toEqual(f.claims[0].semanticReview);
  });
  it("does not blanket-exclude supplier material for an explicitly claimed-capability question (synthetic control)",async()=>{
    const f=fixture();f.plan={...f.plan,hypotheses:[{...f.plan.hypotheses[0],question:"Which capabilities does this supplier explicitly advertise?"}]};f.evidence[0].kind="product_description";
    f.claims=fixtureReviewedClaims(f).map(c=>({...c,quoteFidelityChecks:undefined}));
    model.json.mockImplementation(async(_u:string,_p:string,_s:string,p:Payload)=>{const value=answer(p);value.checks[0].applicability.audienceFit="not_required";return {data:value,usage};});
    const result=await reviewQuoteFidelityBatch({...f,userId:"fixture"}),next={...f,claims:result.claims};expect(reviewedFactualClaims(next)).toHaveLength(1);expect(model.json.mock.calls[0][2]).toContain("NEVER use it to waive population requirements");
  });
  it("cannot waive a server-registered direct-feedback requirement via not_required, including discussion-kind marketing",async()=>{
    const f=fixture();f.plan={...f.plan,hypotheses:[{...f.plan.hypotheses[0],requiresDirectFeedback:true}]};f.claims=fixtureReviewedClaims(f).map(c=>({...c,quoteFidelityChecks:undefined}));
    model.json.mockImplementation(async(_u:string,_p:string,_s:string,p:Payload)=>{const value=answer(p);value.checks[0].applicability.audienceFit="not_required";return {data:value,usage};});
    const result=await reviewQuoteFidelityBatch({...f,userId:"fixture"}),next={...f,claims:result.claims},unit=semanticReviewUnits(next)[0];expect(unit.hypothesisRequiresDirectFeedback).toBe(true);expect(currentQuoteFidelity(unit)?.verdict).toBe("passed");expect(currentQuoteFidelity(unit)?.effectiveRole).toBe("context");expect(reviewedFactualClaims(next)).toEqual([]);
    expect(()=>quoteFidelityPayload(next,[{...unit,hypothesisRequiresDirectFeedback:false}])).toThrow("cannot mix");
    result.claims[0].quoteFidelityChecks![0].effectiveRole="support";expect(currentQuoteFidelity(semanticReviewUnits(next)[0])).toBeUndefined();
  });
  it("preserves old phase-two audits, but checks them again under the new applicability policy",async()=>{
    const f=fixture(),first=await reviewQuoteFidelityBatch({...f,userId:"fixture"});first.claims[0].quoteFidelityChecks![0].policyRevision="2026-10-04-quote-only-field-assertions-v1";first.claims[0].quoteFidelityChecks![0].fingerprint="a".repeat(64);delete first.claims[0].quoteFidelityChecks![0].applicability;delete first.claims[0].quoteFidelityChecks![0].effectiveRole;
    const archived=structuredClone(first.claims[0].quoteFidelityChecks![0]),next={...f,claims:first.claims};expect(selectQuoteFidelityBatch(next)).toHaveLength(1);expect(reviewedFactualClaims(next)).toEqual([]);
    const result=await reviewQuoteFidelityBatch({...next,userId:"fixture"});expect(result.claims[0].quoteFidelityChecks).toHaveLength(2);expect(result.claims[0].quoteFidelityChecks![0]).toEqual(archived);expect(result.claims[0].semanticReview).toEqual(f.claims[0].semanticReview);
  });
  it("retains a published v2 applicability check unchanged and requires an independent v3 check",async()=>{
    const f=fixture(),first=await reviewQuoteFidelityBatch({...f,userId:"fixture"}),check=first.claims[0].quoteFidelityChecks![0];
    check.policyRevision="2026-10-04-quote-only-applicability-v2";
    const binding={policyRevision:check.policyRevision,semanticFingerprint:check.semanticFingerprint,phase1OutputHash:check.phase1OutputHash,exactQuoteHash:check.exactQuoteHash};
    check.fingerprint=createHash("sha256").update(JSON.stringify(binding)).digest("hex");
    const archived=structuredClone(check),next={...f,claims:first.claims};
    expect(currentQuoteFidelity(semanticReviewUnits(next)[0])).toBeUndefined();expect(reviewedFactualClaims(next)).toEqual([]);
    const result=await reviewQuoteFidelityBatch({...next,userId:"fixture"});
    expect(result.claims[0].quoteFidelityChecks).toHaveLength(2);expect(result.claims[0].quoteFidelityChecks![0]).toEqual(archived);
    expect(result.claims[0].quoteFidelityChecks![1].policyRevision).toBe(QUOTE_FIDELITY_POLICY);
    expect(result.claims[0].semanticReview).toEqual(f.claims[0].semanticReview);
  });
  it("does not accept an applicability anchor from a neighboring quote",async()=>{
    const f=fixture();model.json.mockImplementation(async(_u:string,_p:string,_s:string,p:Payload)=>{const value=answer(p);value.checks[0].applicability.quoteSnippets=["SECOND_UNQUOTED_SECRET."];return {data:value,usage};});await expect(reviewQuoteFidelityBatch({...f,userId:"fixture"})).rejects.toThrow();
  });
});
