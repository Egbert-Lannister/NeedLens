/** Real SQLite/controller/model journal; synthetic provider, no external calls.
 * Artifact generator is an explicit small model-call seam: these tests verify
 * controller read/recovery boundaries, not generated PRD quality. */
import {afterAll,beforeAll,beforeEach,describe,expect,it,vi} from "vitest";
import {PrismaClient,type Prisma} from "@prisma/client";
import {DatabaseSync} from "node:sqlite";
import {mkdtempSync,readFileSync,readdirSync} from "node:fs";
import path from "node:path";
import {z} from "zod";
import type {EvidenceInput,ResearchEvaluation,ResearchPlan} from "../types";
const h=vi.hoisted(()=>({base:null as unknown as PrismaClient,db:null as unknown as PrismaClient,reverse:false,flipEachRead:false,reads:0,stage:"",failCommit:false,calls:[] as Array<{messages:Array<{role:string;content:string}>}>}));
vi.mock("@/lib/db",()=>({get prisma(){return h.db;}}));
vi.mock("../deep-connectors",async original=>({...await original<typeof import("../deep-connectors")>(),getDeepSourceReadiness:async()=>[],collectDeepPage:async()=>{throw Error("No collection in boundary test");}}));
vi.mock("./artifacts",async original=>({...await original<typeof import("./artifacts")>(),generateResearchArtifacts:async(input:Record<string,unknown>)=>{
  const {researchJson}=await import("../model");const r=await researchJson(input.userId as string,"boundary_artifact_test","Synthetic recovery seam, not a production handoff quality test",{artifactBoundary:true,...input},z.object({prd:z.string(),prompt:z.string()}));return {report:"Saved synthetic report",actionPlan:"Synthetic actions",...r.data,usage:[r.usage]};
}}));
vi.mock("@/lib/ai/provider",()=>({getAiClient:async()=>({client:{baseURL:"https://synthetic.example.invalid/v1",chat:{completions:{create:async(request:{messages:Array<{role:string;content:string}>})=>{
  h.calls.push(structuredClone(request));const p=JSON.parse(request.messages.find(m=>m.role==="user")!.content);
  const output=p.artifactBoundary?{prd:"Synthetic PRD",prompt:"Synthetic prompt"}:p.outputLimits?.requiredScopeCoverage?{claims:[],scopeCoverage:p.outputLimits.requiredScopeCoverage}:p.selections?{statements:p.selections.map((s:{quote:string;role:string;ref:string})=>({kind:"fact",role:s.role,text:s.quote,selectionRefs:[s.ref],...(p.qualificationDraftPolicy?{optionalQualifications:[]}:p.statementSemanticPolicy?{qualificationRefs:[]}: {})}))}:{tasks:[]};
  return {choices:[{message:{content:JSON.stringify(output)},finish_reason:"stop"}],usage:{prompt_tokens:20,completion_tokens:10,total_tokens:30}};
}}}},model:"synthetic",label:"synthetic"})}));
import {advanceResearchRun,controlResearch,createResearchRun,stateOf} from "./controller";
import {evidenceIdentity,readEvidence} from "../evidence";
import {mergeClaim} from "./claims";
import {fixtureReviewedClaims} from "./semantic-review.fixtures";
import {registerAnalysis,selectAnalysisBatch} from "./analysis-scope";
import {stableRecoveryRows,stableRecoverySet} from "./recovery-read-boundary";
import {MODEL_RECOVERY_PROTOCOL} from "../model-recovery";
const folder=mkdtempSync(path.join(process.cwd(),"prisma/backups/verification/read-boundary-")),database=path.join(folder,"test.db");
const sets=new Set(["researchEvidence","researchClaimV3","researchGapV3","researchProcessedEvidenceV3","researchTask","researchExperimentV3","collectionCheckpointV3"]);
function proxy<T extends PrismaClient|Prisma.TransactionClient>(target:T):T{return new Proxy(target,{get(client,property){
  if(property==="$transaction")return (callback:(tx:Prisma.TransactionClient)=>Promise<unknown>,options?:{timeout?:number})=>(client as PrismaClient).$transaction(tx=>callback(proxy(tx)),options);
  const delegate=Reflect.get(client,property);if(typeof property!=="string"||!delegate||typeof delegate!=="object"||(!sets.has(property)&&property!=="validationRun"&&property!=="researchSnapshot"))return delegate;
  return new Proxy(delegate,{get(d,operation){const method=Reflect.get(d,operation);if(typeof method!=="function")return method;return async(...args:unknown[])=>{
    const data=(args[0] as {data?:Record<string,unknown>}|undefined)?.data;
    const trip=h.failCommit&&h.calls.length>0&&((h.stage==="analysis"&&property==="researchEvidence"&&operation==="updateMany")||(h.stage==="bound"&&property==="validationRun"&&operation==="update"&&typeof data?.researchState==="string"&&JSON.parse(data.researchState).evaluationWork?.sequence>0)||(h.stage==="replan"&&property==="validationRun"&&operation==="update"&&data?.currentStage==="reporting")||(h.stage==="artifacts"&&property==="researchSnapshot"&&operation==="update"&&data?.artifacts));
    if(trip){h.failCommit=false;throw Error("Synthetic post-response commit interruption");}
    const result=await Reflect.apply(method,d,args);
    if(operation==="findMany"&&sets.has(property)&&Array.isArray(result)){const reverse=h.flipEachRead?++h.reads%2===0:h.reverse;return reverse?[...result].reverse():result;}
    return result;
  };}});
}});}
beforeAll(async()=>{const setup=new DatabaseSync(database);try{for(const dir of readdirSync("prisma/migrations",{withFileTypes:true}).filter(e=>e.isDirectory()).sort((a,b)=>a.name.localeCompare(b.name)))setup.exec(readFileSync(path.join("prisma/migrations",dir.name,"migration.sql"),"utf8"));}finally{setup.close();}h.base=new PrismaClient({datasourceUrl:`file:${database.replaceAll("\\","/")}`});h.db=proxy(h.base);},120000);
afterAll(async()=>{await h.base?.$disconnect();});
beforeEach(()=>{h.reverse=false;h.flipEachRead=false;h.reads=0;h.stage="";h.failCommit=false;h.calls=[];});
const plan:ResearchPlan={objective:"Synthetic stable research",targetUsers:"Weekend vendors",hypotheses:[{id:"h",question:"Do vendors report recurring counting costs?",importance:"core",requiresDirectFeedback:false}],markets:[{language:"en",priority:1}],sourceIds:["web"],assumptions:[],tasks:[]};
const evaluation:ResearchEvaluation={hypotheses:[{hypothesisId:"h",status:"insufficient",supportingEvidenceIds:[],opposingEvidenceIds:[],rationale:"Unknown synthetic scope",gaps:["Need contrary observations"]}],sufficiency:"insufficient",opportunity:"uncertain",summary:"Synthetic unknown",marketFindings:[{language:"en",summary:"Unknown",evidenceIds:[]}],conflicts:[],unknowns:["No payment observations"],nextActions:["Ask users"],needsUserEvidence:true,needsPublicEvidence:true,suggestedTasks:[]};
async function fixture(stage:string){
  const user=await h.base.user.create({data:{email:`boundary-${crypto.randomUUID()}@example.invalid`,passwordHash:"not-login"}}),project=await h.base.project.create({data:{userId:user.id,title:"Boundary fixture",ideaDescription:"Synthetic"}}),created=await createResearchRun({ownerId:user.id,projectId:project.id,objective:plan.objective,markets:plan.markets,sourceIds:plan.sourceIds}),runId=created.id;
  const state={...stateOf(await h.base.validationRun.findUniqueOrThrow({where:{id:runId}})),planVersion:1,...(["replan","artifacts"].includes(stage)?{evaluationProtocol:undefined,executionPolicyBundle:undefined}:{}),artifactMode:"experiment",sourceStatuses:[{sourceId:"web",status:"available",discovery:"available",detail:"available",message:"Synthetic",checkedAt:"2026-10-01T00:00:00.000Z"}]};
  await h.base.validationRun.update({where:{id:runId},data:{status:"running",currentStage:({analysis:"analyzing",bound:"evaluating",replan:"replanning",artifacts:"artifacts"} as Record<string,string>)[stage],researchState:JSON.stringify(state)}});
  await h.base.researchPlan.create({data:{runId,revision:1,version:1,data:JSON.stringify(plan),approvedAt:new Date()}});
  const sameTime=new Date("2026-10-01T00:00:00.000Z");
  for(const suffix of ["b","a"]){
    const input:EvidenceInput={sourceId:"web",externalId:`${runId}-${suffix}`,url:`https://example.invalid/${runId}/${suffix}`,kind:"discussion",language:"en",method:"synthetic",retrievedAt:sameTime.toISOString(),completeness:"full",text:`I am a weekend vendor and repeatedly count stock for ${suffix} orders.`};
    const row=await h.base.researchEvidence.create({data:{id:`${runId}-${suffix}`,runId,revision:1,...evidenceIdentity(input),sourceId:input.sourceId,kind:input.kind,url:input.url,data:JSON.stringify(input),hypothesisIds:'["h"]',createdAt:sameTime}});
    let evidence=readEvidence([row]);const claim=mergeClaim(undefined,{hypothesisId:"h",language:"en",semanticKey:`count-${suffix}`,statement:input.text,stance:"support",citations:[{evidenceId:row.id,quote:input.text}],evidenceIds:[row.id],independentKeys:[input.url],limitations:[],relation:"new"});
    if(stage==="bound"){
      const works=selectAnalysisBatch({userId:user.id,runId,revision:1,plan,evidence,processedKeys:[],scopeBatchPolicy:state.scopeBatchPolicy});
      evidence=evidence.map(e=>registerAnalysis(e,works,[claim]));await h.base.researchEvidence.update({where:{id:row.id},data:{data:JSON.stringify({...input,metadata:evidence[0].metadata})}});
      for(const work of works)await h.base.researchProcessedEvidenceV3.create({data:{runId,revision:1,evidenceId:work.key}});
    }
    const registered=stage==="bound"?fixtureReviewedClaims({plan,evidence,claims:[claim],audiencePolicy:state.audiencePolicy,textPolicy:state.textPolicy})[0]:claim;
    await h.base.researchClaimV3.create({data:{id:`${runId}-claim-${suffix}`,runId,revision:1,hypothesisId:"h",language:"en",semanticKey:claim.storageKey!,statement:claim.statement,data:JSON.stringify(registered),createdAt:sameTime}});
    const gap={id:`gap-${suffix}`,hypothesisId:"h",kind:"counterevidence",language:"en",question:`Is synthetic ${suffix} contradicted?`,expectedInformation:"Contrary observations",status:"open"};
    await h.base.researchGapV3.create({data:{runId,revision:1,gapKey:gap.id,hypothesisId:"h",kind:gap.kind,language:"en",status:gap.status,data:JSON.stringify(gap)}});
    await h.base.researchTask.create({data:{runId,revision:1,round:1,taskKey:`task-${suffix}`,spec:JSON.stringify({}),status:"completed"}});
    await h.base.researchExperimentV3.create({data:{id:`${runId}-experiment-${suffix}`,runId,revision:1,data:JSON.stringify({title:`Synthetic ${suffix}`,hypothesisIds:["h"]})}});
  }
  await h.base.researchEvaluation.create({data:{runId,revision:1,round:1,data:JSON.stringify(evaluation),newEvidenceCount:0}});
  if(stage==="artifacts")await h.base.researchSnapshot.create({data:{runId,revision:1,plan:JSON.stringify(plan),evidence:JSON.stringify(readEvidence(await h.base.researchEvidence.findMany({where:{runId}}))),evaluation:JSON.stringify(evaluation),report:"Stored synthetic report",approvedAt:new Date()}});
  h.stage=stage;return {runId,userId:user.id};
}
async function attempts(runId:string){return h.base.researchMemoryOperation.findMany({where:{scope:{startsWith:`research-model:v1:${runId}:`}},orderBy:{createdAt:"asc"}});}
async function interrupted(stage:string){const f=await fixture(stage);h.failCommit=true;await advanceResearchRun(f.runId);const run=await h.base.validationRun.findUniqueOrThrow({where:{id:f.runId}});expect(run.status,run.error||"").toBe("failed");expect(run.error).toContain("Synthetic post-response commit interruption");expect(h.calls).toHaveLength(1);expect(await attempts(f.runId)).toHaveLength(1);return f;}
describe("stable database read boundaries across interrupted stages",()=>{
  it.each(["analysis","bound","replan","artifacts"])("%s reuses its received response across row permutations and guard rereads",async stage=>{
    const f=await interrupted(stage),before=(await attempts(f.runId))[0];h.reverse=true;h.flipEachRead=true;
    const row=await h.base.validationRun.findUniqueOrThrow({where:{id:f.runId}}),state=stateOf(row);state.sourceStatuses=state.sourceStatuses.map(s=>({...s,checkedAt:"2026-10-16T00:00:00.000Z"}));await h.base.validationRun.update({where:{id:f.runId},data:{researchState:JSON.stringify(state)}});
    await controlResearch(f.runId,"resume",{});await advanceResearchRun(f.runId);
    const run=await h.base.validationRun.findUniqueOrThrow({where:{id:f.runId}});expect(run.status,run.error||"").toBe(stage==="artifacts"?"completed":"running");expect(h.calls).toHaveLength(1);
    const after=await attempts(f.runId);expect(after).toHaveLength(1);expect(after[0].id).toBe(before.id);expect(after[0].requestHash).toBe(before.requestHash);expect(await h.base.researchUsage.count({where:{runId:f.runId}})).toBe(1);
    if(stage==="bound")expect(stateOf(run).evaluationWork?.sequence).toBe(1);
    expect((await h.base.agentStep.findFirstOrThrow({where:{runId:f.runId},orderBy:{sequence:"desc"}})).status).toBe("completed");
  });
  it.each(["analysis","bound","replan","artifacts"])("%s does not reuse a response when actual content changes",async stage=>{
    const f=await interrupted(stage),before=(await attempts(f.runId))[0];
    if(stage==="artifacts")await h.base.researchExperimentV3.update({where:{id:`${f.runId}-experiment-a`},data:{data:JSON.stringify({title:"Changed actual experiment",hypothesisIds:["h"]})}});
    else if(stage==="analysis"){const row=await h.base.researchEvidence.findUniqueOrThrow({where:{id:`${f.runId}-a`}}),data=JSON.parse(row.data);data.text+=" The original now adds a new fact.";await h.base.researchEvidence.update({where:{id:row.id},data:{data:JSON.stringify(data)}});}
    else {const gap=await h.base.researchGapV3.findFirstOrThrow({where:{runId:f.runId}}),data=JSON.parse(gap.data);data.question="Changed actual research gap";await h.base.researchGapV3.update({where:{id:gap.id},data:{data:JSON.stringify(data)}});}
    h.reverse=true;await controlResearch(f.runId,"resume",{});await advanceResearchRun(f.runId);
    const run=await h.base.validationRun.findUniqueOrThrow({where:{id:f.runId}});expect(run.status,run.error||"").toBe(stage==="artifacts"?"completed":"running");expect(h.calls).toHaveLength(2);
    const after=await attempts(f.runId);expect(after).toHaveLength(2);expect(after[1].scope).not.toBe(before.scope);
    // A changed bound gap invalidates the registered work ledger even when its
    // first draft page still has the same original excerpts on the wire.
    if(stage!=="bound")expect(after[1].requestHash).not.toBe(before.requestHash);
    expect(await h.base.researchUsage.count({where:{runId:f.runId}})).toBe(2);
  });
  it("preserves legacy row order and only canonicalizes opted-in database sets",()=>{const rows=[{id:"b",createdAt:new Date(0)},{id:"a",createdAt:new Date(0)}];expect(stableRecoveryRows({},rows)).toBe(rows);expect(stableRecoverySet({},rows,r=>r.id)).toBe(rows);expect(stableRecoveryRows({modelRecoveryPolicy:MODEL_RECOVERY_PROTOCOL},rows).map(r=>r.id)).toEqual(["a","b"]);expect(rows.map(r=>r.id)).toEqual(["b","a"]);});
});
