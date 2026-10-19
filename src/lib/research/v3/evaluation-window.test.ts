/** Offline window scheduling contracts, NOT semantic quality or source validation. */
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { EvidenceRecord, ResearchPlan, UsageRecord } from "../types";
import type { ResearchClaim } from "./types";
import type { EvaluationFindingGroup } from "./evaluation-selection";
const model=vi.hoisted(()=>({json:vi.fn()}));
vi.mock("../model",async original=>({...await original<typeof import("../model")>(),researchJson:model.json}));
import { balancedClaims, evaluateResearch } from "./evaluation";
import { fixtureReviewedClaims } from "./semantic-review.fixtures";

const plan:ResearchPlan={objective:"Compare original observations",targetUsers:"People doing the task",markets:[{language:"en",priority:1},{language:"zh",priority:1}],hypotheses:["alpha","beta"].map(id=>({id,question:"What is observed?",importance:"core",requiresDirectFeedback:false})),sourceIds:["github"],tasks:[],assumptions:[]};
const usage:UsageRecord={purpose:"fixture",model:"fixture",inputTokens:1,outputTokens:1,totalTokens:2,durationMs:1,estimatedCostUsd:null,status:"success",createdAt:new Date(0).toISOString()};
function record(id:string,change:Partial<EvidenceRecord>={}):EvidenceRecord{return {id,sourceId:"github",url:`https://example.invalid/${id}`,text:`Original observation ${id}.`,kind:"discussion",retrievedAt:"2026-10-03",language:"en",method:"fixture",completeness:"full",independentKey:`independent-${id}`,contentHash:`hash-${id}`,hypothesisIds:["alpha"],...change};}
function claim(e:EvidenceRecord,change:Partial<ResearchClaim>={}):ResearchClaim{return {hypothesisId:e.hypothesisIds[0],language:e.language as "en"|"zh",region:e.market,semanticKey:e.id,statement:e.text,stance:"context",citations:[{evidenceId:e.id,quote:e.text}],evidenceIds:[e.id],independentKeys:[e.independentKey],limitations:[],relation:"new",...change};}
function flood(count=180){return Array.from({length:count},(_,i)=>record(`comment-${i}`,{url:"https://example.invalid/shared-page"}));}
const ids=(claims:ResearchClaim[])=>claims.map(c=>c.citations[0].evidenceId);
type Context={activeHypothesisRefs:string[];findingGroups:Record<string,EvaluationFindingGroup>;goal:{markets:Array<{ref:string}>};sources:Array<{ref:string;url:string;independentKey:string;contentHash:string}>;citationCatalog:Array<{ref:string;sourceRef:string;quote:string;hypothesisRefs:string[]}>;coverage:Record<string,number|string>;allowedRefsByMarket:Record<string,string[]>;allowedFactualRefsByMarket:Record<string,string[]>};
beforeEach(()=>{
  model.json.mockReset().mockImplementation(async(_user:string,_purpose:string,_system:string,c:Context)=>({data:{
    findings:Object.fromEntries(c.activeHypothesisRefs.map(h=>[h,{status:"insufficient",selectionRefs:c.findingGroups[h].selections.map(s=>s.ref),rationale:"Offline fixture reading only.",gaps:[]}])) ,
    sufficiency:"sufficient",opportunity:"uncertain",summary:"Unresolved observations.",markets:c.goal.markets.map(m=>({marketRef:m.ref,summary:"Fixture scope only.",refs:c.allowedRefsByMarket[m.ref]})),conflicts:[],unknowns:[],nextActions:[],needsUserEvidence:false,needsPublicEvidence:false,gapUpdates:[],paymentRefs:[],oppositionDismissals:[],
  },usage}));
});
function run(evidence:EvidenceRecord[],claims=evidence.map(e=>claim(e))){const input={plan,evidence,claims};return evaluateResearch({userId:"fixture-owner",...input,claims:fixtureReviewedClaims(input)});}
const captured=()=>model.json.mock.calls[0][3] as Context;

