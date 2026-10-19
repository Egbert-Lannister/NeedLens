/** Compact evaluator protocol fixtures, not live research or semantic acceptance. */
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { EvidenceRecord, ResearchEvaluation, ResearchPlan, UsageRecord } from "../types";
import type { ResearchClaim, ResearchGap } from "./types";

const model=vi.hoisted(()=>({json:vi.fn()}));
vi.mock("../model",async original=>({...await original<typeof import("../model")>(),researchJson:model.json}));
import { EVALUATION_INPUT_POLICY, evaluateResearch as evaluateResearchActual, ResearchNarrativeError } from "./evaluation";
import { fixtureReviewedClaims, fixtureFidelityClaims } from "./semantic-review.fixtures";
import { fixtureLegacyContext, fixtureSelectionWire } from "./evaluation-selection.fixtures";
import { semanticReviewSummary } from "./semantic-review";
import { evaluationInformationKeys } from "./information-gain";
const evaluateResearch=(input:Parameters<typeof evaluateResearchActual>[0])=>evaluateResearchActual({...input,claims:fixtureReviewedClaims({...input,claims:input.claims||[]})});
import { initialGaps } from "./planning";
import { renderResearchReport } from "./artifacts";

const usage:UsageRecord={purpose:"fixture",model:"fixture",inputTokens:10,outputTokens:10,totalTokens:20,durationMs:1,estimatedCostUsd:null,status:"success",createdAt:new Date(0).toISOString()};
const plan:ResearchPlan={objective:"Why do independent developers change API tools?",targetUsers:"Independent developers",markets:[{language:"en",priority:1},{language:"zh",priority:1}],hypotheses:[{id:"opaque-hypothesis-original",question:"Recurring workflow trouble",importance:"core",requiresDirectFeedback:false}],sourceIds:["github"],tasks:[],assumptions:[]};
function evidence(id="opaque-original",change:Partial<EvidenceRecord>={}):EvidenceRecord{return {id,sourceId:"github",externalId:id,url:`https://github.com/example/repo/issues/${id}`,text:"Before context. I repeat the same broken workflow every day. After context.",kind:"discussion",retrievedAt:"2026-09-29T00:00:00.000Z",language:"en",method:"api",completeness:"full",independentKey:id,contentHash:`hash-${id}`,hypothesisIds:[plan.hypotheses[0].id],...change};}
function claim(e:EvidenceRecord,change:Partial<ResearchClaim>={}):ResearchClaim{return {hypothesisId:e.hypothesisIds[0],language:e.language as "en"|"zh",region:e.market,semanticKey:"workflow",statement:"Daily repeated workflow pain",stance:"support",citations:[{evidenceId:e.id,quote:e.text}],evidenceIds:[e.id],independentKeys:[e.independentKey],limitations:[],relation:"new",...change};}
type Context={activeHypothesisRefs:string[];goal:{objective:string;markets:Array<{ref:string;language:string;region?:string}>};claims:Array<{ref:string;hypothesisRef:string;stance:string;refs:string[]}>;sources:Array<{ref:string;language:string;region?:string;regionVerified:boolean}>;citationCatalog:Array<{ref:string;sourceRef:string;hypothesisRefs:string[];quote:string;before:string;after:string}>;gaps:Array<{ref:string;hypothesisRef:string;marketRef:string;kind:string;frozen:boolean}>;frozenFindings:Array<{hypothesisRef:string;supportRefs:string[];opposeRefs:string[]}>;coverage:{unverifiedLanguageRecords:number}};
type Output={findings:Array<{hypothesisRef:string;status:"supported"|"refuted"|"conflicted"|"insufficient";supportRefs:string[];opposeRefs:string[];contextRefs?:string[];rationale:string;gaps:string[]}>;sufficiency:"sufficient"|"partial"|"insufficient";opportunity:"promising"|"uncertain"|"unpromising";summary:string;markets:Array<{marketRef:string;summary:string;refs:string[]}>;conflicts:string[];unknowns:string[];nextActions:string[];needsUserEvidence:boolean;needsPublicEvidence:boolean;gapUpdates:Array<{gapRef:string;status:ResearchGap["status"];refs:string[];limitation?:string}>;paymentRefs:string[];oppositionDismissals?:Array<{claimRef:string;reason:string}>};
function answer(context:Context):Output{
  const findings=context.activeHypothesisRefs.map(h=>{
    const oppose=context.claims.filter(c=>c.hypothesisRef===h&&c.stance==="oppose").flatMap(c=>c.refs);
    const support=context.claims.filter(c=>c.hypothesisRef===h&&c.stance==="support").flatMap(c=>c.refs);
    const contextRefs=context.claims.filter(c=>c.hypothesisRef===h&&c.stance==="context").flatMap(c=>c.refs);
    return {hypothesisRef:h,status:(support.length&&oppose.length?"conflicted":support.length?"supported":oppose.length?"refuted":"insufficient") as Output["findings"][number]["status"],supportRefs:[...new Set(support)],opposeRefs:[...new Set(oppose)],contextRefs:[...new Set(contextRefs)],rationale:"Fixture reading only",gaps:[]};
  });
  const selected=new Set([...findings,...context.frozenFindings].flatMap(f=>[...f.supportRefs,...f.opposeRefs]));
  return {findings,sufficiency:"partial",opportunity:"uncertain",summary:"Fixture comparison, not a build recommendation",markets:context.goal.markets.map(m=>({marketRef:m.ref,summary:"Fixture scope",refs:context.citationCatalog.filter(q=>{const s=context.sources.find(s=>s.ref===q.sourceRef)!;return selected.has(q.ref)&&s.language===m.language&&(!m.region||(s.regionVerified&&s.region===m.region));}).map(q=>q.ref)})),conflicts:[],unknowns:[],nextActions:["Validate missing behavior"],needsUserEvidence:true,needsPublicEvidence:true,gapUpdates:[],paymentRefs:[]};
}
function respond(edit?:(output:Output,context:Context)=>void){model.json.mockImplementation(async (_user:string,_purpose:string,_system:string,raw:Context)=>{const context=fixtureLegacyContext(raw) as Context,output=answer(context);edit?.(output,context);return {data:fixtureSelectionWire(output,raw),usage};});}
const run=(overrides:Partial<Parameters<typeof evaluateResearch>[0]>={})=>{const e=evidence();return evaluateResearch({userId:"fixture-owner",plan,evidence:[e],claims:[claim(e)],...overrides});};
beforeEach(()=>{model.json.mockReset();respond();});

