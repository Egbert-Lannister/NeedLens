/** Offline authorization fixtures, not live source or semantic-quality acceptance. */
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { EvidenceRecord, ResearchEvaluation, ResearchPlan } from "../types";
import type { ResearchClaim } from "./types";
import type { EvaluationFindingGroup } from "./evaluation-selection";
const transport=vi.hoisted(()=>({request:vi.fn(),usage:vi.fn()}));
vi.mock("@/lib/ai/provider",()=>({getAiClient:async()=>({client:{chat:{completions:{create:transport.request}}},model:"fixture",label:"fixture"})}));
vi.mock("@/lib/db",()=>({prisma:{researchUsage:{create:transport.usage}}}));
import { withResearchUsage } from "../model";
import { EVALUATION_INPUT_POLICY, evaluateResearch } from "./evaluation";
import { fixtureReviewedClaims } from "./semantic-review.fixtures";
import { semanticReviewSummary } from "./semantic-review";

const plan:ResearchPlan={objective:"Compare original observations",targetUsers:"Developers",markets:[{language:"en",priority:1},{language:"zh",priority:1}],hypotheses:["alpha","beta","gamma"].map(id=>({id,question:"What is observed?",importance:"core",requiresDirectFeedback:false})),sourceIds:["github"],tasks:[],assumptions:[]};
function record(id:string,hypothesisIds=plan.hypotheses.map(h=>h.id)):EvidenceRecord{return {id,sourceId:"github",url:`https://example.invalid/${id}`,text:`Original observation ${id}.`,kind:"discussion",retrievedAt:"2026-10-03",language:"en",method:"fixture",completeness:"full",independentKey:`source-${id}`,contentHash:`hash-${id}`,hypothesisIds};}
function claim(e:EvidenceRecord,hypothesisId:string,stance:ResearchClaim["stance"]="context"):ResearchClaim{return {hypothesisId,language:"en",semanticKey:`${e.id}-${stance}`,statement:e.text,stance,citations:[{evidenceId:e.id,quote:e.text}],evidenceIds:[e.id],independentKeys:[e.independentKey],limitations:[],relation:"new"};}
type Context={activeHypothesisRefs:string[];findingGroups:Record<string,EvaluationFindingGroup>;goal:{markets:Array<{ref:string;language:string}>};sources:Array<{ref:string;url:string}>;citationCatalog:Array<{ref:string;sourceRef:string;hypothesisRefs:string[]}>;allowedRefsByMarket:Record<string,string[]>;allowedFactualRefsByMarket:Record<string,string[]>;allowedContextRefsByMarket:Record<string,string[]>;allowedFactualRefsByGap:Record<string,string[]>;gaps:Array<{ref:string;hypothesisRef:string;marketRef:string}>;frozenFindings:Array<{hypothesisRef:string;supportRefs:string[];opposeRefs:string[];contextRefs:string[]}>;coverage:{selectedOriginalUnits:number;omittedOriginalUnits:number;omittedOpposingClaims:number}};
function answer(c:Context){
  const findings=Object.fromEntries(c.activeHypothesisRefs.map(h=>[h,{status:"insufficient",selectionRefs:c.findingGroups[h].selections.map(s=>s.ref),rationale:"Fixture interpretation only.",gaps:["Direct observations remain incomplete."]}]));
  return {findings,sufficiency:"partial",opportunity:"uncertain",summary:"Unresolved questions remain.",markets:c.goal.markets.map(m=>({marketRef:m.ref,summary:"Language coverage is not regional or payment validation.",refs:c.allowedRefsByMarket[m.ref]})),conflicts:[],unknowns:[],nextActions:[],needsUserEvidence:true,needsPublicEvidence:true,gapUpdates:[] as Array<{gapRef:string;status:"open";refs:string[]}>,paymentRefs:[],oppositionDismissals:[]};
}
function respond(edit?:(value:ReturnType<typeof answer>,context:Context)=>void){transport.request.mockImplementation(async(request:{messages:Array<{content:string}>})=>{const p=JSON.parse(request.messages[1].content),c=(p.originalInput||p) as Context,value=answer(c);edit?.(value,c);return {choices:[{finish_reason:"stop",message:{content:JSON.stringify(value)}}],usage:{prompt_tokens:100,completion_tokens:50,total_tokens:150}};});}
function run(evidence:EvidenceRecord[],claims:ResearchClaim[],extra:Partial<Parameters<typeof evaluateResearch>[0]>={}){const input={plan,evidence,claims};return withResearchUsage("fixture-run",1,()=>evaluateResearch({userId:"fixture",...input,claims:fixtureReviewedClaims(input),...extra}));}
const captured=()=>JSON.parse(transport.request.mock.calls[0][0].messages[1].content) as Context;
const quoteFor=(c:Context,e:EvidenceRecord)=>c.citationCatalog.find(q=>c.sources.find(s=>s.ref===q.sourceRef)?.url===e.url)!;
function windowFixture(){
  const a=record("shared-a"),b=record("shared-b"),opposition=record("old-opposition",["alpha"]),evidence=[a,b,opposition];
  const claims=[claim(a,"alpha","support"),claim(b,"gamma","support"),claim(opposition,"alpha","oppose")];
  for(const h of plan.hypotheses)for(let i=0;i<55;i++){const e=record(`${h.id}-${i}`,[h.id]);evidence.push(e);claims.push(claim(e,h.id));}
  claims.push(claim(a,"beta"),claim(b,"beta"));
  return {evidence,claims,a,b,opposition};
}
beforeEach(()=>{transport.request.mockReset();transport.usage.mockReset().mockResolvedValue({});respond();});

