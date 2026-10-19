/** Offline structural/retry tests, not a semantic or real-market verdict. */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { buildRegisteredFieldRepair, type RepairReferenceDiagnostic } from "./model-field-repair";

const transport=vi.hoisted(()=>({request:vi.fn(),usage:vi.fn()}));
vi.mock("@/lib/ai/provider",()=>({getAiClient:async()=>({client:{chat:{completions:{create:transport.request}}},model:"offline",label:"offline"})}));
vi.mock("@/lib/db",()=>({prisma:{researchUsage:{create:transport.usage}}}));
import { researchBindingIssueParams, researchJson, withResearchUsage } from "./model";

const registry={hypothesisRefs:new Set(["h0"]),marketRefs:new Set(["m0","m1"]),gapRefs:new Set<string>(),quoteRefs:new Set(["q0","q1","q2","q3","q4"])};
const schema=z.object({paymentRefs:z.array(z.string()),summary:z.string(),markets:z.array(z.object({marketRef:z.enum(["m0","m1"]),summary:z.string(),refs:z.array(z.string())}).strict())}).strict();
const draft={paymentRefs:[],summary:"Fixed overall judgement",markets:[{marketRef:"m1" as const,summary:"Fixed Chinese counterevidence",refs:["q3"]},{marketRef:"m0" as const,summary:"Fixed English uncertainty",refs:["q0","q2","q1","q4"]}]};
const registrations=[{marketRef:"m0",allowedValues:["q0","q1","q2","q4"]},{marketRef:"m1",allowedValues:["q3"]}];
const issue=(index:number)=>({code:"custom" as const,path:["markets",1,"refs",index],message:"Server selected binding",params:{index}});
function build(override?:Partial<Parameters<typeof buildRegisteredFieldRepair>[0]>){
  return buildRegisteredFieldRepair({schema,options:{fields:["paymentRefs"],marketReferenceSlots:registrations},candidate:{value:draft,issues:[issue(1),issue(3)]},finishReason:"stop",outputCharacters:JSON.stringify(draft).length,trustedRule:()=>"MARKET_SELECTED",referenceDiagnostic:params=>({rule:"MARKET_SELECTED",scope:{marketRef:"m0"},referenceKind:"q",reference:draft.markets[1].refs[params!.index as number],allowedRefs:["q0","q1"],allowedRefCount:2,allowedRefsTruncated:false}),...override});
}
const response=(value:unknown)=>({choices:[{finish_reason:"stop",message:{content:JSON.stringify(value)}}],usage:{prompt_tokens:1,completion_tokens:1,total_tokens:2}});
beforeEach(()=>{transport.request.mockReset();transport.usage.mockReset().mockResolvedValue({});});

