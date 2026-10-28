/** Frozen R7 bytes + synthetic transport. These checks are not model acceptance. */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
const transport=vi.hoisted(()=>({call:vi.fn(),usage:vi.fn()}));
vi.mock("@/lib/ai/provider",()=>({getAiClient:async()=>({client:{chat:{completions:{create:transport.call}}},model:"synthetic-offline",label:"synthetic-offline"})}));
vi.mock("@/lib/db",()=>({prisma:{researchUsage:{create:transport.usage}}}));
import { researchJson } from "../model";
import { buildRegisteredFieldRepair } from "../model-field-repair";
import { boundQualificationDraftContract, QUALIFICATION_CHOICE_DRAFT_INSTRUCTION } from "./bound-qualification-draft";
import { materializeQualifications, qualificationRegistry, qualificationRefsForChoices } from "./bound-statement-qualifications";
import type { BoundSelection } from "./bound-evaluation-types";

const pins={
  "000012.request.json":"fe35951bd251d242ce5d8fda143cc42fd8bee22f2a0fb3bf2d964bd86741d979",
  "000012.response.raw.json":"89c23095e0a1e24fb6c1b8509e615cf321a374a1c795f9a61478cf639880789a",
  "000013.request.json":"cf00caa8c4802bab9f6926254c348cb3c6c77f1148d87d0ef58eaccbd5085906",
  "000013.response.raw.json":"caf0ed88d0d879d2b8204d846919d7083ca81b75047ed90c3f4aca6af252b2c5",
};
const fixture=JSON.parse(readFileSync(new URL("./fixtures/r7-qualification-draft.json",import.meta.url),"utf8")) as {files:Array<{name:string;base64:string;sha256:string}>};
function original(name:keyof typeof pins){
  const entry=fixture.files.find(f=>f.name===name);
  if(!entry)throw Error("R7_ORIGINAL_FIXTURE_MISSING");
  const bytes=Buffer.from(entry.base64,"base64");
  expect(createHash("sha256").update(bytes).digest("hex")).toBe(pins[name]);
  expect(entry.sha256).toBe(pins[name]);
  return JSON.parse(bytes.toString("utf8"));
}
const initial=original("000012.request.json"),repairRequest=original("000013.request.json");
const oldInput=JSON.parse(initial.messages[1].content) as {selections:BoundSelection[];qualificationRegistry:ReturnType<typeof qualificationRegistry>};
const firstRaw=original("000012.response.raw.json"),secondRaw=original("000013.response.raw.json");
const first=JSON.parse(firstRaw.choices[0].message.content) as {statements:Array<{kind:"fact";role:"context";text:string;selectionRefs:string[];qualificationRefs:string[]}>};
const contract=()=>boundQualificationDraftContract(oldInput.selections);
const syntheticDraft=()=>({statements:first.statements.map(({qualificationRefs,...s})=>{
  void qualificationRefs;
  return {...s,selectionRefs:[...s.selectionRefs],optionalQualifications:[{selectionRef:s.selectionRefs[0],code:"quote_lacks_target_observation"}]};
})});
const brokenDraft=()=>{const draft=syntheticDraft();draft.statements[1].optionalQualifications[0].code="l-35cd1d8f1a2b0a98c9f2";return draft;};
function build(value:unknown){
  const c=contract(),parsed=c.schema.safeParse(value),extra=c.fieldRepair.candidateValidation!(value);
  return buildRegisteredFieldRepair({schema:c.schema,options:c.fieldRepair,candidate:{value,issues:[...(parsed.success?[]:parsed.error.issues),...extra.issues],repairSafe:extra.complete},
    finishReason:"stop",outputCharacters:JSON.stringify(value).length,trustedRule:()=>undefined,validate:v=>c.schema.safeParse(v)});
}
const response=(value:unknown,finish_reason="stop")=>({choices:[{finish_reason,message:{content:JSON.stringify(value)}}],usage:{prompt_tokens:1,completion_tokens:1,total_tokens:2}});
beforeEach(()=>{transport.call.mockReset();transport.usage.mockReset();});

