/** Isolated real SQLite and production controller; explicitly synthetic model responses. */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { PrismaClient } from "@prisma/client";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import path from "node:path";
import { tmpdir } from "node:os";
import type { EvidenceInput, ResearchPlan } from "../types";
const holder=vi.hoisted(()=>({client:null as unknown as PrismaClient,model:vi.fn(),hook:null as null|(()=>Promise<void>)}));
vi.mock("@/lib/db",()=>({get prisma(){return holder.client;}}));
vi.mock("../model",async original=>({...await original<typeof import("../model")>(),researchJson:holder.model}));
vi.mock("../deep-connectors",async original=>({...await original<typeof import("../deep-connectors")>(),getDeepSourceReadiness:vi.fn(async()=>[]),collectDeepPage:vi.fn(async()=>{throw Error("No collection in synthetic policy test");})}));
import { advanceResearchRun, controlResearch, createResearchRun, stateOf } from "./controller";
import { getResearchInsights } from "./revisions";
import { evidenceIdentity, readEvidence } from "../evidence";
import { mergeClaim } from "./claims";
import { registerAnalysis, selectAnalysisBatch } from "./analysis-scope";
import { PROPOSITION_AUDIENCE_ROLE_POLICY } from "./audience-policy";
import { PROPOSITION_SEMANTIC_POLICY_REVISION, SEMANTIC_POLICY_REVISION } from "./semantic-review";

