/** Installed SDK + real evaluator; transport is in-memory. All DB fixtures are fresh temporary databases. */
/* eslint-disable @typescript-eslint/no-explicit-any -- Offline protocol boundary fixtures. */
import {describe,it,expect,vi} from "vitest";
import OpenAI from "openai";
import {PrismaClient} from "@prisma/client";
import {execFileSync} from "node:child_process";
import {mkdtemp,rm,readFile,cp,realpath} from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import {root,owner,RUN_ID,PURPOSE,TARGET,TIMEOUT_MS,captureProjection,repairTemplates,validateModelRequest,verifyCachedCorpus,bindUsage,summarizeUsage,readParentRows,corpusFromRows,same} from "./source-projection-replay-v07.mjs";
import {corpusFixture,answer} from "./source-projection-replay-v07.fixtures.mjs";
const holder=vi.hoisted(()=>({config:null as any,rows:[] as any[]}));
vi.mock("@/lib/ai/provider",()=>({getAiClient:async()=>holder.config}));
vi.mock("@/lib/db",()=>({prisma:{researchUsage:{create:async({data}:any)=>{const r={id:`fixture-${holder.rows.length+1}`,...data};holder.rows.push(r);return r;}}}}));
import * as semantic from "../src/lib/research/v3/semantic-review";
import * as model from "../src/lib/research/model";
import {evaluateResearch} from "../src/lib/research/v3/evaluation";
import {readEvidence} from "../src/lib/research/evidence";
import {isExcluded} from "../src/lib/research/v3/types";
import {buildCollectionDisclosure} from "../src/lib/research/v3/collection-disclosure";
import {renderResearchReport} from "../src/lib/research/v3/artifacts";

async function cleanupTemporaryDatabase(folder:string){
  const target=path.resolve(folder),temp=path.resolve(os.tmpdir());
  if(!target.startsWith(temp+path.sep)||!path.basename(target).startsWith("projection-input-")||path.dirname(target)!==temp)throw Error("UNSAFE_FIXTURE_CLEANUP_PATH");
  const actual=await realpath(target),actualTemp=await realpath(temp);
  if(path.dirname(actual)!==actualTemp||!path.basename(actual).startsWith("projection-input-"))throw Error("UNSAFE_FIXTURE_CLEANUP_TARGET");
  for(let attempt=0;;attempt++)try{await rm(actual,{recursive:true,force:false});return;}catch(error){
    const code=(error as NodeJS.ErrnoException).code;
    if(code==="ENOENT")return; // Confirmed absent, including a completed partial cleanup.
    if(attempt>=4||!["EBUSY","ENOTEMPTY","EPERM"].includes(code||""))throw error;
    await new Promise(resolve=>setTimeout(resolve,200*2**attempt));
  }
}