describe("field-local final narrative defense (researchJson stub; no model repair simulated)",()=>{
  const failure=async(promise:ReturnType<typeof run>)=>{try{await promise;throw Error("Expected narrative failure");}catch(error){expect(error).toBeInstanceOf(ResearchNarrativeError);return error as ResearchNarrativeError;}};
  it.each([
    ["rationale",["findings",0,"rationale"]],
    ["findingGap",["findings",0,"gaps",0]],
    ["market",["markets",0,"summary"]],
    ["summary",["summary"]],
    ["conflicts",["conflicts",0]],
    ["unknowns",["unknowns",0]],
    ["nextActions",["nextActions",0]],
  ] as const)("pinpoints unselected registered qN in %s without expanding permission",async(field,path)=>{
    respond(out=>{
      out.findings[0].supportRefs=[];out.markets.forEach(m=>m.refs=[]);
      const text="PRIVATE_GENERATED_PROSE mentions q0";
      if(field==="rationale")out.findings[0].rationale=text;
      else if(field==="findingGap")out.findings[0].gaps=[text];
      else if(field==="market")out.markets[0].summary=text;
      else if(field==="summary")out.summary=text;
      else out[field]=[text];
    });
    const error=await failure(run());
    expect(error.code).toBe("RESEARCH_NARRATIVE_REFERENCE");
    expect(error.diagnostics).toMatchObject({reason:"citation_scope",path,reference:"q0",referenceKind:"q",allowedRefs:[],allowedRefCount:0,allowedRefsTruncated:false});
    expect(error.message).toContain(JSON.stringify(path));expect(error.message).not.toContain("PRIVATE_GENERATED_PROSE");expect(error.message).not.toContain("opaque-original");
    expect(model.json).toHaveBeenCalledOnce();
    expect(model.json.mock.calls[0][5]).toMatchObject({registeredOnly:true,candidateValidation:expect.any(Function)});
  });
  it("keeps diagnostic array indices aligned with the original output before canonical deduplication",async()=>{
    respond(out=>{out.findings[0].supportRefs=[];out.markets.forEach(m=>m.refs=[]);out.unknowns=["Repeated note","Repeated note","q0 is outside the selected scope"];});
    expect((await failure(run())).diagnostics.path).toEqual(["unknowns",2]);
  });
  it.each(["open","user_required"] as const)("does not allow background citations in a %s gap limitation with empty factual refs",async status=>{
    const e=evidence(),c=claim(e,{stance:"context"});
    respond((out,ctx)=>{out.gapUpdates=[{gapRef:ctx.gaps[0].ref,status,refs:[],limitation:"q0 gives background, not a factual answer"}];});
    const error=await failure(run({evidence:[e],claims:[c]}));
    expect(error.diagnostics).toMatchObject({path:["gapUpdates",0,"limitation"],reference:"q0",allowedRefs:[]});
    const contract=model.json.mock.calls[0][3].outputContract.narrativeReferences;
    expect(contract["gapUpdates[i].limitation"]).toContain("refs:[] means no qN");
    expect(model.json.mock.calls[0][2]).toContain("regardless of whether status is open, answered or user_required");
  });
  it("does not regenerate a failed field or relocate its reference into an unchanged finding",async()=>{
    const e=evidence("PRIVATE_SOURCE_ID"),c=claim(e,{stance:"context"});
    respond((out,ctx)=>{
      out.gapUpdates=[{gapRef:ctx.gaps[0].ref,status:"open",refs:[],limitation:"PRIVATE_PROSE q0 provides background"}];
    });
    const error=await failure(run({evidence:[e],claims:[c]}));
    expect(error.diagnostics).toMatchObject({path:["gapUpdates",0,"limitation"],reference:"q0",allowedRefs:[]});
    expect(JSON.stringify(error.diagnostics)).not.toMatch(/PRIVATE_PROSE|PRIVATE_SOURCE_ID|opaque-hypothesis/);
    expect(model.json).toHaveBeenCalledOnce();
  });
  it("retains context and factual-gap boundaries for an independently valid limited statement",async()=>{
    const e=evidence("PRIVATE_SOURCE_ID"),c=claim(e,{stance:"context"});
    respond((out,ctx)=>{out.gapUpdates=[{gapRef:ctx.gaps[0].ref,status:"open",refs:[],limitation:"Direct user behavior remains unverified"}];});
    const result=await run({evidence:[e],claims:[c]});
    expect(result.evaluation.hypotheses[0].contextCitations).toEqual(c.citations);
    expect(result.evaluation.hypotheses[0].gaps).toEqual([]);
    expect(result.evaluation.hypotheses[0].supportingEvidenceIds).toEqual([]);
    expect(result.gaps.every(g=>g.status==="open")).toBe(true);
    expect(evaluationInformationKeys(result.evaluation,result.gaps,[e])).toEqual([]);
    expect(model.json).toHaveBeenCalledOnce();
  });
  it("reports allowed selected short refs but never the unselected source identity or text",async()=>{
    const one=evidence("PRIVATE_FIRST"),two=evidence("PRIVATE_SECOND",{text:"PRIVATE_ORIGINAL_TEXT"});let selected="",unselected="";
    respond((out,ctx)=>{[selected,unselected]=ctx.claims.flatMap(c=>c.refs);out.findings[0].supportRefs=[selected];out.markets[0].refs=[selected];out.findings[0].rationale=`PRIVATE_EXPLANATION cites ${unselected}`;});
    const error=await failure(run({evidence:[one,two],claims:[claim(one),claim(two)]}));
    expect(error.diagnostics).toMatchObject({reference:unselected,allowedRefs:[selected],allowedRefCount:1});expect(error.message).not.toContain("PRIVATE_");
  });
  it("does not let a registered quotation cross hypothesis or market narrative scope",async()=>{
    const p={...plan,hypotheses:[...plan.hypotheses,{...plan.hypotheses[0],id:"PRIVATE_SECOND_HYPOTHESIS"}]};
    const one=evidence(),two=evidence("two",{hypothesisIds:[p.hypotheses[1].id]});
    respond((out,ctx)=>{out.findings[0].rationale=ctx.claims.find(c=>c.hypothesisRef==="h1")!.refs[0];});
    const crossHyp=await failure(run({plan:p,evidence:[one,two],claims:[claim(one),claim(two)]}));
    expect(crossHyp.diagnostics).toMatchObject({reason:"citation_hypothesis",path:["findings",0,"rationale"]});expect(crossHyp.message).not.toContain("PRIVATE_");
    model.json.mockReset();respond(out=>{out.markets[1].summary="q0 belongs to the other language";});
    expect((await failure(run())).diagnostics).toMatchObject({path:["markets",1,"summary"],reference:"q0",allowedRefs:[]});
  });
  it("uses canonical hypothesis order when wire finding keys are reordered",async()=>{
    const p={...plan,hypotheses:[...plan.hypotheses,{...plan.hypotheses[0],id:"PRIVATE_SECOND_HYPOTHESIS"}]};
    const one=evidence(),two=evidence("PRIVATE_SECOND_EVIDENCE",{hypothesisIds:[p.hypotheses[1].id]});let foreign="";
    respond((out,ctx)=>{
      foreign=ctx.claims.find(c=>c.hypothesisRef==="h1")!.refs[0];out.findings.reverse();
      const target=out.findings.find(f=>f.hypothesisRef==="h0")!;target.supportRefs=[];target.rationale=`PRIVATE_EXPLANATION incorrectly cites ${foreign}`;
    });
    const error=await failure(run({plan:p,evidence:[one,two],claims:[claim(one),claim(two)]}));
    expect(error.diagnostics).toMatchObject({reason:"citation_hypothesis",path:["findings",0,"rationale"],scope:{hypothesisRef:"h0"},reference:foreign,allowedRefs:[]});
    expect(error.message).not.toContain("PRIVATE_");
    expect(model.json).toHaveBeenCalledOnce();
  });
  it("restricts dismissal narrative to its own candidate rather than other opposition",async()=>{
    const one=evidence("one"),two=evidence("two");let own="",other="";
    respond((out,ctx)=>{
      const first=ctx.claims[0],second=ctx.claims[1];own=first.refs[0];other=second.refs[0];
      out.findings[0].opposeRefs=[];out.markets.forEach(m=>m.refs=[]);
      out.oppositionDismissals=ctx.claims.map(c=>({claimRef:c.ref,reason:c===first?`Misapplies ${other}`:"Not adopted because the interpretation remains uncertain"}));
    });
    const error=await failure(run({evidence:[one,two],claims:[claim(one,{stance:"oppose"}),claim(two,{stance:"oppose"})]}));
    expect(error.diagnostics).toMatchObject({path:["oppositionDismissals",0,"reason"],reference:other,allowedRefs:[own]});
  });
  it.each(["q99999999999999999999999999999999","[evidence:PRIVATE_UNREGISTERED_ID]"])("does not echo unregistered narrative input %s into diagnostics",async bad=>{
    respond(out=>{out.findings[0].rationale=`PRIVATE_MODEL_PROSE ${bad}`;});
    const error=await failure(run());expect(error.diagnostics.reference).toBeUndefined();expect(error.diagnostics.allowedRefs).toEqual(["q0"]);
    expect(error.message).not.toContain(bad);expect(error.message).not.toContain("PRIVATE_");
  });
  it.each(["h1","m0","g0"])("reports server-owned scope alternatives for %s narrative aliases",async ref=>{
    const p={...plan,hypotheses:[...plan.hypotheses,{...plan.hypotheses[0],id:"second"}]};
    respond(out=>{if(ref==="h1")out.findings[0].rationale="h1";else out.markets[1].summary=ref;});
    const error=await failure(run({plan:p}));
    expect(error.diagnostics).toMatchObject({reference:ref,referenceKind:ref[0]});expect(error.diagnostics.allowedRefs).not.toContain(ref);
  });
});

