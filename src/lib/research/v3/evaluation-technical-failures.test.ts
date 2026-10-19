/** Synthetic offline contracts: no actual model/content acceptance. */
import { beforeEach,describe,it,expect,vi } from "vitest";
import type { EvidenceRecord,ResearchPlan } from "../types";
import type { ResearchClaim } from "./types";
const transport=vi.hoisted(()=>({request:vi.fn(),usage:vi.fn()}));
vi.mock("@/lib/ai/provider",()=>({getAiClient:async()=>({client:{chat:{completions:{create:transport.request}}},model:"fixture",label:"fixture"})}));
vi.mock("@/lib/db",()=>({prisma:{researchUsage:{create:transport.usage}}}));
import { ResearchModelError,withResearchUsage } from "../model";
import { evaluateResearch as evaluate } from "./evaluation";
import { semanticReviewUnits } from "./semantic-review";
import { fixtureReviewedClaims,fixtureFidelityClaims } from "./semantic-review.fixtures";
import { recordQuoteFidelityBatchFailure } from "./quote-fidelity-failure";
import { initialGaps } from "./planning";
import { renderResearchReport,generateResearchArtifacts,validateTechnicalFailureArtifact } from "./artifacts";
const plan:ResearchPlan={objective:"Understand independent observations",targetUsers:"People doing the task",hypotheses:["alpha","beta"].map(id=>({id,question:"What remains unknown?",importance:"core",requiresDirectFeedback:false})),markets:[{language:"en",region:"US",priority:1},{language:"en",region:"GB",priority:1},{language:"zh",region:"CN",priority:1}],sourceIds:["web"],tasks:[],assumptions:[]};
const evaluateResearch=(input:Parameters<typeof evaluate>[0])=>withResearchUsage("synthetic-run",input.reviewScope?.revision||1,()=>evaluate(input));
function fixture(){
  const evidence:EvidenceRecord[]=[{id:"failed",hypothesisIds:["alpha"],market:"US",language:"en",text:"FAILED_ORIGINAL_WITHHELD"},{id:"good",hypothesisIds:["alpha"],market:"GB",language:"en",text:"A separate valid observation"},{id:"other",hypothesisIds:["beta"],market:"CN",language:"zh",text:"另一项独立观察"}].map(e=>({...e,sourceId:"web",url:`https://example.invalid/${e.id}`,kind:"discussion",metadata:{marketVerified:true},method:"fixture",completeness:"full",retrievedAt:"2026-10-04",independentKey:e.id,contentHash:e.id} as EvidenceRecord));
  const claims:ResearchClaim[]=evidence.map(e=>({id:`claim-${e.id}`,hypothesisId:e.hypothesisIds[0],language:e.language,region:e.market,semanticKey:e.id,statement:e.text,stance:e.id==="failed"?"oppose":"support",citations:[{evidenceId:e.id,quote:e.text}],evidenceIds:[e.id],independentKeys:[e.independentKey],limitations:[],relation:"new"}));
  const reviewed=fixtureReviewedClaims({plan,evidence,claims});
  const full=fixtureFidelityClaims({plan,evidence,claims:reviewed});delete full[0].quoteFidelityChecks;
  const scope={runId:"synthetic-run",revision:1};
  const unit=semanticReviewUnits({plan,evidence,claims:full})[0];
  const error=new ResearchModelError("Synthetic invalid responses","INVALID_MODEL_OUTPUT",{attempts:[1,2].map(i=>({finishReason:"stop",failureKind:"schema",outputTokens:4,outputCharacters:40,responseSha256:String(i).repeat(64)}))});
  const result=recordQuoteFidelityBatchFailure({claims:full,scope,batch:[unit],payload:{synthetic:true},error})!;
  return {userId:"fixture",plan,evidence,claims:result.claims,reviewScope:scope};
}
type Context={activeHypothesisRefs:string[];findingGroups:Record<string,{selections:Array<{ref:string;quoteRef:string;role:string}>}>;goal:{markets:Array<{ref:string}>};citationCatalog:Array<{quote:string}>;coverage:{technicalReviewFailures:{total:number;groups:Array<{hypothesisRef:string;marketRef:string;language:string;region?:string;count:number}>}};gaps:Array<{ref:string;hypothesisRef:string;marketRef:string}>};
function answer(c:Context){return {findings:Object.fromEntries(c.activeHypothesisRefs.map(h=>[h,{status:"insufficient",selectionRefs:c.findingGroups[h].selections.map(s=>s.ref),rationale:"Technical scope remains unresolved despite other valid observations.",gaps:[]} ])),sufficiency:"partial",opportunity:"uncertain",summary:"Coverage remains limited; technical failure is not contrary or supporting evidence.",markets:c.goal.markets.map(m=>({marketRef:m.ref,summary:"This market retains its own uncertainty.",refs:[]})),conflicts:[],unknowns:["Technical check coverage unresolved"],nextActions:["User may explicitly retry in a new revision"],needsUserEvidence:false,needsPublicEvidence:false,gapUpdates:[] as Array<{gapRef:string;status:string;refs:string[]}>,paymentRefs:[],oppositionDismissals:[]};}
function respond(edit?:(value:ReturnType<typeof answer>,context:Context)=>void){transport.request.mockImplementation(async(request:{messages:Array<{content:string}>})=>{const c=JSON.parse(request.messages[1].content) as Context;const value=answer(c);edit?.(value,c);return {choices:[{finish_reason:"stop",message:{content:JSON.stringify(value)}}],usage:{prompt_tokens:10,completion_tokens:5,total_tokens:15}};});}
beforeEach(()=>{transport.request.mockReset();transport.usage.mockReset().mockResolvedValue({});respond();});
describe("technical quote-failure evaluation and artifact boundary",()=>{
  it("projects only hyp/market counts, excludes failed original/interpretation, and completes an explicitly limited report",async()=>{
    const source=fixture(),before=JSON.stringify(source),result=await evaluateResearch(source),c=JSON.parse(transport.request.mock.calls[0][0].messages[1].content) as Context;
    expect(c.coverage.technicalReviewFailures).toMatchObject({total:1,groups:[{hypothesisRef:"h0",marketRef:"m0",language:"en",region:"US",count:1}]});
    expect(JSON.stringify(c)).not.toContain("FAILED_ORIGINAL_WITHHELD");expect(JSON.stringify(c)).not.toContain("claim-failed");expect(c.findingGroups.h0.selections).toHaveLength(1);expect(c.findingGroups.h1.selections).toHaveLength(1);
    expect(c.citationCatalog.map(q=>q.quote)).toEqual(expect.arrayContaining(["A separate valid observation","另一项独立观察"]));
    expect(result.evaluation).toMatchObject({sufficiency:"partial",opportunity:"uncertain",needsPublicEvidence:false,semanticReviewSummary:{quoteFidelity:{technicalFailed:1,pending:0}}});
    expect(result.evaluation.hypotheses.find(h=>h.hypothesisId==="alpha")!.status).toBe("insufficient");expect(result.evaluation.unknowns.join(" ")).toContain("Quote-check technical failure (not a semantic verdict)");
    const report=renderResearchReport(plan,result.evaluation,source.evidence);expect(report).toContain("技术失败 1");expect(report).toContain("check_failed");expect(report).toContain("INVALID_MODEL_OUTPUT");expect(report).toContain("1".repeat(64));
    expect(report).not.toContain("独立片段复核：待复核");
    expect(JSON.stringify(source)).toBe(before);expect(transport.usage.mock.calls[0][0].data.status).toBe("success");
    await expect(generateResearchArtifacts({...source,evaluation:result.evaluation,mode:"mvp"})).rejects.toThrow("validated MVP");
    expect(transport.request).toHaveBeenCalledOnce();
  });
  it.each(["supported","refuted","conflicted","sufficient","promising","unpromising","answered_gap"])("refuses a contradictory %s output instead of silently changing accepted prose",async mode=>{
    respond((out,c)=>{if(["supported","refuted","conflicted"].includes(mode))out.findings.h0.status=mode;else if(mode==="sufficient")out.sufficiency=mode;else if(["promising","unpromising"].includes(mode))out.opportunity=mode;else out.gapUpdates=[{gapRef:c.gaps.find(g=>g.hypothesisRef==="h0"&&g.marketRef==="m0")!.ref,status:"answered",refs:[]}];});
    await expect(evaluateResearch(fixture())).rejects.toMatchObject({code:"INVALID_MODEL_OUTPUT"});expect(transport.request).toHaveBeenCalledOnce();expect(transport.usage.mock.calls[0][0].data.status).toBe("failed");
  });
  it("reopens previously answered affected gaps while leaving the original snapshot unmodified",async()=>{
    const source=fixture(),gaps=initialGaps(plan).map(g=>({...g,status:"answered" as const,limitation:"Old scope conclusion"})),before=JSON.stringify(gaps);
    const result=await evaluateResearch({...source,gaps});expect(result.gaps.filter(g=>g.hypothesisId==="alpha"&&g.language==="en"&&g.region==="US").every(g=>g.status==="open")).toBe(true);expect(JSON.stringify(gaps)).toBe(before);
  });
  it("does not treat a historical revision failure as the current revision's completed technical check",async()=>{
    const source=fixture(),result=await evaluateResearch({...source,reviewScope:{runId:"synthetic-run",revision:2}});
    const c=JSON.parse(transport.request.mock.calls[0][0].messages[1].content) as Context;expect(c.coverage.technicalReviewFailures.total).toBe(0);
    expect(result.evaluation.semanticReviewSummary!.quoteFidelity).toMatchObject({technicalFailed:0,pending:1});
  });
  it("refuses inconsistent stored artifact counts or optimistic labels, without overwriting the stored prose",async()=>{
    const source=fixture(),{evaluation}=await evaluateResearch(source),raw=JSON.stringify(evaluation);
    const wrong=structuredClone(evaluation);wrong.opportunity="promising";expect(()=>validateTechnicalFailureArtifact(wrong)).toThrow("limited conclusion");
    const missing=structuredClone(evaluation);missing.semanticReviewSummary!.quoteFidelity!.technicalFailed=0;expect(()=>renderResearchReport(plan,missing,source.evidence)).toThrow("coverage is inconsistent");
    expect(JSON.stringify(evaluation)).toBe(raw);
  });
  it("does not allow the failed unit to return as a background quotation in a stored report",async()=>{
    const source=fixture(),{evaluation}=await evaluateResearch(source);
    evaluation.hypotheses[0].contextCitations=[source.claims[0].citations[0]];
    expect(()=>renderResearchReport(plan,evaluation,source.evidence)).toThrow("cannot become evidence or background");
  });
  it("preserves a separately valid interpretation of the same exact quote without treating its failed sibling as passed",async()=>{
    const source=fixture(),other={...source.claims[0],id:"separate-interpretation",semanticKey:"separate",stance:"context" as const,quoteFidelityFailures:undefined,quoteFidelityChecks:undefined,semanticReview:undefined};
    const valid=fixtureReviewedClaims({...source,claims:[other]})[0];source.claims.push(valid);
    const result=await evaluateResearch(source);expect(result.evaluation.semanticReviewSummary!.quoteFidelity).toMatchObject({technicalFailed:1,passed:3});
    expect(result.evaluation.hypotheses[0].contextCitations).toContainEqual(source.claims[0].citations[0]);
    expect(()=>renderResearchReport(plan,result.evaluation,source.evidence)).not.toThrow();
    expect(result.evaluation.hypotheses[0].status).toBe("insufficient");
  });
});
