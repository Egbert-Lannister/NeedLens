import { beforeAll, afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { PrismaClient } from "@prisma/client";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import type { EvidenceInput, ResearchEvaluation, ResearchPlan } from "../types";
import type { EvidenceChunk } from "./claims";
import type { ResearchClaim } from "./types";

const holder = vi.hoisted(() => ({ client: null as unknown as PrismaClient, hook: undefined as (() => Promise<void>) | undefined, evaluation: {} as ResearchEvaluation, plan: {} as ResearchPlan, emptyClaims:false, realClaims:false, failQuote:false }));
vi.mock("@/lib/db", () => ({ get prisma() { return holder.client; } }));
vi.mock("@/lib/ai/provider",()=>({getAiClient:vi.fn(()=>{throw Error("NO_PROVIDER_ALLOWED_IN_AUTHORIZATION_FIXTURE");})}));
vi.mock("./claims", async original => {const actual=await original<typeof import("./claims")>();return { ...actual, extractClaims: vi.fn(async (_user: string, _plan: ResearchPlan, chunks: EvidenceChunk[], previous:ResearchClaim[], corrections?:unknown[]) => {
  if(holder.realClaims)return actual.extractClaims(_user,_plan,chunks,previous,corrections);
  await holder.hook?.();
  if(holder.emptyClaims)return [];
  const first=chunks[0];
  return [{ hypothesisId:_plan.hypotheses[0].id,language:_plan.markets[0].language,region:_plan.markets[0].region,semanticKey:"fixture",statement:"Fixture claim",stance:"context",citations:[{evidenceId:first.evidenceId,quote:first.text}],evidenceIds:[first.evidenceId],limitations:[],relation:"new",independentKeys:[first.record.independentKey] }];
}) };});
vi.mock("./evaluation", () => ({ evaluateResearch: vi.fn(async () => { await holder.hook?.(); return { evaluation:holder.evaluation,gaps:[] }; }), replanResearch: vi.fn(async () => { await holder.hook?.(); return { tasks:[] }; }) }));
vi.mock("./semantic-review", async original => {
  const actual=await original<typeof import("./semantic-review")>();
  return {...actual,reviewClaimBatch:vi.fn(async(input:import("./semantic-review").SemanticReviewInput)=>{
    const batch=actual.selectSemanticReviewBatch(input);await holder.hook?.();
    const changed=new Map<number,ResearchClaim>();
    for(const unit of batch){const c=changed.get(unit.claimIndex)||{...unit.claim,semanticReview:{protocolVersion:1 as const,policyRevision:actual.SEMANTIC_POLICY_REVISION,fingerprint:unit.fingerprint,citations:[] as import("./types").CitationSemanticReview[]}};c.semanticReview!.citations.push({citationIndex:unit.citationIndex,audienceFit:"match",grounding:"qualified",role:"context",groundedStatement:"Fixture source background",reason:"Fixture AI interpretation only",limitations:[],model:"fixture",reviewedAt:new Date().toISOString()});changed.set(unit.claimIndex,c);}
    return {claims:input.claims.map((c,i)=>changed.get(i)||c),reviewedUnits:batch.length,usage:[]};
  })};
});
vi.mock("./quote-fidelity", async original=>{
  const actual=await original<typeof import("./quote-fidelity")>();
  const policy=await import("./quote-fidelity-policy");
  return {...actual,reviewQuoteFidelityBatch:vi.fn(async(input:import("./semantic-review").SemanticReviewInput)=>{
    const batch=actual.selectQuoteFidelityBatch(input);await holder.hook?.();const changed=new Map<number,ResearchClaim>();
    if(holder.failQuote){
      const {recordQuoteFidelityBatchFailure}=await import("./quote-fidelity-failure"),{ResearchModelError}=await import("../model");
      const attempt={finishReason:"stop",outputTokens:1,outputCharacters:2,failureKind:"schema" as const,responseSha256:"a".repeat(64)};
      const failed=recordQuoteFidelityBatchFailure({claims:input.claims,scope:input.reviewScope,batch,payload:actual.quoteFidelityPayload(input,batch),error:new ResearchModelError("Synthetic two-response proof, not actual model calls","INVALID_MODEL_OUTPUT",{attempts:[attempt,attempt]})});
      if(!failed)throw Error("Fixture technical-failure marker was not accepted");return failed;
    }
    for(const unit of batch){const claim=changed.get(unit.claimIndex)||{...unit.claim},quote=unit.claim.citations[unit.citationIndex].quote;claim.quoteFidelityChecks=[...(claim.quoteFidelityChecks||[]),{protocolVersion:1,...policy.fidelityBinding(unit),citationIndex:unit.citationIndex,candidateRelation:"preserved",verdict:"passed",fields:policy.fidelityFields(unit.review!).map(f=>({fieldRef:f.fieldRef,assertions:[{fragment:f.text,assessment:"interpretive",quoteSpans:[]}]})),applicability:{audienceFit:"uncertain",hypothesisFit:"contextual",proposedRole:"context",reason:"Synthetic permission fixture only",quoteSpans:[{start:0,end:quote.length,text:quote}]},effectiveRole:"context",model:"synthetic-authorization-fixture-not-real-verification",checkedAt:new Date().toISOString()}];changed.set(unit.claimIndex,claim);}
    return {claims:input.claims.map((c,i)=>changed.get(i)||c),reviewedUnits:batch.length,usage:[]};
  })};
});
vi.mock("./artifacts", () => ({ generateResearchArtifacts: vi.fn(async () => { await holder.hook?.(); return { report:"Generated fixture report",actionPlan:"Fixture actions",prd:"Fixture PRD",prompt:"Fixture prompt" }; }) }));
vi.mock("./experiments", async original => ({ ...await original<typeof import("./experiments")>(), draftExperiments: vi.fn(async () => { await holder.hook?.(); return [{ template:"interview",title:"Fixture interview",hypothesisIds:["h1"] }]; }) }));
vi.mock("./planning", async original => ({ ...await original<typeof import("./planning")>(), planResearch: vi.fn(async () => { await holder.hook?.(); return {plan:holder.plan,questions:[]}; }) }));
vi.mock("../deep-connectors", async original => ({ ...await original<typeof import("../deep-connectors")>(), getDeepSourceReadiness: vi.fn(async () => []) }));

import { advanceResearchRun, controlResearch, fenced, locked, researchStopReason } from "./controller";
import { mutateResearchInsights } from "./revisions";
import { extractClaims, mergeClaim } from "./claims";
import { reviewClaimBatch } from "./semantic-review";
import { reviewQuoteFidelityBatch } from "./quote-fidelity";
import { evaluateResearch, replanResearch } from "./evaluation";
import { generateResearchArtifacts } from "./artifacts";
import { draftExperiments } from "./experiments";
import { planResearch } from "./planning";
import { evidenceIdentity, readEvidence } from "../evidence";
import { saveDocumentVersion } from "../memory/store";
import * as informationProgress from "./information-progress";
import { fixtureReviewedClaims } from "./semantic-review.fixtures";
import {selectAnalysisBatch,ANALYSIS_METADATA_KEY} from "./analysis-scope";
import {getAiClient} from "@/lib/ai/provider";

const folder=mkdtempSync(path.join(tmpdir(),"need2code-auth-boundary-"));
const url=`file:${path.join(folder,"test.db").replaceAll("\\","/")}`;
const plan:ResearchPlan={objective:"Validate makers' workflow",targetUsers:"Independent makers",markets:[{language:"en",priority:1}],hypotheses:[{id:"h1",question:"Does this workflow help?",importance:"core",requiresDirectFeedback:false}],sourceIds:["web"],tasks:[],assumptions:[]};
let userId:string;
beforeAll(async()=>{
  holder.client=new PrismaClient({datasourceUrl:url});
  await holder.client.$executeRawUnsafe("PRAGMA user_version = 0");
  execFileSync(process.execPath,[path.resolve("node_modules/prisma/build/index.js"),"migrate","deploy"],{env:{...process.env,DATABASE_URL:url},stdio:"pipe",timeout:90_000});
  userId=(await holder.client.user.create({data:{email:"auth-boundary@example.invalid",passwordHash:"fixture"}})).id;
},120_000);
beforeEach(()=>{holder.hook=undefined;holder.plan=plan;holder.emptyClaims=false;holder.realClaims=false;holder.failQuote=false;vi.clearAllMocks();});
afterAll(async()=>{await holder.client?.$disconnect();if(path.resolve(folder).startsWith(path.resolve(tmpdir())+path.sep))rmSync(folder,{recursive:true,force:true});});

async function fixture(stage="analyzing",mode="mvp"){
  const origin=await holder.client.project.create({data:{userId,title:"Original",ideaDescription:"Fixture"}});
  const target=await holder.client.project.create({data:{userId,title:"Target",ideaDescription:"Fixture"}});
  const group=await holder.client.researchProjectGroup.create({data:{userId,name:`Fixture ${target.id}`}});
  for(const projectId of [origin.id,target.id])await holder.client.researchGroupMembership.create({data:{userId,projectId,groupId:group.id}});
  const source:EvidenceInput={sourceId:"web",url:`https://example.org/${origin.id}`,text:"Original source text, retained only under an active grant.",kind:"discussion",language:"en",retrievedAt:new Date().toISOString(),method:"fixture",completeness:"full"};
  const memory=await holder.client.$transaction(tx=>saveDocumentVersion(tx,{userId,projectId:origin.id,evidence:source}));
  const evidence:EvidenceInput={...source,metadata:{memory:{versionId:memory.versionId,documentId:memory.documentId,originProjectId:origin.id}}};
  const state={revision:1,inputKind:"question",markets:plan.markets,sourceIds:plan.sourceIds,answers:{},messages:[],questions:[],planVersion:1,round:1,noProgressRounds:0,lastEvidenceCount:1,stopReason:null,sourceStatuses:[],artifactMode:mode};
  const run=await holder.client.validationRun.create({data:{projectId:target.id,objective:plan.objective,engineVersion:3,serverAdvance:false,status:"running",currentStage:stage,researchState:JSON.stringify(state)}});
  await holder.client.researchPlan.create({data:{runId:run.id,revision:1,version:1,data:JSON.stringify(plan),approvedAt:new Date()}});
  const row=await holder.client.researchEvidence.create({data:{runId:run.id,revision:1,...evidenceIdentity(evidence),sourceId:evidence.sourceId,kind:evidence.kind,url:evidence.url,data:JSON.stringify(evidence),hypothesisIds:'["h1"]'}});
  await holder.client.$transaction(tx=>saveDocumentVersion(tx,{userId,projectId:target.id,evidence,evidenceId:row.id}));
  const evaluation:ResearchEvaluation={hypotheses:[{hypothesisId:"h1",status:"insufficient",supportingEvidenceIds:[],opposingEvidenceIds:[],rationale:"Fixture context",gaps:["Direct observation missing"],citations:[{evidenceId:row.id,quote:evidence.text}]}],sufficiency:"partial",opportunity:"uncertain",summary:"Fixture evaluation",marketFindings:[{language:"en",summary:"Fixture market",evidenceIds:[row.id]}],conflicts:[],unknowns:["Payment"],nextActions:["Interview"],needsUserEvidence:true,suggestedTasks:[]};
  holder.evaluation=evaluation;
  if(["replanning","reporting","artifacts"].includes(stage))await holder.client.researchEvaluation.create({data:{runId:run.id,revision:1,round:1,data:JSON.stringify(evaluation),newEvidenceCount:1}});
  if(stage==="artifacts")await holder.client.researchSnapshot.create({data:{runId:run.id,revision:1,plan:JSON.stringify(plan),evidence:JSON.stringify(readEvidence([row])),evaluation:JSON.stringify(evaluation),report:"Frozen report",artifacts:'{"report":"Frozen report","actionPlan":"Frozen actions"}',approvedAt:new Date()}});
  const revoke=async()=>{await holder.client.researchMemoryGrant.updateMany({where:{documentId:memory.documentId,groupId:group.id},data:{revokedAt:new Date(),revision:{increment:1}}});};
  if(stage==="evaluating")await completeAnalysisScope(run.id);
  return {runId:run.id,projectId:target.id,groupId:group.id,evidenceId:row.id,revoke};
}
// These fixtures specifically test downstream review/evaluation. Register exact
// current scope completion, never treat the old record:offset key as coverage.
async function completeAnalysisScope(runId:string,hypothesisIds?:string[]){
  const run=await holder.client.validationRun.findUniqueOrThrow({where:{id:runId}}),state=JSON.parse(run.researchState);
  const saved=await holder.client.researchPlan.findFirstOrThrow({where:{runId,revision:state.revision},orderBy:{version:"desc"}}),p=JSON.parse(saved.data) as ResearchPlan;
  const evidence=readEvidence(await holder.client.researchEvidence.findMany({where:{runId,revision:state.revision}}));
  const done=new Set((await holder.client.researchProcessedEvidenceV3.findMany({where:{runId,revision:state.revision}})).map(p=>p.evidenceId));
  for(;;){const works=selectAnalysisBatch({userId,runId,revision:state.revision,plan:p,evidence,processedKeys:done,hypothesisIds,corrections:state.corrections});if(!works.length)break;for(const work of works){await holder.client.researchProcessedEvidenceV3.create({data:{runId,revision:state.revision,evidenceId:work.key}});done.add(work.key);}}
}
const modelCalls=()=>[extractClaims,reviewClaimBatch,reviewQuoteFidelityBatch,evaluateResearch,replanResearch,generateResearchArtifacts,draftExperiments,planResearch].reduce((n,fn)=>n+vi.mocked(fn).mock.calls.length,0);

async function semanticFixture(stage="analyzing",count=1){
  const f=await fixture(stage);
  const row=await holder.client.researchEvidence.findUniqueOrThrow({where:{id:f.evidenceId}}),e=readEvidence([row])[0];
  await completeAnalysisScope(f.runId);
  for(let i=0;i<count;i++){const claim=mergeClaim(undefined,{hypothesisId:"h1",language:"en",semanticKey:`review-${i}`,statement:"Original unverified claim",stance:"support",citations:[{evidenceId:e.id,quote:e.text}],evidenceIds:[e.id],independentKeys:[e.independentKey],limitations:[],relation:"new"});await holder.client.researchClaimV3.create({data:{runId:f.runId,revision:1,hypothesisId:"h1",language:"en",semanticKey:claim.storageKey!,statement:claim.statement,data:JSON.stringify(claim)}});}
  return f;
}

describe("v3 semantic review batching and commit fence (SQLite; fixture AI)",()=>{
  const reviews=async(runId:string)=>(await holder.client.researchClaimV3.findMany({where:{runId}})).map(r=>JSON.parse(r.data) as ResearchClaim);
  it("persists one phase-one or four-unit quote-only batch per advance before final evaluation",async()=>{
    const f=await semanticFixture("analyzing",10);
    expect((await advanceResearchRun(f.runId)).current_stage).toBe("analyzing");expect((await reviews(f.runId)).filter(c=>c.semanticReview)).toHaveLength(8);
    await advanceResearchRun(f.runId);expect((await reviews(f.runId)).filter(c=>c.semanticReview)).toHaveLength(10);expect(reviewClaimBatch).toHaveBeenCalledTimes(2);expect(evaluateResearch).not.toHaveBeenCalled();
    for(const count of [4,8,10]){expect((await advanceResearchRun(f.runId)).current_stage).toBe("analyzing");expect((await reviews(f.runId)).filter(c=>c.quoteFidelityChecks?.length)).toHaveLength(count);expect(evaluateResearch).not.toHaveBeenCalled();}
    expect(reviewQuoteFidelityBatch).toHaveBeenCalledTimes(3);
    expect((await advanceResearchRun(f.runId)).current_stage).toBe("evaluating");expect(reviewClaimBatch).toHaveBeenCalledTimes(2);
    await advanceResearchRun(f.runId);expect(evaluateResearch).toHaveBeenCalledOnce();
    const run=await holder.client.validationRun.findUniqueOrThrow({where:{id:f.runId}});expect(JSON.parse(run.researchState).informationKeys).toEqual([]);
  });
  it("sends old v3 claims back to analyzing before evaluation",async()=>{const f=await semanticFixture("evaluating");expect((await advanceResearchRun(f.runId)).current_stage).toBe("analyzing");expect(evaluateResearch).not.toHaveBeenCalled();expect(reviewClaimBatch).not.toHaveBeenCalled();});
  it("commits technical batch failure atomically, then continues instead of rechecking that batch",async()=>{
    const f=await semanticFixture("analyzing",6);await advanceResearchRun(f.runId);holder.failQuote=true;
    const first=await advanceResearchRun(f.runId);expect(first.status).toBe("running");expect(first.error).toBeNull();
    const saved=await reviews(f.runId);expect(saved.filter(c=>c.quoteFidelityFailures?.length===1)).toHaveLength(4);expect(saved.every(c=>!c.quoteFidelityChecks)).toBe(true);
    holder.failQuote=false;await advanceResearchRun(f.runId);expect((await reviews(f.runId)).filter(c=>c.quoteFidelityChecks?.length)).toHaveLength(2);
    expect((await advanceResearchRun(f.runId)).current_stage).toBe("evaluating");expect(reviewQuoteFidelityBatch).toHaveBeenCalledTimes(2);
  });
  it.each(["paused","cancelled","takeover","revoked","original_changed","claim_changed","plan_changed","plan_unapproved","revision_changed","correction_changed"])("does not commit technical failure after %s",async action=>{
    const f=await semanticFixture("analyzing",2);await advanceResearchRun(f.runId);const prior=(await reviews(f.runId)).map(c=>c.semanticReview);holder.failQuote=true;
    holder.hook=async()=>{
      if(action==="revoked")return f.revoke();
      if(action==="original_changed"){const row=await holder.client.researchEvidence.findUniqueOrThrow({where:{id:f.evidenceId}});await holder.client.researchEvidence.update({where:{id:row.id},data:{data:JSON.stringify({...JSON.parse(row.data),text:"Changed original"})}});return;}
      if(action==="claim_changed"){const c=(await reviews(f.runId))[0];await holder.client.researchClaimV3.updateMany({where:{id:c.id,runId:f.runId},data:{data:JSON.stringify({...c,statement:"Changed claim"})}});return;}
      if(action==="plan_changed"||action==="plan_unapproved"){await holder.client.researchPlan.updateMany({where:{runId:f.runId},data:action==="plan_changed"?{data:JSON.stringify({...plan,objective:"Changed objective"})}:{approvedAt:null}});return;}
      if(action==="revision_changed"||action==="correction_changed"){const row=await holder.client.validationRun.findUniqueOrThrow({where:{id:f.runId}}),state=JSON.parse(row.researchState);if(action==="revision_changed")state.revision=2;else state.corrections=[{kind:"interpretation",hypothesisId:"h1",reason:"New correction"}];await holder.client.validationRun.update({where:{id:f.runId},data:{researchState:JSON.stringify(state)}});return;}
      await holder.client.validationRun.update({where:{id:f.runId},data:action==="takeover"?{leaseToken:"new-owner",leaseUntil:new Date(Date.now()+60000)}:{status:action,leaseToken:null,leaseUntil:null}});
    };
    await advanceResearchRun(f.runId);const saved=await reviews(f.runId);expect(saved.every(c=>!c.quoteFidelityFailures&&!c.quoteFidelityChecks)).toBe(true);expect(saved.map(c=>c.semanticReview)).toEqual(prior);expect(evaluateResearch).not.toHaveBeenCalled();
  });
  it("never calls review with already revoked material",async()=>{const f=await semanticFixture();await f.revoke();expect((await advanceResearchRun(f.runId)).status).toBe("failed");expect(reviewClaimBatch).not.toHaveBeenCalled();expect((await reviews(f.runId))[0].semanticReview).toBeUndefined();});
  it("rejects semantic review writes after sharing is revoked during the model call",async()=>{const f=await semanticFixture();holder.hook=f.revoke;expect((await advanceResearchRun(f.runId)).status).toBe("failed");expect(reviewClaimBatch).toHaveBeenCalledOnce();expect((await reviews(f.runId))[0].semanticReview).toBeUndefined();});
  it.each(["paused","cancelled","takeover"])("does not commit reviewed results after %s",async action=>{
    const f=await semanticFixture();holder.hook=async()=>{await holder.client.validationRun.update({where:{id:f.runId},data:action==="takeover"?{leaseToken:"semantic-new-owner",leaseUntil:new Date(Date.now()+60000)}:{status:action,leaseToken:null,leaseUntil:null}});};
    const result=await advanceResearchRun(f.runId);expect(result.status).toBe(action==="takeover"?"running":action);expect(result.error).toBeNull();expect((await reviews(f.runId))[0].semanticReview).toBeUndefined();
  });
  it("does not overwrite a claim changed during review",async()=>{const f=await semanticFixture();holder.hook=async()=>{await holder.client.researchClaimV3.updateMany({where:{runId:f.runId},data:{data:JSON.stringify({...((await reviews(f.runId))[0]),statement:"Changed concurrently"})}});};await advanceResearchRun(f.runId);expect((await reviews(f.runId))[0]).toMatchObject({statement:"Changed concurrently"});expect((await reviews(f.runId))[0].semanticReview).toBeUndefined();});
  it.each(["paused","cancelled","takeover","revoked","original_changed","claim_changed"])("does not commit quote-only results after %s; phase-one audit remains",async action=>{
    const f=await semanticFixture();await advanceResearchRun(f.runId);const prior=(await reviews(f.runId))[0].semanticReview;
    holder.hook=async()=>{
      if(action==="revoked")return f.revoke();
      if(action==="original_changed"){const row=await holder.client.researchEvidence.findUniqueOrThrow({where:{id:f.evidenceId}});await holder.client.researchEvidence.update({where:{id:row.id},data:{data:JSON.stringify({...JSON.parse(row.data),text:"Changed original during quote-only call"})}});return;}
      if(action==="claim_changed"){const c=(await reviews(f.runId))[0];await holder.client.researchClaimV3.updateMany({where:{runId:f.runId},data:{data:JSON.stringify({...c,statement:"Changed candidate during quote-only call"})}});return;}
      await holder.client.validationRun.update({where:{id:f.runId},data:action==="takeover"?{leaseToken:"quote-fidelity-new-owner",leaseUntil:new Date(Date.now()+60000)}:{status:action,leaseToken:null,leaseUntil:null}});
    };
    await advanceResearchRun(f.runId);const saved=(await reviews(f.runId))[0];
    expect(reviewQuoteFidelityBatch).toHaveBeenCalledOnce();expect(saved.quoteFidelityChecks).toBeUndefined();expect(saved.semanticReview).toEqual(prior);expect(evaluateResearch).not.toHaveBeenCalled();
  });
});

describe("local original analysis scope commits (SQLite; fixture AI, no network)",()=>{
  it("persists separate product statements with a shared model key and excludes historical merged rows from reuse",async()=>{
    const f=await fixture();await completeAnalysisScope(f.runId);
    const sources=[];
    for(const [name,text]of [["Pocket Fixture","Pocket Fixture advertises highlights and notes."],["Cube Fixture","Cube Fixture advertises document review cards."]]){
      const input:EvidenceInput={sourceId:"web",url:`https://example.org/${f.runId}/${name.replaceAll(" ","-")}`,title:name,text,kind:"product_description",language:"en",retrievedAt:new Date().toISOString(),method:"fixture",completeness:"full"};
      sources.push(await holder.client.researchEvidence.create({data:{runId:f.runId,revision:1,...evidenceIdentity(input),sourceId:input.sourceId,kind:input.kind,url:input.url,data:JSON.stringify(input),hypothesisIds:'["h1"]'}}));
    }
    const legacy:ResearchClaim={hypothesisId:"h1",language:"en",semanticKey:"saved_review",statement:"HISTORICAL_BAD_MERGE",stance:"context",citations:sources.map(e=>({evidenceId:e.id,quote:JSON.parse(e.data).text})),evidenceIds:sources.map(e=>e.id),independentKeys:sources.map(e=>e.independentKey),limitations:[],relation:"new"};
    const old=await holder.client.researchClaimV3.create({data:{runId:f.runId,revision:1,hypothesisId:"h1",language:"en",semanticKey:"|saved_review",statement:legacy.statement,data:JSON.stringify(legacy)}});
    vi.mocked(extractClaims).mockImplementationOnce(async(_user,_plan,chunks,previous)=>{
      expect(previous.some(c=>c.statement===legacy.statement)).toBe(false);
      return chunks.map(chunk=>({hypothesisId:"h1",language:"en",semanticKey:"saved_review",statement:chunk.text,stance:"context",citations:[{evidenceId:chunk.evidenceId,quote:chunk.text}],evidenceIds:[chunk.evidenceId],independentKeys:[chunk.record.independentKey],limitations:[],relation:"corroboration"}));
    });
    expect((await advanceResearchRun(f.runId)).status).toBe("running");
    const rows=await holder.client.researchClaimV3.findMany({where:{runId:f.runId}}),current=rows.filter(r=>r.id!==old.id);
    expect(current).toHaveLength(2);expect(new Set(current.map(r=>r.semanticKey)).size).toBe(2);
    for(const row of current){const claim=JSON.parse(row.data) as ResearchClaim;expect(claim.semanticKey).toBe("saved_review");expect(row.semanticKey).toBe(claim.storageKey);expect(claim.citations).toHaveLength(1);expect(claim.statement).toBe(claim.citations[0].quote);}
    expect((await holder.client.researchClaimV3.findUniqueOrThrow({where:{id:old.id}})).data).toBe(old.data);
    await advanceResearchRun(f.runId);expect(vi.mocked(extractClaims).mock.calls.map(call=>call[2].map(c=>c.evidenceId))).toEqual([sources.map(s=>s.id)]);expect(vi.mocked(reviewClaimBatch).mock.calls[0][0].claims).toHaveLength(2);
    expect(await holder.client.researchClaimV3.count({where:{runId:f.runId}})).toBe(3);
  });
  async function crossHypothesis(){
    const f=await fixture(),p={...plan,hypotheses:[...plan.hypotheses,{...plan.hypotheses[0],id:"h2",question:"Which alternatives matter?"}]};
    await holder.client.researchPlan.updateMany({where:{runId:f.runId},data:{data:JSON.stringify(p)}});
    await completeAnalysisScope(f.runId,["h1"]);
    return {...f,plan:p};
  }
  const savedEvidence=(id:string)=>holder.client.researchEvidence.findUniqueOrThrow({where:{id}});
  it("does not let an old offset marker skip an unexamined approved hypothesis",async()=>{
    const f=await crossHypothesis();await holder.client.researchProcessedEvidenceV3.create({data:{runId:f.runId,revision:1,evidenceId:`${f.evidenceId}:0`}});
    const original=await savedEvidence(f.evidenceId);
    await advanceResearchRun(f.runId);
    const args=vi.mocked(extractClaims).mock.calls[0];expect(args[1].hypotheses.map(h=>h.id)).toEqual(["h2"]);expect(args[1].markets).toEqual(plan.markets);
    const row=await savedEvidence(f.evidenceId);expect(JSON.parse(row.hypothesisIds)).toEqual(["h1","h2"]);
    const data=JSON.parse(row.data);expect(data.text).toBe(JSON.parse(original.data).text);expect(data.metadata[ANALYSIS_METADATA_KEY]).toMatchObject({collectionHypothesisIds:["h1"],registrations:[{hypothesisId:"h2",outcome:"candidate_claims",claimCount:1}]});
    const claims=await holder.client.researchClaimV3.findMany({where:{runId:f.runId}});expect(claims).toHaveLength(1);expect(claims[0].hypothesisId).toBe("h2");expect(JSON.parse(claims[0].data).semanticReview).toBeUndefined();
    await advanceResearchRun(f.runId);expect(extractClaims).toHaveBeenCalledOnce();expect(reviewClaimBatch).toHaveBeenCalledOnce();
  });
  it("durably completes empty local analysis and does not create permission, claims or information credit",async()=>{
    const f=await crossHypothesis();holder.emptyClaims=true;const before=await holder.client.validationRun.findUniqueOrThrow({where:{id:f.runId}});
    await advanceResearchRun(f.runId);const row=await savedEvidence(f.evidenceId),data=JSON.parse(row.data);
    expect(row.hypothesisIds).toBe('["h1"]');expect(data.metadata[ANALYSIS_METADATA_KEY].registrations).toMatchObject([{hypothesisId:"h2",outcome:"no_candidate_claims",claimCount:0}]);
    expect(await holder.client.researchClaimV3.count({where:{runId:f.runId}})).toBe(0);
    expect((await holder.client.validationRun.findUniqueOrThrow({where:{id:f.runId}})).researchState).toBe(before.researchState);
    expect((await advanceResearchRun(f.runId)).current_stage).toBe("evaluating");expect(extractClaims).toHaveBeenCalledOnce();
  });
  it("routes active evaluating records back to the new scope queue without re-opening completed runs",async()=>{
    const f=await crossHypothesis();await holder.client.validationRun.update({where:{id:f.runId},data:{currentStage:"evaluating"}});
    expect((await advanceResearchRun(f.runId)).current_stage).toBe("analyzing");expect(evaluateResearch).not.toHaveBeenCalled();expect(extractClaims).not.toHaveBeenCalled();
    await holder.client.validationRun.update({where:{id:f.runId},data:{status:"completed"}});
    await expect(advanceResearchRun(f.runId)).rejects.toThrow("Cannot advance");expect(extractClaims).not.toHaveBeenCalled();
  });
  it.each(["paused","cancelled","takeover","revoked","content","correction","plan","revision","processed"])("rejects all derived writes after model-time %s",async action=>{
    const f=await crossHypothesis(),before=await savedEvidence(f.evidenceId),beforeProcessed=await holder.client.researchProcessedEvidenceV3.count({where:{runId:f.runId}});
    holder.hook=async()=>{
      if(action==="revoked")return f.revoke();
      if(action==="content")return void await holder.client.researchEvidence.update({where:{id:f.evidenceId},data:{data:JSON.stringify({...JSON.parse(before.data),author:"Changed while extracting"})}});
      if(action==="plan")return void await holder.client.researchPlan.updateMany({where:{runId:f.runId},data:{data:JSON.stringify({...f.plan,targetUsers:"Different approved audience"})}});
      if(action==="processed"){await completeAnalysisScope(f.runId,["h2"]);return;}
      if(action==="revision"||action==="correction"){
        const run=await holder.client.validationRun.findUniqueOrThrow({where:{id:f.runId}}),s=JSON.parse(run.researchState);
        await holder.client.validationRun.update({where:{id:f.runId},data:{researchState:JSON.stringify({...s,...(action==="revision"?{revision:2}:{corrections:[{hypothesisId:"h2",evidenceId:f.evidenceId,kind:"interpretation",reason:"Actor misread"}]})})}});return;
      }
      await holder.client.validationRun.update({where:{id:f.runId},data:action==="takeover"?{leaseToken:"analysis-new-executor",leaseUntil:new Date(Date.now()+60000)}:{status:action,leaseToken:null,leaseUntil:null}});
    };
    await advanceResearchRun(f.runId);expect(extractClaims).toHaveBeenCalledOnce();
    const row=await savedEvidence(f.evidenceId);expect(row.hypothesisIds).toBe(before.hypothesisIds);expect(JSON.parse(row.data).metadata[ANALYSIS_METADATA_KEY]).toBeUndefined();
    expect(await holder.client.researchClaimV3.count({where:{runId:f.runId}})).toBe(0);
    expect(await holder.client.researchProcessedEvidenceV3.count({where:{runId:f.runId}})).toBe(beforeProcessed+(action==="processed"?1:0));
  });
  it("invalidates old semantic fingerprints after a new association without rewriting the old audit",async()=>{
    const f=await crossHypothesis(),evidence=readEvidence([await savedEvidence(f.evidenceId)]),old:ResearchClaim={hypothesisId:"h1",language:"en",semanticKey:"prior",statement:"Original candidate",stance:"context",citations:[{evidenceId:f.evidenceId,quote:evidence[0].text}],evidenceIds:[f.evidenceId],independentKeys:[evidence[0].independentKey],limitations:[],relation:"new"};
    const reviewed=fixtureReviewedClaims({plan:f.plan,evidence,claims:[mergeClaim(undefined,old)]})[0],prior=await holder.client.researchClaimV3.create({data:{runId:f.runId,revision:1,hypothesisId:"h1",language:"en",semanticKey:reviewed.storageKey!,statement:reviewed.statement,data:JSON.stringify(reviewed)}});
    await advanceResearchRun(f.runId);expect((await holder.client.researchClaimV3.findUniqueOrThrow({where:{id:prior.id}})).data).toBe(prior.data);expect(vi.mocked(extractClaims).mock.calls[0][3]).toEqual([]);
    await advanceResearchRun(f.runId);const args=vi.mocked(reviewClaimBatch).mock.calls[0][0];expect(args.claims.map(c=>c.hypothesisId)).toEqual(["h1","h2"]);
    expect((await holder.client.researchClaimV3.findUniqueOrThrow({where:{id:prior.id}})).data).not.toBe(prior.data);
  });
  it("new revision analysis leaves old original, claim and processed rows untouched",async()=>{
    const f=await crossHypothesis();holder.emptyClaims=true;await advanceResearchRun(f.runId);
    const oldEvidence=await savedEvidence(f.evidenceId),oldProcessed=await holder.client.researchProcessedEvidenceV3.findMany({where:{runId:f.runId,revision:1}}),run=await holder.client.validationRun.findUniqueOrThrow({where:{id:f.runId}}),s=JSON.parse(run.researchState);
    const {id:_id,createdAt:_time,...copy}=oldEvidence;void _id;void _time;
    await holder.client.researchEvidence.create({data:{...copy,revision:2}});
    await holder.client.researchPlan.create({data:{runId:f.runId,revision:2,version:1,data:JSON.stringify(f.plan),approvedAt:new Date()}});
    await holder.client.validationRun.update({where:{id:f.runId},data:{currentStage:"analyzing",researchState:JSON.stringify({...s,revision:2,dirtyHypothesisIds:["h2"]})}});
    await advanceResearchRun(f.runId);expect(extractClaims).toHaveBeenCalledTimes(2);
    expect(await savedEvidence(f.evidenceId)).toEqual(oldEvidence);expect(await holder.client.researchProcessedEvidenceV3.findMany({where:{runId:f.runId,revision:1}})).toEqual(oldProcessed);
    expect(await holder.client.researchProcessedEvidenceV3.count({where:{runId:f.runId,revision:2}})).toBe(1);
  });
  it("rolls back associations and claims if the final completion write fails",async()=>{
    const f=await crossHypothesis(),before=await savedEvidence(f.evidenceId),count=await holder.client.researchProcessedEvidenceV3.count({where:{runId:f.runId}});
    expect(f.runId).toMatch(/^[a-z0-9]+$/);
    await holder.client.$executeRawUnsafe(`CREATE TRIGGER analysis_completion_failure BEFORE INSERT ON ResearchProcessedEvidenceV3 WHEN NEW.runId = '${f.runId}' BEGIN SELECT RAISE(ABORT, 'fixture completion rejected'); END`);
    try{
      expect((await advanceResearchRun(f.runId)).status).toBe("failed");expect(extractClaims).toHaveBeenCalledOnce();
      expect(await savedEvidence(f.evidenceId)).toEqual(before);expect(await holder.client.researchClaimV3.count({where:{runId:f.runId}})).toBe(0);
      expect(await holder.client.researchProcessedEvidenceV3.count({where:{runId:f.runId}})).toBe(count);
    }finally{await holder.client.$executeRawUnsafe("DROP TRIGGER analysis_completion_failure");}
  });
  it("two foreground advances cannot execute the same scope while one model is in flight",async()=>{
    const f=await crossHypothesis();let signal:()=>void=()=>{},release:()=>void=()=>{};
    const entered=new Promise<void>(resolve=>{signal=resolve;}),gate=new Promise<void>(resolve=>{release=resolve;});
    holder.hook=async()=>{signal();await gate;};const first=advanceResearchRun(f.runId);await entered;
    try{await expect(advanceResearchRun(f.runId)).rejects.toMatchObject({code:"LEASE_BUSY"});}finally{release();}
    await first;expect(extractClaims).toHaveBeenCalledOnce();expect(await holder.client.researchClaimV3.count({where:{runId:f.runId}})).toBe(1);
    expect(await holder.client.researchProcessedEvidenceV3.count({where:{runId:f.runId}})).toBe(2);
  });
  it.each(["paused","takeover","revoked"])("rechecks %s after scope reads and before acquiring a physical provider",async action=>{
    const f=await crossHypothesis();holder.realClaims=true;
    const original=holder.client.researchProcessedEvidenceV3.findMany.bind(holder.client.researchProcessedEvidenceV3);let reads=0,interrupted=false;
    const spy=vi.spyOn(holder.client.researchProcessedEvidenceV3,"findMany").mockImplementation(async args=>{
      const rows=await original(args);
      // The first client read builds the batch; fenced reads use tx delegates.
      // The second client read is inside the real researchJson physical guard,
      // after parent authorization and after currentAnalysis read its run row.
      if(++reads===2){interrupted=true;if(action==="revoked")await f.revoke();else await holder.client.validationRun.update({where:{id:f.runId},data:action==="paused"?{status:"paused",leaseToken:null,leaseUntil:null}:{leaseToken:"guard-takeover",leaseUntil:new Date(Date.now()+60000)}});}
      return rows;
    });
    try{
      const result=await advanceResearchRun(f.runId);expect(interrupted).toBe(true);expect(getAiClient).not.toHaveBeenCalled();
      expect(result.status).toBe(action==="paused"?"paused":action==="takeover"?"running":"failed");
      expect(await holder.client.researchClaimV3.count({where:{runId:f.runId}})).toBe(0);expect(await holder.client.researchUsage.count({where:{runId:f.runId}})).toBe(0);
      expect(JSON.parse((await savedEvidence(f.evidenceId)).data).metadata[ANALYSIS_METADATA_KEY]).toBeUndefined();
    }finally{spy.mockRestore();}
  });
});

describe("v3 authorization and lease commit boundaries (real SQLite; fixture models)",()=>{
  it.each([1,2])("does not join legacy %i no-progress rounds with v2 observations",async legacyRounds=>{
    const f=await fixture("evaluating"),run=await holder.client.validationRun.findUniqueOrThrow({where:{id:f.runId}});
    const legacyKeys=["legacy-union-fact-hash",JSON.stringify(["evaluation-state-v1","h1","en","","supported"])];
    const legacyState={...JSON.parse(run.researchState),informationKeys:legacyKeys,noProgressRounds:legacyRounds,lastEvidenceCount:9};
    await holder.client.validationRun.update({where:{id:f.runId},data:{researchState:JSON.stringify(legacyState)}});
    holder.evaluation={...holder.evaluation,needsPublicEvidence:true};
    let baseline:Awaited<ReturnType<typeof holder.client.researchEvaluation.findFirstOrThrow>>|undefined;
    for(let observed=0;observed<=2;observed++){
      if(observed){
        const saved=await holder.client.validationRun.findUniqueOrThrow({where:{id:f.runId}}),state=JSON.parse(saved.researchState);
        // Supply the next allowed evaluator round directly: collection/planner
        // exhaustion is independent of this measured-consecutive-round test.
        await holder.client.validationRun.update({where:{id:f.runId},data:{currentStage:"evaluating",researchState:JSON.stringify({...state,round:observed+1})}});
      }
      const result=await advanceResearchRun(f.runId),state=JSON.parse((await holder.client.validationRun.findUniqueOrThrow({where:{id:f.runId}})).researchState);
      const row=await holder.client.researchEvaluation.findFirstOrThrow({where:{runId:f.runId,round:observed+1}}),evaluation=JSON.parse(row.data);
      expect(state.informationProgress.observedNoProgressRounds).toBe(observed);
      expect(state.informationProgress.legacy).toMatchObject({informationKeys:legacyKeys,noProgressRounds:legacyRounds,lastEvidenceCount:9});
      expect(state.informationKeys).toEqual([]);expect(state.informationProgress.milestoneKeys).toEqual([]);expect(state.informationProgress.facts.credits).toEqual([]);
      expect(state.noProgressRounds).toBe(observed===0?legacyRounds:observed);
      expect(result.research.noProgressRounds).toBe(observed);
      expect(state.stopReason).toBe(observed===2?"no_new_evidence":null);expect(result.current_stage).toBe(observed===2?"reporting":"replanning");
      expect(evaluation.informationGainAudit).toMatchObject({measurement:observed===0?"compatibility_baseline":"measured",newInformationCount:observed===0?null:0,observedNoProgressRounds:observed});
      if(!observed)baseline=row;
    }
    expect(evaluateResearch).toHaveBeenCalledTimes(3);
    expect(await holder.client.researchEvaluation.findUniqueOrThrow({where:{id:baseline!.id}})).toEqual(baseline);
  });
  it.each(["paused","cancelled","takeover","revoked"])("does not commit calculated information progress after post-calculation %s",async action=>{
    const f=await semanticFixture("evaluating"),row=await holder.client.researchClaimV3.findFirstOrThrow({where:{runId:f.runId}});
    const evidence=readEvidence(await holder.client.researchEvidence.findMany({where:{runId:f.runId}}));
    const reviewed=fixtureReviewedClaims({plan,evidence,claims:[JSON.parse(row.data) as ResearchClaim]})[0];
    await holder.client.researchClaimV3.update({where:{id:row.id},data:{data:JSON.stringify(reviewed)}});
    const run=await holder.client.validationRun.findUniqueOrThrow({where:{id:f.runId}}),state={...JSON.parse(run.researchState),informationProgress:informationProgress.createInformationProgress(),informationKeys:[],lastEvidenceCount:0,noProgressRounds:1};
    const originalState=JSON.stringify(state);
    await holder.client.validationRun.update({where:{id:f.runId},data:{researchState:originalState}});
    const previous=await holder.client.researchEvaluation.create({data:{runId:f.runId,revision:1,round:1,data:JSON.stringify(holder.evaluation),newEvidenceCount:99}});
    const calculated=vi.spyOn(informationProgress,"advanceInformationProgress"),transaction=holder.client.$transaction.bind(holder.client);
    let interrupted=false;
    const transactionSpy=vi.spyOn(holder.client,"$transaction").mockImplementation(async(...args)=>{
      if(!interrupted&&calculated.mock.results.some(result=>result.type==="return")){
        interrupted=true;
        // This is AFTER the real helper computed a different ledger, but BEFORE
        // the following commit-fence transaction starts. No model output is forged.
        expect(calculated.mock.results[0].value.informationProgress.facts.credits).toHaveLength(1);
        if(action==="revoked")await f.revoke();
        else await holder.client.validationRun.update({where:{id:f.runId},data:action==="takeover"?{leaseToken:"progress-new-executor",leaseUntil:new Date(Date.now()+60_000)}:{status:action,leaseToken:null,leaseUntil:null}});
      }
      return Reflect.apply(transaction,holder.client,args);
    });
    try{
      const result=await advanceResearchRun(f.runId);
      expect(interrupted).toBe(true);expect(calculated).toHaveBeenCalledOnce();expect(evaluateResearch).toHaveBeenCalledOnce();
      expect(result.status).toBe(action==="takeover"?"running":action==="revoked"?"failed":action);
      const saved=await holder.client.validationRun.findUniqueOrThrow({where:{id:f.runId}});
      expect(saved.researchState).toBe(originalState);
      expect(await holder.client.researchEvaluation.findUniqueOrThrow({where:{id:previous.id}})).toEqual(previous);
      expect(await holder.client.researchEvaluation.count({where:{runId:f.runId}})).toBe(1);
      expect(await holder.client.researchGapV3.count({where:{runId:f.runId}})).toBe(0);
      if(action==="takeover")expect(saved.leaseToken).toBe("progress-new-executor");
    }finally{transactionSpy.mockRestore();calculated.mockRestore();}
  });
  it("continues public gap collection even when payment still requires user evidence",async()=>{
    await fixture("evaluating");
    const result={...holder.evaluation,needsUserEvidence:true,needsPublicEvidence:true,suggestedTasks:[]};
    expect(researchStopReason(result,0)).toBeNull();
    expect(researchStopReason({...result,sufficiency:"sufficient"},0)).toBeNull();
    expect(researchStopReason(result,2)).toBe("no_new_evidence");
    expect(researchStopReason({...result,needsPublicEvidence:false},0)).toBe("user_evidence_required");
  });
  it.each(["analyzing","evaluating","replanning","reporting","artifacts"])("does not call a model with previously revoked material: %s",async stage=>{
    const f=await fixture(stage);await f.revoke();
    const result=await advanceResearchRun(f.runId);
    expect(result.status).toBe("failed");expect(result.error).toContain("MEMORY_ACCESS_REVOKED");expect(modelCalls()).toBe(0);
    const step=await holder.client.agentStep.findFirstOrThrow({where:{runId:f.runId},orderBy:{sequence:"desc"}});
    expect(JSON.parse(step.output!).authorizationAudit).toEqual({protocol:"research-failed-step-authorization-v1",code:"MEMORY_ACCESS_REVOKED",bodyPersisted:false});
    expect(step.output).not.toContain("Original source text");
  });
  it.each(["analyzing","evaluating","replanning","reporting","artifacts"])("rejects material revoked while the model runs: %s",async stage=>{
    const f=await fixture(stage);holder.hook=f.revoke;
    const result=await advanceResearchRun(f.runId);
    expect(modelCalls()).toBe(1);expect(result.status).toBe("failed");expect(result.current_stage).toBe(stage);
    expect(await holder.client.researchClaimV3.count({where:{runId:f.runId}})).toBe(0);
    expect(await holder.client.researchProcessedEvidenceV3.count({where:{runId:f.runId}})).toBe(stage==="evaluating"?1:0);
    expect(await holder.client.researchTask.count({where:{runId:f.runId}})).toBe(0);
    expect(await holder.client.aiOutput.count({where:{projectId:f.projectId}})).toBe(0);
    expect(await holder.client.researchEvaluation.count({where:{runId:f.runId}})).toBe(["replanning","reporting","artifacts"].includes(stage)?1:0);
    const snapshot=await holder.client.researchSnapshot.findFirst({where:{runId:f.runId}});
    if(stage==="artifacts")expect(snapshot?.artifacts).toBe('{"report":"Frozen report","actionPlan":"Frozen actions"}');else expect(snapshot).toBeNull();
  });
  it("does not commit experiment drafts or start the next model after mid-draft revocation",async()=>{
    const f=await fixture("artifacts","experiment");holder.hook=f.revoke;
    expect((await advanceResearchRun(f.runId)).status).toBe("failed");
    expect(draftExperiments).toHaveBeenCalledOnce();expect(generateResearchArtifacts).not.toHaveBeenCalled();
    expect(await holder.client.researchExperimentV3.count({where:{runId:f.runId}})).toBe(0);
    expect(await holder.client.researchExperimentVersionV3.count({where:{runId:f.runId}})).toBe(0);
  });
  it("also fences manually drafted experiments after their model call",async()=>{
    const f=await fixture("artifacts");await holder.client.validationRun.update({where:{id:f.runId},data:{status:"completed"}});holder.hook=f.revoke;
    await expect(mutateResearchInsights(userId,f.runId,{action:"draftExperiments",expectedRevision:1,idempotencyKey:crypto.randomUUID()})).rejects.toMatchObject({code:"MEMORY_ACCESS_REVOKED"});
    expect(draftExperiments).toHaveBeenCalledOnce();expect(await holder.client.researchExperimentV3.count({where:{runId:f.runId}})).toBe(0);
  });
  it("does not copy revoked active material into a resumed research revision",async()=>{
    const f=await fixture();await f.revoke();await holder.client.validationRun.update({where:{id:f.runId},data:{status:"completed"}});
    await expect(controlResearch(f.runId,"resume",{research_again:true})).rejects.toMatchObject({code:"MEMORY_ACCESS_REVOKED"});
    const run=await holder.client.validationRun.findUniqueOrThrow({where:{id:f.runId}});
    expect(run.status).toBe("completed");expect(JSON.parse(run.researchState).revision).toBe(1);
    expect(await holder.client.researchEvidence.count({where:{runId:f.runId,revision:2}})).toBe(0);
  });
  it("rechecks confirmed preferences before committing a generated plan",async()=>{
    const f=await fixture("planning");
    const preference=await holder.client.researchPreference.create({data:{userId,groupId:f.groupId,kind:"preference",text:"Prefer public material",confirmedAt:new Date()}});
    holder.hook=async()=>{await holder.client.researchPreference.update({where:{id:preference.id},data:{revokedAt:new Date(),revision:{increment:1}}});};
    const result=await advanceResearchRun(f.runId);
    expect(planResearch).toHaveBeenCalledOnce();expect(result.status).toBe("failed");
    expect(await holder.client.researchPlan.count({where:{runId:f.runId}})).toBe(1);
  });
  it("filters historical claims by all active material, not just the current chunk batch",async()=>{
    const f=await fixture();
    for(let i=0;i<9;i++){
      const input:EvidenceInput={sourceId:"web",url:`https://example.org/extra/${f.runId}/${i}`,text:`Extra material ${i}`,kind:"discussion",language:"en",retrievedAt:new Date().toISOString(),method:"fixture",completeness:"full",...(i===8?{metadata:{excluded:true,memory:{versionId:"unavailable-version"}}}:{})};
      const row=await holder.client.researchEvidence.create({data:{runId:f.runId,revision:1,...evidenceIdentity(input),sourceId:input.sourceId,kind:input.kind,url:input.url,data:JSON.stringify(input),hypothesisIds:'["h1"]'}});
      if(i===7)await holder.client.researchProcessedEvidenceV3.create({data:{runId:f.runId,revision:1,evidenceId:`${row.id}:0`}});
      if(i>=7){const claim=mergeClaim(undefined,{hypothesisId:"h1",language:"en",semanticKey:`prior-${i}`,statement:i===8?"Excluded derived statement":"Valid beyond current batch",stance:"context",citations:[{evidenceId:row.id,quote:input.text}],evidenceIds:[row.id],limitations:[],relation:"new",independentKeys:[input.url]});await holder.client.researchClaimV3.create({data:{runId:f.runId,revision:1,hypothesisId:"h1",language:"en",semanticKey:claim.storageKey!,statement:claim.statement,data:JSON.stringify(claim)}});}
    }
    expect((await advanceResearchRun(f.runId)).status).toBe("running");
    const args=vi.mocked(extractClaims).mock.calls[0];
    expect(args[2]).toHaveLength(2);expect(args[3].map(c=>c.statement)).toContain("Valid beyond current batch");expect(args[3].map(c=>c.statement)).not.toContain("Excluded derived statement");
    expect(args[2].some(chunk=>chunk.text==="Extra material 7")).toBe(false);
  });
  it.each(["paused","cancelled","takeover"])("does not write results or failure state after a model-time %s",async action=>{
    const f=await fixture("evaluating");
    holder.hook=async()=>{await holder.client.validationRun.update({where:{id:f.runId},data:action==="takeover"?{leaseToken:"new-executor",leaseUntil:new Date(Date.now()+60_000)}:{status:action,leaseToken:null,leaseUntil:null}});};
    const result=await advanceResearchRun(f.runId);
    expect(result.status).toBe(action==="takeover"?"running":action);expect(result.error).toBeNull();
    expect(await holder.client.researchEvaluation.count({where:{runId:f.runId}})).toBe(0);
    if(action==="takeover")expect((await holder.client.validationRun.findUniqueOrThrow({where:{id:f.runId}})).leaseToken).toBe("new-executor");
  });
  it("rolls back business writes if the lease expires during the transaction",async()=>{
    const f=await fixture();
    await expect(locked(f.runId,async(_run,token)=>{
      await holder.client.validationRun.update({where:{id:f.runId},data:{leaseUntil:new Date(Date.now()+200)}});
      await fenced(f.runId,token,async tx=>{
        await tx.aiOutput.create({data:{projectId:f.projectId,type:"fixture",content:"Must roll back"}});
        await new Promise(resolve=>setTimeout(resolve,250));
      });
    })).rejects.toMatchObject({code:"STALE_EXECUTION"});
    expect(await holder.client.aiOutput.count({where:{projectId:f.projectId}})).toBe(0);
  });
});