describe("window-owned finding, market and gap permissions",()=>{
  it("does not authorize an omitted hypothesis through another hypothesis's registered quotation",async()=>{
    const f=windowFixture(),result=await run(f.evidence,f.claims),c=captured();
    expect(c.coverage.selectedOriginalUnits).toBe(128);expect(c.coverage.omittedOriginalUnits).toBeGreaterThan(0);
    expect(c.coverage.omittedOpposingClaims).toBe(0);
    for(const [e,h] of [[f.a,"h0"],[f.b,"h2"]] as const){
      const q=quoteFor(c,e);expect(q.hypothesisRefs).toEqual(["h1"]);
      expect(c.findingGroups[h].selections.some(s=>s.quoteRef===q.ref)).toBe(false);
      expect(c.allowedFactualRefsByMarket.m0).not.toContain(q.ref);
      expect(c.allowedContextRefsByMarket.m0).toContain(q.ref);
      for(const gap of c.gaps.filter(g=>g.hypothesisRef===h))expect(c.allowedFactualRefsByGap[gap.ref]).not.toContain(q.ref);
    }
    expect(c.allowedRefsByMarket.m1).toEqual([]);expect(c.allowedFactualRefsByMarket.m1).toEqual([]);
    const opposition=quoteFor(c,f.opposition);
    expect(c.findingGroups.h0.selections).toContainEqual(expect.objectContaining({quoteRef:opposition.ref,role:"oppose"}));
    expect(result.evaluation.hypotheses[0].opposingEvidenceIds).toContain(f.opposition.id);
    expect(result.evaluation.unknowns.some(s=>s.includes("remain outside the window"))).toBe(true);
    expect(transport.request).toHaveBeenCalledOnce();
  });
  it.each([["shared-a","h0"],["shared-b","h2"]])("rejects the old phantom gap permission for %s with self-consistent diagnostics",async(id,h)=>{
    const f=windowFixture();let ref:string|undefined;
    respond((value,c)=>{ref=quoteFor(c,f.evidence.find(e=>e.id===id)!).ref;const gap=c.gaps.find(g=>g.hypothesisRef===h&&g.marketRef==="m0")!;value.gapUpdates=[{gapRef:gap.ref,status:"open",refs:[ref]}];});
    const error=await run(f.evidence,f.claims).catch(e=>e);
    expect(error.code).toBe("INVALID_MODEL_OUTPUT");expect(transport.request).toHaveBeenCalledOnce();
    expect(transport.usage.mock.calls.map(call=>call[0].data.status)).toEqual(["failed"]);
    expect(error.diagnostics.repairAudit).toBeUndefined();
    const issues=error.diagnostics.attempts.flatMap((attempt:{issues:Array<{binding?:{rule:string;reference?:string;allowedRefs:string[]}}>})=>attempt.issues);
    const bindings=issues.filter((issue:{binding?:{reference?:string}})=>issue.binding?.reference===ref).map((issue:{binding:unknown})=>issue.binding) as Array<{rule:string;allowedRefs:string[]}>;
    expect(bindings.some(b=>b.rule==="GAP_FACTUAL_SCOPE")).toBe(true);
    for(const binding of bindings)expect(binding.allowedRefs).not.toContain(ref);
  });
  it("retains every in-window hypothesis/role interpretation of a shared original",async()=>{
    const e=record("shared");
    const cs=[claim(e,"alpha","support"),claim(e,"alpha","oppose"),claim(e,"alpha","context"),claim(e,"beta","context")];
    // Both factual readings remain choices; the existing no-both-sides rule still
    // applies to a model's verdict, so choose context without deleting candidates.
    respond((value,c)=>{for(const h of c.activeHypothesisRefs)value.findings[h].selectionRefs=c.findingGroups[h].selections.filter(s=>s.role==="context").map(s=>s.ref);});
    await run([e],cs);const c=captured(),q=quoteFor(c,e);
    expect(c.findingGroups.h0.selections.map(s=>[s.quoteRef,s.role])).toEqual([[q.ref,"support"],[q.ref,"oppose"],[q.ref,"context"]]);
    expect(c.findingGroups.h1.selections.map(s=>[s.quoteRef,s.role])).toEqual([[q.ref,"context"]]);
    expect(c.allowedFactualRefsByMarket.m0).toContain(q.ref);expect(c.allowedContextRefsByMarket.m0).toContain(q.ref);
    for(const gap of c.gaps.filter(g=>g.hypothesisRef==="h1"))expect(c.allowedFactualRefsByGap[gap.ref]).not.toContain(q.ref);
  });
  it("preserves exact frozen permissions, without inheriting other reviewed but uncited originals",async()=>{
    const a=record("frozen-fact",["alpha"]),unused=record("frozen-uncited",["alpha","beta"]),b=record("active-fact",["beta"]);
    const evidence=[a,unused,b],claims=[claim(a,"alpha","support"),claim(unused,"alpha","support"),claim(unused,"beta","context"),claim(b,"beta","support")];
    const reviewed=fixtureReviewedClaims({plan,evidence,claims});
    const previous:ResearchEvaluation={hypotheses:[{hypothesisId:"alpha",status:"supported",supportingEvidenceIds:[a.id],opposingEvidenceIds:[],rationale:"Previously confirmed source-bound observation.",gaps:[],citations:[{evidenceId:a.id,quote:a.text}]}],sufficiency:"partial",opportunity:"uncertain",summary:"Prior fixture.",marketFindings:[],conflicts:[],unknowns:[],nextActions:[],needsUserEvidence:true,needsPublicEvidence:true,suggestedTasks:[],semanticReviewSummary:semanticReviewSummary({plan,evidence,claims:reviewed})};
    previous.evaluationInputPolicy=EVALUATION_INPUT_POLICY; // Explicit current-projection positive fixture only.
    const result=await run(evidence,claims,{previous,dirtyHypothesisIds:["beta","gamma"]}),c=captured();
    expect(c.activeHypothesisRefs).toEqual(["h1","h2"]);expect(c.frozenFindings).toHaveLength(1);
    const frozen=quoteFor(c,a),unselected=quoteFor(c,unused);
    expect(c.frozenFindings[0].supportRefs).toEqual([frozen.ref]);
    expect(c.allowedFactualRefsByMarket.m0).toContain(frozen.ref);expect(c.allowedFactualRefsByMarket.m0).not.toContain(unselected.ref);
    for(const gap of c.gaps.filter(g=>g.hypothesisRef==="h0"&&g.marketRef==="m0")){expect(c.allowedFactualRefsByGap[gap.ref]).toContain(frozen.ref);expect(c.allowedFactualRefsByGap[gap.ref]).not.toContain(unselected.ref);}
    expect(result.evaluation.hypotheses.find(h=>h.hypothesisId==="alpha")?.citations).toEqual(previous.hypotheses[0].citations);
  });
});