describe("semantic role and narrative scope enforcement (fixtures only)",()=>{
  it("does not improve a verdict by withholding undecided potential counterevidence",async()=>{
    const p={...plan,markets:[{language:"en" as const,priority:1}]};
    const originals=[evidence("one"),evidence("two"),evidence("against")];
    const source={userId:"fixture",plan:p,evidence:originals,claims:originals.map((e,i)=>claim(e,{stance:i===2?"oppose":"support"}))};
    source.claims=fixtureReviewedClaims(source);
    const withheld=source.claims[2].quoteFidelityChecks![0];withheld.verdict="uncertain";withheld.fields[0].assertions[0].assessment="uncertain";
    respond(out=>{out.sufficiency="sufficient";out.opportunity="promising";out.needsPublicEvidence=false;out.needsUserEvidence=false;});
    const result=await evaluateResearchActual(source);
    expect(result.evaluation.hypotheses[0].supportingEvidenceIds.sort()).toEqual(["one","two"]);
    expect(result.evaluation.hypotheses[0].opposingEvidenceIds).toEqual([]);
    expect(result.evaluation.hypotheses[0].status).toBe("insufficient");
    expect(result.evaluation.sufficiency).not.toBe("sufficient");expect(result.evaluation.opportunity).toBe("uncertain");
    expect(result.evaluation.unknowns.join(" ")).toContain("not improved by removing contrary material");
    expect(result.evaluation.semanticReviewSummary?.quoteFidelity).toMatchObject({passed:2,uncertain:1});
    expect(result.evaluation.semanticReviewSummary?.audits.some(a=>a.evidenceId==="against"&&a.role==="oppose")).toBe(true);
  });
  const reviewed=(role:"support"|"oppose"|"context"|"irrelevant",grounding:"explicit"|"qualified"|"unsupported"="explicit")=>{
    const e=evidence(),input={plan,evidence:[e],claims:[claim(e)]};input.claims=fixtureReviewedClaims(input);
    const r=input.claims[0].semanticReview!.citations[0];r.role=role;r.grounding=grounding;
    if(grounding==="unsupported")delete r.groundedStatement;
    if(role==="irrelevant")r.audienceFit="mismatch";
    return {...input,claims:fixtureFidelityClaims(input),userId:"fixture"};
  };
  it("does not turn unreviewed old claims into approved evidence",async()=>{
    const e=evidence();const result=await evaluateResearchActual({userId:"fixture",plan,evidence:[e],claims:[claim(e)]});
    expect(result.evaluation.hypotheses[0].supportingEvidenceIds).toEqual([]);
    expect(result.evaluation.semanticReviewSummary).toMatchObject({totalCitationUnits:1,reviewedCitationUnits:0,pendingCitationUnits:1});
    expect(model.json.mock.calls[0][3].citationCatalog).toEqual([]);
  });
  it("discloses distinct originals without candidate claims even when all candidate units were reviewed",async()=>{
    const one=evidence("one"),two=evidence("two"),three=evidence("three");
    const result=await run({evidence:[one,two,three],claims:[claim(one),claim(one,{semanticKey:"another-interpretation"})]});
    expect(result.evaluation.semanticReviewSummary).toMatchObject({totalCitationUnits:2,reviewedCitationUnits:2,pendingCitationUnits:0});
    expect(model.json.mock.calls[0][3].coverage).toMatchObject({authorizedOriginalRecords:3,originalRecordsWithEligibleClaimUnits:1,originalRecordsWithoutEligibleClaimUnits:2});
    expect(result.evaluation.unknowns.join(" ")).toContain("2 originals have no eligible candidate claims");
    expect(result.evaluation.unknowns.join(" ")).toContain("not full-corpus semantic reading");
  });
  it("includes every interpretation when distinct original groups fit, and reports corpus, window and citation counts separately",async()=>{
    const one=evidence("repeated"),alternative=evidence("alternative",{text:"A differently positioned alternative product is advertised."}),unused=evidence("no-claim");
    const claims=[claim(alternative,{stance:"context"}),...Array.from({length:140},(_,i)=>claim(one,{semanticKey:`interpretation-${i}`,statement:`Retained interpretation ${i}`}))];
    const result=await run({evidence:[one,alternative,unused],claims});
    const context=fixtureLegacyContext(model.json.mock.calls[0][3]);
    expect(context.claims).toHaveLength(141);expect(context.citationCatalog).toHaveLength(2);
    expect(context.claims.filter((c:{stance:string})=>c.stance==="support").every((c:{refs:string[]})=>c.refs[0]===context.claims.find((c:{stance:string})=>c.stance==="support").refs[0])).toBe(true);
    expect(context.coverage).toMatchObject({authorizedOriginalRecords:3,originalRecordsWithEligibleClaimUnits:2,eligibleOriginalUnits:2,selectedOriginalUnits:2,omittedOriginalUnits:0,eligibleInterpretations:141,selectedInterpretations:141,windowLimitOriginalUnits:128});
    const scope=result.evaluation.unknowns.find(s=>s.startsWith("Server evaluation scope:"))!;
    expect(scope).toContain("2/2 scoped original quotation groups and 141/141 reviewed interpretations");
    expect(scope).toContain("Final finding citations: 2 distinct original records (1 verdict, 1 context");
    expect(scope).toContain("Groups are not independent sources");expect(result.evaluation.unknowns.some(s=>s.includes("subset of claims"))).toBe(false);
    expect(renderResearchReport(plan,result.evaluation,[one,alternative,unused])).toContain(scope);
  });
  it("retains different roles and grounding on one original without allowing both factual sides",async()=>{
    const e=evidence("mixed"),claims=[claim(e,{stance:"support"}),claim(e,{stance:"oppose",semanticKey:"contrary"}),claim(e,{stance:"context",semanticKey:"qualified"})];
    respond(out=>{out.findings[0].supportRefs=[];out.findings[0].status="refuted";});
    const result=await run({evidence:[e],claims});
    const context=fixtureLegacyContext(model.json.mock.calls[0][3]);
    expect(context.coverage).toMatchObject({eligibleOriginalUnits:1,selectedOriginalUnits:1,eligibleInterpretations:3,selectedInterpretations:3});
    expect(context.claims.map((c:{stance:string})=>c.stance).sort()).toEqual(["context","oppose","support"]);
    expect(context.claims.map((c:{semanticReview:{grounding:string}})=>c.semanticReview.grounding).sort()).toEqual(["explicit","explicit","qualified"]);
    expect(context.citationCatalog).toHaveLength(1);expect(context.allowedRoleRefsByHypothesis.h0).toEqual({support:["q0"],oppose:["q0"],context:["q0"]});
    expect(result.evaluation.hypotheses[0].opposingEvidenceIds).toEqual([e.id]);
    respond();await expect(run({evidence:[e],claims})).rejects.toThrow("same evidence cannot both support and oppose");
  });
  it("discloses genuine group omissions, retains opposing groups first, and never calls the bounded subset sufficient",async()=>{
    const p={...plan,markets:[{language:"en" as const,priority:1}]};
    const originals=Array.from({length:130},(_,i)=>evidence(`source-${i}`,{text:`Original developer observation ${i}.`}));
    const claims=originals.map((e,i)=>claim(e,{stance:i<2?"oppose":"support",semanticKey:`observation-${i}`}));
    respond(out=>{out.sufficiency="sufficient";out.needsPublicEvidence=false;out.needsUserEvidence=false;});
    const result=await run({plan:p,evidence:originals,claims});
    expect(model.json.mock.calls[0][3].coverage).toMatchObject({eligibleOriginalUnits:130,selectedOriginalUnits:128,omittedOriginalUnits:2,eligibleInterpretations:130,selectedInterpretations:128,omittedOpposingOriginalUnits:0});
    expect(result.evaluation.hypotheses[0].opposingEvidenceIds.sort()).toEqual(originals.slice(0,2).map(e=>e.id).sort());
    expect(result.evaluation.sufficiency).toBe("partial");expect(result.evaluation.unknowns.some(s=>s.includes("2 scoped original quotation groups (2 interpretations) remain outside"))).toBe(true);
  });
  it("reports an empty window and zero cited originals without treating coverage completion as evidence",async()=>{
    const result=await run({evidence:[],claims:[]});
    expect(model.json.mock.calls[0][3].coverage).toMatchObject({authorizedOriginalRecords:0,eligibleOriginalUnits:0,selectedOriginalUnits:0,omittedOriginalUnits:0,eligibleInterpretations:0,selectedInterpretations:0});
    expect(result.evaluation.sufficiency).toBe("insufficient");
    expect(result.evaluation.unknowns.find(s=>s.startsWith("Server evaluation scope:"))).toContain("Final finding citations: 0 distinct original records");
  });
  it("counts frozen citations separately without spending active-window slots or reclassifying frozen interpretations",async()=>{
    const p={...plan,hypotheses:[...plan.hypotheses,{...plan.hypotheses[0],id:"frozen-hypothesis"}]};
    const active=evidence("active"),frozen=evidence("frozen",{hypothesisIds:[p.hypotheses[1].id]});
    const options={plan:p,evidence:[active,frozen],claims:[claim(active),claim(frozen)]};
    const first=await run(options);model.json.mockClear();
    const second=await run({...options,previous:first.evaluation,gaps:first.gaps,dirtyHypothesisIds:[p.hypotheses[0].id]});
    const context=model.json.mock.calls[0][3];
    expect(context.coverage).toMatchObject({authorizedOriginalRecords:2,activeHypotheses:1,frozenHypotheses:1,eligibleOriginalUnits:1,selectedOriginalUnits:1,selectedInterpretations:1});
    expect(context.frozenFindings).toHaveLength(1);expect(context.citationCatalog).toHaveLength(2);
    expect(second.evaluation.hypotheses.find(f=>f.hypothesisId===p.hypotheses[1].id)).toEqual(first.evaluation.hypotheses.find(f=>f.hypothesisId===p.hypotheses[1].id));
    expect(second.evaluation.unknowns.find(s=>s.startsWith("Server evaluation scope:"))).toContain("including 1 records from 1 frozen findings");
  });
  it("keeps context citations separate from factual market coverage and verdict references",async()=>{
    const input=reviewed("context","qualified"),result=await evaluateResearchActual(input);
    expect(result.evaluation.hypotheses[0]).toMatchObject({status:"insufficient",supportingEvidenceIds:[],opposingEvidenceIds:[],citations:[],contextCitations:input.claims[0].citations});
    expect(result.evaluation.marketFindings.every(m=>m.evidenceIds.length===0)).toBe(true);
    expect(result.evaluation.semanticReviewSummary?.audits[0].role).toBe("context");
  });
  it("allows selected background market citations but never turns them into validation or progress",async()=>{
    respond(out=>{out.markets[0].refs=["q0"];out.markets[0].summary="Background availability only";out.sufficiency="sufficient";out.opportunity="promising";out.needsPublicEvidence=false;});
    const input=reviewed("context","qualified"),result=await evaluateResearchActual(input);
    expect(result.evaluation.marketFindings[0].evidenceIds).toEqual([input.evidence[0].id]);
    expect(result.evaluation.marketFindings[0].summary).toContain("Background citation limitation");
    expect(result.evaluation.marketFindings[0].summary).toContain(`[evidence:${input.evidence[0].id}]`);
    expect(result.evaluation).toMatchObject({sufficiency:"insufficient",opportunity:"uncertain"});
    expect(result.evaluation.hypotheses[0]).toMatchObject({status:"insufficient",citations:[],supportingEvidenceIds:[],opposingEvidenceIds:[]});
    expect(evaluationInformationKeys(result.evaluation,result.gaps,input.evidence)).toEqual([]);
    expect(result.gaps.every(g=>g.status==="open")).toBe(true);
    expect(result.evaluation.unknowns.some(u=>u.includes("Market coverage is incomplete: en"))).toBe(true);
    expect(result.evaluation.unknowns.some(u=>u.includes("payment remains unknown"))).toBe(true);
    const context=model.json.mock.calls[0][3];expect(context.allowedFactualRefsByMarket.m0).toEqual([]);expect(context.allowedContextRefsByMarket.m0).toEqual(["q0"]);expect(Object.values(context.allowedFactualRefsByGap).every(refs=>(refs as string[]).length===0)).toBe(true);
  });
  it("does not infer market coverage from a background quote sharing a source ID with a fact",async()=>{
    const e=evidence("two-passages",{text:"Factual pain. Background product."});
    const cs=[claim(e,{semanticKey:"fact",citations:[{evidenceId:e.id,quote:"Factual pain."}]}),claim(e,{semanticKey:"background",stance:"context",citations:[{evidenceId:e.id,quote:"Background product."}]})];
    respond((out,c)=>{out.markets[0].refs=c.claims.filter(cl=>cl.stance==="context").flatMap(cl=>cl.refs);out.sufficiency="sufficient";out.needsPublicEvidence=false;});
    const result=await run({evidence:[e],claims:cs});
    expect(result.evaluation.marketFindings[0].evidenceIds).toEqual([e.id]);expect(result.evaluation.unknowns.some(u=>u.includes("Market coverage is incomplete: en"))).toBe(true);
  });
  it("rejects background payment references even when legitimately selected by market and finding",async()=>{
    respond(out=>{out.markets[0].refs=["q0"];out.paymentRefs=["q0"];});
    await expect(evaluateResearchActual(reviewed("context","qualified"))).rejects.toThrow("Payment reference must already be cited");
  });
  it("does not publish a market quote that was not selected by a finding",async()=>{
    respond(out=>{out.findings[0].contextRefs=[];out.markets[0].refs=["q0"];});
    await expect(evaluateResearchActual(reviewed("context","qualified"))).rejects.toThrow("Market reference must also be selected");
  });
  it("keeps empty-catalog market fallback unknown rather than treating successful JSON as validation",async()=>{
    respond(out=>{out.sufficiency="sufficient";out.opportunity="promising";out.needsPublicEvidence=false;});
    const result=await run({evidence:[],claims:[]});expect(result.evaluation).toMatchObject({sufficiency:"insufficient",opportunity:"uncertain"});
    expect(result.evaluation.marketFindings.every(m=>m.evidenceIds.length===0)).toBe(true);
    const context=model.json.mock.calls[0][3];expect(context.allowedRefsByMarket).toEqual({m0:[],m1:[]});expect(context.allowedContextRefsByMarket).toEqual({m0:[],m1:[]});
  });
  it.each(["support","oppose"])("rejects upgrading background into %s",async role=>{
    respond(out=>{out.findings[0][role==="support"?"supportRefs":"opposeRefs"]=["q0"];});
    await expect(evaluateResearchActual(reviewed("context","qualified"))).rejects.toThrow("semantic role mismatch");
  });
  it("does not transfer irrelevant game claims into evaluation facts while retaining AI audit",async()=>{
    const result=await evaluateResearchActual(reviewed("irrelevant","unsupported"));
    expect(fixtureLegacyContext(model.json.mock.calls[0][3]).claims).toEqual([]);expect(model.json.mock.calls[0][3].citationCatalog).toEqual([]);
    expect(result.evaluation.semanticReviewSummary?.audits[0]).toMatchObject({role:"irrelevant",grounding:"unsupported",originalStatement:"Daily repeated workflow pain"});
  });
  it("keeps unsupported context only in audit, without authorizing a background quotation",async()=>{
    const result=await evaluateResearchActual(reviewed("context","unsupported"));
    expect(fixtureLegacyContext(model.json.mock.calls[0][3]).claims).toEqual([]);expect(model.json.mock.calls[0][3].citationCatalog).toEqual([]);
    expect(result.evaluation.semanticReviewSummary?.audits[0]).toMatchObject({role:"context",grounding:"unsupported",originalStatement:"Daily repeated workflow pain"});
  });
  it("does not let context answer a factual gap",async()=>{
    respond((out,c)=>{out.gapUpdates=[{gapRef:c.gaps[0].ref,status:"answered",refs:["q0"]}];});
    await expect(evaluateResearchActual(reviewed("context","qualified"))).rejects.toThrow("Gap reference must be selected");
  });
  it("resolves selected narrative aliases without rewriting original text",async()=>{
    const e=evidence("original",{text:"Original text mentions the literal code q0 in a workflow."});
    respond(out=>{out.findings[0].rationale="q0 relates to h0";out.markets[0].summary="q0 in m0";});
    const result=await run({evidence:[e],claims:[claim(e)]});
    expect(result.evaluation.hypotheses[0].rationale).toBe(`[evidence:original] relates to [hypothesis:${plan.hypotheses[0].id}]`);
    expect(result.evaluation.hypotheses[0].citations?.[0].quote).toBe(e.text);
  });
  it("rejects an unknown narrative qN instead of leaving an untraceable alias",async()=>{
    respond(out=>{out.findings[0].rationale="q999 demonstrates the hypothesis";});await expect(run()).rejects.toThrow("Unknown or mismatched original citation");
  });
  it("rejects model-authored direct evidence markers even when an ID happens to exist",async()=>{
    respond(out=>{out.findings[0].rationale="Unregistered [evidence:opaque-original]";});await expect(run()).rejects.toThrow("direct evidence IDs");
  });
  it("reassesses an old conclusion without semantic audit even after its claims are reviewed",async()=>{
    const input=reviewed("support"),p={...plan,hypotheses:[...plan.hypotheses,{...plan.hypotheses[0],id:"dirty"}]};input.plan=p;input.claims=fixtureReviewedClaims(input);
    const previous={hypotheses:[{hypothesisId:plan.hypotheses[0].id,status:"supported",supportingEvidenceIds:[input.evidence[0].id],opposingEvidenceIds:[],rationale:"LEGACY_UNVERIFIED_RATIONALE",gaps:[],citations:input.claims[0].citations}],unknowns:[]} as unknown as ResearchEvaluation;
    await evaluateResearchActual({...input,previous,dirtyHypothesisIds:["dirty"]});expect(model.json.mock.calls[0][3].frozenFindings).toEqual([]);expect(JSON.stringify(model.json.mock.calls[0][3])).not.toContain("LEGACY_UNVERIFIED_RATIONALE");
  });
  it("exposes only registered qN for stable markers in frozen narrative, retaining original output",async()=>{
    const e=evidence("frozen-original"),p={...plan,hypotheses:[...plan.hypotheses,{...plan.hypotheses[0],id:"dirty"}]};
    const input={userId:"fixture",plan:p,evidence:[e],claims:[claim(e)]};input.claims=fixtureReviewedClaims(input);
    const rationale=`Current interpretation [evidence:${e.id}]`;
    const previous={hypotheses:[{hypothesisId:e.hypothesisIds[0],status:"supported",supportingEvidenceIds:[e.id],opposingEvidenceIds:[],rationale,gaps:[],citations:input.claims[0].citations}],unknowns:[],semanticReviewSummary:semanticReviewSummary(input)} as unknown as ResearchEvaluation;
    previous.evaluationInputPolicy=EVALUATION_INPUT_POLICY;
    const result=await evaluateResearchActual({...input,previous,dirtyHypothesisIds:["dirty"]});
    expect(model.json.mock.calls[0][3].frozenFindings[0].rationale).toBe("Current interpretation q0");
    expect(result.evaluation.hypotheses.find(h=>h.hypothesisId===e.hypothesisIds[0])?.rationale).toBe(rationale);
  });
  it("does not freeze an old-policy rationale merely because newly reviewed citation roles agree",async()=>{
    const e=evidence("policy-original"),p={...plan,hypotheses:[...plan.hypotheses,{...plan.hypotheses[0],id:"dirty"}]};
    const input={userId:"fixture",plan:p,evidence:[e],claims:[claim(e)]};input.claims=fixtureReviewedClaims(input);
    const oldSummary={...semanticReviewSummary(input),limitations:["Semantic policy revision: retired-policy."]};
    const previous={hypotheses:[{hypothesisId:e.hypothesisIds[0],status:"supported",supportingEvidenceIds:[e.id],opposingEvidenceIds:[],rationale:"OLD_POLICY_RATIONALE_WITH_WRONG_SUBFACT",gaps:[],citations:input.claims[0].citations}],unknowns:[],semanticReviewSummary:oldSummary} as unknown as ResearchEvaluation;
    previous.evaluationInputPolicy=EVALUATION_INPUT_POLICY; // Semantic-policy rejection remains independently required.
    await evaluateResearchActual({...input,previous,dirtyHypothesisIds:["dirty"]});expect(model.json.mock.calls[0][3].frozenFindings).toEqual([]);expect(JSON.stringify(model.json.mock.calls[0][3])).not.toContain("OLD_POLICY_RATIONALE");
  });
  it("normalizes a persisted gap limitation to current registered qN only in model input",async()=>{
    const gaps=initialGaps(plan);gaps[0]={...gaps[0],status:"answered",limitation:"Partial answer [evidence:opaque-original]"};
    const previous={hypotheses:[],evaluationInputPolicy:EVALUATION_INPUT_POLICY} as unknown as ResearchEvaluation;
    const result=await run({gaps,previous});
    expect(model.json.mock.calls[0][3].gaps[0].limitation).toBe("Partial answer q0");
    expect(result.gaps[0].limitation).toBe("Partial answer [evidence:opaque-original]");
  });
  it.each(["missing-original","opaque-original"])("reopens a gap whose narrative source %s cannot support its market",async id=>{
    const gaps=initialGaps(plan),index=id==="opaque-original"?7:0;gaps[index]={...gaps[index],status:"answered",limitation:`OLD_INTERPRETATION [evidence:${id}]`};
    const previous={hypotheses:[],evaluationInputPolicy:EVALUATION_INPUT_POLICY} as unknown as ResearchEvaluation;
    const result=await run({gaps,previous});expect(result.gaps[index]).toMatchObject({status:"open",limitation:undefined});
    expect(JSON.stringify(model.json.mock.calls[0][3])).not.toContain("OLD_INTERPRETATION");
  });
  it("rejects a registered cross-hypothesis narrative citation",async()=>{
    const p={...plan,hypotheses:[...plan.hypotheses,{...plan.hypotheses[0],id:"second"}]},one=evidence(),two=evidence("two",{hypothesisIds:["second"]});
    respond((out,c)=>{out.findings[0].rationale=`Based on ${c.claims.find(cl=>cl.hypothesisRef==="h1")!.refs[0]}`;});
    await expect(run({plan:p,evidence:[one,two],claims:[claim(one),claim(two)]})).rejects.toThrow("mismatched original citation");
  });
  it("unfreezes factual conclusions if their current review now only permits context",async()=>{
    const input=reviewed("context","qualified"),p={...plan,hypotheses:[...plan.hypotheses,{...plan.hypotheses[0],id:"dirty"}]};
    input.plan=p;input.claims=fixtureReviewedClaims(input);input.claims[0].semanticReview!.citations[0].role="context";
    const previous={hypotheses:[{hypothesisId:plan.hypotheses[0].id,status:"supported",supportingEvidenceIds:[input.evidence[0].id],opposingEvidenceIds:[],rationale:"Old unchecked interpretation",gaps:[],citations:input.claims[0].citations}],unknowns:[]} as unknown as ResearchEvaluation;
    await evaluateResearchActual({...input,previous,dirtyHypothesisIds:["dirty"]});expect(model.json.mock.calls[0][3].frozenFindings).toEqual([]);
  });
});

