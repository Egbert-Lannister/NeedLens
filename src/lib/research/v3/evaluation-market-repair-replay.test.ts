/** Replay only the registered-leaf boundary of R6's real failed draft.
 * Not semantic acceptance, a new model run, or permission to reuse old fidelity.
 * All non-market-refs values are pinned exactly to the saved draft here; the
 * production evaluateResearch full-schema path is covered separately.
 */
import { existsSync, readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { z, type ZodTypeAny } from "zod";
import { buildRegisteredFieldRepair, type RepairReferenceDiagnostic } from "../model-field-repair";

const folder=resolve("prisma/backups/verification/bench-v07/current-production-20261004-r6/sparse-engine3/2026-10-04T15-27-36-725Z-7da77901/calls");
const available=existsSync(resolve(folder,"000001.response.raw.json"));
const sha=(value:unknown)=>createHash("sha256").update(JSON.stringify(value)).digest("hex");
type Draft=Record<string,unknown>&{findings:Record<string,{selectionRefs:string[]}>;markets:Array<{marketRef:string;refs:string[];summary:string}>};
function prepare(){
  const raw=JSON.parse(readFileSync(resolve(folder,"000001.response.raw.json"),"utf8"));
  const request=JSON.parse(readFileSync(resolve(folder,"000001.request.json"),"utf8"));
  const context=JSON.parse(request.messages[1].content) as {allowedRefsByMarket:Record<string,string[]>;findingGroups:Record<string,{selections:Array<{ref:string;quoteRef:string}>}>};
  expect(createHash("sha256").update(raw.choices[0].message.content).digest("hex")).toBe("d535add6ee772a06ed34bf4588b353b4fa95744cf7c63d51e73233298f010d13");
  const draft=JSON.parse(raw.choices[0].message.content) as Draft;
  const selected=new Set(Object.entries(draft.findings).flatMap(([h,f])=>f.selectionRefs.map(ref=>{
    const found=context.findingGroups[h].selections.find(s=>s.ref===ref);if(!found)throw Error("Saved selector identity is not registered");return found.quoteRef;
  })));
  const diagnostics=new WeakMap<object,RepairReferenceDiagnostic>();
  const marketSchema=z.object({marketRef:z.string(),summary:z.string(),refs:z.array(z.string())}).strict();
  const shape:Record<string,ZodTypeAny>=Object.fromEntries(Object.keys(draft).map(key=>[key,key==="markets"?z.array(marketSchema):z.unknown().refine(v=>sha(v)===sha(draft[key]),"Non-target saved field must remain exact")]));
  const schema=z.object(shape).strict().superRefine((value,ctx)=>{
    const markets=value.markets as Draft["markets"];
    if(markets.length!==draft.markets.length||markets.some((m,i)=>m.marketRef!==draft.markets[i].marketRef||m.summary!==draft.markets[i].summary))ctx.addIssue({code:"custom",path:["markets"],message:"Saved market identities/order/text remain exact"});
    markets.forEach((market,index)=>market.refs.forEach((reference,j)=>{
      if(!context.allowedRefsByMarket[market.marketRef]?.includes(reference)){ctx.addIssue({code:"custom",path:["markets",index,"refs",j],message:"Out of market scope"});return;}
      if(selected.has(reference))return;
      const params={},allowedRefs=context.allowedRefsByMarket[market.marketRef].filter(q=>selected.has(q));
      diagnostics.set(params,{rule:"MARKET_SELECTED",scope:{marketRef:market.marketRef},referenceKind:"q",reference,allowedRefs,allowedRefCount:allowedRefs.length,allowedRefsTruncated:false});
      ctx.addIssue({code:"custom",path:["markets",index,"refs",j],message:"Saved selected-binding failure",params});
    }));
  });
  const parsed=schema.safeParse(draft);expect(parsed.success).toBe(false);
  const issues=parsed.success?[]:parsed.error.issues;
  expect(issues.map(i=>i.path)).toEqual([["markets",1,"refs",1],["markets",1,"refs",6]]);
  const repair=buildRegisteredFieldRepair({schema,options:{fields:["paymentRefs"],marketReferenceSlots:Object.entries(context.allowedRefsByMarket).map(([marketRef,allowedValues])=>({marketRef,allowedValues})),candidateValidation:()=>({complete:true,issues:[]})},candidate:{value:draft,issues},finishReason:"stop",outputCharacters:raw.choices[0].message.content.length,trustedRule:p=>p?diagnostics.get(p)?.rule:undefined,referenceDiagnostic:p=>p?diagnostics.get(p):undefined})!;
  return {draft,repair,issues,diagnostics};
}
describe.skipIf(!available)("R6 saved failure: narrow field-repair boundary only, no semantic acceptance",()=>{
  it("registers only markets[1].refs and retains every other field byte-for-value",()=>{
    const {draft,repair}=prepare();
    expect(repair.registeredFields).toEqual([{ref:"f0",field:"markets",kind:"market_references",path:["markets",1,"refs"]}]);
    expect(repair.fieldContexts[0].referenceConstraints[0]).toMatchObject({invalidReferences:["q7","q33"],allowedRefs:["q3","q4","q6","q8","q10","q16","q18","q20","q21","q26","q35","q39","q52","q54"]});
    const replacement=draft.markets[1].refs.filter((_,index)=>index!==1&&index!==6);
    const merged=repair.schema.parse({action:"replace",replacements:{f0:replacement}});
    const expected=structuredClone(draft);expected.markets[1].refs=replacement;
    expect(sha(merged)).toBe(sha(expected));
    expect(repair.audit.mergedValidation).toBe("passed");
    // This explicit test patch is never written to the original run or DB.
    expect(draft.markets[1].refs[1]).toBe("q7");expect(draft.markets[1].refs[6]).toBe("q33");
  });
  it("refuses unchanged invalid raw output, whole-document regeneration, and deleting all market evidence",()=>{
    const {draft,repair}=prepare();
    expect(repair.schema.safeParse({action:"replace",replacements:{f0:draft.markets[1].refs}}).success).toBe(false);
    expect(repair.schema.safeParse(draft).success).toBe(false);
    expect(repair.schema.safeParse({action:"replace",replacements:{f0:[]}}).success).toBe(false);
  });
});
