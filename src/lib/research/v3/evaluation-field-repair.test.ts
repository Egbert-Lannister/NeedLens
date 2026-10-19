/** Protocol fixtures, not evidence that a live model repairs meaning correctly. */
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { EvidenceRecord, ResearchPlan } from "../types";
import type { ResearchClaim } from "./types";

const transport=vi.hoisted(()=>({request:vi.fn(),usage:vi.fn()}));
vi.mock("@/lib/ai/provider",()=>({getAiClient:async()=>({client:{chat:{completions:{create:transport.request}}},model:"fixture",label:"fixture"})}));
vi.mock("@/lib/db",()=>({prisma:{researchUsage:{create:transport.usage}}}));
import { withResearchUsage } from "../model";
import { evaluateResearch } from "./evaluation";
import { fixtureReviewedClaims } from "./semantic-review.fixtures";
import { fixtureLegacyContext, fixtureSelectionWire } from "./evaluation-selection.fixtures";

const plan:ResearchPlan={objective:"Understand trial workflow",targetUsers:"Developers",markets:[{language:"en",priority:1}],hypotheses:[{id:"h",question:"Actual workflow pain",importance:"core",requiresDirectFeedback:false}],sourceIds:["github"],tasks:[],assumptions:[]};
const originals:EvidenceRecord[]=["A developer reports a repeated failure.","A vendor describes future pricing."].map((text,i)=>({id:`source-${i}`,sourceId:"github",url:`https://example.invalid/${i}`,text,kind:"discussion",retrievedAt:"2026-10-03",language:"en",method:"fixture",completeness:"full",independentKey:`upstream-${i}`,contentHash:`hash-${i}`,hypothesisIds:["h"]}));
const claims:ResearchClaim[]=originals.map((e,i)=>({hypothesisId:"h",language:"en",semanticKey:`claim-${i}`,statement:e.text,stance:i?"context":"support",citations:[{evidenceId:e.id,quote:e.text}],evidenceIds:[e.id],independentKeys:[e.independentKey],limitations:[],relation:"new"}));
type Context={activeHypothesisRefs:string[];allowedRoleRefsByHypothesis:Record<string,{support:string[];oppose:string[];context:string[]}>;goal:{markets:Array<{ref:string}>}};
type PatchPayload={mode:string;originalInput:Context;draft:ReturnType<typeof valid>;registeredFields:Array<{ref:string;field:string}>};
const goodAction="h0 / m0: User recruits 5 developers; observes one task and records failures. Suggested condition awaiting confirmation: 3/5 repeated failures. Distinguish observed behavior from self-report.";
function valid(c:Context){
  const finding=fixtureLegacyContext(c).allowedRoleRefsByHypothesis.h0;
  return fixtureSelectionWire({findings:[{hypothesisRef:"h0",status:"supported",supportRefs:finding.support,opposeRefs:[],contextRefs:finding.context,rationale:"A reported workflow problem; pricing description is background only.",gaps:[]}],sufficiency:"partial",opportunity:"uncertain",summary:"Payment and broad demand remain unverified.",markets:[{marketRef:"m0",summary:"English material only; region unknown.",refs:[...finding.support,...finding.context]}],conflicts:[],unknowns:Array.from({length:32},(_,i)=>`${i}: ${"Preserve this unverified context and its limitation. ".repeat(5)}`),nextActions:[goodAction],needsUserEvidence:true,needsPublicEvidence:false,gapUpdates:[],paymentRefs:[] as string[],oppositionDismissals:[]},c);
}
const response=(value:unknown)=>({choices:[{finish_reason:"stop",message:{content:JSON.stringify(value)}}],usage:{prompt_tokens:100,completion_tokens:100,total_tokens:200}});
const run=()=>withResearchUsage("fixture-run",1,()=>evaluateResearch({userId:"fixture",plan,evidence:originals,claims:fixtureReviewedClaims({plan,evidence:originals,claims})}));
const patch=(p:PatchPayload,value:unknown)=>({action:"replace",replacements:{[p.registeredFields[0].ref]:value}});
beforeEach(()=>{transport.request.mockReset();transport.usage.mockReset().mockResolvedValue({});});