describe("compact server-bound evaluation",()=>{
  it("keeps original quotations/context once and derives IDs server-side",async()=>{
    const e=evidence(),c=claim(e,{citations:[{evidenceId:e.id,quote:"I repeat the same broken workflow every day."}]});
    const result=await run({claims:[c,{...c,semanticKey:"second-interpretation",statement:"Alternative interpretation"}]});
    const raw=model.json.mock.calls[0][3],context=fixtureLegacyContext(raw) as Context;
    expect(raw).not.toHaveProperty("claims");expect(raw).not.toHaveProperty("allowedRefsByHypothesis");expect(raw).not.toHaveProperty("allowedRoleRefsByHypothesis");
    expect(raw.findingGroups.h0.claims).toHaveLength(2);
    expect(raw.findingGroups.h0.selections).toEqual([expect.objectContaining({hypothesisRef:"h0",role:"support",quoteRef:"q0",claimRefs:expect.any(Array)})]);
    expect(context.citationCatalog).toHaveLength(1);
    expect(context.citationCatalog[0]).toMatchObject({ref:"q0",sourceRef:"s0",quote:c.citations[0].quote,before:"Before context. ",after:" After context."});
    expect(context.claims.every(c=>c.refs[0]==="q0")).toBe(true);
    expect(JSON.stringify(context.claims)).not.toContain(c.citations[0].quote);
    expect(result.evaluation.hypotheses[0].citations).toEqual(c.citations);
    expect(result.evaluation.hypotheses[0].hypothesisId).toBe(plan.hypotheses[0].id);
    expect(context.goal.objective).toBe(plan.objective);
    expect(model.json.mock.calls[0][2]).toContain("never force it into a product");
  });
  it("handles 140 long gaps without requiring immutable gap fields in the response",async()=>{
    const p={...plan,hypotheses:Array.from({length:10},(_,i)=>({...plan.hypotheses[0],id:`long-opaque-hypothesis-${i}`,question:"The authorized long original research question. ".repeat(15)}))};
    const gaps=initialGaps(p),e=evidence("long-case",{hypothesisIds:p.hypotheses.map(h=>h.id)});
    const result=await run({plan:p,evidence:[e],claims:p.hypotheses.map(h=>claim(e,{hypothesisId:h.id})),gaps});
    expect(gaps).toHaveLength(140);
    expect(result.gaps).toEqual(gaps);
    const raw=model.json.mock.calls[0][3],context=fixtureLegacyContext(raw) as Context,wire=fixtureSelectionWire(answer(context),raw);
    expect(wire.gapUpdates).toEqual([]);
    expect(JSON.stringify(wire)).not.toContain("expectedInformation");
    expect(JSON.stringify(wire).length).toBeLessThan(4000);
    expect(context.gaps.every(g=>/^g\d+$/.test(g.ref))).toBe(true);
  });
  it("changes only status/limitation while retaining original gap identity and wording",async()=>{
    respond((out,c)=>{out.gapUpdates=[{gapRef:c.gaps.find(g=>g.kind==="audience"&&g.marketRef==="m0")!.ref,status:"answered",refs:["q0"],limitation:"Narrow audience sample"}];});
    const original=initialGaps(plan),result=await run({gaps:original});
    expect(result.gaps[0]).toEqual({...original[0],status:"answered",limitation:"Narrow audience sample"});
    expect(result.gaps.slice(1)).toEqual(original.slice(1));
  });
  it.each(["invented","q999"])("rejects unknown citation %s without whole-response regeneration",async ref=>{
    respond(out=>{out.findings[0].supportRefs=[ref];});
    await expect(run()).rejects.toThrow("Invalid evaluation selection: unknown or mismatched original citation reference");
    expect(model.json).toHaveBeenCalledOnce();
  });
  it("rejects a quote registered only for another hypothesis",async()=>{
    const p={...plan,hypotheses:[...plan.hypotheses,{...plan.hypotheses[0],id:"other-hypothesis"}]};
    respond(out=>{out.findings[1].supportRefs=["q0"];});
    await expect(run({plan:p})).rejects.toThrow("mismatched original citation");
  });
  it("identifies the registered wire slot at the schema boundary without leaking private identifiers",async()=>{
    const p={...plan,hypotheses:[...plan.hypotheses,{...plan.hypotheses[0],id:"PRIVATE_OTHER_HYPOTHESIS"}]};
    const one=evidence("PRIVATE_FIRST_SOURCE"),two=evidence("PRIVATE_SECOND_SOURCE",{hypothesisIds:[p.hypotheses[1].id],text:"PRIVATE_SECOND_QUOTATION"});
    let foreign="";
    respond((out,c)=>{foreign=c.claims.find(c=>c.hypothesisRef==="h0")!.refs[0];out.findings.find(h=>h.hypothesisRef==="h1")!.supportRefs=[foreign];});
    const error=await run({plan:p,evidence:[one,two],claims:[claim(one),claim(two)]}).catch(e=>e);
    expect(error.message).toContain("Invalid evaluation selection");expect(error.message).not.toContain("PRIVATE_");
    expect(model.json).toHaveBeenCalledOnce();
    const raw=model.json.mock.calls[0][3],canonical=answer(fixtureLegacyContext(raw) as Context);
    canonical.findings.find(h=>h.hypothesisRef==="h1")!.supportRefs=[foreign];
    const parsed=model.json.mock.calls[0][4].safeParse(fixtureSelectionWire(canonical,raw));
    expect(parsed.success).toBe(false);
    expect(parsed.error.issues).toContainEqual(expect.objectContaining({code:"custom",path:["findings","h1","selectionRefs",0]}));
    expect(JSON.stringify(parsed.error.issues)).not.toContain("PRIVATE_");
    expect(fixtureLegacyContext(raw).allowedRefsByHypothesis.h1).not.toContain(foreign);
  });
  it("does not allow different paragraphs from one original to manufacture both sides",async()=>{
    const e=evidence();respond();
    await expect(run({claims:[claim(e,{citations:[{evidenceId:e.id,quote:"Before context."}]}),claim(e,{stance:"oppose",citations:[{evidenceId:e.id,quote:"After context."}]})]})).rejects.toThrow("same evidence cannot both support and oppose");
  });
  it("retains strongest opposing material and its context independently of support",async()=>{
    const support=evidence("support"),oppose=evidence("oppose",{text:"The old API tool already handles this well; I do not need a replacement."});
    const result=await run({evidence:[support,oppose],claims:[claim(support),claim(oppose,{stance:"oppose"})]});
    expect(result.evaluation.hypotheses[0].status).toBe("conflicted");
    expect(result.evaluation.hypotheses[0].opposingEvidenceIds).toEqual([oppose.id]);
    expect((model.json.mock.calls[0][3] as Context).citationCatalog.some(q=>q.quote===oppose.text)).toBe(true);
  });
  it("downgrades two independent supports when an opposing candidate is silently omitted",async()=>{
    const p={...plan,markets:[{language:"en" as const,priority:1}]},one=evidence("one"),two=evidence("two",{text:"A second developer loses time every week.",contentHash:"second-content"}),oppose=evidence("opposition",{text:"For this use case the current tool already works well.",contentHash:"contrary-content"});
    respond((out,c)=>{
      const opposite=new Set(c.claims.filter(c=>c.stance==="oppose").flatMap(c=>c.refs));
      out.findings[0].opposeRefs=[];out.findings[0].status="supported";
      out.markets.forEach(m=>{m.refs=m.refs.filter(ref=>!opposite.has(ref));});
      out.sufficiency="sufficient";out.needsPublicEvidence=false;
    });
    const result=await run({plan:p,evidence:[one,two,oppose],claims:[claim(one),claim(two),claim(oppose,{stance:"oppose"})]});
    expect(result.evaluation.sufficiency).toBe("partial");
    expect(result.evaluation.hypotheses[0].opposingEvidenceIds).toEqual([]);
    const limitation=result.evaluation.unknowns.find(s=>s.includes("Counterevidence candidate remains unaddressed"))!;
    expect(limitation).toContain(`[evidence:${oppose.id}]`);expect(limitation).toContain(oppose.text);
    expect(limitation).toContain("not an automatically established refutation");
    const report=renderResearchReport(p,result.evaluation,[one,two,oppose]);
    expect(report).toContain(limitation);
  });
  it("retains a non-adoption reason with stable original bindings as model interpretation in the report",async()=>{
    const p={...plan,markets:[{language:"en" as const,priority:1}]},one=evidence("one"),opposition=evidence("opposition",{text:"This statement describes a different workflow than the approved research target.",contentHash:"different-workflow"});
    respond((out,c)=>{
      const candidate=c.claims.find(c=>c.stance==="oppose")!;
      out.findings[0].opposeRefs=[];out.findings[0].status="supported";
      out.markets.forEach(m=>{m.refs=m.refs.filter(ref=>!candidate.refs.includes(ref));});
      out.oppositionDismissals=[{claimRef:candidate.ref,reason:"Different workflow; this interpretation does not refute the stated hypothesis."}];
    });
    const result=await run({plan:p,evidence:[one,opposition],claims:[claim(one),claim(opposition,{stance:"oppose"})]});
    const report=renderResearchReport(p,result.evaluation,[one,opposition]);
    expect(report).toContain("Different workflow; this interpretation does not refute");
    expect(report).toContain(`[evidence:${opposition.id}]`);
    expect(report).toContain(opposition.text);
    expect(report).toContain("Model interpretation, not a new fact");
    expect(report).not.toContain("candidate remains unaddressed");
  });
  it("does not allow contradictory or fabricated counterevidence dispositions",async()=>{
    const e=evidence();respond((out,c)=>{out.oppositionDismissals=[{claimRef:c.claims[0].ref,reason:"No reason to accept"}];});
    await expect(run({claims:[claim(e,{stance:"oppose"})]})).rejects.toThrow("both adopted and dismissed");
    respond(out=>{out.oppositionDismissals=[{claimRef:"c999",reason:"Fabricated"}];});
    await expect(run()).rejects.toThrow("Unknown or unexplained counterevidence dismissal");
  });
  it("rejects duplicate reference choices at the schema boundary and deduplicates narrative lists",async()=>{
    respond(out=>{out.conflicts=["One conflict","One conflict"];out.unknowns=["One unknown","One unknown"];out.findings[0].gaps=["One gap","One gap"];});
    const result=await run(),raw=model.json.mock.calls[0][3],context=fixtureLegacyContext(raw) as Context;
    expect(result.evaluation.conflicts).toEqual(["One conflict"]);
    expect(result.evaluation.unknowns.filter(s=>s==="One unknown")).toHaveLength(1);
    expect(result.evaluation.hypotheses[0].gaps.filter(s=>s==="One gap")).toHaveLength(1);
    const schema=model.json.mock.calls[0][4],wire=answer(context);
    wire.findings[0].supportRefs=["q0","q0"];
    expect(schema.safeParse(fixtureSelectionWire(wire,raw)).success).toBe(false);
  });
  it("rejects duplicate gaps and answered gaps with no selected original",async()=>{
    respond((out,c)=>{out.gapUpdates=[{gapRef:c.gaps[0].ref,status:"answered",refs:[]}];});
    await expect(run()).rejects.toThrow("answered gap requires original evidence");
    respond((out,c)=>{out.gapUpdates=Array(2).fill({gapRef:c.gaps[0].ref,status:"open",refs:[]});});
    await expect(run()).rejects.toThrow("Duplicate gap update");
  });
  it("does not transfer an English source into Chinese market or gap coverage",async()=>{
    respond(out=>{out.markets[1].refs=["q0"];});
    await expect(run()).rejects.toThrow("Market reference does not match original language/region");
    respond((out,c)=>{out.gapUpdates=[{gapRef:c.gaps.find(g=>g.marketRef==="m1")!.ref,status:"answered",refs:["q0"]}];});
    await expect(run()).rejects.toThrow("Gap reference does not match original language/region");
  });
  it("does not fill a GB gap from a US source or from unverified regional provenance",async()=>{
    const p={...plan,markets:[{language:"en" as const,region:"US",priority:1},{language:"en" as const,region:"GB",priority:1}]};
    const e=evidence("us",{market:"US",metadata:{marketVerified:true}});
    respond((out,c)=>{out.gapUpdates=[{gapRef:c.gaps.find(g=>g.marketRef==="m1")!.ref,status:"answered",refs:["q0"]}];});
    await expect(run({plan:p,evidence:[e],claims:[claim(e)]})).rejects.toThrow("Gap reference does not match original language/region");
    respond();const unknown={...e,metadata:{marketVerified:false}};
    const result=await run({plan:p,evidence:[unknown],claims:[claim(unknown)]});
    expect((model.json.mock.calls.at(-1)![3] as Context).citationCatalog).toEqual([]);
    expect(result.evaluation.unknowns.some(s=>s.includes("GB"))).toBe(true);
  });
  it("reports excluded unknown-language coverage without showing its text or claiming absence of demand",async()=>{
    const unknown=evidence("UNKNOWN_LANGUAGE_ID",{text:"PRIVATE_UNVERIFIED_TEXT",metadata:{languageVerified:false}});
    const result=await run({evidence:[unknown],claims:[claim(unknown)]});
    const context=model.json.mock.calls[0][3] as Context;
    expect(context.coverage.unverifiedLanguageRecords).toBe(1);
    expect(JSON.stringify(context)).not.toContain(unknown.text);
    expect(JSON.stringify(context)).not.toContain(unknown.id);
    expect(result.evaluation).toMatchObject({sufficiency:"insufficient",opportunity:"uncertain"});
    expect(result.evaluation.unknowns.some(s=>s.includes("1 authorized source records"))).toBe(true);
  });
  it("does not send excluded, revoked or obsolete original quotations in any context field",async()=>{
    const excluded=evidence("EXCLUDED",{text:"PRIVATE_EXCLUDED",metadata:{excluded:true}}),revoked=evidence("REVOKED",{text:"PRIVATE_REVOKED"}),old=claim(evidence(),{citations:[{evidenceId:evidence().id,quote:"PRIVATE_OLD_QUOTE"}]});
    await run({evidence:[evidence(),excluded],claims:[claim(evidence()),claim(excluded),claim(revoked),old],corrections:[{kind:"interpretation",hypothesisId:plan.hypotheses[0].id,evidenceId:revoked.id,reason:revoked.text}]});
    const context=JSON.stringify(model.json.mock.calls[0][3]);
    for(const text of [excluded.text,revoked.text,"PRIVATE_OLD_QUOTE"])expect(context).not.toContain(text);
  });
  it("preserves payment unknown and public follow-up independently",async()=>{
    respond(out=>{out.paymentRefs=["q0"];out.needsUserEvidence=true;out.needsPublicEvidence=true;});
    const result=await run();
    expect(result.evaluation).toMatchObject({needsUserEvidence:true,needsPublicEvidence:true,suggestedTasks:[]});
    expect(result.evaluation.unknowns.some(s=>/payment.*unverified|unverified.*payment/i.test(s))).toBe(true);
  });
  it("cannot label evidence sufficient while still requesting useful public investigation",async()=>{
    const p={...plan,markets:[{language:"en" as const,priority:1}]},one=evidence("one"),two=evidence("two",{text:"Another independent developer reports repeated time lost.",contentHash:"different-content"});
    respond(out=>{out.sufficiency="sufficient";out.opportunity="promising";out.needsPublicEvidence=true;});
    const result=await run({plan:p,evidence:[one,two],claims:[claim(one),claim(two)]});
    expect(result.evaluation.sufficiency).toBe("partial");
    expect(result.evaluation.unknowns.some(s=>s.includes("Further public evidence is still requested"))).toBe(true);
    expect(result.evaluation.summary).toContain("sufficiency=partial");
  });
  it("cannot mark public payment claims as answered behavioral verification",async()=>{
    respond((out,c)=>{out.gapUpdates=[{gapRef:c.gaps.find(g=>g.marketRef==="m0"&&g.kind==="payment_behavior")!.ref,status:"answered",refs:["q0"]}];});
    await expect(run()).rejects.toThrow("Public statements cannot resolve verified payment/behavior gaps");
    const observed=evidence("observed",{kind:"manual",metadata:{resultKind:"observed",directFeedbackVerified:true}});
    const result=await run({evidence:[observed],claims:[claim(observed)]});
    expect(result.gaps.find(g=>g.language==="en"&&g.kind==="payment_behavior")?.status).toBe("answered");
    expect(result.evaluation.unknowns.some(s=>s.includes("payment remains unknown"))).toBe(true);
  });
  it("freezes authorized unchanged findings but exposes no write path for them or their gaps",async()=>{
    const e=evidence(),unchanged=evidence("unchanged",{hypothesisIds:["unchanged-hypothesis"],text:"Unchanged exact source"});
    const p={...plan,hypotheses:[...plan.hypotheses,{...plan.hypotheses[0],id:unchanged.hypothesisIds[0]}]};
    const f={hypothesisId:unchanged.hypothesisIds[0],status:"supported" as const,supportingEvidenceIds:[unchanged.id],opposingEvidenceIds:[],rationale:"Frozen interpretation",gaps:[],citations:[{evidenceId:unchanged.id,quote:unchanged.text}]};
    const previous={hypotheses:[f],sufficiency:"partial",opportunity:"uncertain"} as ResearchEvaluation;
    const options={plan:p,evidence:[e,unchanged],claims:[claim(e),claim(unchanged)],previous,dirtyHypothesisIds:[e.hypothesisIds[0]]};
    previous.semanticReviewSummary=semanticReviewSummary({...options,claims:fixtureReviewedClaims(options)});
    previous.evaluationInputPolicy=EVALUATION_INPUT_POLICY;
    const result=await run(options);
    expect(result.evaluation.hypotheses.find(h=>h.hypothesisId===f.hypothesisId)?.citations).toEqual(f.citations);
    expect((model.json.mock.calls[0][3] as Context).activeHypothesisRefs).toEqual(["h0"]);
    respond((out,c)=>{out.gapUpdates=[{gapRef:c.gaps.find(g=>g.frozen)!.ref,status:"user_required",refs:[]}];});
    await expect(run(options)).rejects.toThrow("not an active approved gap");
    respond();await run({...options,evidence:[e]});
    const context=model.json.mock.calls.at(-1)![3] as Context;
    expect(context.activeHypothesisRefs).toEqual(["h0","h1"]);
    expect(JSON.stringify(context)).not.toContain(unchanged.text);
  });
  it.each([{market:"US",metadata:{marketVerified:false}},{market:"GB",metadata:{marketVerified:true}}])("invalidates frozen region findings after provenance changes: %j",async change=>{
    const p={...plan,markets:[{language:"en" as const,region:"US",priority:1}],hypotheses:[...plan.hypotheses,{...plan.hypotheses[0],id:"region-frozen"}]};
    const current=evidence("current",{market:"US",metadata:{marketVerified:true}}),stale=evidence("region-frozen-source",{hypothesisIds:["region-frozen"],text:"REVOKED_REGIONAL_TEXT",...change});
    const previous={hypotheses:[{hypothesisId:"region-frozen",status:"supported",supportingEvidenceIds:[stale.id],opposingEvidenceIds:[],rationale:stale.text,gaps:[],citations:[{evidenceId:stale.id,quote:stale.text}]}],sufficiency:"partial",opportunity:"uncertain"} as ResearchEvaluation;
    const oldGaps=initialGaps(p).map(g=>g.hypothesisId==="region-frozen"?{...g,status:"answered" as const,limitation:"REVOKED_GAP_LIMITATION"}:g);
    const result=await run({plan:p,evidence:[current,stale],claims:[claim(current)],previous,dirtyHypothesisIds:[current.hypothesisIds[0]],gaps:oldGaps});
    const context=model.json.mock.calls[0][3] as Context;
    expect(context.frozenFindings).toEqual([]);
    expect(context.activeHypothesisRefs).toEqual(["h0","h1"]);
    expect(JSON.stringify(context)).not.toContain(stale.text);
    expect(JSON.stringify(context)).not.toContain("REVOKED_GAP_LIMITATION");
    expect(result.gaps.filter(g=>g.hypothesisId==="region-frozen").every(g=>g.status==="open")).toBe(true);
  });
});