describe("server-owned market-reference repair",()=>{
  it("binds reordered market identity and only replaces its refs leaf",()=>{
    const repair=build()!;
    expect(repair.registeredFields).toEqual([{ref:"f0",field:"markets",kind:"market_references",path:["markets",1,"refs"]}]);
    expect(repair.fieldContexts[0]).toMatchObject({currentValue:draft.markets[1].refs,issueCount:2,referenceConstraints:[{scope:{marketRef:"m0"},invalidReferences:["q2","q4"]}]});
    const result=repair.schema.parse({action:"replace",replacements:{f0:["q0","q1"]}});
    expect(result).toEqual({...draft,markets:[draft.markets[0],{...draft.markets[1],refs:["q0","q1"]}]});
    expect(draft.markets[1].refs).toEqual(["q0","q2","q1","q4"]);
  });
  it.each([["q0"],["q1","q0"],["q0","q3","q1"],["q0","q2","q1"],["q0","q1","q1"]])("rejects missing, reordered, foreign, unselected or duplicated valid references %j",(...refs)=>{
    expect(build()!.schema.safeParse({action:"replace",replacements:{f0:refs}}).success).toBe(false);
  });
  it("never unions conflicting trusted permissions",()=>{
    const repair=build({referenceDiagnostic:params=>({rule:"MARKET_SELECTED",scope:{marketRef:"m0"},referenceKind:"q",reference:draft.markets[1].refs[params!.index as number],allowedRefs:params!.index===1?["q0","q1"]:["q1"],allowedRefCount:params!.index===1?2:1,allowedRefsTruncated:false})})!;
    expect(repair.schema.safeParse({action:"replace",replacements:{f0:["q0","q1"]}}).success).toBe(false);
  });
  it.each([
    {rule:"MARKET_SCOPE"}, {scope:{marketRef:"m1"}}, {allowedRefsTruncated:true}, {allowedRefCount:3}, {reference:"q3"}, {allowedRefs:["q0","q3"]}, {allowedRefs:["q0","q2"]}, {referenceKind:"selection"},
  ])("refuses incomplete or mismatched diagnostic authority %j",changes=>{
    const diagnostic:RepairReferenceDiagnostic={rule:"MARKET_SELECTED",scope:{marketRef:"m0"},referenceKind:"q",reference:"q2",allowedRefs:["q0","q1"],allowedRefCount:2,allowedRefsTruncated:false};
    expect(build({referenceDiagnostic:()=>({...diagnostic,...changes})})).toBeUndefined();
  });
  it("rejects duplicate market identities, unregistered issues and scope widening",()=>{
    expect(build({options:{fields:["paymentRefs"]}})).toBeUndefined();
    expect(build({candidate:{value:{...draft,markets:[draft.markets[1],draft.markets[1]]},issues:[issue(1)]}})).toBeUndefined();
    expect(build({candidate:{value:draft,issues:[issue(1),{code:"custom",path:["summary"],message:"Unregistered semantic failure"}]}})).toBeUndefined();
    expect(build({options:{fields:["paymentRefs"],marketReferenceSlots:[...registrations,registrations[0]]}})).toBeUndefined();
  });
  it("cannot edit summary, market identity or unrelated fields and still validates the entire merged candidate",()=>{
    const repair=build({validate:()=>({success:false,error:new z.ZodError([{code:"custom",path:["summary"],message:"Retained argument is no longer justified"}])})})!;
    expect(repair.schema.safeParse({action:"replace",replacements:{f0:["q0","q1"]}}).success).toBe(false);
    expect(build()!.schema.safeParse({action:"replace",replacements:{f0:{marketRef:"m0",refs:["q0","q1"],summary:"Rewrite"}}}).success).toBe(false);
    expect(build()!.schema.safeParse({action:"replace",replacements:{f0:["q0","q1"],f1:"Rewrite"}}).success).toBe(false);
  });
  it("explicitly pairs only the verified same-market existing summary, without manufacturing a text error",()=>{
    const repair=build({options:{fields:["paymentRefs"],marketReferenceSlots:registrations.map(r=>({...r,repairDependentSummary:true})),candidateValidation:()=>({complete:true,issues:[]})},candidate:{value:draft,issues:[issue(1),issue(3)],repairSafe:true,textSlots:[{kind:"market_summary",index:0},{kind:"market_summary",index:1}]}})!;
    expect(repair.registeredFields).toEqual([{ref:"f0",field:"markets",kind:"market_summary",path:["markets",1,"summary"]},{ref:"f1",field:"markets",kind:"market_references",path:["markets",1,"refs"]}]);
    expect(repair.fieldContexts[0]).toMatchObject({issueCount:0,textConstraints:{maxLength:900}});
    expect(repair.audit.marketDependencies).toEqual([{marketRef:"m0",summaryRef:"f0",referencesRef:"f1"}]);
    expect("marketRepairGroups" in repair&&repair.marketRepairGroups).toEqual([{marketRef:"m0",summaryRef:"f0",referencesRef:"f1",allowedRefs:["q0","q1"]}]);
    const result=repair.schema.parse({action:"replace",replacements:{f0:"English uncertainty; reassessed on retained support and counterevidence.",f1:["q0","q1"]}});
    expect(result.markets[0]).toEqual(draft.markets[0]);expect(result.summary).toBe(draft.summary);
    for(const replacements of [{f0:"Unknown",f1:[]},{f0:"Unknown",f1:["q0","q3","q1"]},{f0:"x".repeat(901),f1:["q0","q1"]},{f0:"Unknown",f1:["q0","q1"],f2:"Other market"}])
      expect(repair.schema.safeParse({action:"replace",replacements}).success).toBe(false);
  });
  it.each(["no_validator","incomplete","no_existing_slot","wrong_index"] as const)("refuses dependent-summary registration without complete server authority: %s",kind=>{
    expect(build({options:{fields:["paymentRefs"],marketReferenceSlots:registrations.map(r=>({...r,repairDependentSummary:true})),...(kind!=="no_validator"?{candidateValidation:()=>({complete:true,issues:[]})}:{})},candidate:{value:draft,issues:[issue(1),issue(3)],repairSafe:kind!=="incomplete",textSlots:kind==="no_existing_slot"?[]:[{kind:"market_summary",index:kind==="wrong_index"?0:1}]}})).toBeUndefined();
  });
  it.each([false,true])("real JSON boundary trusts only registered diagnostic objects, forged=%s",async forged=>{
    const bound=schema.superRefine((value,ctx)=>value.markets.forEach((market,index)=>market.refs.forEach((reference,j)=>{
      const allowedRefs=market.marketRef==="m0"?["q0","q1"]:["q3"];
      if(!allowedRefs.includes(reference))ctx.addIssue({code:z.ZodIssueCode.custom,path:["markets",index,"refs",j],message:"Binding issue",params:forged?{rule:"MARKET_SELECTED",scope:{marketRef:market.marketRef},reference,allowedRefs}:researchBindingIssueParams({rule:"MARKET_SELECTED",scope:{marketRef:market.marketRef},reference,allowedRefs},registry)});
    })));
    transport.request.mockImplementation(async request=>{
      const payload=JSON.parse(request.messages[1].content);
      if(!payload.mode)return response(draft);
      expect(payload.marketReferenceSlots).toContain("INTERSECTION");
      return response({action:"replace",replacements:{f0:["q0","q1"]}});
    });
    const result=await withResearchUsage("offline",1,()=>researchJson("owner","offline_market","Use only original evidence.",{},bound,{fields:["paymentRefs"],marketReferenceSlots:registrations,registeredOnly:true,candidateValidation:()=>({complete:true,issues:[]})})).catch(e=>e);
    expect(transport.request).toHaveBeenCalledTimes(forged?1:2);
    if(forged)expect(result.code).toBe("INVALID_MODEL_OUTPUT");
    else{expect(result.data.markets[1].refs).toEqual(["q0","q1"]);expect(result.validationTrace.repairPolicy).toBe("registered-string-leaves-and-reference-arrays-v3");expect(result.repairAudit.mergedValidation).toBe("passed");}
  });
});
