/** Real researchJson repair path, fixture transport only; no paid model calls. */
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

const plan:ResearchPlan={objective:"Compare workflow and migration friction",targetUsers:"Developers",markets:[{language:"en",priority:1},{language:"zh",priority:1}],hypotheses:[{id:"PRIVATE_HYPOTHESIS_A",question:"Workflow pain",importance:"core",requiresDirectFeedback:false},{id:"PRIVATE_HYPOTHESIS_B",question:"Migration cost",importance:"core",requiresDirectFeedback:false}],sourceIds:["github"],tasks:[],assumptions:[]};
const originals:EvidenceRecord[]=plan.hypotheses.map((h,i)=>({id:`PRIVATE_EVIDENCE_${i}`,sourceId:"github",url:`https://example.invalid/${i}`,text:`PRIVATE_ORIGINAL_TEXT_${i}: actual user wording`,kind:"discussion",retrievedAt:"2026-09-29",language:i?"zh":"en",method:"fixture",completeness:"full",independentKey:`upstream-${i}`,contentHash:`hash-${i}`,hypothesisIds:[h.id]}));
const claims:ResearchClaim[]=originals.map(e=>({hypothesisId:e.hypothesisIds[0],language:e.language as "en"|"zh",semanticKey:e.language,statement:"Original workflow observation",stance:"support",citations:[{evidenceId:e.id,quote:e.text}],evidenceIds:[e.id],independentKeys:[e.independentKey],limitations:[],relation:"new"}));
type Context={activeHypothesisRefs:string[];allowedRefsByHypothesis:Record<string,string[]>;allowedRoleRefsByHypothesis:Record<string,{support:string[];oppose:string[];context:string[]}>;allowedRefsByMarket:Record<string,string[]>;allowedFactualRefsByMarket:Record<string,string[]>;allowedContextRefsByMarket:Record<string,string[]>;goal:{markets:Array<{ref:string}>};gaps:Array<{ref:string;hypothesisRef:string;marketRef:string}>};
function valid(raw:Context){const context=fixtureLegacyContext(raw);return {findings:context.activeHypothesisRefs.map(h=>({hypothesisRef:h,status:"supported",supportRefs:context.allowedRoleRefsByHypothesis[h].support,opposeRefs:context.allowedRoleRefsByHypothesis[h].oppose,contextRefs:context.allowedRoleRefsByHypothesis[h].context,rationale:"Fixture original reading",gaps:[] as string[]})),sufficiency:"partial",opportunity:"uncertain",summary:"Fixture, not market validation",markets:context.goal.markets.map(m=>({marketRef:m.ref,summary:"Fixture market",refs:context.allowedRefsByMarket[m.ref]})),conflicts:[],unknowns:[] as string[],nextActions:[] as string[],needsUserEvidence:true,needsPublicEvidence:false,gapUpdates:[] as Array<{gapRef:string;status:string;refs:string[];limitation?:string}>,paymentRefs:[] as string[],oppositionDismissals:[]};}
const run=()=>withResearchUsage("fixture-run",1,()=>evaluateResearch({userId:"fixture",plan,evidence:originals,claims:fixtureReviewedClaims({plan,evidence:originals,claims})}));
beforeEach(()=>{transport.request.mockReset();transport.usage.mockReset().mockResolvedValue({});});

