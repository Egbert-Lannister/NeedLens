/** Pure repair registration checks; no model calls or semantic acceptance. */
import { describe,expect,it } from "vitest";
import { z } from "zod";
import { buildRegisteredFieldRepair } from "./model-field-repair";

const schema=z.object({paymentRefs:z.array(z.string()),findings:z.object({h0:z.object({selectionRefs:z.array(z.enum(["h0_sup_0","h0_sup_1"])),rationale:z.string()}).strict()}).strict()}).strict();
const draft={paymentRefs:[],findings:{h0:{selectionRefs:["h0_sup_0","h1_sup_0"],rationale:"Retain exact interpretation"}}};
const build=(slots:Array<{hypothesisRef:string;allowedValues:string[]}>)=>buildRegisteredFieldRepair({schema,options:{fields:["paymentRefs"],findingSelectionSlots:slots},candidate:{value:draft,issues:[{code:"custom",path:["findings","h0","selectionRefs",1],message:"Fixture registered scope failure",params:{}}]},finishReason:"stop",outputCharacters:JSON.stringify(draft).length,trustedRule:()=>"FINDING_SELECTION_SCOPE"});

describe("fixed finding-selection repair registration",()=>{
  it.each([
    [{hypothesisRef:"h0",allowedValues:["h1_sup_0"]}],
    [{hypothesisRef:"h0",allowedValues:["unregistered"]}],
    [{hypothesisRef:"h0",allowedValues:["h0_sup_0","h0_sup_0"]}],
    [{hypothesisRef:"h0",allowedValues:["h0_sup_0"]},{hypothesisRef:"h0",allowedValues:["h0_sup_1"]}],
    [{hypothesisRef:"__proto__",allowedValues:["h0_sup_0"]}],
  ].map(slots=>({slots})))("refuses malformed or cross-hypothesis server registration %#",({slots})=>expect(build(slots)).toBeUndefined());

  it("exposes only the fixed array slot and retains valid selections and all prose",()=>{
    const repair=build([{hypothesisRef:"h0",allowedValues:["h0_sup_0","h0_sup_1"]}])!;
    expect(repair.registeredFields).toEqual([{ref:"f0",field:"findings",kind:"finding_selections",path:["findings","h0","selectionRefs"]}]);
    const result=repair.schema.parse({action:"replace",replacements:{f0:["h0_sup_0","h0_sup_1"]}});
    expect(result).toEqual({...draft,findings:{h0:{...draft.findings.h0,selectionRefs:["h0_sup_0","h0_sup_1"]}}});
    expect(draft.findings.h0.selectionRefs).toEqual(["h0_sup_0","h1_sup_0"]);
    expect(repair.schema.safeParse({action:"replace",replacements:{f0:["h0_sup_1"]}}).success).toBe(false);
    expect(repair.schema.safeParse({action:"replace",replacements:{f0:["h0_sup_0","h1_sup_0"]}}).success).toBe(false);
  });
});