describe("evaluation registered-field repair",()=>{
  it("keeps a long valid draft and factual selections while the model repairs only payment references",async()=>{
    let first:ReturnType<typeof valid>|undefined;
    transport.request.mockImplementation(async(request:{messages:Array<{content:string}>})=>{
      const p=fixtureLegacyContext(JSON.parse(request.messages[1].content));
      if(p.mode==="registered_field_repair"){
        expect(p.draft).toEqual(first);expect(JSON.stringify(p.draft).length).toBeGreaterThan(6000);
        expect(p.registeredFields).toEqual([{ref:"f0",field:"paymentRefs"}]);
        return response(patch(p,[]));
      }
      first=valid(p);first.paymentRefs=p.allowedRoleRefsByHypothesis.h0.context;return response(first);
    });
    const result=await run();expect(transport.request).toHaveBeenCalledTimes(2);
    // Existing Zod trim still applies after merging; the model did not rewrite them.
    expect(result.evaluation.unknowns.slice(0,32)).toEqual(first!.unknowns.map(s=>s.trim()));
    expect(result.evaluation.nextActions[0]).toContain("Suggested condition awaiting confirmation");
    expect(result.evaluation.hypotheses[0].supportingEvidenceIds).toEqual([originals[0].id]);
    expect(result.evaluation.unknowns.some(s=>s.includes("actual payment remains unknown"))).toBe(true);
    expect(transport.usage.mock.calls.map(c=>c[0].data.status)).toEqual(["failed","success"]);
    expect(result.evaluation.modelRepairAudit).toMatchObject({mode:"registered_fields",draftSha256:expect.stringMatching(/^[a-f0-9]{64}$/),registeredFields:[{ref:"f0",field:"paymentRefs"}]});
  });

  it("does not turn decline into an extra full-document generation",async()=>{
    transport.request.mockImplementation(async(request:{messages:Array<{content:string}>})=>{
      const p=fixtureLegacyContext(JSON.parse(request.messages[1].content));if(p.mode==="registered_field_repair")return response({action:"decline"});
      const value=valid(p);value.paymentRefs=p.allowedRoleRefsByHypothesis.h0.context;return response(value);
    });
    await expect(run()).rejects.toMatchObject({code:"INVALID_MODEL_OUTPUT"});expect(transport.request).toHaveBeenCalledTimes(2);
    expect(transport.usage.mock.calls.map(c=>c[0].data.status)).toEqual(["failed","failed"]);
  });

  it("rejects a patch that tries to remove a previously legal payment selection",async()=>{
    transport.request.mockImplementation(async(request:{messages:Array<{content:string}>})=>{
      const p=fixtureLegacyContext(JSON.parse(request.messages[1].content));if(p.mode==="registered_field_repair")return response(patch(p,[]));
      const value=valid(p);value.paymentRefs=[...p.allowedRoleRefsByHypothesis.h0.support,...p.allowedRoleRefsByHypothesis.h0.context];return response(value);
    });
    await expect(run()).rejects.toMatchObject({code:"INVALID_MODEL_OUTPUT"});expect(transport.request).toHaveBeenCalledTimes(2);
  });

  it.each(["delete","rewrite_valid","change_summary"])("rejects %s instead of changing previously valid actions or another field",async action=>{
    transport.request.mockImplementation(async(request:{messages:Array<{content:string}>})=>{
      const p=fixtureLegacyContext(JSON.parse(request.messages[1].content));
      if(p.mode==="registered_field_repair")return response(action==="change_summary"?{...patch(p,[goodAction,goodAction]),summary:"An unauthorized new verdict"}:patch(p,action==="delete"?[]:["Changed valid action",goodAction]));
      const value=valid(p);value.nextActions=[goodAction,"Long action ".repeat(60)];return response(value);
    });
    await expect(run()).rejects.toMatchObject({code:"INVALID_MODEL_OUTPUT"});expect(transport.request).toHaveBeenCalledTimes(2);
  });

  it("preserves order and required fixture fields when only the invalid action element is replaced",async()=>{
    transport.request.mockImplementation(async(request:{messages:Array<{content:string}>})=>{
      const p=fixtureLegacyContext(JSON.parse(request.messages[1].content));
      if(p.mode==="registered_field_repair"){
        expect(p.fieldContexts[0]).toMatchObject({ref:"f0",path:["nextActions",1],textConstraints:{type:"string",minLength:1,maxLength:480,trimBeforeValidation:true,lengthUnit:"UTF-16 code units"},currentTrimmedLength:("Long action ".repeat(60)).trim().length});
        expect(p.fieldContextInstruction).toContain("aim for at most 80%");
        expect(p.fieldContextInstruction).toContain("do not merely shorten it slightly or cut off a suffix");
        expect(p.fieldContextInstruction).toContain("self-report versus measured behavior");
        return response(patch(p,"h0 / m0: User records the next real task; measure failures; suggested condition awaiting confirmation: repeated failures. Self-report is recorded separately."));
      }
      const value=valid(p);value.nextActions=[goodAction,"Long action ".repeat(60)];return response(value);
    });
    const result=await run();expect(transport.request).toHaveBeenCalledTimes(2);expect(result.evaluation.nextActions).toHaveLength(2);
    expect(result.evaluation.nextActions[0]).toContain("3/5 repeated failures");expect(result.evaluation.nextActions[1]).toContain("Self-report is recorded separately");
  });

  it.each([
    {name:"480 UTF-16 units",text:"界".repeat(480),accepted:true},
    {name:"480 units after trim",text:"  "+"界".repeat(480)+"  ",accepted:true},
    {name:"481 units",text:"界".repeat(481),accepted:false},
    {name:"240 supplementary characters / 480 units",text:"😀".repeat(240),accepted:true},
    {name:"241 supplementary characters / 482 units",text:"😀".repeat(241),accepted:false},
    {name:"empty after trim",text:"   ",accepted:false},
  ])("keeps the exact string boundary for $name without truncation or a third call",async({text,accepted})=>{
    transport.request.mockImplementation(async(request:{messages:Array<{content:string}>})=>{
      const p=fixtureLegacyContext(JSON.parse(request.messages[1].content));
      if(p.mode==="registered_field_repair")return response(patch(p,text));
      const value=valid(p);value.nextActions=[goodAction,"Long action ".repeat(60)];return response(value);
    });
    const operation=run();
    if(accepted){const result=await operation;expect(result.evaluation.nextActions[1]).toBe(text.trim());}
    else await expect(operation).rejects.toMatchObject({code:"INVALID_MODEL_OUTPUT"});
    expect(transport.request).toHaveBeenCalledTimes(2);
    expect(transport.usage.mock.calls.map(c=>c[0].data.status)).toEqual(["failed",accepted?"success":"failed"]);
  });

  it("finds payment and narrative errors together, and rejects an incomplete patch without a third generation",async()=>{
    transport.request.mockImplementation(async(request:{messages:Array<{content:string}>})=>{
      const p=fixtureLegacyContext(JSON.parse(request.messages[1].content));if(p.mode==="registered_field_repair")return response(patch(p,[]));
      const value=valid(p);value.summary="Unsupported narrative reference q999";value.paymentRefs=p.allowedRoleRefsByHypothesis.h0.context;return response(value);
    });
    const error=await run().catch(e=>e);expect(error.code).toBe("INVALID_MODEL_OUTPUT");expect(transport.request).toHaveBeenCalledTimes(2);
    expect(error.diagnostics.attempts[0].issues.some((i:{narrative?:unknown})=>i.narrative)).toBe(true);
    expect(error.diagnostics.repairAudit.registeredFields.map((f:{field:string})=>f.field)).toEqual(["paymentRefs","summary"]);
    expect(transport.usage.mock.calls.map(c=>c[0].data.status)).toEqual(["failed","failed"]);
  });

  it("repairs two actually invalid fields atomically while preserving the previously valid action",async()=>{
    transport.request.mockImplementation(async(request:{messages:Array<{content:string}>})=>{
      const p=fixtureLegacyContext(JSON.parse(request.messages[1].content));
      if(p.mode==="registered_field_repair"){
        expect(new Set(p.registeredFields.map((r:{field:string})=>r.field))).toEqual(new Set(["paymentRefs","nextActions"]));
        return response({action:"replace",replacements:Object.fromEntries(p.registeredFields.map((r:{ref:string;field:string})=>[r.ref,r.field==="paymentRefs"?[]:"User observes a real task; proposed threshold remains unconfirmed."]))});
      }
      const value=valid(p);value.paymentRefs=p.allowedRoleRefsByHypothesis.h0.context;value.nextActions=[goodAction,"Long ".repeat(100)];return response(value);
    });
    const result=await run();expect(transport.request).toHaveBeenCalledTimes(2);expect(result.evaluation.nextActions).toHaveLength(2);
    expect(result.evaluation.modelRepairAudit?.registeredFields).toHaveLength(2);
  });

  it.each(["q999",42])("does not locally repair an unregistered or nonstring payment ref %s",async ref=>{
    transport.request.mockImplementation(async(request:{messages:Array<{content:string}>})=>{
      const p=fixtureLegacyContext(JSON.parse(request.messages[1].content)),value=valid(p.originalInput||p);
      expect(p.mode).toBeUndefined();if(transport.request.mock.calls.length===1)value.paymentRefs=[ref] as string[];
      return response(value);
    });
    await expect(run()).rejects.toMatchObject({code:"INVALID_MODEL_OUTPUT"});expect(transport.request).toHaveBeenCalledTimes(1);
  });

  it("uses the full failure set even when the thirteenth issue is outside the allowed field",async()=>{
    transport.request.mockImplementation(async(request:{messages:Array<{content:string}>})=>{
      const p=fixtureLegacyContext(JSON.parse(request.messages[1].content)),value=valid(p.originalInput||p);expect(p.mode).toBeUndefined();
      if(transport.request.mock.calls.length===1){value.nextActions=Array.from({length:13},()=>"Long ".repeat(100));value.paymentRefs=["q999"];}
      return response(value);
    });
    await expect(run()).rejects.toMatchObject({code:"INVALID_MODEL_OUTPUT"});expect(transport.request).toHaveBeenCalledTimes(1);
  });

  it("does not reopen a locally repaired draft when an answered gap has no factual references",async()=>{
    transport.request.mockImplementation(async(request:{messages:Array<{content:string}>})=>{
      const p=fixtureLegacyContext(JSON.parse(request.messages[1].content));if(p.mode==="registered_field_repair")return response(patch(p,[]));
      const value=valid(p);value.paymentRefs=p.allowedRoleRefsByHypothesis.h0.context;
      Object.assign(value,{gapUpdates:[{gapRef:p.gaps[0].ref,status:"answered",refs:[]}]});return response(value);
    });
    await expect(run()).rejects.toMatchObject({code:"INVALID_MODEL_OUTPUT"});expect(transport.request).toHaveBeenCalledTimes(1);
    expect(transport.usage.mock.calls.map(c=>c[0].data.status)).toEqual(["failed"]);
  });
});
