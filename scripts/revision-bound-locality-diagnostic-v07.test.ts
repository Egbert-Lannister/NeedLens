/** Deliberately RED specification diagnostic against frozen 74dd production.
 * Synthetic pure inputs and model fixtures only. No DB, credentials or network.
 * A failing locality assertion is evidence of the open gap, never acceptance. */
import {expect,it,vi} from "vitest";
import type {BoundEvaluationInput} from "@/lib/research/v3/bound-evaluation-types";
import type {ResearchClaim} from "@/lib/research/v3/types";
const calls=vi.hoisted(()=>({purposes:[] as string[]}));
vi.mock("@/lib/research/model",()=>({researchJson:async(_user:string,purpose:string,_system:string,p:any,schema:any)=>{
  calls.purposes.push(purpose);let data;
  if(purpose==="research_v3_bound_statements")data={statements:p.selections.map((s:any)=>({kind:"fact",role:s.role,text:s.quote,selectionRefs:[s.ref]}))};
  else if(purpose==="research_v3_bound_statement_review")data={checks:p.units.map((u:any)=>({statementRef:u.statementRef,atomic:true,assertions:u.fragments.map((f:any)=>({fragmentRef:f.fragmentRef,assessment:"supported",quoteRefs:u.originals.flatMap((o:any)=>o.quotes.map((q:any)=>q.quoteRef))})),applicability:{hypothesisFit:"contextual",audienceFit:"match",actor:"preserved",market:"preserved",role:"preserved",modality:"preserved",counterevidence:"not_applicable"},reason:"Synthetic engineering check, not real review",limitations:[]}))};
  else if(purpose==="research_v3_bound_aggregate")data={sufficiency:"insufficient",opportunity:"uncertain",statementIds:p.statements.map((s:any)=>s.id)};
  else throw Error("UNEXPECTED_DIAGNOSTIC_MODEL_PURPOSE:"+purpose);
  return {data:schema.parse(data),usage:{purpose,model:"synthetic-no-network",inputTokens:0,outputTokens:0,totalTokens:0,durationMs:0,estimatedCostUsd:null,status:"success",createdAt:"2026-10-15T00:00:00.000Z"}};
},ResearchModelError:class extends Error{code="SYNTHETIC"}}));
import {prepareBoundEvaluation,nextBoundEvaluation,assertBoundEvaluation} from "@/lib/research/v3/bound-evaluation";
import {fixtureReviewedClaims} from "@/lib/research/v3/semantic-review.fixtures";
import {PROPOSITION_AUDIENCE_ROLE_POLICY} from "@/lib/research/v3/audience-policy";

function fixture():BoundEvaluationInput{
  const plan:BoundEvaluationInput["plan"]={objective:"Synthetic two-question locality check",targetUsers:"Synthetic vendors",hypotheses:["h1","h2"].map(id=>({id,question:`What workflow is described for ${id}?`,importance:"core",requiresDirectFeedback:false})),markets:[{language:"en",priority:1},{language:"zh",priority:1}],sourceIds:["web"],tasks:[],assumptions:[]};
  const evidence:BoundEvaluationInput["evidence"]=plan.hypotheses.flatMap(h=>plan.markets.map(m=>({id:`${h.id}-${m.language}`,sourceId:"web",url:`https://example.invalid/${h.id}/${m.language}`,text:`Synthetic ${h.id} ${m.language} source describes a workflow.`,kind:"discussion",language:m.language,retrievedAt:"2026-10-15T00:00:00.000Z",method:"synthetic-offline",completeness:"full",independentKey:`independent-${h.id}-${m.language}`,contentHash:`synthetic-content-${h.id}-${m.language}`,hypothesisIds:[h.id]})));
  const claims:ResearchClaim[]=evidence.map(e=>({hypothesisId:e.hypothesisIds[0],language:e.language as "en"|"zh",semanticKey:e.id,statement:e.text,stance:"context",citations:[{evidenceId:e.id,quote:e.text}],evidenceIds:[e.id],independentKeys:[e.independentKey],limitations:[],relation:"new"}));
  const input={userId:"synthetic-locality-owner",reviewScope:{runId:"synthetic-locality-run",revision:1},plan,evidence,claims,audiencePolicy:PROPOSITION_AUDIENCE_ROLE_POLICY,reviewProtocol:"locator-v2" as const};
  return {...input,claims:fixtureReviewedClaims(input)};
}
async function completed(input:BoundEvaluationInput){let work=prepareBoundEvaluation(input);for(let i=0;i<50;i++){const next=await nextBoundEvaluation(input,work);work=next.work;if(next.evaluation){assertBoundEvaluation(next.evaluation,input.plan,input.evidence);return next.evaluation;}expect(work.status).not.toBe("blocked");}throw Error("DIAGNOSTIC_UNEXPECTED_TASK_COUNT");}

it("SPEC RED: h1-only interpretation must not freshly draft/review unchanged already-reviewed h2 scopes",async()=>{
  globalThis.fetch=async()=>{throw Error("DIAGNOSTIC_NETWORK_FORBIDDEN");};
  const before=fixture(),prior=await completed(before),frozen=JSON.stringify(prior);
  expect(prior.boundEvaluation.statements.filter(s=>s.hypothesisId==="h2")).toHaveLength(2);
  const input:BoundEvaluationInput={...before,reviewScope:{...before.reviewScope,revision:2},previous:prior,dirtyHypothesisIds:["h1"],corrections:[{kind:"interpretation",hypothesisId:"h1",reason:"Synthetic correction limited to h1, not new evidence"}]};
  const work=prepareBoundEvaluation(input),h2=new Set(work.scopes.filter(s=>s.hypothesisId==="h2").map(s=>s.id));
  expect(JSON.stringify(prior)).toBe(frozen);
  expect(work.selections.filter(s=>s.hypothesisId==="h2")).toHaveLength(2);
  const redundant=work.tasks.filter(t=>h2.has(t.scopeId||"")&&t.status==="pending").map(t=>({scopeId:t.scopeId,kind:t.kind}));
  console.log(JSON.stringify({diagnostic:"revision-locality-74dd",syntheticOnly:true,actualNetworkCalls:0,databaseWrites:0,dirty:input.dirtyHypothesisIds,unaffectedPending:redundant,priorModelFixtureCalls:calls.purposes.length}));
  expect(redundant,"Unaffected h2 has unchanged valid originals/reviews but fresh bound tasks are scheduled").toEqual([]);
});