describe("local reevaluation preserves counterevidence review obligations",()=>{
  function fixture(){
    const p={...plan,hypotheses:[...plan.hypotheses,{...plan.hypotheses[0],id:"unchanged-hypothesis"}]};
    const originals=p.hypotheses.flatMap(h=>["en","zh"].map(language=>evidence(`${h.id}-${language}`,{hypothesisIds:[h.id],language,text:`Unique ${h.id} ${language} source`,contentHash:`hash-${h.id}-${language}`})));
    const opposition=evidence("opposition-for-unchanged",{hypothesisIds:[p.hypotheses[1].id],text:"Original evidence contradicts the unchanged hypothesis.",contentHash:"opposition-content"});
    originals.push(opposition);
    const claims=originals.map(e=>claim(e,{stance:e.id===opposition.id?"oppose":"support"}));
    return {p,originals,opposition,claims,options:{plan:p,evidence:originals,claims}};
  }
  function omitOpposition(dismiss=false){respond((out,c)=>{
    const opposed=c.claims.filter(c=>c.stance==="oppose"),refs=new Set(opposed.flatMap(c=>c.refs));
    out.findings.forEach(f=>{f.opposeRefs=[];f.status=f.supportRefs.length?"supported":"insufficient";});
    out.markets.forEach(m=>{m.refs=m.refs.filter(ref=>!refs.has(ref));});
    out.sufficiency="sufficient";out.needsPublicEvidence=false;
    if(dismiss)out.oppositionDismissals=opposed.map(c=>({claimRef:c.ref,reason:"OLD_DISMISSAL_INTERPRETATION needing independent review"}));
  });}
  it("does not become sufficient merely because a different hypothesis became dirty",async()=>{
    const f=fixture();omitOpposition();
    const first=await run(f.options);
    expect(first.evaluation.sufficiency).toBe("partial");
    const second=await run({...f.options,previous:first.evaluation,dirtyHypothesisIds:[f.p.hypotheses[0].id],gaps:first.gaps});
    expect((model.json.mock.calls.at(-1)![3] as Context).activeHypothesisRefs).toEqual(["h0","h1"]);
    expect(second.evaluation.sufficiency).toBe("partial");
    expect(second.evaluation.unknowns.some(s=>s.includes("Counterevidence candidate remains unaddressed"))).toBe(true);
  });
  it("reopens legacy findings without structured or textual review markers when opposition was never adopted",async()=>{
    const f=fixture();omitOpposition();const first=await run(f.options);
    first.evaluation.unknowns=[];
    const second=await run({...f.options,previous:first.evaluation,dirtyHypothesisIds:[f.p.hypotheses[0].id]});
    expect((model.json.mock.calls.at(-1)![3] as Context).activeHypothesisRefs).toEqual(["h0","h1"]);
    expect(second.evaluation.sufficiency).toBe("partial");
  });
  it("reassesses previously dismissed interpretations instead of silently inheriting their absence",async()=>{
    const f=fixture();omitOpposition(true);const first=await run(f.options);
    expect(first.evaluation.unknowns.some(s=>s.includes("OLD_DISMISSAL_INTERPRETATION"))).toBe(true);
    respond();const second=await run({...f.options,previous:first.evaluation,dirtyHypothesisIds:[f.p.hypotheses[0].id]});
    const context=model.json.mock.calls.at(-1)![3] as Context;
    expect(context.activeHypothesisRefs).toEqual(["h0","h1"]);
    expect(JSON.stringify(context)).not.toContain("OLD_DISMISSAL_INTERPRETATION");
    expect(second.evaluation.hypotheses.find(h=>h.hypothesisId===f.p.hypotheses[1].id)?.opposingEvidenceIds).toEqual([f.opposition.id]);
  });
  it.each(["revoked","edited","unknown_language"])("does not leak %s original text while retaining an incomplete-review limitation",async kind=>{
    const f=fixture();omitOpposition();const first=await run(f.options);
    const current=f.originals.flatMap(e=>e.id!==f.opposition.id?[e]:kind==="revoked"?[]:[{...e,...(kind==="edited"?{text:"Changed original source"}:{metadata:{languageVerified:false}})}]);
    respond((out)=>{out.sufficiency="sufficient";out.needsPublicEvidence=false;});
    const second=await run({...f.options,evidence:current,previous:first.evaluation,dirtyHypothesisIds:[f.p.hypotheses[0].id]});
    const context=model.json.mock.calls.at(-1)![3] as Context;
    expect(context.activeHypothesisRefs).toEqual(["h0","h1"]);
    expect(JSON.stringify(context)).not.toContain(f.opposition.text);
    expect(JSON.stringify(second)).not.toContain(f.opposition.text);
    expect(second.evaluation.sufficiency).not.toBe("sufficient");
    expect(second.evaluation.unknowns.some(s=>s.includes("cannot be revalidated from currently authorized"))).toBe(true);
  });
  it("uses a legacy notice only as a conservative invalidation marker when candidate rows are absent",async()=>{
    const f=fixture();omitOpposition();const first=await run(f.options);
    respond((out)=>{out.sufficiency="sufficient";out.needsPublicEvidence=false;});
    const options={...f.options,evidence:f.originals.filter(e=>e.id!==f.opposition.id),claims:f.claims.filter(c=>c.stance!=="oppose"),dirtyHypothesisIds:[f.p.hypotheses[0].id]};
    const second=await run({...options,previous:first.evaluation});
    expect(JSON.stringify(model.json.mock.calls.at(-1)![3])).not.toContain(f.opposition.text);
    expect(second.evaluation.sufficiency).toBe("partial");
    const third=await run({...options,previous:second.evaluation});
    expect(third.evaluation.sufficiency).toBe("partial");
    expect(third.evaluation.unknowns.some(s=>s.includes("cannot be revalidated"))).toBe(true);
  });
  it("still freezes explicitly adopted opposition with exact authorized originals",async()=>{
    const f=fixture();respond();const first=await run(f.options);
    const second=await run({...f.options,previous:first.evaluation,dirtyHypothesisIds:[f.p.hypotheses[0].id]});
    const context=model.json.mock.calls.at(-1)![3] as Context;
    expect(context.activeHypothesisRefs).toEqual(["h0"]);
    expect(context.frozenFindings).toHaveLength(1);
    expect(second.evaluation.hypotheses.find(h=>h.hypothesisId===f.p.hypotheses[1].id)?.citations).toEqual(first.evaluation.hypotheses.find(h=>h.hypothesisId===f.p.hypotheses[1].id)?.citations);
  });
});