describe("scoped original groups with source-family scheduling",()=>{
  it("does not let 180 recent comments from one page crowd out older other pages",()=>{
    const rare=[record("older-a"),record("older-b"),record("older-c")],busy=flood(),evidence=[...rare,...busy];
    const selected=balancedClaims(evidence.map(e=>claim(e)),128,evidence);
    expect(selected).toHaveLength(128);
    expect(ids(selected).slice(0,4)).toEqual(["comment-179","older-c","older-b","older-a"]);
    for(const e of rare)expect(ids(selected)).toContain(e.id);
    expect(new Set(ids(selected))).toHaveLength(128);
  });
  it("uses a recorded canonical URL but never rewrites citations or independence metadata",()=>{
    const rare=record("rare"),busy=flood(10).map((e,i)=>({...e,url:`https://example.invalid/shared-page?comment=${i}`,canonicalUrl:"https://example.invalid/shared-page"}));
    const evidence=[rare,...busy],claims=evidence.map(e=>claim(e)),before=JSON.stringify({evidence,claims});
    const selected=balancedClaims(claims,2,evidence);
    expect(ids(selected)).toEqual(["comment-9","rare"]);
    expect(JSON.stringify({evidence,claims})).toBe(before);
    expect(selected.every(c=>claims.includes(c))).toBe(true);
    expect(selected[0].independentKeys).toEqual([busy[9].independentKey]);
  });
  it("includes source ID in scheduling identity even for an identical recorded URL",()=>{
    const other=record("other",{sourceId:"v2ex",url:"https://example.invalid/shared-page"}),busy=flood(10),evidence=[other,...busy];
    expect(ids(balancedClaims(evidence.map(e=>claim(e)),2,evidence))).toEqual(["comment-9","other"]);
  });
  it.each(["","not a URL","javascript:ignored()","file:///local/report"])("falls back to original IDs for unavailable URL %j",url=>{
    const rare=record("rare",{url}),busy=flood(10).map(e=>({...e,url})),evidence=[rare,...busy];
    // With no valid recorded URL, no inferred family may merge these originals.
    expect(ids(balancedClaims(evidence.map(e=>claim(e)),2,evidence))).toEqual(["comment-9","comment-8"]);
  });
  it("tries a valid recorded URL after an invalid canonical URL and uses ID fallback when records are absent",()=>{
    const rare=record("rare"),busy=flood(10).map(e=>({...e,canonicalUrl:"not a URL"})),evidence=[rare,...busy],claims=evidence.map(e=>claim(e));
    expect(ids(balancedClaims(claims,2,evidence))).toEqual(["comment-9","rare"]);
    expect(ids(balancedClaims(claims,2))).toEqual(["comment-9","comment-8"]);
  });
  it("keeps every competing interpretation of a selected exact quotation",()=>{
    const one=record("one"),busy=flood(),evidence=[one,...busy];
    const interpretations=(["support","context","oppose"] as const).map((stance,i)=>claim(one,{stance,statement:`Different interpretation ${i}`,limitations:[`Limit ${i}`]}));
    const claims=[...interpretations,...busy.map(e=>claim(e))],before=JSON.stringify(claims);
    const selected=balancedClaims(claims,1,evidence);
    expect(selected).toHaveLength(3);expect(selected).toEqual([...interpretations].reverse());
    expect(JSON.stringify(claims)).toBe(before);
  });
  it("never merges hypothesis, language or region scopes despite shared original and family",()=>{
    const e=record("shared"),claims=[
      claim(e,{hypothesisId:"alpha",language:"en",region:"US"}),claim(e,{hypothesisId:"beta",language:"en",region:"US"}),
      claim(e,{hypothesisId:"alpha",language:"zh",region:"US"}),claim(e,{hypothesisId:"alpha",language:"en",region:"GB"}),
    ];
    const selected=balancedClaims(claims,4,[e]);
    expect(selected).toHaveLength(4);expect(new Set(selected.map(c=>JSON.stringify([c.hypothesisId,c.language,c.region])))).toHaveLength(4);
    expect(balancedClaims(claims,3,[e])).toHaveLength(3);
  });
  it("alternates hypothesis/market buckets as well as families inside each bucket",()=>{
    const rare=record("old-alpha-en"),busy=flood(50),zh=record("old-alpha-zh",{language:"zh"}),beta=record("old-beta",{hypothesisIds:["beta"]});
    const evidence=[rare,zh,beta,...busy],selected=balancedClaims(evidence.map(e=>claim(e)),4,evidence);
    expect(ids(selected)).toEqual(["comment-49","old-beta","old-alpha-zh","old-alpha-en"]);
  });
  it("prioritizes all opposing groups that fit, including old and new ones across buckets",()=>{
    const old=record("old-opposition"),other=record("other-opposition",{language:"zh"}),recent=record("recent-opposition",{hypothesisIds:["beta"]}),busy=flood();
    const evidence=[old,...busy,other,recent],claims=[claim(old,{stance:"oppose"}),...busy.map(e=>claim(e)),claim(other,{stance:"oppose"}),claim(recent,{stance:"oppose"})];
    expect(new Set(ids(balancedClaims(claims,3,evidence)))).toEqual(new Set([old.id,other.id,recent.id]));
    expect(balancedClaims(claims,4,evidence).slice(0,3).every(c=>c.stance==="oppose")).toBe(true);
  });
  it("does not let a background-only bucket take slots while eligible opposing groups remain",()=>{
    const opposing=Array.from({length:128},(_,i)=>record(`oppose-${i}`)),background=flood().map(e=>({...e,hypothesisIds:["beta"]})),evidence=[...opposing,...background];
    const claims=[...opposing.map(e=>claim(e,{stance:"oppose"})),...background.map(e=>claim(e))];
    const selected=balancedClaims(claims,128,evidence);
    expect(selected).toHaveLength(128);expect(selected.every(c=>c.stance==="oppose")).toBe(true);
    expect(new Set(ids(selected))).toEqual(new Set(opposing.map(e=>e.id)));
  });
  it("keeps multi-citation bundles atomic without merging their individual originals",()=>{
    const a=record("a"),b=record("b"),bundle=claim(a,{citations:[{evidenceId:a.id,quote:a.text},{evidenceId:b.id,quote:b.text}],evidenceIds:[a.id,b.id]}),second={...bundle,statement:"Competing bundle interpretation"};
    const selected=balancedClaims([bundle,second],1,[a,b]);
    expect(selected).toEqual([second,bundle]);expect(selected.every(c=>c.citations.length===2)).toBe(true);
    expect(balancedClaims([claim(a),bundle,second],2,[a,b])).toHaveLength(3);
  });
});