const folder=mkdtempSync(path.join(tmpdir(),"need2code-audience-controller-")),url=`file:${path.join(folder,"synthetic.db").replaceAll("\\","/")}`;
let userId:string;
const plan:ResearchPlan={objective:"What does the supplier claim?",targetUsers:"Procurement researchers",hypotheses:[{id:"h",question:"Does the supplier advertise stock alerts?",importance:"supporting",requiresDirectFeedback:false}],markets:[{language:"en",priority:1}],sourceIds:["web"],tasks:[],assumptions:[]};
beforeAll(async()=>{
  holder.client=new PrismaClient({datasourceUrl:url});await holder.client.$executeRawUnsafe("PRAGMA user_version=0");
  execFileSync(process.execPath,[path.resolve("node_modules/prisma/build/index.js"),"migrate","deploy"],{env:{...process.env,DATABASE_URL:url},stdio:"pipe",timeout:90_000});
  userId=(await holder.client.user.create({data:{email:"audience-policy@example.invalid",passwordHash:"synthetic"}})).id;
},120_000);
afterAll(async()=>{
  await holder.client?.$disconnect();
  if(path.dirname(path.resolve(folder))!==path.resolve(tmpdir())||!path.basename(folder).startsWith("need2code-audience-controller-"))throw Error("Cleanup escaped isolated temp directory");
  rmSync(folder,{recursive:true,force:true});
});
beforeEach(()=>{
  holder.model.mockReset();holder.hook=null;
  holder.model.mockImplementation(async(_u:string,purpose:string,_s:string,p:{semanticPolicyRevision:string;units:Array<{unitRef:string}>})=>{
    if(purpose!=="research_v3_semantic_review")throw Error("Unexpected synthetic call: "+purpose);
    await holder.hook?.();
    return {data:{reviews:p.units.map(u=>({unitRef:u.unitRef,audienceFit:p.semanticPolicyRevision===PROPOSITION_SEMANTIC_POLICY_REVISION?"not_required":"match",grounding:"explicit",role:"support",groundedStatement:"The supplier advertises stock alerts.",reason:"Synthetic attributed supplier claim, not actual user outcomes",limitations:[]}))},usage:{purpose,model:"synthetic-offline",inputTokens:0,outputTokens:0,totalTokens:0,durationMs:0,estimatedCostUsd:null,status:"success",createdAt:new Date(0).toISOString()}};
  });
});
async function fixture(legacy=false){
  const project=await holder.client.project.create({data:{userId,title:"Synthetic policy",ideaDescription:"Synthetic"}});
  const created=await createResearchRun({ownerId:userId,projectId:project.id,objective:plan.objective,sourceIds:plan.sourceIds,markets:plan.markets});
  const current=await holder.client.validationRun.findUniqueOrThrow({where:{id:created.id}}),state=stateOf(current);
  if(legacy){delete state.executionPolicyBundle;delete state.audiencePolicy;delete state.boundReviewProtocol;}
  state.planVersion=1;
  await holder.client.validationRun.update({where:{id:created.id},data:{status:"running",currentStage:"analyzing",researchState:JSON.stringify(state)}});
  await holder.client.researchPlan.create({data:{runId:created.id,revision:1,version:1,data:JSON.stringify(plan),approvedAt:new Date()}});
  const input:EvidenceInput={sourceId:"web",url:"https://example.invalid/supplier",text:"Our product offers stock alerts.",kind:"product_description",language:"en",method:"synthetic",completeness:"full",retrievedAt:new Date(0).toISOString()};
  const row=await holder.client.researchEvidence.create({data:{runId:created.id,revision:1,...evidenceIdentity(input),sourceId:input.sourceId,url:input.url,kind:input.kind,data:JSON.stringify(input),hypothesisIds:'["h"]'}});
  const claim=mergeClaim(undefined,{hypothesisId:"h",language:"en",semanticKey:"stock",statement:"The supplier advertises stock alerts.",stance:"support",citations:[{evidenceId:row.id,quote:input.text}],evidenceIds:[row.id],independentKeys:[row.independentKey],limitations:[],relation:"new"});
  let evidence=readEvidence([row]);const processed=new Set<string>();
  const batch=selectAnalysisBatch({userId,runId:created.id,revision:1,plan,evidence,processedKeys:processed});
  evidence=evidence.map(e=>registerAnalysis(e,batch,[claim]));batch.forEach(w=>processed.add(w.key));
  expect(selectAnalysisBatch({userId,runId:created.id,revision:1,plan,evidence,processedKeys:processed})).toEqual([]);
  await holder.client.researchEvidence.update({where:{id:row.id},data:{data:JSON.stringify({...input,metadata:evidence[0].metadata})}});
  for(const key of processed)await holder.client.researchProcessedEvidenceV3.create({data:{runId:created.id,revision:1,evidenceId:key}});
  const saved=await holder.client.researchClaimV3.create({data:{runId:created.id,revision:1,hypothesisId:"h",language:"en",semanticKey:claim.storageKey!,statement:claim.statement,data:JSON.stringify(claim)}});
  return {runId:created.id,claimId:saved.id,projectId:project.id,originalData:saved.data};
}
describe("server-owned new-run audience policy routing",()=>{
  it.each([false,true])("keeps policy routing and current progress explicit (legacy=%s)",async legacy=>{
    const f=await fixture(legacy),before=await holder.client.validationRun.findUniqueOrThrow({where:{id:f.runId}});
    expect(stateOf(before).audiencePolicy).toBe(legacy?undefined:PROPOSITION_AUDIENCE_ROLE_POLICY);
    expect(stateOf(before).boundReviewProtocol).toBe(legacy?undefined:"locator-v2");
    await advanceResearchRun(f.runId);
    const claim=JSON.parse((await holder.client.researchClaimV3.findUniqueOrThrow({where:{id:f.claimId}})).data);
    expect(claim.semanticReview.policyRevision).toBe(legacy?SEMANTIC_POLICY_REVISION:PROPOSITION_SEMANTIC_POLICY_REVISION);
    const insights=await getResearchInsights(userId,f.runId,f.projectId);
    expect(insights.semanticReviewSummary?.reviewedCitationUnits).toBe(1);
    expect(insights.semanticReviewSummary?.audits[0].audienceFit).toBe(legacy?"match":"not_required");
    expect(holder.model).toHaveBeenCalledTimes(1);
  });
  it.each([false,true])("retains the original policy through an explicit new revision (legacy=%s)",async legacy=>{
    const f=await fixture(legacy);await advanceResearchRun(f.runId);
    const prior=await holder.client.researchClaimV3.findUniqueOrThrow({where:{id:f.claimId}});
    await holder.client.validationRun.update({where:{id:f.runId},data:{status:"failed",error:"Synthetic content block"}});
    await controlResearch(f.runId,"resume",{research_again:true});
    const run=await holder.client.validationRun.findUniqueOrThrow({where:{id:f.runId}});
    expect(stateOf(run)).toMatchObject({revision:2});expect(stateOf(run).audiencePolicy).toBe(legacy?undefined:PROPOSITION_AUDIENCE_ROLE_POLICY);
    expect(stateOf(run).boundReviewProtocol).toBe(legacy?undefined:"locator-v2");
    expect((await holder.client.researchClaimV3.findUniqueOrThrow({where:{id:f.claimId}})).data).toBe(prior.data);
    expect(holder.model).toHaveBeenCalledTimes(1);
  });
  it.each(["plan","policy"])("rejects a late phase-one result after server %s identity changes",async mode=>{
    const f=await fixture();holder.hook=async()=>{
      if(mode==="plan")await holder.client.researchPlan.updateMany({where:{runId:f.runId},data:{data:JSON.stringify({...plan,hypotheses:plan.hypotheses.map(h=>({...h,requiresDirectFeedback:true}))})}});
      else{const run=await holder.client.validationRun.findUniqueOrThrow({where:{id:f.runId}}),state=stateOf(run);delete state.audiencePolicy;await holder.client.validationRun.update({where:{id:f.runId},data:{researchState:JSON.stringify(state)}});}
    };
    // Public advance treats STALE_EXECUTION as a stopped request, not a new
    // research error; its output still must not be committed as a completed step.
    await advanceResearchRun(f.runId);
    expect(await holder.client.agentStep.count({where:{runId:f.runId,status:"completed"}})).toBe(0);
    expect((await holder.client.researchClaimV3.findUniqueOrThrow({where:{id:f.claimId}})).data).toBe(f.originalData);
  });
});
