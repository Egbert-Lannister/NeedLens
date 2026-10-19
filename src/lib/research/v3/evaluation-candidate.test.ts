/** Offline transport/accounting checks, not a semantic quality evaluation. */
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { EvidenceRecord, ResearchPlan } from "../types";
const transport=vi.hoisted(()=>({request:vi.fn(),usage:vi.fn()}));
vi.mock("@/lib/ai/provider",()=>({getAiClient:async()=>({client:{chat:{completions:{create:transport.request}}},model:"fixture",label:"fixture"})}));
vi.mock("@/lib/db",()=>({prisma:{researchUsage:{create:transport.usage}}}));
import { withResearchUsage } from "../model";
import { evaluateResearch } from "./evaluation";
import { fixtureReviewedClaims } from "./semantic-review.fixtures";
import { fixtureLegacyContext, fixtureSelectionWire } from "./evaluation-selection.fixtures";
import { createHash } from "node:crypto";
import * as evaluator from "../evaluator";
const plan:ResearchPlan={objective:"Understand workflow",targetUsers:"Developers",markets:[{language:"en",priority:1}],hypotheses:[{id:"one",question:"Pain",importance:"core",requiresDirectFeedback:false},{id:"two",question:"Alternative",importance:"core",requiresDirectFeedback:false}],sourceIds:["github"],tasks:[],assumptions:[]};
const evidence:EvidenceRecord[]=[{id:"private-original",sourceId:"github",url:"https://example.invalid/1",text:"A developer reports a repeated failure.",kind:"discussion",retrievedAt:"2026-10-03",language:"en",method:"fixture",completeness:"full",independentKey:"upstream",contentHash:"hash",hypothesisIds:["one"]}];
const claims=fixtureReviewedClaims({plan,evidence,claims:[{hypothesisId:"one",language:"en",semanticKey:"pain",statement:evidence[0].text,stance:"support",citations:[{evidenceId:evidence[0].id,quote:evidence[0].text}],evidenceIds:[evidence[0].id],independentKeys:["upstream"],limitations:[],relation:"new"}]});
const response=(value:unknown)=>({choices:[{finish_reason:"stop",message:{content:JSON.stringify(value)}}],usage:{prompt_tokens:20,completion_tokens:10,total_tokens:30}});
function valid(raw:unknown){const c=fixtureLegacyContext(raw),refs=c.allowedRoleRefsByHypothesis.h0.support;return fixtureSelectionWire({findings:c.activeHypothesisRefs.map((h:string)=>({hypothesisRef:h,status:h==="h0"?"supported":"insufficient",supportRefs:h==="h0"?refs:[],opposeRefs:[],contextRefs:[],rationale:"Interpretation remains limited.",gaps:[]})),sufficiency:"partial",opportunity:"uncertain",summary:"More validation needed.",markets:[{marketRef:"m0",summary:"English material only.",refs}],conflicts:[],unknowns:[],nextActions:["Ask users to observe a task; threshold awaits confirmation."],needsUserEvidence:true,needsPublicEvidence:false,gapUpdates:[],paymentRefs:[],oppositionDismissals:[]},raw);}
const run=()=>withResearchUsage("fixture",1,()=>evaluateResearch({userId:"fixture",plan,evidence,claims}));
beforeEach(()=>{transport.request.mockReset();transport.usage.mockReset().mockResolvedValue({});});
describe("candidate boundary before usage success",()=>{
  it("rejects scope inside the first call and retains safe trace without model prose",async()=>{
    transport.request.mockImplementation(async r=>{const p=JSON.parse(r.messages[1].content);if(p.mode)return response({action:"decline"});const value=valid(p);value.findings.h0.rationale="PRIVATE_PROSE h1";return response(value);});
    const error=await run().catch(e=>e);expect(error.code).toBe("INVALID_MODEL_OUTPUT");expect(transport.request).toHaveBeenCalledTimes(2);
    expect(transport.usage.mock.calls.map(c=>c[0].data.status)).toEqual(["failed","failed"]);
    expect(error.diagnostics.validationTrace.calls).toEqual(Array.from({length:2},()=>({status:"failed",responseSha256:expect.stringMatching(/^[a-f0-9]{64}$/)})));
    expect(error.diagnostics.attempts[0].issues).toContainEqual(expect.objectContaining({narrative:expect.objectContaining({reason:"hypothesis_scope",path:["findings","h0","rationale"],reference:"h1"})}));
    expect(JSON.stringify(error.diagnostics)).not.toMatch(/PRIVATE_PROSE|private-original/);
  });
  it("does not locally repair selectors or pretend invalid_type allowed a complete scan",async()=>{
    transport.request.mockImplementation(async r=>{const value=valid(JSON.parse(r.messages[1].content));Object.assign(value,{needsUserEvidence:"wrong"});value.findings.h0.rationale="h1";return response(value);});
    await expect(run()).rejects.toMatchObject({code:"INVALID_MODEL_OUTPUT"});expect(transport.request).toHaveBeenCalledTimes(1);expect(transport.usage.mock.calls[0][0].data.status).toBe("failed");
  });
  it("writes server-only trace for a valid candidate and rejects model-forged trace",async()=>{
    transport.request.mockImplementation(async r=>response(valid(JSON.parse(r.messages[1].content))));
    const result=await run();expect(result.evaluation.modelValidationTrace).toMatchObject({protocol:"candidate-before-accounting-v1",failures:[],calls:[{status:"success"}]});
    transport.request.mockImplementation(async r=>response({...valid(JSON.parse(r.messages[1].content)),modelValidationTrace:{calls:[]}}));
    await expect(run()).rejects.toMatchObject({code:"INVALID_MODEL_OUTPUT"});
  });
  it("patches the registered hypothesis leaf despite reversed object order, preserving every other draft value",async()=>{
    let draft:ReturnType<typeof valid>;
    transport.request.mockImplementation(async r=>{
      const p=JSON.parse(r.messages[1].content);
      if(p.mode){expect(p.draft).toEqual(draft);expect(p.registeredFields).toEqual([{ref:"f0",field:"findings",kind:"finding_rationale",path:["findings","h0","rationale"]}]);return response({action:"replace",replacements:{f0:"Reported pain; the separate alternative hypothesis remains unknown."}});}
      draft=valid(p);draft.findings.h0.rationale="h1 is not this finding's permitted hypothesis.";draft.findings={h1:draft.findings.h1,h0:draft.findings.h0};return response(draft);
    });
    const result=await run();const merged=structuredClone(draft!);merged.findings.h0.rationale="Reported pain; the separate alternative hypothesis remains unknown.";
    expect(result.evaluation.modelRepairAudit).toMatchObject({draftSha256:createHash("sha256").update(JSON.stringify(draft!)).digest("hex"),mergedSha256:createHash("sha256").update(JSON.stringify(merged)).digest("hex"),mergedValidation:"passed",patchSha256:expect.stringMatching(/^[a-f0-9]{64}$/)});
    expect(result.evaluation.hypotheses[1].rationale).toBe(draft!.findings.h1.rationale);expect(result.evaluation.modelValidationTrace?.failures).toHaveLength(1);
    expect(transport.usage.mock.calls.map(c=>c[0].data.status)).toEqual(["failed","success"]);
  });
  it("registers every actual string failure beyond the twelve-issue diagnostic display cap",async()=>{
    transport.request.mockImplementation(async r=>{const p=JSON.parse(r.messages[1].content);if(p.mode){expect(p.registeredFields).toHaveLength(14);expect(p.validation).toMatchObject({issueCount:14,issuesTruncated:true});expect(p.validation.issues).toHaveLength(12);return response({action:"replace",replacements:Object.fromEntries(p.registeredFields.map((f:{ref:string},i:number)=>[f.ref,`Unresolved question ${i}; request original observations.`]))});}const value=valid(p);value.unknowns=Array.from({length:14},(_,i)=>`q999 unknown ${i}`);return response(value);});
    const result=await run();expect(result.evaluation.modelRepairAudit?.registeredFields).toHaveLength(14);expect(transport.request).toHaveBeenCalledTimes(2);expect(result.evaluation.unknowns.slice(0,14)).toEqual(Array.from({length:14},(_,i)=>`Unresolved question ${i}; request original observations.`));
  });
  it.each([
    {action:"replace",replacements:{f0:42}},
    {action:"replace",replacements:{f0:{rationale:"changed"}}},
    {action:"replace",replacements:{f0:"Valid",f1:"Unauthorized"}},
    {action:"replace",replacements:{"findings.h0.rationale":"Valid"}},
    {action:"replace",replacements:{f0:"Valid"},findings:{}},
    {action:"replace",replacements:{}},
    {action:"decline"},
  ])("rejects invalid patch envelope or unregistered replacement %# without a third logical request",async patch=>{
    transport.request.mockImplementation(async r=>{const p=JSON.parse(r.messages[1].content);if(p.mode)return response(patch);const v=valid(p);v.findings.h0.rationale="h1";return response(v);});
    const error=await run().catch(e=>e);expect(error.code).toBe("INVALID_MODEL_OUTPUT");expect(error.diagnostics.attempts).toHaveLength(2);expect(error.diagnostics.repairAudit.patchSha256).toMatch(/^[a-f0-9]{64}$/);expect(error.diagnostics.repairAudit.mergedValidation).toBeUndefined();expect(transport.request).toHaveBeenCalledTimes(2);expect(transport.usage.mock.calls.map(c=>c[0].data.status)).toEqual(["failed","failed"]);
  });
  it.each([
    '{"action":"replace","replacements":{"f0":"Valid","f0":"Other"}}',
    '{"action":"replace","replacements":{"f0":"Valid","\\u00660":"Other"}}',
    '{"action":"replace","replacements":{"f0":"Valid","__proto__":{"summary":"injected"}}}',
  ])("rejects duplicate, escaped duplicate or prototype patch keys %#",async raw=>{
    transport.request.mockImplementation(async r=>{const p=JSON.parse(r.messages[1].content);if(p.mode)return {...response(null),choices:[{finish_reason:"stop",message:{content:raw}}]};const v=valid(p);v.findings.h0.rationale="h1";return response(v);});
    await expect(run()).rejects.toMatchObject({code:"INVALID_MODEL_OUTPUT"});expect(transport.request).toHaveBeenCalledTimes(2);expect(transport.usage.mock.calls.map(c=>c[0].data.status)).toEqual(["failed","failed"]);
  });
  it("records a syntactically valid patch with a new scope violation as failed merged validation",async()=>{
    transport.request.mockImplementation(async r=>{const p=JSON.parse(r.messages[1].content);if(p.mode)return response({action:"replace",replacements:{f0:"Private replacement q999"}});const v=valid(p);v.findings.h0.rationale="h1";return response(v);});
    const error=await run().catch(e=>e);expect(error.code).toBe("INVALID_MODEL_OUTPUT");expect(error.diagnostics.repairAudit.mergedValidation).toBe("failed");expect(error.diagnostics.attempts[0].issues[0].narrative.reason).toBe("hypothesis_scope");expect(error.diagnostics.attempts[1].issues[0].narrative.reason).toBe("unknown_reference");expect(JSON.stringify(error.diagnostics)).not.toMatch(/Private replacement|q999/);expect(transport.request).toHaveBeenCalledTimes(2);expect(transport.usage.mock.calls.map(c=>c[0].data.status)).toEqual(["failed","failed"]);
  });
  it.each([null,["Valid",null],["Valid",{step:"Do a thing"}],["Valid",[]],undefined])("does not create or rewrite malformed action containers %#",async actions=>{
    transport.request.mockImplementation(async r=>{const v=valid(JSON.parse(r.messages[1].content));Object.assign(v,{nextActions:actions});v.findings.h0.rationale="h1";return response(v);});
    await expect(run()).rejects.toMatchObject({code:"INVALID_MODEL_OUTPUT"});expect(transport.request).toHaveBeenCalledTimes(1);expect(transport.usage.mock.calls[0][0].data.status).toBe("failed");
  });
  it.each(["status","selectionRefs","missingRationale"])("does not authorize repairs of non-narrative shape %s",async mode=>{
    transport.request.mockImplementation(async r=>{const v=valid(JSON.parse(r.messages[1].content));if(mode==="missingRationale")delete v.findings.h0.rationale;else Object.assign(v.findings.h0,{[mode]:"invalid-private"});v.summary="q999";return response(v);});
    await expect(run()).rejects.toMatchObject({code:"INVALID_MODEL_OUTPUT"});expect(transport.request).toHaveBeenCalledTimes(1);expect(transport.usage.mock.calls[0][0].data.status).toBe("failed");
  });
  it("retains prior safe failures and repair audit when an independent post-check throws",async()=>{
    transport.request.mockImplementation(async r=>{const p=JSON.parse(r.messages[1].content);if(p.mode)return response({action:"replace",replacements:{f0:"Limited interpretation."}});const v=valid(p);v.findings.h0.rationale="h1";return response(v);});
    const spy=vi.spyOn(evaluator,"enforceEvidenceGuardrails").mockImplementationOnce(()=>{throw Error("PRIVATE_POST_CHECK_TEXT");});
    try{
      const error=await run().catch(e=>e);expect(error.code).toBe("EVALUATION_POST_VALIDATION");expect(error.diagnostics.attempts).toHaveLength(1);expect(error.diagnostics.validationTrace).toMatchObject({finalFailure:"post_validation",postValidation:{kind:"invariant"},repairAudit:{mergedValidation:"passed"}});expect(JSON.stringify(error.diagnostics)).not.toContain("PRIVATE_POST_CHECK_TEXT");expect(transport.request).toHaveBeenCalledTimes(2);
    }finally{spy.mockRestore();}
  });
});
