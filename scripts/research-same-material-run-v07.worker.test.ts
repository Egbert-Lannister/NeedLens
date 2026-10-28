/** Explicit real model evaluation of unchanged, public, source-pinned material.
 * Runtime/transport observation only; no mock research judgments or source calls. */
import { describe, expect, it, vi } from "vitest";
import { execFileSync } from "node:child_process";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import type { PrismaClient } from "@prisma/client";
import { ROOT, OWNER, ensure, sha, assertNoSecrets, safeFailure, verifySameMaterial, sameMaterialExecutionProfile, resumeFailureKind, bindSameMaterialTransport, usageMigrationEnvironment, claimSameMaterialWorker, verifySameMaterialWorker } from "./research-same-material-run-v07.mjs";
import { safeFolder } from "./current-agent-acceptance-v07.mjs";
import { assertClientTarget } from "./continue-benchmark-v07.mjs";
import { prepareBoundMaterialSession, advanceBoundMaterialSession, assertBoundMaterialSession } from "./research-same-material-driver-v07.mjs";

const enabled=process.env.NEED2CODE_SAME_MATERIAL==="1";
type Json=Record<string,unknown>;
describe.skipIf(!enabled)("same sealed public material with current formal bound evaluation",()=>{
 it("preserves originals and executes only the frozen formal evaluation tasks",async()=>{
  const batch=process.env.N2C_SAME_BATCH!,execution=process.env.N2C_SAME_EXECUTION!,previous=process.env.N2C_SAME_PREVIOUS||"";
  ensure(/^[\w-]+$/.test(execution)&&(!previous||/^[\w-]+$/.test(previous)),"SAME_MATERIAL_EXECUTION_INVALID");
  const folder=await safeFolder(batch),manifest=JSON.parse(await readFile(path.join(folder,"manifest.json"),"utf8")),verified=await verifySameMaterial(manifest),snapshot=verified.snapshot;
  const profile=sameMaterialExecutionProfile(manifest),selectedTarget=profile.target;
  ensure(process.env.DEBUG==="false"&&process.env.OPENAI_BASE_URL===selectedTarget.endpoint&&process.env.OPENAI_MODEL===selectedTarget.model&&(profile.transactionTiming?process.env.RESEARCH_TRANSACTION_TIMING==="1":process.env.RESEARCH_TRANSACTION_TIMING===undefined),"SAME_MATERIAL_UNSAFE_ENVIRONMENT");
  ensure(process.env.N2C_SAME_SNAPSHOT===snapshot,"SAME_MATERIAL_SNAPSHOT_MISMATCH");
  const output=path.join(folder,"executions",execution),database=path.join(output,"usage-only.db");
  const lease=await claimSameMaterialWorker({folder,execution});let boundaryViolation=false;
  const verifyIntegrity=async()=>{ensure(!boundaryViolation,"SAME_MATERIAL_TRANSPORT_BOUNDARY_BLOCKED");await verifySameMaterialWorker(folder,lease);await verifySameMaterial(manifest);await verifySameMaterialWorker(folder,lease);};
  const executionRecord=JSON.parse(await readFile(path.join(output,"execution.json"),"utf8"));
  ensure(executionRecord.executeAuthorized===true&&executionRecord.execution===execution&&executionRecord.checkpointExecution===(previous||null),"SAME_MATERIAL_EXECUTION_AUTHORITY_INVALID");
  const secret=process.env.OPENAI_API_KEY!;ensure(typeof secret==="string"&&secret.length>=8,"SAME_MATERIAL_CREDENTIAL_REQUIRED");
  const bytes=(value:unknown)=>{const data=Buffer.from(JSON.stringify(value,(_k,v)=>typeof v==="bigint"?v.toString():v,2)+"\n");assertNoSecrets(data,[secret]);return data;};
  const save=(name:string,value:unknown)=>writeFile(path.join(output,name),bytes(value),{flag:"wx"});
  const global=globalThis as unknown as {prisma?:PrismaClient},previousDb=global.prisma,originalDatabase=process.env.DATABASE_URL,realFetch=globalThis.fetch;
  let db:PrismaClient|undefined,status="initializing",lastPurpose="setup",calls=0,step=0,work:unknown,session:unknown;
  let failure:ReturnType<typeof safeFailure>|undefined,recoveryKind="none";
  const callOutcomes:Json[]=[],started=Date.now(),target={endpoint:selectedTarget.endpoint,gatewayDeclaredModel:selectedTarget.model,adapterModelLabel:`openai/${selectedTarget.model}`};
  globalThis.fetch=async()=>{throw Error("SAME_MATERIAL_UNOBSERVED_NETWORK_FORBIDDEN");};
  const observed:typeof fetch=async(input,init)=>{
   // Also fence the physical transport, even if a future SDK retry bypasses
   // the logical-task guard. A lost claim must never dispatch another request.
   try{await verifyIntegrity();}catch(error){boundaryViolation=true;throw error;}
   const number=++calls,stem=String(number).padStart(6,"0"),request=Buffer.from(typeof init?.body==="string"?init.body:"");assertNoSecrets(request,[secret]);
   const url=new URL(typeof input==="string"?input:input instanceof URL?input.href:input.url);ensure(url.href===`${selectedTarget.endpoint}/chat/completions`,"SAME_MATERIAL_GATEWAY_ONLY");
   await writeFile(path.join(output,"calls",`${stem}.request.json`),request,{flag:"wx"});
   const record:Json={number,purpose:lastPurpose,startedAt:new Date().toISOString(),requestSha256:sha(request),requestBytes:request.length,outcome:"started",costUsd:null};await save(`calls/${stem}.started.json`,record);
   const callStarted=Date.now();
   try{const response=await realFetch(input,{...init,redirect:"error"}),body=Buffer.from(await response.arrayBuffer());try{assertNoSecrets(body,[secret]);}catch(error){boundaryViolation=true;throw error;}await writeFile(path.join(output,"calls",`${stem}.response.raw.json`),body,{flag:"wx"});
    Object.assign(record,{outcome:"http_response_not_semantic_acceptance",httpStatus:response.status,responseSha256:sha(body),responseBytes:body.length});
    try{const envelope=JSON.parse(body.toString());Object.assign(record,{reportedUsage:envelope.usage||null,reportedModel:envelope.model||null,modelIdentityIndependentlyVerified:false});}catch{record.reportedUsage=null;}
    return new Response(body,{status:response.status,statusText:response.statusText,headers:response.headers});
   }catch(error){Object.assign(record,{outcome:"transport_failed",failure:safeFailure(error),usageUnknown:true});throw error;}
   finally{Object.assign(record,{finishedAt:new Date().toISOString(),durationMs:Date.now()-callStarted});await save(`calls/${stem}.finished.json`,record);callOutcomes.push(record);}
  };
  try{
   process.env.DATABASE_URL=`file:${database.replaceAll("\\","/")}`;
   execFileSync(process.execPath,[path.join(ROOT,"node_modules/prisma/build/index.js"),"migrate","deploy","--schema",path.join(snapshot,"prisma/schema.prisma")],{cwd:output,env:usageMigrationEnvironment(process.env,process.env.DATABASE_URL),stdio:"pipe",timeout:90_000,windowsHide:true});
   const client=await vi.importActual<{PrismaClient:new(options:{datasourceUrl:string})=>PrismaClient}>(path.join(ROOT,"node_modules/@prisma/client/default.js"));db=new client.PrismaClient({datasourceUrl:process.env.DATABASE_URL});global.prisma=db;
   const actualDb=await vi.importActual<typeof import("../src/lib/db")>(path.join(snapshot,"src/lib/db.ts"));
   const targets=await actualDb.prisma.$queryRawUnsafe<Array<{name:string;file:string}>>("PRAGMA database_list");ensure(path.resolve(targets.find(t=>t.name==="main")!.file).toLowerCase()===database.toLowerCase(),"SAME_MATERIAL_USAGE_DB_NOT_ISOLATED");
   ensure(await db.user.count()===0&&await db.validationRun.count()===0,"SAME_MATERIAL_FRESH_USAGE_DATABASE_REQUIRED");
   // Same IDs preserve original quote-review scope only. These are accounting
   // placeholders, not a transplanted run, approved plan, cache or permission.
   await db.user.create({data:{id:OWNER,email:"same-material-accounting@example.invalid",passwordHash:"not-a-login"}});
   await db.project.create({data:{id:manifest.identity.projectId,userId:OWNER,title:"Same-material accounting only",ideaDescription:"No source collection or project authorization is executed here."}});
   await db.validationRun.create({data:{id:manifest.identity.runId,projectId:manifest.identity.projectId,objective:"Same-material isolated usage accounting; not a resumed Agent run",engineVersion:3,status:"paused",currentStage:"accounting_only",serverAdvance:false,researchState:JSON.stringify({revision:manifest.identity.reviewScope.revision})}});
   const providerPath=path.join(snapshot,"src/lib/ai/provider.ts"),provider=await vi.importActual<typeof import("../src/lib/ai/provider")>(providerPath);assertClientTarget(await provider.getAiClient(OWNER),target);
   vi.doMock(providerPath,()=>({...provider,getAiClient:async(userId?:string)=>bindSameMaterialTransport(await provider.getAiClient(userId),target,observed,[secret],()=>{boundaryViolation=true;})}));
   const model=await vi.importActual<typeof import("../src/lib/research/model")>(path.join(snapshot,"src/lib/research/model.ts"));
   const core=await vi.importActual<typeof import("../src/lib/research/v3/bound-evaluation")>(path.join(snapshot,"src/lib/research/v3/bound-evaluation.ts"));
   const planning=await vi.importActual<typeof import("../src/lib/research/v3/planning")>(path.join(snapshot,"src/lib/research/v3/planning.ts"));
   const claims=await vi.importActual<typeof import("../src/lib/research/v3/claims")>(path.join(snapshot,"src/lib/research/v3/claims.ts"));
   const artifacts=await vi.importActual<typeof import("../src/lib/research/v3/artifacts")>(path.join(snapshot,"src/lib/research/v3/artifacts.ts"));
   const runtime={...core,initialGaps:planning.initialGaps,hasCurrentClaimIdentity:claims.hasCurrentClaimIdentity,renderResearchReport:artifacts.renderResearchReport,withResearchResponseAudit:model.withResearchResponseAudit,withResearchModelGuard:model.withResearchModelGuard};
   const prepared=prepareBoundMaterialSession(verified.input,runtime,{evaluationPolicy:manifest.evaluationPolicyTransition?.profile});assertBoundMaterialSession(prepared);session=prepared;
   if(previous){const old=path.join(folder,"executions",previous),terminal=JSON.parse(await readFile(path.join(old,"terminal.json"),"utf8")),oldSession=JSON.parse(await readFile(path.join(old,"session.json"),"utf8"));
    ensure(terminal.closed&&terminal.resumable&&oldSession.sessionSha256===prepared.sessionSha256,"SAME_MATERIAL_RESUME_SESSION_CHANGED");work=JSON.parse(await readFile(path.join(old,"checkpoint.json"),"utf8"));
    ensure(sha(await readFile(path.join(old,"checkpoint.json")))===terminal.checkpointFileSha256,"SAME_MATERIAL_CHECKPOINT_CHANGED");
   }else work=prepared.initialWork;
   await save("session.json",prepared);
   while(true){
    await verifyIntegrity();const before=work as {status:string;sequence:number};ensure(before.status!=="blocked","SAME_MATERIAL_BLOCKED_NOT_RESUMABLE");
    const stem=String(++step).padStart(6,"0");await save(`steps/${stem}.started.json`,{step,startedAt:new Date().toISOString(),beforeSha256:sha(JSON.stringify(work))});
    try{
     const next=await model.withResearchUsage(manifest.identity.runId,manifest.identity.reviewScope.revision,()=>model.withResearchModelGuard(async context=>{ensure(context.userId===OWNER&&context.memoryVersionIds.length===0,"SAME_MATERIAL_MATERIAL_SCOPE_CHANGED");lastPurpose=context.purpose;},()=>advanceBoundMaterialSession(prepared,work,{runtime,executeAuthorized:true,verifyIntegrity})));
     await save(`steps/${stem}.finished.json`,{step,status:"completed",...next});work=next.work;
     if(next.evaluation){await save("evaluation.json",next.evaluation);await save("gaps.json",next.gaps||[]);const report=Buffer.from(next.report||"");assertNoSecrets(report,[secret]);await writeFile(path.join(output,"report.md"),report,{flag:"wx"});status="completed";break;}
     if(next.work.status==="blocked"){status="content_blocked";break;}
    }catch(error){await save(`steps/${stem}.finished.json`,{step,status:"failed",failure:safeFailure(error),responseAudit:(error as {responseAudit?:unknown}).responseAudit||[],checkpointUnchanged:true});throw error;}
   }
  }catch(error){failure=safeFailure(error);recoveryKind=boundaryViolation?"none":resumeFailureKind(error);status=status==="content_blocked"?status:"failed";}
  finally{
   if(work)await save("checkpoint.json",work);
   if(db)await save("usage.json",await db.researchUsage.findMany({where:{runId:manifest.identity.runId},orderBy:{createdAt:"asc"}}));
   await save("terminal.json",{closed:true,status,resumable:status==="failed"&&recoveryKind!=="none"&&Boolean(session)&&Boolean(work)&&(work as {status:string}).status!=="blocked",recoveryKind,requiresConfigurationCorrection:recoveryKind==="configuration",failure:failure||null,physicalRequests:calls,steps:step,callOutcomes,elapsedMs:Date.now()-started,checkpointFileSha256:work?sha(await readFile(path.join(output,"checkpoint.json"))):null,nativeFreshRun:false,acceptanceLane:manifest.acceptanceLane,qualityAcceptance:false,humanReview:"not_performed"});
   await db?.$disconnect();global.prisma=previousDb;globalThis.fetch=realFetch;if(originalDatabase===undefined)delete process.env.DATABASE_URL;else process.env.DATABASE_URL=originalDatabase;
  }
  console.log("SAME_MATERIAL_RESULT",JSON.stringify({caseId:manifest.caseId,status,physicalRequests:calls,steps:step,qualityAcceptance:false}));expect(status).toBe("completed");
 },2_147_000_000);
});