describe("server-owned evaluation window disclosure",()=>{
  it("reports scheduling families separately and retains quote/role/independence permissions",async()=>{
    const rare=[record("older-a"),record("older-b")],busy=flood(),evidence=[...rare,...busy],before=JSON.stringify(evidence);
    const result=await run(evidence),context=captured();
    expect(context.coverage).toMatchObject({selectionPolicy:"counterevidence-first-scoped-source-family-round-robin-v1",eligibleOriginalUnits:182,selectedOriginalUnits:128,omittedOriginalUnits:54,eligibleInterpretations:182,selectedInterpretations:128,eligibleSchedulingFamilies:3,selectedSchedulingFamilies:3,omittedOpposingOriginalUnits:0});
    expect(context.coverage.schedulingFamilyDefinition).toContain("never establish independent sources");
    expect(context.allowedFactualRefsByMarket.m0).toEqual([]);
    expect(context.findingGroups.h0.selections.every(s=>s.role==="context")).toBe(true);
    for(const e of rare)expect(context.citationCatalog.some(q=>q.quote===e.text)).toBe(true);
    for(const q of context.citationCatalog){const e=evidence.find(e=>e.text===q.quote)!;expect(context.sources.find(s=>s.ref===q.sourceRef)).toMatchObject({url:e.url,independentKey:e.independentKey,contentHash:e.contentHash});}
    expect(result.evaluation.hypotheses[0].supportingEvidenceIds).toEqual([]);
    expect(result.evaluation.unknowns.join("\n")).toContain("54 scoped original quotation groups (54 interpretations) remain outside the window");
    expect(result.evaluation.unknowns.join("\n")).toContain("not an independent-source count");
    expect(result.evaluation.sufficiency).not.toBe("sufficient");expect(JSON.stringify(evidence)).toBe(before);
    expect(model.json).toHaveBeenCalledOnce();
  });
  it("discloses omitted counterevidence when more than 128 opposing groups exist",async()=>{
    const evidence=Array.from({length:130},(_,i)=>record(`oppose-${i}`)),claims=evidence.map(e=>claim(e,{stance:"oppose"}));
    const result=await run(evidence,claims),context=captured();
    expect(context.coverage).toMatchObject({eligibleOriginalUnits:130,selectedOriginalUnits:128,omittedOriginalUnits:2,omittedOpposingOriginalUnits:2,omittedOpposingClaims:2});
    expect(context.findingGroups.h0.selections).toHaveLength(128);
    expect(context.findingGroups.h0.selections.every(s=>s.role==="oppose")).toBe(true);
    expect(result.evaluation.unknowns).toContain("2 additional counterevidence candidates were outside this bounded evaluation context and remain unresolved; no complete counterevidence review is claimed.");
    expect(result.evaluation.sufficiency).not.toBe("sufficient");expect(model.json).toHaveBeenCalledOnce();
  });
});
