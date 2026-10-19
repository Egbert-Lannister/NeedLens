/** Offline protocol tests; explicit synthetic model actions are not research acceptance. */
import { beforeEach,afterEach,describe,it,expect,vi } from "vitest";
import { z } from "zod";
const transport=vi.hoisted(()=>({request:vi.fn(),usage:vi.fn()}));
vi.mock("@/lib/ai/provider",()=>({getAiClient:async()=>({client:{chat:{completions:{create:transport.request}}},model:"offline",label:"offline"})}));
vi.mock("@/lib/db",()=>({prisma:{researchUsage:{create:transport.usage}}}));
import { researchJson,withResearchUsage,withResearchModelGuard,type ResearchFieldRepairOptions } from "./model";
import { buildFindingsEnvelopeRepair } from "./model-envelope-repair";
const finding=z.object({status:z.enum(["insufficient","supported"]),selectionRefs:z.array(z.literal("h0_ctx_0")),rationale:z.string().trim(),gaps:z.array(z.string())}).strict();
const schema=z.object({findings:z.object({h0:finding}).strict(),sufficiency:z.enum(["partial","insufficient"]),opportunity:z.literal("uncertain"),summary:z.string().trim(),markets:z.array(z.object({marketRef:z.literal("m0"),summary:z.string(),refs:z.array(z.literal("q0"))}).strict()),conflicts:z.array(z.string()),unknowns:z.array(z.string()),nextActions:z.array(z.string()),needsUserEvidence:z.boolean(),needsPublicEvidence:z.boolean(),gapUpdates:z.array(z.never()),paymentRefs:z.array(z.never()),oppositionDismissals:z.array(z.never())}).strict();
const good=()=>({findings:{h0:{status:"insufficient",selectionRefs:["h0_ctx_0"],rationale:"PRIVATE exact interpretation q0",gaps:["Needs direct observation"]}},sufficiency:"insufficient",opportunity:"uncertain",summary:"PRIVATE summary",markets:[{marketRef:"m0",summary:"Background only",refs:["q0"]}],conflicts:[],unknowns:["PRIVATE unknown"],nextActions:["User decides whether to investigate"],needsUserEvidence:true,needsPublicEvidence:false,gapUpdates:[],paymentRefs:[],oppositionDismissals:[]});
const wrap=(value:ReturnType<typeof good>)=>({findings:{...value.findings,...Object.fromEntries(Object.entries(value).filter(([key])=>key!=="findings"))}});
const originalInput={question:"Authorized question",source:"PRIVATE original text"};
const reply=(value:unknown,finish="stop")=>({choices:[{finish_reason:finish,message:{content:typeof value==="string"?value:JSON.stringify(value)}}],usage:{prompt_tokens:7,completion_tokens:3,total_tokens:10}});
const validation=(value:unknown)=>({complete:schema.safeParse(value).success,issues:[]});
const options:ResearchFieldRepairOptions={registeredOnly:true,fields:["paymentRefs"],findingsRootEnvelope:{activeHypothesisRefs:["h0"]},candidateValidation:validation};
const run=(opts=options)=>withResearchUsage("offline",1,()=>researchJson("owner","evaluation_fixture","Original JSON schema",originalInput,schema,opts));
const action=(payload:{draftSha256:string;registeredMoves:Array<{ref:string}>})=>({action:"relocate",draftSha256:payload.draftSha256,moveRefs:payload.registeredMoves.map(m=>m.ref)});
beforeEach(()=>{transport.request.mockReset();transport.usage.mockReset().mockResolvedValue({});vi.stubGlobal("fetch",()=>{throw Error("NO_NETWORK");});});
afterEach(()=>vi.unstubAllGlobals());
describe("explicit values-preserving findings-envelope repair",()=>{
  it("uses one explicit relocation, preserves every semantic leaf and records first failure then repaired success",async()=>{
    const expected=good(),raw=wrap(expected),before=structuredClone(raw);
    transport.request.mockImplementation(async(request:{messages:Array<{content:string}>})=>{const p=JSON.parse(request.messages[1].content);return reply(p.mode==="registered_envelope_repair"?action(p):raw);});
    const result=await run(),second=JSON.parse(transport.request.mock.calls[1][0].messages[1].content);
    expect(transport.request).toHaveBeenCalledTimes(2);expect(result.data).toEqual(expected);expect(raw).toEqual(before);
    expect(second).toMatchObject({mode:"registered_envelope_repair",protocol:"registered-findings-envelope-v1",originalInput,draft:raw});
    expect(second.registeredMoves).toHaveLength(12);expect(second.registeredMoves[0]).toEqual({ref:"e0",from:["findings","sufficiency"],to:["sufficiency"]});
    expect(second).not.toHaveProperty("registeredFields");expect(transport.request.mock.calls[1][0].messages[0].content).toContain("REGISTERED ENVELOPE REPAIR");
    expect(result.repairMode).toBe("registered_envelope");expect(result.validationTrace?.repairPolicy).toBe("registered-findings-envelope-v1");
    expect(result.repairAudit).toMatchObject({mode:"registered_envelope",mergedValidation:"passed",envelope:{protocol:"registered-findings-envelope-v1"}});
    expect(result.repairAudit?.patchSha256).toMatch(/^[a-f0-9]{64}$/);expect(result.repairAudit?.mergedSha256).toBe(result.repairAudit?.envelope?.proposedSha256);
    expect(JSON.stringify(result.repairAudit)).not.toContain("PRIVATE");expect(result.usage).toMatchObject({requestCount:2,totalTokens:20});
    expect(transport.usage.mock.calls.map(c=>c[0].data.status)).toEqual(["failed","success"]);
    expect(result.validationTrace?.calls.map(c=>c.status)).toEqual(["failed","success"]);
  });
  it.each(["decline","extra_value","path_injection","unknown_move","missing_move","duplicate_move","reordered_move","wrong_hash","whole_response"])("rejects %s with no third call or changes",async kind=>{
    const raw=wrap(good());transport.request.mockImplementation(async(request:{messages:Array<{content:string}>})=>{
      const p=JSON.parse(request.messages[1].content);if(!p.mode)return reply(raw);
      const patch:Record<string,unknown>=action(p);
      if(kind==="decline")return reply({action:"decline"});
      if(kind==="extra_value")patch.summary="PRIVATE replacement";
      if(kind==="path_injection")patch.paths=["__proto__"];
      if(kind==="unknown_move")patch.moveRefs=["PRIVATE_MOVE"];
      if(kind==="missing_move")patch.moveRefs=(patch.moveRefs as string[]).slice(1);
      if(kind==="duplicate_move")patch.moveRefs=(patch.moveRefs as string[]).map(()=>"e0");
      if(kind==="reordered_move")patch.moveRefs=(patch.moveRefs as string[]).reverse();
      if(kind==="wrong_hash")patch.draftSha256="PRIVATE_HASH";
      return reply(kind==="whole_response"?good():patch);
    });
    const error=await run().catch(e=>e);expect(error.code).toBe("INVALID_MODEL_OUTPUT");expect(transport.request).toHaveBeenCalledTimes(2);
    expect(error.diagnostics.repairAudit.mode).toBe("registered_envelope");expect(error.diagnostics.repairAudit.mergedValidation).toBeUndefined();
    expect(error.message).not.toContain("PRIVATE");expect(transport.usage.mock.calls.map(c=>c[0].data.status)).toEqual(["failed","failed"]);
  });
  it.each(["root_conflict","extra_nested","extra_hypothesis","missing_hypothesis","missing_root_field","bad_selection","bad_market_ref","wrong_leaf_type","trim_changes_leaf","prototype_nested","prototype_root","duplicate_json","truncated"])("refuses %s before requesting relocation",async kind=>{
    const raw=wrap(good()) as {findings:Record<string,unknown>;summary?:string};const h=raw.findings.h0 as Record<string,unknown>;
    if(kind==="root_conflict")raw.summary="PRIVATE duplicate root";
    if(kind==="extra_nested")raw.findings.PRIVATE_EXTRA="value";
    if(kind==="extra_hypothesis")raw.findings.h1=h;
    if(kind==="missing_hypothesis")delete raw.findings.h0;
    if(kind==="missing_root_field")delete raw.findings.summary;
    if(kind==="bad_selection")h.selectionRefs=["h9_sup_0"];
    if(kind==="bad_market_ref")raw.findings.markets=[{marketRef:"m0",summary:"same",refs:["q999"]}];
    if(kind==="wrong_leaf_type")raw.findings.summary=12;
    if(kind==="trim_changes_leaf")raw.findings.summary=" PRIVATE whitespace ";
    if(kind==="prototype_nested")Object.defineProperty(h,"__proto__",{value:{PRIVATE:true},enumerable:true});
    if(kind==="prototype_root")Object.defineProperty(raw,"constructor",{value:{PRIVATE:true},enumerable:true});
    const body=kind==="duplicate_json"?`{"findings":${JSON.stringify(raw.findings)},"findings":${JSON.stringify(raw.findings)}}`:raw;
    transport.request.mockResolvedValue(reply(body,kind==="truncated"?"length":"stop"));
    const error=await run().catch(e=>e);expect(error.code).toBe("INVALID_MODEL_OUTPUT");expect(transport.request).toHaveBeenCalledOnce();
    expect(error.diagnostics.repairAudit).toBeUndefined();expect(error.message).not.toContain("PRIVATE");
    expect(transport.usage.mock.calls[0][0].data.status).toBe("failed");
  });
  it("refuses an extra candidate-level narrative error before the second call",async()=>{
    transport.request.mockResolvedValue(reply(wrap(good())));
    const error=await run({...options,candidateValidation:value=>schema.safeParse(value).success?{complete:true,issues:[{code:"custom",path:["summary"],message:"PRIVATE scope error"}]}:{complete:false,issues:[]}}).catch(e=>e);
    expect(error.code).toBe("INVALID_MODEL_OUTPUT");expect(transport.request).toHaveBeenCalledOnce();expect(error.diagnostics.repairAudit).toBeUndefined();
  });
  it("does not opt other model workflows into structural correction",async()=>{
    transport.request.mockResolvedValue(reply(wrap(good())));const {findingsRootEnvelope:_registration,...oldOptions}=options;void _registration;
    const error=await run(oldOptions).catch(e=>e);expect(error.code).toBe("INVALID_MODEL_OUTPUT");expect(transport.request).toHaveBeenCalledOnce();
  });
  it.each([2,3])("rechecks model permission at response/relocation boundary %s",async boundary=>{
    transport.request.mockResolvedValue(reply(wrap(good())));let guards=0;
    const error=await withResearchModelGuard(async()=>{if(++guards===boundary)throw Object.assign(Error("revoked"),{code:"STALE_EXECUTION"});},run).catch(e=>e);
    expect(transport.request).toHaveBeenCalledOnce();expect(error.code).toBe("STALE_EXECUTION");
    expect(error.diagnostics.validationTrace.finalFailure).toBe("transport_or_guard");
    if(boundary===3)expect(error.diagnostics.repairAudit.mode).toBe("registered_envelope");
    else expect(error.diagnostics.repairAudit).toBeUndefined(); // Revoked before the retained draft could authorize a repair.
  });
  it("refuses nonplain in-memory objects and oversized/deep drafts",()=>{
    const draft=wrap(good()),build=(value:unknown,outputCharacters=JSON.stringify(value).length)=>buildFindingsEnvelopeRepair({schema,registration:{activeHypothesisRefs:["h0"]},candidate:{value},finishReason:"stop",outputCharacters});
    expect(build(Object.assign(Object.create({inherited:true}),draft))).toBeUndefined();
    expect(build(draft,64001)).toBeUndefined();
    const altered=structuredClone(draft);(altered.findings as Record<string,unknown>).summary=new Date();expect(build(altered)).toBeUndefined();
    const deep=structuredClone(draft);let node:Record<string,unknown>={};(deep.findings as Record<string,unknown>).summary=node;
    for(let i=0;i<34;i++){const next={};node.next=next;node=next;}expect(build(deep)).toBeUndefined();
  });
});
