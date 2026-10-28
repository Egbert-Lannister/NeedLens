/** Real SQLite + production planning/controller/recovery, synthetic provider only. */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { PrismaClient, type Prisma } from "@prisma/client";
import { DatabaseSync } from "node:sqlite";
import { mkdtempSync, readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import type { SourceStatus } from "../types";
const h=vi.hoisted(()=>({db:null as unknown as PrismaClient,base:null as unknown as PrismaClient,statuses:[] as SourceStatus[],failPlanSave:false,reversePreferences:false,calls:[] as Array<{messages:Array<{role:string;content:string}>}>}));
vi.mock("@/lib/db",()=>({get prisma(){return h.db;}}));
vi.mock("../deep-connectors",async original=>({...await original<typeof import("../deep-connectors")>(),getDeepSourceReadiness:async()=>structuredClone(h.statuses),collectDeepPage:async()=>{throw Error("No collection in planning recovery test");}}));
vi.mock("@/lib/ai/provider",()=>({getAiClient:async()=>({client:{baseURL:"https://synthetic.example.invalid/v1",chat:{completions:{create:async(request:{messages:Array<{role:string;content:string}>})=>{
  h.calls.push(structuredClone(request));const input=JSON.parse(request.messages.find(m=>m.role==="user")!.content);
  const plan={objective:input.objective,targetUsers:input.project.targetUsers||"Small teams",markets:input.markets,sourceIds:input.sourceIds,hypotheses:[{id:"h",question:"Do small teams describe recurring friction?",importance:"core",requiresDirectFeedback:true}],tasks:[{id:"task",kind:"discover",sourceId:"web",query:"small team workflow alternatives",language:"en",hypothesisIds:["h"],rationale:"Inspect explicit alternative explanations",intent:"challenge",expectedInformation:"Counterexamples to recurring workflow friction"}],assumptions:[],...(input.decisionBriefEnabled?{decisionFrame:{protocol:"decision-frame-v1",question:"Should we observe a real workflow?",stage:"explore",scope:"Small-team workflows",investmentLimit:"Observation only; budget not agreed",options:[{id:"observe",label:"Observe a workflow",action:"user_validation"},{id:"hold",label:"Defer",action:"hold"}]}}:{})};
  return {choices:[{message:{content:JSON.stringify({questions:[],plan})},finish_reason:"stop"}],usage:{prompt_tokens:20,completion_tokens:30,total_tokens:50}};
}}}},model:"synthetic",label:"synthetic"})}));
import { advanceResearchRun, controlResearch, createResearchRun, stateOf } from "./controller";
const folder=mkdtempSync(path.join(process.cwd(),"prisma/backups/verification/planning-recovery-")),database=path.join(folder,"test.db");
beforeAll(async()=>{
  const setup=new DatabaseSync(database);try{for(const entry of readdirSync("prisma/migrations",{withFileTypes:true}).filter(e=>e.isDirectory()).sort((a,b)=>a.name.localeCompare(b.name)))setup.exec(readFileSync(path.join("prisma/migrations",entry.name,"migration.sql"),"utf8"));}finally{setup.close();}
  h.base=new PrismaClient({datasourceUrl:`file:${database.replaceAll("\\","/")}`});
  h.db=new Proxy(h.base,{get(target,key){
    if(key==="researchPreference")return new Proxy(target.researchPreference,{get(delegate,operation){
      if(operation!=="findMany")return Reflect.get(delegate,operation);
      return async(args:Prisma.ResearchPreferenceFindManyArgs)=>{const rows=await delegate.findMany(args);return h.reversePreferences?[...rows].reverse():rows;};
    }});
    if(key!=="$transaction")return Reflect.get(target,key);
    return (callback:(tx:Prisma.TransactionClient)=>Promise<unknown>,options?:{timeout?:number})=>target.$transaction(tx=>callback(new Proxy(tx,{get(transaction,property){
      if(property!=="researchPlan")return Reflect.get(transaction,property);
      return new Proxy(transaction.researchPlan,{get(delegate,operation){
        if(operation!=="create")return Reflect.get(delegate,operation);
        return async(args:Prisma.ResearchPlanCreateArgs)=>{if(h.failPlanSave){h.failPlanSave=false;throw Error("Synthetic interruption before plan commit");}return delegate.create(args);};
      }});
    }})),options);
  }});
},120000);
afterAll(async()=>{await h.base?.$disconnect();});
beforeEach(()=>{h.failPlanSave=false;h.reversePreferences=false;h.calls=[];h.statuses=[{sourceId:"github",status:"available",discovery:"available",detail:"available",message:"Synthetic ready",checkedAt:"2026-10-01T00:00:00.000Z"},{sourceId:"web",status:"available",discovery:"available",detail:"available",message:"Synthetic ready",checkedAt:"2026-10-01T00:00:00.000Z"}];});
async function fixture(){const user=await h.base.user.create({data:{email:`planning-${crypto.randomUUID()}@example.invalid`,passwordHash:"not-a-login"}}),project=await h.base.project.create({data:{userId:user.id,title:"Synthetic planning",ideaDescription:"Synthetic workflow question",targetUsers:"Small teams",problemStatement:"A possible recurring workflow problem",keyQuestions:"What alternatives exist?"}}),run=await createResearchRun({ownerId:user.id,projectId:project.id,objective:"Investigate recurring small-team friction",markets:[{language:"en",priority:1}],sourceIds:["web","github"]});return {user,project,runId:run.id};}
async function attempts(runId:string){return h.base.researchMemoryOperation.findMany({where:{scope:{startsWith:`research-model:v1:${runId}:`}},orderBy:{createdAt:"asc"}});}
async function interruptAfterResponse(runId:string){h.failPlanSave=true;await advanceResearchRun(runId);const run=await h.base.validationRun.findUniqueOrThrow({where:{id:runId}});expect(run.status).toBe("failed");expect(run.error).toContain("Synthetic interruption before plan commit");expect(await h.base.researchPlan.count({where:{runId}})).toBe(0);expect(h.calls).toHaveLength(1);const rows=await attempts(runId);expect(rows).toHaveLength(1);expect(JSON.parse(rows[0].result).status).toBe("response");return rows[0];}
describe("planning recovery stable input through the production controller",()=>{
  it("replays completed response across checkedAt, status row order and project updatedAt changes",async()=>{
    const f=await fixture(),prior=await interruptAfterResponse(f.runId);
    h.statuses.reverse();h.statuses=h.statuses.map(s=>({...s,checkedAt:"2026-10-16T00:00:00.000Z"}));
    await h.base.project.update({where:{id:f.project.id},data:{updatedAt:new Date("2030-01-01T00:00:00.000Z")}});
    await controlResearch(f.runId,"resume",{});await advanceResearchRun(f.runId);
    const run=await h.base.validationRun.findUniqueOrThrow({where:{id:f.runId}}),rows=await attempts(f.runId);
    expect(run.status).toBe("awaiting_plan");expect(h.calls).toHaveLength(1);expect(rows).toHaveLength(1);expect(rows[0].id).toBe(prior.id);expect(rows[0].requestHash).toBe(prior.requestHash);
    expect(await h.base.researchUsage.count({where:{runId:f.runId,purpose:"research_planning"}})).toBe(1);
    const steps=await h.base.agentStep.findMany({where:{runId:f.runId,tool:"research_planning"},orderBy:{sequence:"asc"}});
    expect(steps).toHaveLength(2);expect(JSON.parse(steps[0].input!).planningInput).toEqual(JSON.parse(steps[1].input!).planningInput);
    const input=JSON.parse(h.calls[0].messages.find(m=>m.role==="user")!.content);
    expect(input.project).not.toHaveProperty("updatedAt");expect(input.project).not.toHaveProperty("userId");expect(input.sourceStatuses.every((s:SourceStatus)=>s.checkedAt===undefined)).toBe(true);
    expect(stateOf(run).sourceStatuses).toEqual(h.statuses);expect(await h.base.researchPlan.count({where:{runId:f.runId}})).toBe(1);
  });
  it("does not interpret a different SQL preference row order as a new research task",async()=>{
    const f=await fixture(),group=await h.base.researchProjectGroup.create({data:{userId:f.user.id,name:"Synthetic explicitly selected group"}});
    await h.base.researchGroupMembership.create({data:{userId:f.user.id,projectId:f.project.id,groupId:group.id}});
    for(const id of ["b","a"])await h.base.researchPreference.create({data:{id:`${f.runId}-${id}`,userId:f.user.id,groupId:group.id,kind:"research_preference",text:`Confirmed synthetic preference ${id}`,confirmedAt:new Date()}});
    const prior=await interruptAfterResponse(f.runId);h.reversePreferences=true;
    await controlResearch(f.runId,"resume",{});await advanceResearchRun(f.runId);
    expect((await h.base.validationRun.findUniqueOrThrow({where:{id:f.runId}})).status).toBe("awaiting_plan");expect(h.calls).toHaveLength(1);
    const rows=await attempts(f.runId);expect(rows).toHaveLength(1);expect(rows[0].requestHash).toBe(prior.requestHash);
    const steps=await h.base.agentStep.findMany({where:{runId:f.runId,tool:"research_planning"},orderBy:{sequence:"asc"}});
    expect(JSON.parse(steps[0].input!).planningInput).toEqual(JSON.parse(steps[1].input!).planningInput);
    const saved=JSON.parse(steps[0].input!).planningInput.history.at(-1).content as string;
    expect(saved.indexOf(`${f.runId}-a`)).toBeLessThan(saved.indexOf(`${f.runId}-b`));
    expect(await h.base.researchUsage.count({where:{runId:f.runId,purpose:"research_planning"}})).toBe(1);
  });
  it.each(["capability","question","objective"])("a real %s change registers a new task instead of replaying old content",async change=>{
    const f=await fixture(),prior=await interruptAfterResponse(f.runId);
    if(change==="capability")h.statuses=h.statuses.map(s=>s.sourceId==="web"?{...s,detail:"partial",message:"Synthetic detail scope changed"}:s);
    else if(change==="question")await h.base.project.update({where:{id:f.project.id},data:{keyQuestions:"What concrete migration costs exist?"}});
    else await h.base.validationRun.update({where:{id:f.runId},data:{objective:"Investigate concrete small-team migration costs"}});
    await controlResearch(f.runId,"resume",{});await advanceResearchRun(f.runId);
    const run=await h.base.validationRun.findUniqueOrThrow({where:{id:f.runId}}),rows=await attempts(f.runId);
    expect(run.status).toBe("awaiting_plan");expect(h.calls).toHaveLength(2);expect(rows).toHaveLength(2);expect(rows[1].scope).not.toBe(prior.scope);expect(rows[1].requestHash).not.toBe(prior.requestHash);
    expect(await h.base.researchUsage.count({where:{runId:f.runId,purpose:"research_planning"}})).toBe(2);
  });
});