describe("source projection actual transport without a network",()=>{
  it.each(["success","registered-repair-and-transport-retries","invalid-selection"])("%s retains complete actual request/usage boundaries",async mode=>{
    const corpus=corpusFixture(semantic),before=JSON.stringify(corpus),proof=verifyCachedCorpus(corpus,semantic),projection=await captureProjection(root,corpus.input),templates=repairTemplates(await readFile(path.join(root,"src/lib/research/model.ts"),"utf8"));
    const originalFetch=globalThis.fetch;globalThis.fetch=async()=>{throw Error("OFFLINE_NETWORK_FORBIDDEN");};holder.rows=[];
    let call=0,known=new Set<string>();const attempts:any[]=[],requests:any[]=[];vi.stubEnv("RESEARCH_MODEL_TIMEOUT_MS",String(TIMEOUT_MS));vi.stubEnv("RESEARCH_MODEL_PRICES_JSON","{}");
    const client=new OpenAI({apiKey:"synthetic-offline-only",baseURL:TARGET.endpoint,maxRetries:0,fetch:async(_url,init)=>{
      const request=validateModelRequest(init!.body as string,projection,templates);requests.push(request);call++;
      if(mode==="registered-repair-and-transport-retries"&&[1,3].includes(call))return new Response(JSON.stringify({error:{message:"Synthetic retry"}}),{status:call===1?429:500,headers:{"content-type":"application/json"}});
      const input=JSON.parse(request.payload.messages[1].content);let output:any;
      if(input.mode==="registered_field_repair")output={action:"replace",replacements:Object.fromEntries(input.registeredFields.map((f:any)=>[f.ref,[]]))};
      else{output=answer(input);if(mode==="registered-repair-and-transport-retries")output.paymentRefs=["q0"];if(mode==="invalid-selection")output.findings.h0.selectionRefs=["h0_sup_999"];}
      return new Response(JSON.stringify({id:"fixture-response",object:"chat.completion",created:1,model:TARGET.gatewayDeclaredModel,choices:[{index:0,message:{role:"assistant",content:JSON.stringify(output)},finish_reason:"stop"}],usage:{prompt_tokens:2,completion_tokens:3,total_tokens:5}}),{status:200,headers:{"content-type":"application/json"}});
    }});holder.config={client,model:TARGET.gatewayDeclaredModel,label:TARGET.adapterModelLabel};
    const bind=()=>{if(attempts.length&&!attempts.at(-1).usageId)bindUsage(attempts.at(-1),holder.rows,known);};
    try{
      const promise=model.withResearchUsage(RUN_ID,1,()=>model.withResearchModelGuard(async context=>{expect(context.userId).toBe(owner);expect(context.purpose).toBe(PURPOSE);expect(context.memoryVersionIds).toEqual([]);bind();known=new Set(holder.rows.map(r=>r.id));attempts.push({attempt:attempts.length+1});},()=>evaluateResearch(corpus.input)));
      if(mode==="invalid-selection"){await expect(promise).rejects.toMatchObject({code:"INVALID_MODEL_OUTPUT"});bind();expect(call).toBe(1);expect(holder.rows[0].status).toBe("failed");}
      else{const result=await promise;bind();expect(result.evaluation.needsPublicEvidence).toBe(true);expect(corpus.parentScope.stopReason).toBe("no_new_evidence");
        const disclosure=buildCollectionDisclosure(corpus.disclosureInput),report=renderResearchReport(corpus.input.plan,result.evaluation,corpus.input.evidence,disclosure);expect(report).toContain("Collection disclosure");expect(result.evaluation.semanticReviewSummary).toEqual(semantic.semanticReviewSummary(corpus.input));
        if(mode==="registered-repair-and-transport-retries"){expect(call).toBe(4);expect(requests.map(r=>r.proof.kind)).toEqual(["initial_or_transport_retry","initial_or_transport_retry","registered_field_repair","registered_field_repair"]);expect(result.evaluation.modelRepairAudit?.mergedValidation).toBe("passed");expect(holder.rows.map(r=>r.status)).toEqual(["failed","failed","failed","success"]);}else expect(call).toBe(1);
      }
      expect(attempts).toHaveLength(holder.rows.length);expect(new Set(attempts.map(a=>a.usageId)).size).toBe(attempts.length);expect(summarizeUsage(holder.rows).estimatedCostUsd).toBeNull();expect(JSON.stringify(corpus)).toBe(before);expect(verifyCachedCorpus(corpus,semantic)).toEqual(proof);
    }finally{globalThis.fetch=originalFetch;vi.unstubAllEnvs();}
  });
  it("reconstructs actual controller Prisma ordering and latest/base selection from a closed synthetic DB",async()=>{
    const folder=await mkdtemp(path.join(os.tmpdir(),"projection-input-")),database=path.join(folder,"research.db"),url=`file:${database.replaceAll("\\","/")}`,db=new PrismaClient({datasourceUrl:url});
    try{
      await db.$executeRawUnsafe("PRAGMA user_version = 0");
      await cp(path.join(root,"prisma/schema.prisma"),path.join(folder,"schema.prisma"));await cp(path.join(root,"prisma/migrations"),path.join(folder,"migrations"),{recursive:true});
      const callerCwd=process.cwd();
      // Windows engine children must not retain the disposable directory as their cwd.
      execFileSync(process.execPath,[path.join(root,"node_modules/prisma/build/index.js"),"migrate","deploy","--schema",path.join(folder,"schema.prisma")],{cwd:root,env:{...process.env,DATABASE_URL:url},stdio:"pipe",windowsHide:true,timeout:90000});
      expect(process.cwd()).toBe(callerCwd);
      const corpus=corpusFixture(semantic),runId="parent",state={revision:1,round:2,corrections:[],sourceStatuses:[],dirtyHypothesisIds:["h1"],baseEvaluation:{base:"preserved"},stopReason:"no_new_evidence"};
      await db.user.create({data:{id:owner,email:"projection-offline@example.invalid",passwordHash:"fixture"}});await db.project.create({data:{id:"project",userId:owner,title:"fixture",ideaDescription:corpus.input.plan.objective}});
      await db.validationRun.create({data:{id:runId,projectId:"project",objective:corpus.input.plan.objective,engineVersion:3,serverAdvance:false,status:"failed",currentStage:"evaluating",researchState:JSON.stringify(state)}});
      await db.researchPlan.create({data:{runId,revision:1,version:1,approvedAt:new Date(0),data:JSON.stringify(corpus.input.plan)}});
      for(const id of ["z-original","a-original"]){const e={...corpus.input.evidence[0],id};await db.researchEvidence.create({data:{id,runId,revision:1,dedupeKey:id,contentHash:id,independentKey:id,sourceId:e.sourceId,kind:e.kind,url:e.url,data:JSON.stringify(e),hypothesisIds:JSON.stringify(e.hypothesisIds)}});const claim={...corpus.input.claims[0],id,semanticKey:id,citations:[{evidenceId:id,quote:corpus.input.claims[0].citations[0].quote}]};await db.researchClaimV3.create({data:{id,runId,revision:1,hypothesisId:"h1",language:"en",semanticKey:id,statement:claim.statement,data:JSON.stringify(claim),createdAt:new Date(0)}});}
      await db.researchEvaluation.create({data:{runId,revision:1,round:1,data:JSON.stringify({fixture:"old"}),newEvidenceCount:0}});await db.researchEvaluation.create({data:{runId,revision:1,round:2,data:JSON.stringify({fixture:"latest"}),newEvidenceCount:0}});
      const scope={runId,revision:1},claims=await db.researchClaimV3.findMany({where:scope,orderBy:{createdAt:"asc"}}),evidence=readEvidence(await db.researchEvidence.findMany({where:scope})).filter(e=>!isExcluded(e)),previous=await db.researchEvaluation.findFirst({where:scope,orderBy:{round:"desc"}});
      const rows=readParentRows(database,runId),loaded=corpusFromRows(rows,{evidence:{readEvidence},types:{isExcluded}});expect(loaded.input.claims).toEqual(claims.map(c=>({...JSON.parse(c.data),id:c.id})));expect(loaded.input.evidence).toEqual(evidence);expect(loaded.input.previous).toEqual(JSON.parse(previous!.data));expect(loaded.input.dirtyHypothesisIds).toEqual(state.dirtyHypothesisIds);
      expect(same(loaded.rawClaimRows,claims.map(c=>({id:c.id,data:c.data})))).toBe(true);expect(corpusFromRows({...rows,previous:null},{evidence:{readEvidence},types:{isExcluded}}).input.previous).toEqual(state.baseEvaluation);
    }finally{await db.$disconnect();await cleanupTemporaryDatabase(folder);}
  });
  it("rejects cleanup outside the uniquely created temporary fixture directory",async()=>{await expect(cleanupTemporaryDatabase(root)).rejects.toThrow("UNSAFE_FIXTURE_CLEANUP_PATH");await expect(cleanupTemporaryDatabase(os.tmpdir())).rejects.toThrow("UNSAFE_FIXTURE_CLEANUP_PATH");});
});