describe("registered evaluation binding repair at the model boundary",()=>{
  it("repairs only an otherwise valid findings envelope through an explicit registered model action",async()=>{
    transport.request.mockImplementation(async(request:{messages:Array<{content:string}>})=>{
      const payload=JSON.parse(request.messages[1].content);
      if(payload.mode==="registered_envelope_repair")return {choices:[{finish_reason:"stop",message:{content:JSON.stringify({action:"relocate",draftSha256:payload.draftSha256,moveRefs:payload.registeredMoves.map((move:{ref:string})=>move.ref)})}}],usage:{prompt_tokens:100,completion_tokens:100,total_tokens:200}};
      const context=fixtureLegacyContext(payload),wire=fixtureSelectionWire(valid(context),context),{findings,...root}=wire;
      return {choices:[{finish_reason:"stop",message:{content:JSON.stringify({findings:{...findings,...root}})}}],usage:{prompt_tokens:100,completion_tokens:100,total_tokens:200}};
    });
    const result=await run();expect(transport.request).toHaveBeenCalledTimes(2);
    expect(transport.request.mock.calls[0][0].messages[0].content).toContain("are ROOT siblings of findings, never children inside findings");
    expect(result.evaluation.modelRepairAudit).toMatchObject({mode:"registered_envelope",mergedValidation:"passed",envelope:{protocol:"registered-findings-envelope-v1"}});
    expect(result.evaluation.modelValidationTrace?.repairPolicy).toBe("registered-findings-envelope-v1");
    expect(result.evaluation.modelValidationTrace?.calls.map(c=>c.status)).toEqual(["failed","success"]);
    const repair=JSON.parse(transport.request.mock.calls[1][0].messages[1].content);
    expect(repair.draft.findings.h0.selectionRefs).toEqual(expect.any(Array));
    expect(repair.registeredMoves.some((move:{from:string[]})=>move.from.includes("h0"))).toBe(false);
  });
  it("does not send a relocation request when the actual evaluator finds a second narrative scope violation",async()=>{
    transport.request.mockImplementation(async(request:{messages:Array<{content:string}>})=>{
      const context=fixtureLegacyContext(JSON.parse(request.messages[1].content)),value=valid(context);
      value.markets[0].summary=`PRIVATE wrong market ${context.allowedRefsByMarket.m1[0]}`;
      const {findings,...root}=fixtureSelectionWire(value,context);
      return {choices:[{finish_reason:"stop",message:{content:JSON.stringify({findings:{...findings,...root}})}}],usage:{prompt_tokens:100,completion_tokens:100,total_tokens:200}};
    });
    const error=await run().catch(e=>e);expect(error.code).toBe("INVALID_MODEL_OUTPUT");expect(transport.request).toHaveBeenCalledOnce();
    expect(error.diagnostics.repairAudit).toBeUndefined();expect(error.message).not.toContain("PRIVATE wrong market");
  });
  it("sends a safe field-local narrative repair through the real JSON boundary without changing registered selections",async()=>{
    transport.request.mockImplementation(async(request:{messages:Array<{content:string}>})=>{
      const payload=JSON.parse(request.messages[1].content),context=fixtureLegacyContext(payload.originalInput||payload) as Context,value=valid(context);
      const quote=transport.request.mock.calls.length===1?context.allowedRefsByMarket.m1[0]:context.allowedRefsByMarket.m0[0];
      value.markets[0].summary=`PRIVATE_GENERATED_EXPLANATION based on ${quote}`;
      const output=payload.mode==="registered_field_repair"?{action:"replace",replacements:{[payload.registeredFields[0].ref]:value.markets[0].summary}}:fixtureSelectionWire(value,context);
      return {choices:[{finish_reason:"stop",message:{content:JSON.stringify(output)}}],usage:{prompt_tokens:100,completion_tokens:100,total_tokens:200}};
    });
    const result=await run();expect(transport.request).toHaveBeenCalledTimes(2);
    const first=JSON.parse(transport.request.mock.calls[0][0].messages[1].content),second=JSON.parse(transport.request.mock.calls[1][0].messages[1].content);
    expect(second.mode).toBe("registered_field_repair");
    expect(second.registeredFields).toEqual([{ref:"f0",field:"markets",kind:"market_summary",path:["markets",0,"summary"]}]);
    expect(second.validation.issues).toContainEqual(expect.objectContaining({narrative:{reason:"citation_scope",path:["markets",0,"summary"],scope:{marketRef:"m0"},reference:first.allowedRefsByMarket.m1[0],referenceKind:"q",allowedRefs:first.allowedRefsByMarket.m0,allowedRefCount:1,allowedRefsTruncated:false}}));
    expect(JSON.stringify(second.validation)).not.toContain("PRIVATE_");expect(second.invalidOutput).toBeUndefined();
    expect(second.originalInput).toEqual(first);
    expect(second.originalInput.outputContract.narrativeReferences["markets[i].summary"]).toContain("own refs");
    expect(transport.usage.mock.calls.map(c=>c[0].data.status)).toEqual(["failed","success"]);
    expect(result.evaluation.modelValidationTrace?.failures).toHaveLength(1);
    expect(result.evaluation.marketFindings.find(m=>m.language==="en")?.summary).toContain(`[evidence:${originals[0].id}]`);
    expect(result.evaluation.hypotheses.find(h=>h.hypothesisId===plan.hypotheses[0].id)?.citations).toEqual([{evidenceId:originals[0].id,quote:originals[0].text}]);
  });
  it.each(["market","role","unselected"] as const)("rejects a long %s gap-binding failure without changing immutable refs or regenerating",async kind=>{
    const inputClaims=kind==="role"?claims.map(c=>c.hypothesisId===plan.hypotheses[0].id?{...c,stance:"context" as const}:c):claims;
    let badRef="",gapRef="";
    transport.request.mockImplementation(async(request:{messages:Array<{content:string}>})=>{
      const payload=JSON.parse(request.messages[1].content),context=fixtureLegacyContext(payload.originalInput||payload) as Context,value=valid(context),first=transport.request.mock.calls.length===1;
      const own=context.allowedRefsByHypothesis.h0[0];gapRef=context.gaps.find(g=>g.hypothesisRef==="h0"&&g.marketRef==="m0")!.ref;
      badRef=kind==="market"?context.allowedRefsByHypothesis.h1[0]:own;
      value.unknowns=Array.from({length:30},(_,i)=>`${i}: PRIVATE_LARGE_MODEL_OUTPUT ${"unverified interpretation ".repeat(10)}`);
      value.gapUpdates=[{gapRef,status:"open",refs:first?[badRef]:kind==="role"?[]:[own],limitation:"User behavior remains unverified"}];
      if(first&&kind==="unselected"){value.findings.find(f=>f.hypothesisRef==="h0")!.supportRefs=[];value.markets.find(m=>m.marketRef==="m0")!.refs=[];}
      if(!first&&kind==="role")value.findings.find(f=>f.hypothesisRef==="h0")!.gaps=[`${own} is contextual, not a factual answer`];
      return {choices:[{finish_reason:"stop",message:{content:JSON.stringify(fixtureSelectionWire(value,context))}}],usage:{prompt_tokens:100,completion_tokens:100,total_tokens:200}};
    });
    const error=await withResearchUsage("fixture-run",1,()=>evaluateResearch({userId:"fixture",plan,evidence:originals,claims:fixtureReviewedClaims({plan,evidence:originals,claims:inputClaims})})).catch(e=>e);
    expect(error.code).toBe("INVALID_MODEL_OUTPUT");expect(transport.request).toHaveBeenCalledTimes(1);expect(transport.usage.mock.calls.map(c=>c[0].data.status)).toEqual(["failed"]);
    const first=JSON.parse(transport.request.mock.calls[0][0].messages[1].content),diagnostic=error.diagnostics.attempts[0];
    expect(diagnostic.outputCharacters).toBeGreaterThan(6000);
    const expectedRule=kind==="unselected"?"GAP_SELECTED_FACTUAL":"GAP_FACTUAL_SCOPE";
    expect(diagnostic.issues).toContainEqual(expect.objectContaining({code:"custom",path:["gapUpdates",0,"refs",0],binding:{rule:expectedRule,scope:{hypothesisRef:"h0",marketRef:"m0",gapRef},reference:badRef,allowedRefs:kind==="market"?fixtureLegacyContext(first).allowedRefsByHypothesis.h0:[],allowedRefCount:kind==="market"?1:0,allowedRefsTruncated:false}}));
    expect(error.message).not.toContain("PRIVATE_");expect(error.diagnostics.repairAudit).toBeUndefined();
    expect(error.diagnostics.validationTrace.failures).toEqual([diagnostic]);
  });
  it.each([false,true])("retains registered gap identity with reordered=%s without a second generation",async reversed=>{
    let target="",foreign="";
    transport.request.mockImplementation(async(request:{messages:Array<{content:string}>})=>{
      const payload=JSON.parse(request.messages[1].content),context=fixtureLegacyContext(payload.originalInput||payload) as Context,value=valid(context);
      target=context.gaps.find(g=>g.hypothesisRef==="h0"&&g.marketRef==="m0")!.ref;foreign=context.allowedRefsByHypothesis.h1[0];
      const other=context.gaps.find(g=>g.ref!==target)!;
      value.gapUpdates=[{gapRef:target,status:"open",refs:[foreign]},{gapRef:other.ref,status:"open",refs:[]}];
      if(reversed)value.gapUpdates.reverse();
      return {choices:[{finish_reason:"stop",message:{content:JSON.stringify(fixtureSelectionWire(value,context))}}],usage:{prompt_tokens:100,completion_tokens:100,total_tokens:200}};
    });
    const error=await run().catch(value=>value);expect(error.code).toBe("INVALID_MODEL_OUTPUT");expect(transport.request).toHaveBeenCalledTimes(1);
    expect(error.diagnostics.attempts[0].issues).toContainEqual(expect.objectContaining({path:["gapUpdates",reversed?1:0,"refs",0],binding:expect.objectContaining({rule:"GAP_FACTUAL_SCOPE",scope:{hypothesisRef:"h0",marketRef:"m0",gapRef:target},reference:foreign})}));
    expect(error.message).not.toContain("PRIVATE_");
  });
  it.each(["foreign_context","wrong_context_role","foreign_market","unselected_market"] as const)("diagnoses %s with a closed registered scope without exposing long output or regenerating",async kind=>{
    let badRef="",own="";
    transport.request.mockImplementation(async(request:{messages:Array<{content:string}>})=>{
      const payload=JSON.parse(request.messages[1].content),context=fixtureLegacyContext(payload.originalInput||payload) as Context,value=valid(context);
      own=context.allowedRefsByHypothesis.h0[0];badRef=kind==="foreign_context"||kind==="foreign_market"?context.allowedRefsByHypothesis.h1[0]:own;
      value.unknowns=Array.from({length:30},(_,i)=>`${i}: PRIVATE_MODEL_TEXT ${"unverified interpretation ".repeat(10)}`);
      if(kind==="foreign_context"||kind==="wrong_context_role")value.findings.find(f=>f.hypothesisRef==="h0")!.contextRefs=[badRef];
      else if(kind==="foreign_market")value.markets.find(m=>m.marketRef==="m0")!.refs=[badRef];
      else value.findings.find(f=>f.hypothesisRef==="h0")!.supportRefs=[];
      return {choices:[{finish_reason:"stop",message:{content:JSON.stringify(fixtureSelectionWire(value,context))}}],usage:{prompt_tokens:100,completion_tokens:100,total_tokens:200}};
    });
    const error=await run().catch(value=>value);expect(error.code).toBe("INVALID_MODEL_OUTPUT");expect(transport.request).toHaveBeenCalledTimes(kind==="unselected_market"?2:1);
    const expected=kind==="foreign_context"?{rule:"FINDING_HYPOTHESIS_SCOPE",scope:{hypothesisRef:"h0"},selectionRole:"context"}
      :kind==="wrong_context_role"?{rule:"FINDING_ROLE_SCOPE",scope:{hypothesisRef:"h0"},selectionRole:"context"}
      :{rule:kind==="foreign_market"?"MARKET_SCOPE":"MARKET_SELECTED",scope:{marketRef:"m0"}};
    for(const attempt of error.diagnostics.attempts.slice(0,1))expect(attempt.issues).toContainEqual(expect.objectContaining({binding:kind==="foreign_context"||kind==="wrong_context_role"
      ?{rule:"FINDING_SELECTION_SCOPE",scope:{hypothesisRef:"h0"},allowedSelectionRefs:["h0_sup_0"],allowedSelectionRefCount:1,allowedSelectionRefsTruncated:false}
      :{...expected,reference:badRef,allowedRefs:kind==="foreign_market"?[own]:[],allowedRefCount:kind==="foreign_market"?1:0,allowedRefsTruncated:false}}));
    expect(error.diagnostics.attempts).toHaveLength(kind==="unselected_market"?2:1);expect(error.diagnostics.attempts[0].outputCharacters).toBeGreaterThan(6000);
    expect(error.message).not.toContain("PRIVATE_");
    if(kind==="unselected_market"){
      expect(error.diagnostics.repairAudit.registeredFields).toEqual([{ref:"f0",field:"markets",kind:"market_summary",path:["markets",0,"summary"]},{ref:"f1",field:"markets",kind:"market_references",path:["markets",0,"refs"]}]);
      expect(transport.usage.mock.calls.map(c=>c[0].data.status)).toEqual(["failed","failed"]);
    }else expect(error.diagnostics.repairAudit).toBeUndefined();
  });
  it.each([false,true])("repairs a selected-market refs/summary pair with reordered=%s and preserves the rest of the exact draft",async reversed=>{
    let firstDraft:ReturnType<typeof fixtureSelectionWire>;
    transport.request.mockImplementation(async(request:{messages:Array<{content:string}>})=>{
      const payload=JSON.parse(request.messages[1].content);
      if(payload.mode){
        expect(payload.registeredFields).toEqual([{ref:"f0",field:"markets",kind:"market_summary",path:["markets",reversed?1:0,"summary"]},{ref:"f1",field:"markets",kind:"market_references",path:["markets",reversed?1:0,"refs"]}]);
        expect(payload.draft).toEqual(firstDraft);
        expect(payload.fieldContexts[1].referenceConstraints[0]).toMatchObject({scope:{marketRef:"m0"},allowedRefs:[]});
        expect(payload.marketRepairGroups).toEqual([{marketRef:"m0",summaryRef:"f0",referencesRef:"f1",allowedRefs:[]}]);
        return {choices:[{finish_reason:"stop",message:{content:JSON.stringify({action:"replace",replacements:{f0:"No selected English evidence. The market remains unknown.",f1:[]}})}}],usage:{prompt_tokens:1,completion_tokens:1,total_tokens:2}};
      }
      const context=fixtureLegacyContext(payload),value=valid(context);
      value.findings.find(f=>f.hypothesisRef==="h0")!.supportRefs=[];
      if(reversed)value.markets.reverse();
      firstDraft=fixtureSelectionWire(value,context);
      return {choices:[{finish_reason:"stop",message:{content:JSON.stringify(firstDraft)}}],usage:{prompt_tokens:1,completion_tokens:1,total_tokens:2}};
    });
    const result=await run();
    expect(transport.request).toHaveBeenCalledTimes(2);
    expect(transport.usage.mock.calls.map(c=>c[0].data.status)).toEqual(["failed","success"]);
    expect(result.evaluation.modelValidationTrace?.repairAudit?.mergedValidation).toBe("passed");
    expect(result.evaluation.marketFindings.find(m=>m.language==="en")?.evidenceIds).toEqual([]);
    expect(result.evaluation.marketFindings.find(m=>m.language==="zh")?.evidenceIds).toEqual([originals[1].id]);
    expect(result.evaluation.hypotheses.find(h=>h.hypothesisId===plan.hypotheses[0].id)?.citations).toEqual([]);
  });
  it("registers an unselected-market narrative separately, never silently dropping its now-invalid citation",async()=>{
    transport.request.mockImplementation(async(request:{messages:Array<{content:string}>})=>{
      const payload=JSON.parse(request.messages[1].content);
      if(payload.mode){
        expect(payload.registeredFields.map((f:{kind:string})=>f.kind)).toEqual(["market_summary","market_references"]);
        return {choices:[{finish_reason:"stop",message:{content:JSON.stringify({action:"replace",replacements:{f0:"No selected English evidence. This market remains unknown.",f1:[]}})}}],usage:{prompt_tokens:1,completion_tokens:1,total_tokens:2}};
      }
      const context=fixtureLegacyContext(payload),value=valid(context);
      value.findings[0].supportRefs=[];value.markets[0].summary=`Unselected ${context.allowedRefsByMarket.m0[0]} cannot support the retained interpretation.`;
      return {choices:[{finish_reason:"stop",message:{content:JSON.stringify(fixtureSelectionWire(value,context))}}],usage:{prompt_tokens:1,completion_tokens:1,total_tokens:2}};
    });
    const result=await run();expect(transport.request).toHaveBeenCalledTimes(2);
    expect(result.evaluation.marketFindings[0].summary).toContain("market remains unknown");
  });
  it("never presents matching selected background as eligible payment proof in diagnostics",async()=>{
    const contextual=claims.map(c=>({...c,stance:"context" as const}));let ref="";
    transport.request.mockImplementation(async(request:{messages:Array<{content:string}>})=>{
      const payload=JSON.parse(request.messages[1].content),context=fixtureLegacyContext(payload.originalInput||payload) as Context,value=valid(context);ref=context.allowedContextRefsByMarket.m0[0];value.paymentRefs=[ref];
      const output=payload.mode==="registered_field_repair"?{action:"replace",replacements:{[payload.registeredFields[0].ref]:value.paymentRefs}}:value;
      return {choices:[{finish_reason:"stop",message:{content:JSON.stringify(payload.mode==="registered_field_repair"?output:fixtureSelectionWire(value,context))}}],usage:{prompt_tokens:100,completion_tokens:100,total_tokens:200}};
    });
    const error=await evaluateResearch({userId:"fixture",plan,evidence:originals,claims:fixtureReviewedClaims({plan,evidence:originals,claims:contextual})}).catch(value=>value);
    expect(error.code).toBe("INVALID_MODEL_OUTPUT");expect(transport.request).toHaveBeenCalledTimes(2);
    expect(error.diagnostics.attempts[0].issues).toContainEqual({code:"custom",path:["paymentRefs",0],binding:{rule:"PAYMENT_SELECTED_FACTUAL",scope:{},reference:ref,allowedRefs:[],allowedRefCount:0,allowedRefsTruncated:false}});
    expect(error.diagnostics.attempts[1].issues).toContainEqual(expect.objectContaining({code:"custom",binding:expect.objectContaining({rule:"PAYMENT_SELECTED_FACTUAL",allowedRefs:[]})}));
    const repair=JSON.parse(transport.request.mock.calls[1][0].messages[1].content);expect(repair.mode).toBe("registered_field_repair");expect(repair.instruction).toContain("not proof of payment");expect(repair.validation.issues[0].binding.allowedRefs).toEqual([]);
  });
  it("rejects an object nextAction rather than registering a nonexistent string leaf or coercing it",async()=>{
    const action="h0 / m0: User recruits 5 matching developers; observe one API task; measure failed steps. Suggested condition awaiting confirmation: repeated failures in 3/5; distinguish observed behavior from self-report.";
    transport.request.mockImplementation(async(request:{messages:Array<{content:string}>})=>{
      const payload=JSON.parse(request.messages[1].content),context=fixtureLegacyContext(payload.originalInput||payload),value=valid(context);
      value.nextActions=transport.request.mock.calls.length===1?[{hypothesisRef:"h0",marketRef:"m0",action:"Nested object is not the approved string contract"}] as unknown as string[]:[action];
      const output=payload.mode==="registered_field_repair"?{action:"replace",replacements:{[payload.registeredFields[0].ref]:value.nextActions}}:value;
      return {choices:[{finish_reason:"stop",message:{content:JSON.stringify(payload.mode==="registered_field_repair"?output:fixtureSelectionWire(value,context))}}],usage:{prompt_tokens:100,completion_tokens:100,total_tokens:200}};
    });
    const error=await run().catch(e=>e);expect(error.code).toBe("INVALID_MODEL_OUTPUT");expect(transport.request).toHaveBeenCalledTimes(1);expect(transport.usage.mock.calls.map(call=>call[0].data.status)).toEqual(["failed"]);
    const first=transport.request.mock.calls[0][0],input=JSON.parse(first.messages[1].content);
    expect(first.messages[0].content).toContain("array of STRINGS, never objects");expect(first.messages[0].content).toContain('nextActions:["h0 / m0:');
    expect(input.outputContract.nextActions).toMatchObject({type:"string[]",objectsAllowed:false,itemMaxCharacters:480});
    expect(error.diagnostics.attempts[0].issues).toContainEqual({code:"invalid_type",path:["nextActions",0],constraints:{expected:"string"}});
    expect(error.diagnostics.repairAudit).toBeUndefined();
  });
  it("accepts selected matching background market references at the schema boundary without factual coverage",async()=>{
    const contextual=claims.map(c=>({...c,stance:"context" as const}));
    transport.request.mockImplementation(async(request:{messages:Array<{content:string}>})=>{const context=fixtureLegacyContext(JSON.parse(request.messages[1].content)),value=valid(context);value.sufficiency="sufficient";value.opportunity="promising";return {choices:[{finish_reason:"stop",message:{content:JSON.stringify(fixtureSelectionWire(value,context))}}],usage:{prompt_tokens:100,completion_tokens:100,total_tokens:200}};});
    const result=await evaluateResearch({userId:"fixture",plan,evidence:originals,claims:fixtureReviewedClaims({plan,evidence:originals,claims:contextual})});
    expect(transport.request).toHaveBeenCalledOnce();expect(result.evaluation.sufficiency).toBe("insufficient");expect(result.evaluation.hypotheses.every(h=>h.citations?.length===0)).toBe(true);
    expect(result.evaluation.marketFindings.every(m=>m.evidenceIds.length===1&&m.summary.includes("Background citation limitation"))).toBe(true);
    const context=JSON.parse(transport.request.mock.calls[0][0].messages[1].content);expect(context.allowedFactualRefsByMarket).toEqual({m0:[],m1:[]});expect(Object.values(context.allowedContextRefsByMarket).flat()).toHaveLength(2);
  });
  it.each(["payment","gap"])("rejects background %s without granting repair permission to immutable gap selections",async kind=>{
    const contextual=claims.map(c=>({...c,stance:"context" as const}));
    transport.request.mockImplementation(async(request:{messages:Array<{content:string}>})=>{const payload=JSON.parse(request.messages[1].content),context=fixtureLegacyContext(payload.originalInput||payload) as Context,value=valid(context),ref=context.allowedContextRefsByMarket.m0[0];if(kind==="payment")value.paymentRefs=[ref];else value.gapUpdates=[{gapRef:context.gaps.find(g=>g.hypothesisRef==="h0"&&g.marketRef==="m0")!.ref,status:"answered",refs:[ref]}];const output=payload.mode==="registered_field_repair"?{action:"replace",replacements:{[payload.registeredFields[0].ref]:value.paymentRefs}}:value;return {choices:[{finish_reason:"stop",message:{content:JSON.stringify(payload.mode==="registered_field_repair"?output:fixtureSelectionWire(value,context))}}],usage:{prompt_tokens:100,completion_tokens:100,total_tokens:200}};});
    await expect(evaluateResearch({userId:"fixture",plan,evidence:originals,claims:fixtureReviewedClaims({plan,evidence:originals,claims:contextual})})).rejects.toMatchObject({code:"INVALID_MODEL_OUTPUT"});expect(transport.request).toHaveBeenCalledTimes(kind==="payment"?2:1);
  });
  it.each(["hypothesis","market","gap"])("rejects a first %s cross-binding without regenerating or guessing a selection",async kind=>{
    transport.request.mockImplementation(async (request:{messages:Array<{content:string}>})=>{
      const payload=JSON.parse(request.messages[1].content),context=fixtureLegacyContext(payload.originalInput||payload) as Context;
      const value=valid(context);
      if(transport.request.mock.calls.length===1){
        const foreign=context.allowedRefsByHypothesis.h1[0];
        if(kind==="hypothesis")value.findings.find(h=>h.hypothesisRef==="h0")!.supportRefs=[foreign];
        else if(kind==="market")value.markets.find(m=>m.marketRef==="m0")!.refs=[foreign];
        else value.gapUpdates=[{gapRef:context.gaps.find(g=>g.hypothesisRef==="h0"&&g.marketRef==="m0")!.ref,status:"answered",refs:[foreign]}];
      }
      return {choices:[{finish_reason:"stop",message:{content:JSON.stringify(fixtureSelectionWire(value,context))}}],usage:{prompt_tokens:100,completion_tokens:100,total_tokens:200}};
    });
    const error=await run().catch(e=>e);
    expect(error.code).toBe("INVALID_MODEL_OUTPUT");expect(transport.request).toHaveBeenCalledTimes(kind==="hypothesis"?2:1);
    expect(transport.usage.mock.calls.map(call=>call[0].data.status)).toEqual(kind==="hypothesis"?["failed","failed"]:["failed"]);
    expect(error.diagnostics.attempts[0]).toMatchObject({failureKind:"schema",issues:expect.arrayContaining([expect.objectContaining({code:"custom"})])});
    expect(error.diagnostics.attempts[0].issues[0].path).toContain(kind==="hypothesis"?"selectionRefs":"refs");
    if(kind==="hypothesis")expect(error.diagnostics.repairAudit.registeredFields).toEqual([{ref:"f0",field:"findings",kind:"finding_selections",path:["findings","h0","selectionRefs"]}]);else expect(error.diagnostics.repairAudit).toBeUndefined();expect(error.message).not.toContain("PRIVATE_");
  });
  it("rejects unknown references and refuses a full-draft response to the narrow repair, without logging originals",async()=>{
    transport.request.mockImplementation(async(request:{messages:Array<{content:string}>})=>{
      const payload=JSON.parse(request.messages[1].content),context=fixtureLegacyContext(payload.originalInput||payload),value=valid(context);
      value.findings[0].supportRefs=["q999"];
      return {choices:[{finish_reason:"stop",message:{content:JSON.stringify(fixtureSelectionWire(value,context))}}],usage:{prompt_tokens:100,completion_tokens:100,total_tokens:200}};
    });
    const error=await run().catch(value=>value);
    expect(error.code).toBe("INVALID_MODEL_OUTPUT");
    expect(transport.request).toHaveBeenCalledTimes(2);
    expect(error.message).not.toContain("PRIVATE_");
    expect(error.diagnostics.attempts).toHaveLength(2);
    expect(error.diagnostics.attempts.every((a:{failureKind:string})=>a.failureKind==="schema")).toBe(true);
  });
});