describe("versioned bound qualification choices",()=>{
  it("retains complete byte-pinned originals, the bad splice, and the unchanged 48-entry registry",()=>{
    const request=JSON.parse(repairRequest.messages[1].content),registry=qualificationRegistry(oldInput.selections);
    expect(JSON.stringify(request.originalInput)).toBe(initial.messages[1].content);
    expect(request.invalidOutput).toBe(firstRaw.choices[0].message.content);
    expect(registry).toEqual(oldInput.qualificationRegistry);expect(registry).toHaveLength(48);
    expect(new Set(registry.map(q=>q.ref)).size).toBe(48);
    expect(first.statements[1].qualificationRefs).toEqual(["l-35cd1d8f50??"]);
    const second=JSON.parse(secondRaw.choices[0].message.content);
    const bad="l-35cd1d8f1a2b0a98c9f2";
    expect(registry[4].ref.slice(0,10)+registry[3].ref.slice(-12)).toBe(bad);
    expect(second.statements[2].qualificationRefs[0]).toBe(bad);
    expect(second.statements[3].qualificationRefs[0]).toBe(bad);
    const originalEnum=z.enum(registry.map(q=>q.ref) as [string,...string[]]);
    expect(originalEnum.safeParse(first.statements[1].qualificationRefs[0]).success).toBe(false);
    expect(originalEnum.safeParse(bad).success).toBe(false);
    expect(contract().schema.safeParse(first).success).toBe(false);
    expect(contract().schema.safeParse(second).success).toBe(false);
  });
  it("offers only semantic optional choices, preserves original R7 text, and maps exact canonical records",()=>{
    const c=contract(),draft=syntheticDraft(),mapped=c.canonicalize(c.schema.parse(draft));
    expect(c.payload.qualificationDraftPolicy).toBe("bound-qualification-choice-v1");
    expect(c.payload.optionalQualificationCatalog).toHaveLength(24);
    expect(JSON.stringify(c.payload)).not.toMatch(/"l-[a-f0-9]+"/);
    expect(c.payload.optionalQualificationCatalog.every(q=>q.code.startsWith("quote_lacks_"))).toBe(true);
    expect(mapped.statements.map(s=>s.text)).toEqual(first.statements.map(s=>s.text));
    expect(mapped.qualificationMapping[1]).toEqual({statementIndex:1,choiceIndex:0,selectionRef:"b51",code:"quote_lacks_target_observation",qualificationRef:"l-ea829fb33951699cc35f"});
    const bindings=oldInput.selections.filter(b=>b.ref==="b51");
    expect(materializeQualifications(bindings,mapped.statements[1].qualificationRefs).map(q=>q.code)).toEqual(["context_not_observation","supplier_claim_not_verified","quote_lacks_target_observation"]);
    expect(materializeQualifications(bindings,qualificationRefsForChoices(bindings,[])).map(q=>q.code)).toEqual(["context_not_observation","supplier_claim_not_verified"]);
  });
  it.each(["context_not_observation","supplier_claim_not_verified","l-35cd1d8f1a2b0a98c9f2"])("rejects mandatory codes and invented IDs as optional choices: %s",code=>{
    const draft=syntheticDraft();draft.statements[1].optionalQualifications[0].code=code;
    expect(contract().schema.safeParse(draft).success).toBe(false);
  });
  it("rejects cross-binding choices, duplicate choices and programmatic fuzzy mapping",()=>{
    const draft=syntheticDraft();draft.statements[1].optionalQualifications[0].selectionRef="b50";
    expect(contract().schema.safeParse(draft).success).toBe(false);
    const duplicate=syntheticDraft();duplicate.statements[1].optionalQualifications.push({...duplicate.statements[1].optionalQualifications[0]});
    expect(contract().schema.safeParse(duplicate).success).toBe(false);expect(build(duplicate)).toBeUndefined();
    expect(()=>qualificationRefsForChoices(oldInput.selections.filter(s=>s.ref==="b51"),[{selectionRef:"b50",code:"quote_lacks_target_observation"}])).toThrow();
    expect(()=>qualificationRefsForChoices(oldInput.selections,["l-35cd1d8f50??"])).toThrow();
  });
});

