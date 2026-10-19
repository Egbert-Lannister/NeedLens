/** No-network repair payload contracts; not model quality acceptance. */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
const fixture=vi.hoisted(()=>({request:vi.fn(),usage:vi.fn()}));
vi.mock("@/lib/ai/provider",()=>({getAiClient:async()=>({client:{chat:{completions:{create:fixture.request}}},model:"offline",label:"offline"})}));
vi.mock("@/lib/db",()=>({prisma:{researchUsage:{create:fixture.usage}}}));
import { researchJson, researchNarrativeIssueParams, withResearchUsage } from "./model";
import { inspectNarrative, type NarrativeBindings } from "./v3/evaluation-narrative";
const refs=Array.from({length:14},(_,i)=>`q${i}`);
const bindings:NarrativeBindings={quotes:new Map(refs.map(ref=>[ref,{evidenceId:`original-${ref}`,hypothesisIds:new Set(["h"])}])),hypothesisIds:new Map([["h0","h"]]),hypothesisRefs:new Map([["h","h0"]]),markets:new Map(),gaps:new Map(),gapBindings:new Map()};
const registry={quoteRefs:new Set(refs),hypothesisRefs:new Set(["h0"]),marketRefs:new Set<string>(),gapRefs:new Set<string>()};
const schema=z.object({summary:z.string(),stable:z.string()}).strict();
const draft={summary:refs.join(" / ")+" are unselected.",stable:"Retain original argument and counterevidence."};
const response=(value:unknown)=>({choices:[{finish_reason:"stop",message:{content:JSON.stringify(value)}}],usage:{prompt_tokens:1,completion_tokens:1,total_tokens:2}});
beforeEach(()=>{fixture.request.mockReset();fixture.usage.mockReset().mockResolvedValue({});});
describe("registered-field diagnostic grouping",()=>{
  it("groups every same-field failure beyond the public twelve-issue display cap without expanding permission",async()=>{
    fixture.request.mockImplementation(async r=>{
      const p=JSON.parse(r.messages[1].content);
      if(!p.mode)return response(draft);
      expect(p.validation).toMatchObject({issueCount:14,issuesTruncated:true});expect(p.validation.issues).toHaveLength(12);
      expect(p.fieldContexts).toEqual([{ref:"f0",field:"summary",kind:"summary",path:["summary"],currentValue:draft.summary,issueCount:14,referenceConstraints:[{reason:"citation_scope",scope:{},referenceKind:"q",allowedRefs:[],allowedRefCount:0,allowedRefsTruncated:false,invalidReferences:refs,unregisteredReferencePresent:false}],textConstraints:{type:"string",minLength:1,maxLength:1600,trimBeforeValidation:true,lengthUnit:"UTF-16 code units"},currentTrimmedLength:draft.summary.length}]);
      return response({action:"replace",replacements:{f0:"No observations have been selected; preserve uncertainty."}});
    });
    const result=await withResearchUsage("offline",1,()=>researchJson("owner","offline_repair_context","Use original evidence.",{},schema,{fields:["summary"],registeredOnly:true,candidateValidation:value=>({complete:true,textSlots:[{kind:"summary"}],issues:inspectNarrative((value as typeof draft).summary,["summary"],{permitted:new Set()},bindings).map(d=>({code:z.ZodIssueCode.custom,path:d.path,message:"Server scope",params:researchNarrativeIssueParams(d,registry)}))})}));
    expect(result.data.stable).toBe(draft.stable);expect(fixture.request).toHaveBeenCalledTimes(2);
    expect(JSON.stringify(result.repairAudit)).not.toContain(draft.summary);
  });
});