describe("binding-local qualification repair",()=>{
  it("registers only the failed existing pair, with local choices, and preserves every other leaf",()=>{
    const draft=brokenDraft(),before=JSON.stringify(draft),repair=build(draft)!;
    expect(repair.registeredFields).toEqual([{ref:"f0",field:"statements",kind:"bound_qualification_choice",path:["statements",1,"optionalQualifications",0]}]);
    expect(repair.fieldContexts[0]).toMatchObject({currentValue:draft.statements[1].optionalQualifications[0],qualificationConstraints:{allowedChoices:[
      {selectionRef:"b51",code:"quote_lacks_target_observation"},{selectionRef:"b51",code:"quote_lacks_payment_observation"},
    ]}});
    const patch={action:"replace",replacements:{f0:{selectionRef:"b51",code:"quote_lacks_target_observation"}}};
    expect(repair.schema.parse(patch)).toEqual(syntheticDraft());
    expect(JSON.stringify(draft)).toBe(before);
    expect(repair.audit.mergedValidation).toBe("passed");
    expect(repair.schema.safeParse({...patch,statements:[]}).success).toBe(false);
    expect(repair.schema.safeParse({action:"replace",replacements:{f0:{selectionRef:"b50",code:"quote_lacks_target_observation"}}}).success).toBe(false);
    expect(repair.schema.safeParse({action:"replace",replacements:{f0:[]}}).success).toBe(false);
    expect(repair.schema.safeParse({action:"decline"}).success).toBe(false);
  });
  it("retains a valid code when repairing an unchosen selection, and keeps all already-valid pairs",()=>{
    const draft=syntheticDraft();draft.statements[1].optionalQualifications.push({selectionRef:"b51",code:"quote_lacks_payment_observation"});
    draft.statements[1].optionalQualifications[0].selectionRef="b50";
    const repair=build(draft)!;
    expect(repair.fieldContexts[0]).toMatchObject({qualificationConstraints:{allowedChoices:[{selectionRef:"b51",code:"quote_lacks_target_observation"}]}});
    const fixed=repair.schema.parse({action:"replace",replacements:{f0:{selectionRef:"b51",code:"quote_lacks_target_observation"}}});
    expect(fixed.statements[1].optionalQualifications).toEqual(syntheticDraft().statements[1].optionalQualifications.concat([{selectionRef:"b51",code:"quote_lacks_payment_observation"}]));
    expect(fixed.statements[1].text).toBe(first.statements[1].text);
  });
  it("closes malformed arrays, missing fields and unrelated failures rather than opening the statement",()=>{
    const malformed=brokenDraft() as unknown as {statements:Array<Record<string,unknown>>};
    delete malformed.statements[1].optionalQualifications;expect(build(malformed)).toBeUndefined();
    const role=brokenDraft();role.statements[1].role="support" as "context";expect(build(role)).toBeUndefined();
    const text=brokenDraft();text.statements[1].text="";expect(build(text)).toBeUndefined();
    const selected=brokenDraft();selected.statements[1].selectionRefs.push("b51");expect(build(selected)).toBeUndefined();
    const unknown=brokenDraft();unknown.statements[1].selectionRefs=["unregistered"];expect(build(unknown)).toBeUndefined();
  });
  it("checks the complete merged result, including conflicts between two repaired pairs",()=>{
    const draft=brokenDraft();draft.statements[1].optionalQualifications.push({selectionRef:"b51",code:"also_invalid"});
    const repair=build(draft)!;
    expect(repair.schema.safeParse({action:"replace",replacements:{f0:{selectionRef:"b51",code:"quote_lacks_target_observation"},f1:{selectionRef:"b51",code:"quote_lacks_target_observation"}}}).success).toBe(false);
    expect(repair.audit.mergedValidation).toBe("failed");
  });
  it("uses one synthetic patch request with local candidates and no whole-output regeneration",async()=>{
    const c=contract();
    transport.call.mockImplementation(async request=>{
      const payload=JSON.parse(request.messages[1].content);
      if(!payload.mode)return response(brokenDraft());
      expect(payload.mode).toBe("registered_field_repair");
      expect(payload.fieldContexts[0].qualificationConstraints.allowedChoices).toHaveLength(2);
      expect(payload.draft).toEqual(brokenDraft());
      expect(payload.originalInput).toEqual(c.payload);
      return response({action:"replace",replacements:{f0:{selectionRef:"b51",code:"quote_lacks_target_observation"}}});
    });
    const result=await researchJson("offline","research_v3_bound_statements",QUALIFICATION_CHOICE_DRAFT_INSTRUCTION,c.payload,c.schema,c.fieldRepair);
    expect(result.data).toEqual(syntheticDraft());expect(transport.call).toHaveBeenCalledTimes(2);
    expect(result.repairAudit?.registeredFields).toHaveLength(1);
  });
  it.each(["bad_patch","decline","whole_rewrite"])("fails closed after its one repair without another call: %s",mode=>researchFailure(mode));
  it("does not request any repair when preservation cannot be proven",async()=>{
    const c=contract(),draft=brokenDraft();draft.statements[1].text="";
    transport.call.mockResolvedValue(response(draft));
    await expect(researchJson("offline","research_v3_bound_statements",QUALIFICATION_CHOICE_DRAFT_INSTRUCTION,c.payload,c.schema,c.fieldRepair)).rejects.toMatchObject({code:"INVALID_MODEL_OUTPUT"});
    expect(transport.call).toHaveBeenCalledTimes(1);
  });
  it("does not repair a provider-truncated response despite closed JSON",async()=>{
    const c=contract();transport.call.mockResolvedValue(response(syntheticDraft(),"length"));
    await expect(researchJson("offline","research_v3_bound_statements",QUALIFICATION_CHOICE_DRAFT_INSTRUCTION,c.payload,c.schema,c.fieldRepair)).rejects.toMatchObject({code:"INVALID_MODEL_OUTPUT"});
    expect(transport.call).toHaveBeenCalledTimes(1);
  });
});
async function researchFailure(mode:string){
  const c=contract();transport.call.mockResolvedValueOnce(response(brokenDraft())).mockResolvedValueOnce(response(
    mode==="decline"?{action:"decline"}:mode==="whole_rewrite"?syntheticDraft():{action:"replace",replacements:{f0:{selectionRef:"b50",code:"quote_lacks_target_observation"}}},
  ));
  await expect(researchJson("offline","research_v3_bound_statements",QUALIFICATION_CHOICE_DRAFT_INSTRUCTION,c.payload,c.schema,c.fieldRepair)).rejects.toMatchObject({code:"INVALID_MODEL_OUTPUT"});
  expect(transport.call).toHaveBeenCalledTimes(2);
}
